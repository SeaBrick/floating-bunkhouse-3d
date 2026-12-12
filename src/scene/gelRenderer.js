import * as THREE from 'three';

const CURED_COLOR = new THREE.Color(0x8c521c);   // Subtle glossy cured amber waterproof resin
const MOLTEN_COLOR = new THREE.Color(0xffbe26);  // Blazing hot liquid oleo gel
const CURED_MENISCUS_H = 0.032;                  // Sleek top-course crack meniscus (zero vertical exterior pinstripes!)

export function createGelRenderer(parentGroup, bunkhouseData, callbacks = {}) {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'HotOleoGelSystem';
  parentGroup.add(rootGroup);

  const gelSpec = bunkhouseData.meta?.gelSystem || { totalSeams: 0, pours: [] };
  const rawPours = Array.isArray(gelSpec.pours) ? gelSpec.pours : [];

  // Flatten seams and injection points across pours for single-draw-call instancing
  const pourRecords = [];
  const allSeams = [];
  const allInjections = [];

  for (let pIdx = 0; pIdx < rawPours.length; pIdx++) {
    const p = rawPours[pIdx];
    const segs = Array.isArray(p.segments) ? p.segments : [];
    const injs = Array.isArray(p.injectionPoints) ? p.injectionPoints : [];
    const seamStart = allSeams.length;
    const h = Math.max(0.08, (p.yTop - p.yBottom) * 0.96);
    const yMid = (p.yBottom + p.yTop) * 0.5 + 0.006;
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const rotY =
        typeof seg.rotY === 'number'
          ? seg.rotY
          : Math.atan2(-(seg.z2 - seg.z1), seg.x2 - seg.x1);
      allSeams.push({
        pourIdx: pIdx,
        midX: seg.midX,
        midZ: seg.midZ,
        yMid,
        yTop: p.yTop,
        h,
        len: Math.max(0.05, (seg.len || 0.318) * 0.98),
        rotY,
        waveOrder: THREE.MathUtils.clamp(seg.waveOrder ?? 0.5, 0, 1),
      });
    }
    const seamEnd = allSeams.length;

    const injStart = allInjections.length;
    for (let k = 0; k < injs.length; k++) {
      const pt = injs[k];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      allInjections.push({
        pourIdx: pIdx,
        x: pt[0],
        z: pt[1],
        yTop: p.yTop,
        phaseSeed: pIdx * 3.7 + k * 1.13,
      });
    }
    const injEnd = allInjections.length;

    pourRecords.push({
      spec: p,
      course: p.course ?? 0,
      zone: p.zone || '',
      yBottom: p.yBottom ?? 0,
      yTop: p.yTop ?? 0.426,
      label: p.label || `Course ${p.course ?? 0}`,
      seamStart,
      seamEnd,
      injStart,
      injEnd,
      lastState: '',
    });
  }

  // Reusable math scratch (zero per-frame GC)
  const _dummy = new THREE.Object3D();
  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const _colorTmp = new THREE.Color();

  // 1. Cured & Cooling Amber Resin Crack-Fill Ribbons (1 draw call)
  const seamGeo = new THREE.BoxGeometry(1, 1, 1);
  const seamMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.26,
    metalness: 0.06,
    emissive: new THREE.Color(0x3a1800),
    emissiveIntensity: 0.10,
    transparent: false,
    opacity: 1.0,
  });
  let gelSeamMesh = null;
  if (allSeams.length > 0) {
    gelSeamMesh = new THREE.InstancedMesh(seamGeo, seamMat, allSeams.length);
    gelSeamMesh.name = 'OleoGelSeams';
    gelSeamMesh.castShadow = false;
    gelSeamMesh.receiveShadow = true;
    gelSeamMesh.frustumCulled = false;
    gelSeamMesh.renderOrder = 2;
    rootGroup.add(gelSeamMesh);
  }

  // 2. Blazing Molten Active Overlay Ribbons (only visible on seams while hot!)
  const moltenGeo = new THREE.BoxGeometry(1, 1, 1);
  const moltenMat = new THREE.MeshBasicMaterial({
    color: 0xffaa1d,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  let moltenGlowMesh = null;
  if (allSeams.length > 0) {
    moltenGlowMesh = new THREE.InstancedMesh(moltenGeo, moltenMat, allSeams.length);
    moltenGlowMesh.name = 'OleoGelMoltenGlow';
    moltenGlowMesh.frustumCulled = false;
    moltenGlowMesh.renderOrder = 6;
    moltenGlowMesh.visible = false;
    rootGroup.add(moltenGlowMesh);
  }

  // 3. Vertical Glowing Molten Pour Streams cascading from +2.85 m into injection points
  const streamGeo = new THREE.CylinderGeometry(0.022, 0.036, 1, 8, 1, false);
  const streamMat = new THREE.MeshStandardMaterial({
    color: 0xffcf40,
    emissive: new THREE.Color(0xff6a00),
    emissiveIntensity: 2.15,
    roughness: 0.14,
    metalness: 0.05,
    transparent: true,
    opacity: 0.94,
  });
  let pourStreamMesh = null;
  if (allInjections.length > 0) {
    pourStreamMesh = new THREE.InstancedMesh(streamGeo, streamMat, allInjections.length);
    pourStreamMesh.name = 'OleoGelPourStreams';
    pourStreamMesh.frustumCulled = false;
    pourStreamMesh.renderOrder = 7;
    pourStreamMesh.visible = false;
    rootGroup.add(pourStreamMesh);
  }

  // 4. Molten Splash Rings at active injection points
  const splashGeo = new THREE.CylinderGeometry(0.14, 0.17, 0.022, 12);
  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xffb824,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
  });
  let splashDiscMesh = null;
  if (allInjections.length > 0) {
    splashDiscMesh = new THREE.InstancedMesh(splashGeo, splashMat, allInjections.length);
    splashDiscMesh.name = 'OleoGelSplashDiscs';
    splashDiscMesh.frustumCulled = false;
    splashDiscMesh.renderOrder = 6;
    splashDiscMesh.visible = false;
    rootGroup.add(splashDiscMesh);
  }

  // State
  let visible = true;
  let maxCourse = pourRecords.reduce((m, r) => Math.max(m, r.course), 0);
  let lastEvalFn = null;
  let elapsedSec = 0;

  // Interactive 3.5s Pour Demo State
  const DEMO_DURATION_SEC = 3.5;
  let demoActive = false;
  let demoPlaying = false;
  let demoProgress = 0;
  let demoTargetPourIdx = -1;
  let activeMoltenSeamsCount = 0;
  let activeStreamsCount = 0;

  function findBestPourForCourse(courseLimit) {
    let bestIdx = -1;
    let bestCourse = -1;
    for (let i = 0; i < pourRecords.length; i++) {
      const r = pourRecords[i];
      if (r.course <= courseLimit && r.course >= bestCourse) {
        bestCourse = r.course;
        bestIdx = i;
      }
    }
    return bestIdx >= 0 ? bestIdx : pourRecords.length > 0 ? 0 : -1;
  }

  function writePourSeams(rec, state, forceWrite = false) {
    if (!gelSeamMesh || !moltenGlowMesh) return 0;

    // Quantize state string to skip redundant writes on static/cured pours
    const stateKey = !state.visible
      ? 'H'
      : state.progress >= 0.999 && state.heat <= 0.005
      ? 'C'
      : `P:${Math.round(state.progress * 200)}:${Math.round(state.heat * 100)}`;

    if (!forceWrite && rec.lastState === stateKey) {
      return state.heat > 0.02 && state.visible ? rec.seamEnd - rec.seamStart : 0;
    }
    rec.lastState = stateKey;

    let hotCount = 0;
    if (!state.visible) {
      for (let i = rec.seamStart; i < rec.seamEnd; i++) {
        gelSeamMesh.setMatrixAt(i, _zeroMat);
        moltenGlowMesh.setMatrixAt(i, _zeroMat);
      }
      return 0;
    }

    const fullyCured = state.progress >= 0.999 && state.heat <= 0.005;
    if (fullyCured) {
      for (let i = rec.seamStart; i < rec.seamEnd; i++) {
        const s = allSeams[i];
        _dummy.position.set(s.midX, s.yTop - 0.010, s.midZ);
        _dummy.rotation.set(0, s.rotY, 0);
        _dummy.scale.set(s.len * 0.92, CURED_MENISCUS_H, 0.020);
        _dummy.updateMatrix();
        gelSeamMesh.setMatrixAt(i, _dummy.matrix);
        gelSeamMesh.setColorAt(i, CURED_COLOR);
        moltenGlowMesh.setMatrixAt(i, _zeroMat);
      }
      return 0;
    }

    // Active molten wave spreading smoothly from injectionPoints along waveOrder!
    const p = state.progress;
    const baseHeat = state.heat;
    for (let i = rec.seamStart; i < rec.seamEnd; i++) {
      const s = allSeams[i];
      const localFill = THREE.MathUtils.clamp((p * 1.28 - s.waveOrder * 0.72) / 0.28, 0, 1);
      if (localFill <= 0.01) {
        gelSeamMesh.setMatrixAt(i, _zeroMat);
        moltenGlowMesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      const localHeat = THREE.MathUtils.clamp(
        baseHeat * (1.0 - 0.35 * Math.max(0, p - s.waveOrder * 0.65)),
        0,
        1
      );
      const fillLen = s.len * (0.18 + 0.78 * localFill);
      const width = 0.020 + 0.014 * localHeat;
      const activeH = CURED_MENISCUS_H + 0.036 * localHeat;

      _dummy.position.set(s.midX, s.yTop - 0.010 + 0.006 * localHeat, s.midZ);
      _dummy.rotation.set(0, s.rotY, 0);
      _dummy.scale.set(fillLen, activeH, width);
      _dummy.updateMatrix();
      gelSeamMesh.setMatrixAt(i, _dummy.matrix);

      _colorTmp.copy(CURED_COLOR).lerp(MOLTEN_COLOR, localHeat);
      gelSeamMesh.setColorAt(i, _colorTmp);

      if (localHeat > 0.04) {
        hotCount++;
        const glowH = 0.055 + 0.075 * localHeat;
        _dummy.position.set(s.midX, s.yTop + 0.014 - glowH * 0.32, s.midZ);
        _dummy.rotation.set(0, s.rotY, 0);
        _dummy.scale.set(fillLen * 1.03, glowH, 0.040 * (0.65 + 0.5 * localHeat));
        _dummy.updateMatrix();
        moltenGlowMesh.setMatrixAt(i, _dummy.matrix);
      } else {
        moltenGlowMesh.setMatrixAt(i, _zeroMat);
      }
    }
    return hotCount;
  }

  function writePourStreams(rec, streamPhase) {
    if (!pourStreamMesh || !splashDiscMesh) return 0;
    // streamPhase ∈ (0.005 .. 0.94): cascades from +2.85 m above into each injection point!
    if (streamPhase <= 0.005 || streamPhase >= 0.94) {
      for (let i = rec.injStart; i < rec.injEnd; i++) {
        pourStreamMesh.setMatrixAt(i, _zeroMat);
        splashDiscMesh.setMatrixAt(i, _zeroMat);
      }
      return 0;
    }

    const DROP_H = 2.85;
    let topFrac = 1.0;
    let botFrac = 0.0;
    let radiusMul = 1.0;
    if (streamPhase < 0.14) {
      // Stream falling down from spout
      const u = streamPhase / 0.14;
      botFrac = 1.0 - u;
      radiusMul = 0.8 + 0.25 * u;
    } else if (streamPhase > 0.76) {
      // Stream finishing and draining into crack
      const u = (streamPhase - 0.76) / 0.18;
      topFrac = Math.max(0.02, 1.0 - u);
      radiusMul = Math.max(0.25, 1.0 - 0.7 * u);
    }

    const yLen = Math.max(0.05, (topFrac - botFrac) * DROP_H);
    const yOffsetFromTop = (botFrac + topFrac) * 0.5 * DROP_H;
    const splashVis = streamPhase >= 0.11 && streamPhase <= 0.90;
    const splashScale = splashVis
      ? streamPhase < 0.24
        ? (streamPhase - 0.11) / 0.13
        : streamPhase > 0.76
        ? Math.max(0.05, 1 - (streamPhase - 0.76) / 0.14)
        : 1.0
      : 0;

    let count = 0;
    for (let i = rec.injStart; i < rec.injEnd; i++) {
      const inj = allInjections[i];
      const shimmer = 1.0 + 0.14 * Math.sin(elapsedSec * 16 + inj.phaseSeed);
      _dummy.position.set(inj.x, inj.yTop + 0.01 + yOffsetFromTop, inj.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(radiusMul * shimmer, yLen, radiusMul * shimmer);
      _dummy.updateMatrix();
      pourStreamMesh.setMatrixAt(i, _dummy.matrix);
      count++;

      if (splashScale > 0.02) {
        const spR = splashScale * (0.85 + 0.22 * Math.sin(elapsedSec * 12 + inj.phaseSeed));
        _dummy.position.set(inj.x, inj.yTop + 0.016, inj.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(spR, 1, spR);
        _dummy.updateMatrix();
        splashDiscMesh.setMatrixAt(i, _dummy.matrix);
      } else {
        splashDiscMesh.setMatrixAt(i, _zeroMat);
      }
    }
    return count;
  }

  function syncAll(forceWrite = false) {
    rootGroup.visible = visible && allSeams.length > 0;
    if (!rootGroup.visible) {
      activeMoltenSeamsCount = 0;
      activeStreamsCount = 0;
      return;
    }

    let anyDirty = forceWrite;
    let totalHotSeams = 0;
    let totalStreams = 0;

    for (let pIdx = 0; pIdx < pourRecords.length; pIdx++) {
      const rec = pourRecords[pIdx];
      let st;
      if (rec.course > maxCourse) {
        st = { visible: false, progress: 0, heat: 0, streamPhase: 0 };
      } else if (demoActive && pIdx === demoTargetPourIdx) {
        const fillP = THREE.MathUtils.clamp(demoProgress / 0.78, 0, 1);
        const heat =
          demoProgress < 0.72
            ? 1.0
            : THREE.MathUtils.clamp(1.0 - (demoProgress - 0.72) / 0.28, 0, 1);
        st = { visible: true, progress: fillP, heat, streamPhase: demoProgress };
      } else if (lastEvalFn && typeof lastEvalFn.evalGelPour === 'function') {
        st = lastEvalFn.evalGelPour(rec.spec);
      } else {
        st = { visible: true, progress: 1, heat: 0, streamPhase: 0 };
      }

      const prevKey = rec.lastState;
      const hotCount = writePourSeams(rec, st, forceWrite);
      if (rec.lastState !== prevKey) anyDirty = true;
      totalHotSeams += hotCount;

      const streamCount = writePourStreams(rec, st.visible ? (st.streamPhase ?? 0) : 0);
      totalStreams += streamCount;
    }

    activeMoltenSeamsCount = totalHotSeams;
    activeStreamsCount = totalStreams;

    if (gelSeamMesh && anyDirty) {
      gelSeamMesh.instanceMatrix.needsUpdate = true;
      if (gelSeamMesh.instanceColor) gelSeamMesh.instanceColor.needsUpdate = true;
    }
    if (moltenGlowMesh) {
      moltenGlowMesh.visible = totalHotSeams > 0;
      if (anyDirty || totalHotSeams > 0) moltenGlowMesh.instanceMatrix.needsUpdate = true;
    }
    if (pourStreamMesh) {
      pourStreamMesh.visible = totalStreams > 0;
      if (totalStreams > 0 || anyDirty) pourStreamMesh.instanceMatrix.needsUpdate = true;
    }
    if (splashDiscMesh) {
      splashDiscMesh.visible = totalStreams > 0;
      if (totalStreams > 0 || anyDirty) splashDiscMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function applyAssemblyState(evalFn) {
    lastEvalFn = evalFn || null;
    if (evalFn && demoActive) {
      // Cancel standalone demo if user starts assembly playback
      const st0 = pourRecords[0] && evalFn.evalGelPour ? evalFn.evalGelPour(pourRecords[0].spec) : null;
      if (st0 && st0.progress < 0.99) {
        demoActive = false;
        demoPlaying = false;
      }
    }
    syncAll(false);
  }

  function triggerPourDemo(explicitCourse = null) {
    if (pourRecords.length === 0) return false;
    visible = true;
    const courseLimit = typeof explicitCourse === 'number' ? explicitCourse : maxCourse;
    demoTargetPourIdx = findBestPourForCourse(courseLimit);
    if (demoTargetPourIdx < 0) return false;
    demoActive = true;
    demoPlaying = true;
    demoProgress = 0.01;
    pourRecords[demoTargetPourIdx].lastState = '';
    syncAll(true);
    callbacks.onDemoStateChange?.(getState());
    return true;
  }

  function setDemoProgress(t) {
    if (pourRecords.length === 0) return false;
    visible = true;
    if (demoTargetPourIdx < 0) {
      demoTargetPourIdx = findBestPourForCourse(maxCourse);
    }
    if (demoTargetPourIdx < 0) return false;
    demoProgress = THREE.MathUtils.clamp(Number(t) || 0, 0, 1);
    demoActive = demoProgress < 0.999;
    demoPlaying = false;
    pourRecords[demoTargetPourIdx].lastState = '';
    syncAll(true);
    callbacks.onDemoStateChange?.(getState());
    return true;
  }

  function update(dt) {
    elapsedSec += Math.min(dt, 0.05);
    if (demoActive && demoPlaying) {
      demoProgress += Math.min(dt, 0.05) / DEMO_DURATION_SEC;
      if (demoProgress >= 1.0) {
        demoProgress = 1.0;
        demoActive = false;
        demoPlaying = false;
        syncAll(true);
        callbacks.onDemoStateChange?.(getState());
      } else {
        syncAll(false);
      }
    } else if (activeStreamsCount > 0) {
      // Shimmer active pour streams smoothly during assembly playback!
      syncAll(false);
    }
  }

  function setBrickOpacityHint(opacity, isWireframe = false) {
    if (!seamMat) return;
    if (isWireframe) {
      seamMat.transparent = true;
      seamMat.opacity = 0.45;
      seamMat.depthWrite = false;
    } else if (opacity < 0.4) {
      seamMat.transparent = true;
      seamMat.opacity = 0.82;
      seamMat.depthWrite = false;
    } else {
      seamMat.transparent = false;
      seamMat.opacity = 1.0;
      seamMat.depthWrite = true;
    }
    seamMat.needsUpdate = true;
  }

  function getState() {
    const targetRec = demoTargetPourIdx >= 0 ? pourRecords[demoTargetPourIdx] : null;
    return {
      visible,
      totalSeams: allSeams.length,
      totalPours: pourRecords.length,
      maxCourse,
      demoActive,
      demoPlaying,
      demoProgress,
      demoTargetCourse: targetRec ? targetRec.course : null,
      demoTargetLabel: targetRec ? targetRec.label : null,
      activeMoltenSeams: activeMoltenSeamsCount,
      activeStreams: activeStreamsCount,
    };
  }

  // Initialize fully cured visible gel
  syncAll(true);

  return {
    rootGroup,
    setVisible(v) {
      visible = !!v;
      if (!visible) {
        demoActive = false;
        demoPlaying = false;
      }
      syncAll(true);
      callbacks.onDemoStateChange?.(getState());
    },
    isVisible: () => visible,
    setMaxCourse(c) {
      maxCourse = c;
      if (demoActive && demoTargetPourIdx >= 0 && pourRecords[demoTargetPourIdx].course > maxCourse) {
        demoActive = false;
        demoPlaying = false;
      }
      syncAll(true);
    },
    setBrickOpacityHint,
    applyAssemblyState,
    triggerPourDemo,
    setDemoProgress,
    update,
    getState,
    dispose() {
      seamGeo.dispose();
      seamMat.dispose();
      moltenGeo.dispose();
      moltenMat.dispose();
      streamGeo.dispose();
      streamMat.dispose();
      splashGeo.dispose();
      splashMat.dispose();
    },
  };
}
