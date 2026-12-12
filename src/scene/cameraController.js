import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

function toVec3(v, fallback = [0, 0, 0]) {
  if (!v) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
  if (v instanceof THREE.Vector3) return v.clone();
  if (Array.isArray(v)) return new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
  return new THREE.Vector3(v.x ?? 0, v.y ?? 0, v.z ?? 0);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function createCameraController(camera, domElement, callbacks = {}) {
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.72;
  controls.panSpeed = 0.85;
  controls.zoomSpeed = 0.95;
  controls.minDistance = 0.75;
  controls.maxDistance = 85;
  controls.maxPolarAngle = Math.PI * 0.97; // Allow orbiting below waterline to inspect submerged hull
  controls.target.set(0, 5.6, 0);

  let mode = 'orbit'; // 'orbit' | 'drone' | 'tour'
  let presets = [];
  let activePresetId = null;

  // Smooth orbit transition state
  let tween = null;

  // Free drone flight state
  const droneEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const droneVel = new THREE.Vector3();
  const keysDown = new Set();
  let droneSpeed = 5.5;
  let isDraggingLook = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let pointerLocked = false;

  // Cinematic tour state
  let tourWaypoints = [];
  let tourPosCurve = null;
  let tourLookCurve = null;
  let tourCumT = [];
  let tourDurationSec = 46;
  let tourProgress = 0;
  let tourPlaying = false;
  let tourSpeed = 1.0;
  let lastWaypointIdx = -1;

  // Scratch vectors
  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _move = new THREE.Vector3();
  const _lookPt = new THREE.Vector3();

  function syncDroneOrientationFromCamera() {
    droneEuler.setFromQuaternion(camera.quaternion, 'YXZ');
    droneEuler.z = 0;
    droneEuler.x = THREE.MathUtils.clamp(droneEuler.x, -1.48, 1.48);
  }

  function setMode(nextMode) {
    if (nextMode !== 'orbit' && nextMode !== 'drone' && nextMode !== 'tour') return;
    if (mode === nextMode) return;

    tween = null;
    if (mode === 'drone' && document.pointerLockElement === domElement) {
      document.exitPointerLock?.();
    }

    mode = nextMode;
    if (mode === 'orbit') {
      tourPlaying = false;
      controls.enabled = true;
      // Place orbit target cleanly in front of current camera if leaving drone
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const distToCenter = camera.position.length();
      const targetDist = THREE.MathUtils.clamp(distToCenter * 0.45, 2.5, 14);
      controls.target.copy(camera.position).addScaledVector(dir, targetDist);
      controls.update();
    } else if (mode === 'drone') {
      tourPlaying = false;
      controls.enabled = false;
      droneVel.set(0, 0, 0);
      syncDroneOrientationFromCamera();
    } else if (mode === 'tour') {
      controls.enabled = false;
    }

    callbacks.onModeChange?.(mode);
  }

  function setPresets(list = []) {
    presets = Array.isArray(list) ? list : [];
  }

  function goToPreset(presetOrId, durationSec = 0.95) {
    const preset =
      typeof presetOrId === 'string'
        ? presets.find((p) => p.id === presetOrId || p.name === presetOrId)
        : presetOrId;
    if (!preset) return false;

    activePresetId = preset.id || preset.name || null;
    if (mode !== 'orbit') {
      setMode('orbit');
    }

    const toPos = toVec3(preset.pos || preset.position || preset.camPos, [15, 11, 17]);
    const toTarget = toVec3(preset.target || preset.lookAt, [0, 5.5, 0]);
    const toFov = typeof preset.fov === 'number' && preset.fov > 20 && preset.fov < 100 ? preset.fov : 46;

    if (durationSec <= 0) {
      tween = null;
      camera.position.copy(toPos);
      controls.target.copy(toTarget);
      if (Math.abs(camera.fov - toFov) > 0.05) {
        camera.fov = toFov;
        camera.updateProjectionMatrix();
      }
      controls.update();
      return true;
    }

    tween = {
      elapsed: 0,
      duration: durationSec,
      fromPos: camera.position.clone(),
      toPos,
      fromTarget: controls.target.clone(),
      toTarget,
      fromFov: camera.fov,
      toFov,
    };
    return true;
  }

  function setCameraImmediate(pos, target) {
    tween = null;
    camera.position.copy(toVec3(pos));
    controls.target.copy(toVec3(target));
    camera.lookAt(controls.target);
    controls.update();
    syncDroneOrientationFromCamera();
  }

  function setFlythroughPath(waypoints = []) {
    tourProgress = 0;
    lastWaypointIdx = -1;
    tourPlaying = false;
    tourWaypoints = Array.isArray(waypoints) ? waypoints : [];
    tourCumT = [];
    if (tourWaypoints.length < 2) {
      tourPosCurve = null;
      tourLookCurve = null;
      return;
    }
    const posPts = tourWaypoints.map((w) => toVec3(w.pos || w.position || w.camPos));
    const lookPts = tourWaypoints.map((w) => toVec3(w.lookAt || w.target));
    tourPosCurve = new THREE.CatmullRomCurve3(posPts, false, 'centripetal', 0.5);
    tourLookCurve = new THREE.CatmullRomCurve3(lookPts, false, 'centripetal', 0.5);

    // Build duration-weighted segment parameterization so curve.getPoint(curveU)
    // hits every single waypoint's exact pos, target, caption, and auto-style in lockstep!
    const n = tourWaypoints.length;
    const segDurs = [];
    let totalDur = 0;
    for (let s = 0; s < n - 1; s++) {
      const d = typeof tourWaypoints[s].duration === 'number' && tourWaypoints[s].duration > 0
        ? tourWaypoints[s].duration
        : 3.4;
      segDurs.push(d);
      totalDur += d;
    }
    tourCumT = [0];
    let accum = 0;
    for (let s = 0; s < segDurs.length; s++) {
      accum += segDurs[s] / totalDur;
      tourCumT.push(s === segDurs.length - 1 ? 1 : accum);
    }
    tourDurationSec = Math.max(24, Math.min(72, totalDur));
  }

  function applyTourAt(t) {
    if (!tourPosCurve || !tourLookCurve || tourCumT.length < 2) return;
    const clamped = THREE.MathUtils.clamp(t, 0, 1);
    const n = tourWaypoints.length;

    // Locate segment s where tourCumT[s] <= clamped <= tourCumT[s + 1]
    let seg = n - 2;
    for (let s = 0; s < n - 1; s++) {
      if (clamped <= tourCumT[s + 1] || s === n - 2) {
        seg = s;
        break;
      }
    }
    const t0 = tourCumT[seg];
    const t1 = tourCumT[seg + 1];
    const localU = t1 > t0 ? THREE.MathUtils.clamp((clamped - t0) / (t1 - t0), 0, 1) : 0;
    const curveU = THREE.MathUtils.clamp((seg + localU) / (n - 1), 0, 1);

    // Use parameter-space getPoint(curveU) (NOT arc-length getPointAt!) so pos & target stay 100% locked
    tourPosCurve.getPoint(curveU, camera.position);
    tourLookCurve.getPoint(curveU, _lookPt);
    camera.lookAt(_lookPt);
    controls.target.copy(_lookPt);

    const idx = Math.min(n - 1, Math.round(seg + localU));
    const wp = tourWaypoints[idx] || {};
    const changed = idx !== lastWaypointIdx;
    if (changed) {
      lastWaypointIdx = idx;
    }
    callbacks.onTourUpdate?.({
      progress: clamped,
      playing: tourPlaying,
      waypointIndex: idx,
      waypointChanged: changed,
      totalWaypoints: n,
      caption: wp.caption || wp.title || wp.label || `Waypoint ${idx + 1}`,
      subtitle: wp.subtitle || wp.description || '',
      recommendedLayer: wp.recommendedLayer,
      recommendedOpacity: wp.recommendedOpacity,
      recommendedSlice: wp.recommendedSlice,
      recommendedRoof: wp.recommendedRoof,
      showTension: wp.showTension,
    });
  }

  function getTourWaypointProgress(index) {
    if (tourCumT.length === 0) return 0;
    const i = THREE.MathUtils.clamp(Math.round(index), 0, tourCumT.length - 1);
    return tourCumT[i];
  }

  function seekTourWaypoint(index) {
    if (!tourPosCurve || tourCumT.length === 0) return false;
    seekTour(getTourWaypointProgress(index));
    return true;
  }

  function startTour(fromStart = false) {
    if (!tourPosCurve) return false;
    if (fromStart || tourProgress >= 0.995) {
      tourProgress = 0;
    }
    lastWaypointIdx = -1;
    setMode('tour');
    tourPlaying = true;
    applyTourAt(tourProgress);
    return true;
  }

  function pauseTour() {
    tourPlaying = false;
    applyTourAt(tourProgress);
  }

  function toggleTour() {
    if (mode !== 'tour') {
      startTour(false);
    } else if (tourPlaying) {
      pauseTour();
    } else {
      startTour(false);
    }
  }

  function stopTour() {
    tourPlaying = false;
    if (mode === 'tour') {
      setMode('orbit');
    }
  }

  function seekTour(t) {
    if (!tourPosCurve) return;
    if (mode !== 'tour') {
      setMode('tour');
    }
    tourProgress = THREE.MathUtils.clamp(t, 0, 1);
    applyTourAt(tourProgress);
  }

  // Cancel preset tween if user manually interacts with OrbitControls
  controls.addEventListener('start', () => {
    tween = null;
  });

  // Pointer & keyboard handlers for Free Drone Mode
  function onKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
      return;
    }
    keysDown.add(e.code);
    if (mode === 'drone' && (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
      e.preventDefault();
    }
  }

  function onKeyUp(e) {
    keysDown.delete(e.code);
  }

  function onPointerDown(e) {
    if (mode !== 'drone') return;
    if (e.button === 0 || e.button === 2) {
      isDraggingLook = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    }
  }

  function onPointerMove(e) {
    if (mode !== 'drone') return;
    if (pointerLocked) {
      droneEuler.y -= e.movementX * 0.0022;
      droneEuler.x = THREE.MathUtils.clamp(droneEuler.x - e.movementY * 0.0022, -1.48, 1.48);
      return;
    }
    if (!isDraggingLook) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    droneEuler.y -= dx * 0.0038;
    droneEuler.x = THREE.MathUtils.clamp(droneEuler.x - dy * 0.0038, -1.48, 1.48);
  }

  function onPointerUp() {
    isDraggingLook = false;
  }

  function onWheel(e) {
    if (mode !== 'drone') return;
    e.preventDefault();
    droneSpeed = THREE.MathUtils.clamp(droneSpeed * (e.deltaY < 0 ? 1.12 : 0.89), 1.0, 18.0);
    callbacks.onDroneSpeedChange?.(droneSpeed);
  }

  function onPointerLockChange() {
    pointerLocked = document.pointerLockElement === domElement;
    callbacks.onPointerLockChange?.(pointerLocked);
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('pointerlockchange', onPointerLockChange);

  function requestDronePointerLock() {
    if (mode === 'drone' && domElement.requestPointerLock) {
      domElement.requestPointerLock();
    }
  }

  function update(dt, waterlineY = 3.35) {
    const safeDt = Math.min(dt, 0.05);

    if (mode === 'orbit') {
      if (tween) {
        tween.elapsed += safeDt;
        const u = Math.min(1, tween.elapsed / tween.duration);
        const e = easeInOutCubic(u);
        camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
        controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
        if (typeof tween.toFov === 'number' && Math.abs(tween.fromFov - tween.toFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(tween.fromFov, tween.toFov, e);
          camera.updateProjectionMatrix();
        }
        if (u >= 1) tween = null;
      }
      controls.update();
    } else if (mode === 'drone') {
      camera.quaternion.setFromEuler(droneEuler);

      _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      _move.set(0, 0, 0);

      if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) _move.add(_fwd);
      if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) _move.sub(_fwd);
      if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) _move.add(_right);
      if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) _move.sub(_right);
      if (keysDown.has('KeyE') || keysDown.has('Space')) _move.y += 1;
      if (keysDown.has('KeyQ') || keysDown.has('KeyC')) _move.y -= 1;

      const boost = keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') ? 2.4 : 1.0;
      if (_move.lengthSq() > 0.0001) {
        _move.normalize().multiplyScalar(droneSpeed * boost);
      }

      // Smooth inertia damping for cinematic drone flight feel
      const smooth = 1 - Math.exp(-8.5 * safeDt);
      droneVel.lerp(_move, smooth);
      camera.position.addScaledVector(droneVel, safeDt);

      // Keep within reasonable world sphere so user never gets lost
      if (camera.position.length() > 110) {
        camera.position.setLength(110);
      }
      if (camera.position.y < -12) {
        camera.position.y = -12;
      }

      const headingDeg = ((THREE.MathUtils.radToDeg(-droneEuler.y) % 360) + 360) % 360;
      callbacks.onDroneTelemetry?.({
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        altitudeWaterline: camera.position.y - waterlineY,
        headingDeg,
        speed: droneVel.length(),
        baseSpeed: droneSpeed,
        underwater: camera.position.y < waterlineY,
      });
    } else if (mode === 'tour') {
      if (tourPlaying && tourPosCurve) {
        tourProgress += (safeDt * tourSpeed) / tourDurationSec;
        if (tourProgress >= 1) {
          tourProgress = 1;
          tourPlaying = false;
        }
        applyTourAt(tourProgress);
      }
    }
  }

  function dispose() {
    controls.dispose();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    domElement.removeEventListener('wheel', onWheel);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
  }

  return {
    controls,
    getMode: () => mode,
    setMode,
    setPresets,
    getPresets: () => presets,
    getActivePresetId: () => activePresetId,
    goToPreset,
    setCameraImmediate,
    setFlythroughPath,
    startTour,
    pauseTour,
    toggleTour,
    stopTour,
    seekTour,
    seekTourWaypoint,
    getTourWaypointProgress,
    setTourSpeed: (s) => {
      tourSpeed = Math.max(0.25, Math.min(4, s));
    },
    isTourPlaying: () => tourPlaying,
    getTourProgress: () => tourProgress,
    setDroneSpeed: (s) => {
      droneSpeed = THREE.MathUtils.clamp(s, 1.0, 18.0);
    },
    getDroneSpeed: () => droneSpeed,
    requestDronePointerLock,
    update,
    dispose,
  };
}
