import * as THREE from 'three';

function createMaterialFromSpec(spec = {}) {
  const isGlass =
    spec.transparent === true &&
    (spec.opacity ?? 1) < 0.7 &&
    (spec.roughness ?? 0.5) < 0.35;

  const side = spec.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  const baseOpacity = spec.opacity ?? 1.0;
  const baseTransparent = !!spec.transparent || baseOpacity < 0.99;

  let mat;
  if (isGlass) {
    mat = new THREE.MeshPhysicalMaterial({
      color: spec.color ?? 0x99bfd4,
      roughness: spec.roughness ?? 0.08,
      metalness: spec.metalness ?? 0.1,
      transmission: 0.0,
      opacity: baseOpacity,
      transparent: true,
      depthWrite: false,
      reflectivity: 0.9,
      side: THREE.DoubleSide,
    });
  } else {
    mat = new THREE.MeshStandardMaterial({
      color: spec.color ?? 0xd8d0c4,
      roughness: spec.roughness ?? 0.72,
      metalness: spec.metalness ?? 0.05,
      opacity: baseOpacity,
      transparent: baseTransparent,
      depthWrite: !baseTransparent || baseOpacity > 0.85,
      side,
    });
  }

  if (spec.emissive != null) {
    mat.emissive = new THREE.Color(spec.emissive);
    mat.emissiveIntensity = spec.emissiveIntensity ?? 1.0;
  }

  mat.userData.baseOpacity = baseOpacity;
  mat.userData.baseTransparent = baseTransparent;
  return mat;
}

function buildPolygonPrismGeometry(item) {
  const pts2d = (item.points || []).map(([x, z]) => new THREE.Vector2(x, -z));
  if (pts2d.length < 3) return new THREE.BoxGeometry(0.1, 0.1, 0.1);

  // Ensure outer contour is CCW in 2D shape coordinates so side normals face outward
  if (THREE.ShapeUtils.isClockWise(pts2d)) {
    pts2d.reverse();
  }
  const shape = new THREE.Shape(pts2d);

  if (Array.isArray(item.holes)) {
    for (const holePts of item.holes) {
      if (!Array.isArray(holePts) || holePts.length < 3) continue;
      const h2d = holePts.map(([x, z]) => new THREE.Vector2(x, -z));
      // Holes should be CW
      if (!THREE.ShapeUtils.isClockWise(h2d)) {
        h2d.reverse();
      }
      shape.holes.push(new THREE.Path(h2d));
    }
  }

  const height = Math.max(0.005, item.height ?? 0.1);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  // Map Shape (x, -z) extruded along +Z into World (x, +y, z)
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, item.yBottom ?? 0, 0);
  geom.computeVertexNormals();
  return geom;
}

function buildItemMesh(item, materialMap, fallbackMat) {
  const mat = materialMap.get(item.mat) || fallbackMat;
  let geom = null;
  let applyPosRot = true;

  switch (item.shape) {
    case 'box': {
      const [w, h, d] = item.size || [1, 1, 1];
      geom = new THREE.BoxGeometry(w, h, d);
      break;
    }
    case 'cylinder': {
      const rTop = item.radiusTop ?? item.radius ?? 0.25;
      const rBot = item.radiusBottom ?? item.radius ?? 0.25;
      const h = item.height ?? 1.0;
      const segs = item.radialSegments ?? 18;
      geom = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, !!item.openEnded);
      break;
    }
    case 'polygonPrism': {
      geom = buildPolygonPrismGeometry(item);
      applyPosRot = false;
      break;
    }
    case 'tube': {
      const rawPts = item.path || [];
      if (rawPts.length < 2) return null;
      const curvePts = rawPts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const curve = new THREE.CatmullRomCurve3(curvePts, !!item.closed, 'catmullrom', 0.25);
      const tubularSegs = item.tubularSegments ?? Math.max(24, rawPts.length * 4);
      const radialSegs = item.radialSegments ?? 10;
      geom = new THREE.TubeGeometry(curve, tubularSegs, item.radius ?? 0.03, radialSegs, !!item.closed);
      applyPosRot = false;
      break;
    }
    case 'plane': {
      const [w, h] = item.size || [1, 1];
      geom = new THREE.PlaneGeometry(w, h);
      break;
    }
    case 'sphere': {
      geom = new THREE.SphereGeometry(item.radius ?? 0.2, 16, 12);
      break;
    }
    default:
      return null;
  }

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = item.id || item.label || item.shape;

  if (applyPosRot) {
    if (Array.isArray(item.pos)) {
      mesh.position.set(item.pos[0], item.pos[1], item.pos[2]);
    }
    if (Array.isArray(item.rot)) {
      mesh.rotation.order = item.rotOrder || 'YXZ';
      mesh.rotation.set(item.rot[0] || 0, item.rot[1] || 0, item.rot[2] || 0);
    }
  } else if (Array.isArray(item.pos)) {
    mesh.position.set(item.pos[0], item.pos[1], item.pos[2]);
  }

  const isTransparent = mat.transparent && mat.opacity < 0.8;
  mesh.castShadow = item.castShadow !== undefined ? !!item.castShadow : !isTransparent;
  mesh.receiveShadow = item.receiveShadow !== undefined ? !!item.receiveShadow : true;

  mesh.userData = {
    id: item.id,
    group: item.group || '',
    level: item.level ?? 1,
    isRoof: !!item.isRoof || item.group === 'roof_shell' || item.group === 'roof_truss',
    label: item.label || item.id || '',
  };

  return mesh;
}

export function createInteriorRenderer(scene, bunkhouseData) {
  const layer2Root = new THREE.Group();
  layer2Root.name = 'Layer2_InteriorWallsFixtures';
  scene.add(layer2Root);

  const layer3Root = new THREE.Group();
  layer3Root.name = 'Layer3_FurnishingsWindowsRoof';
  scene.add(layer3Root);

  const lightsRoot = new THREE.Group();
  lightsRoot.name = 'Layer3_Lights';
  layer3Root.add(lightsRoot);

  const fallbackMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc2, roughness: 0.75 });
  const allMaterials = [];
  const layer2Meshes = [];
  const layer3Meshes = [];
  const pointLights = [];

  function populateLayer(layerSpec, targetGroup, recordList) {
    if (!layerSpec) return;
    const matMap = new Map();
    for (const [key, spec] of Object.entries(layerSpec.materials || {})) {
      const m = createMaterialFromSpec(spec);
      matMap.set(key, m);
      allMaterials.push(m);
    }

    for (const item of layerSpec.items || []) {
      const mesh = buildItemMesh(item, matMap, fallbackMat);
      if (mesh) {
        targetGroup.add(mesh);
        recordList.push(mesh);
      }
    }

    // Optional warm architectural lights (Layer 3)
    const rawLights = layerSpec.lights || [];
    // Cap active WebGL PointLights at 8 to stay ultra-fast & shader-safe on every GPU
    const maxPointLights = 8;
    let addedLights = 0;
    for (const l of rawLights) {
      if (!Array.isArray(l.pos)) continue;
      if (addedLights < maxPointLights) {
        const pt = new THREE.PointLight(
          l.color ?? 0xffd79a,
          l.intensity ?? 2.2,
          l.distance ?? 8.5,
          l.decay ?? 1.8
        );
        pt.position.set(l.pos[0], l.pos[1], l.pos[2]);
        pt.castShadow = false;
        pt.userData = {
          level: l.level ?? 1,
          baseIntensity: l.intensity ?? 2.2,
          label: l.label || l.id || 'Light',
        };
        lightsRoot.add(pt);
        pointLights.push(pt);
        addedLights++;
      }
    }
  }

  populateLayer(bunkhouseData.layer2, layer2Root, layer2Meshes);
  populateLayer(bunkhouseData.layer3, layer3Root, layer3Meshes);

  // Dynamically derive elevation-slice course cutoffs from meta so V2 (30 courses) & V1 both slice cleanly!
  const bricks = bunkhouseData.bricks || [];
  const totalMaxCourse = bricks.reduce((m, b) => Math.max(m, b.courseTop ?? b.course ?? 0), 0);
  const presets = bunkhouseData.meta?.zoneSlicePresets || [];
  const findZoneMax = (ids, fallback) => {
    for (const id of ids) {
      const p = presets.find((z) => z.id === id);
      if (p && typeof p.maxCourse === 'number') return p.maxCourse;
    }
    return fallback;
  };
  const cTopCourse = findZoneMax(['c_floor', 'C', 'basement_floor'], Math.round(totalMaxCourse * 0.24));
  const aTopCourse = findZoneMax(['a_deck', 'A', 'deck'], Math.round(totalMaxCourse * 0.50));
  const isFlatDeckPlatform = aTopCourse >= totalMaxCourse - 1;
  const l2StartCourse = isFlatDeckPlatform
    ? totalMaxCourse
    : Math.min(totalMaxCourse - 2, aTopCourse + Math.max(4, Math.round((totalMaxCourse - aTopCourse) * 0.5)));
  const roofMinCourse = isFlatDeckPlatform
    ? totalMaxCourse
    : Math.min(totalMaxCourse, Math.max(aTopCourse + 2, totalMaxCourse - 1));

  const courseH = bunkhouseData.meta?.constants?.COURSE_H ?? 0.3408;
  const ballastTopY = (bunkhouseData.meta?.ballastPad?.yBottom ?? 0) + (bunkhouseData.meta?.ballastPad?.height ?? 0);
  const courseTopY = new Map();
  for (let i = 0; i < bricks.length; i++) {
    const b = bricks[i];
    const c = b.course ?? 0;
    const topY = b.y + courseH * 0.55;
    if (!courseTopY.has(c) || topY > courseTopY.get(c)) courseTopY.set(c, topY);
  }
  let runY = ballastTopY;
  for (let c = 0; c <= totalMaxCourse; c++) {
    runY = courseTopY.has(c) ? Math.max(runY, courseTopY.get(c)) : runY + courseH;
    courseTopY.set(c, runY);
  }

  // Record each mesh's world-space vertical minY so elevation slices never leave ceiling pendants floating in air
  const _boxTmp = new THREE.Box3();
  for (const m of [...layer2Meshes, ...layer3Meshes]) {
    m.updateMatrixWorld(true);
    _boxTmp.setFromObject(m);
    m.userData.minY = _boxTmp.min.y;
  }

  // State
  let activeLayer = 3;      // 1 | 2 | 3
  let roofVisible = true;
  let maxCourse = totalMaxCourse;
  let assemblyReveal = 1.0; // 0..1 from assemblyPlayer

  function isLevelAllowedBySlice(level, isRoof, minY = -999) {
    if (isRoof) return maxCourse >= roofMinCourse;
    if (maxCourse < totalMaxCourse) {
      const cutY = courseTopY.get(maxCourse) ?? 999;
      if (minY > cutY - 0.05) return false;
    }
    if (level >= 2) return maxCourse >= l2StartCourse;
    if (level === 1) return maxCourse >= aTopCourse;
    if (level === 0) return maxCourse >= cTopCourse;
    return true;
  }

  function refreshVisibility() {
    // Two-stage architectural finish: Layer 2 walls/fixtures appear first, then Layer 3 furnishings/roof/lights
    const showL2 = activeLayer >= 2 && assemblyReveal > 0.05;
    const showL3 = activeLayer >= 3 && assemblyReveal > 0.48;

    layer2Root.visible = showL2;
    layer3Root.visible = showL3;

    if (showL2) {
      for (const m of layer2Meshes) {
        m.visible = isLevelAllowedBySlice(m.userData.level, m.userData.isRoof, m.userData.minY);
      }
    }

    if (showL3) {
      const lightRamp = Math.min(1, Math.max(0, (assemblyReveal - 0.48) / 0.52));
      for (const m of layer3Meshes) {
        const roofOk = !m.userData.isRoof || roofVisible;
        m.visible = roofOk && isLevelAllowedBySlice(m.userData.level, m.userData.isRoof, m.userData.minY);
      }
      for (const pt of pointLights) {
        const ok = isLevelAllowedBySlice(pt.userData.level, false);
        pt.visible = ok;
        pt.intensity = ok ? pt.userData.baseIntensity * lightRamp : 0;
      }
    }
  }

  refreshVisibility();

  return {
    layer2Root,
    layer3Root,
    setActiveLayer(layerNum) {
      activeLayer = Math.max(1, Math.min(3, Number(layerNum) || 1));
      refreshVisibility();
    },
    getActiveLayer: () => activeLayer,
    setRoofVisible(visible) {
      roofVisible = !!visible;
      refreshVisibility();
    },
    isRoofVisible: () => roofVisible,
    setMaxCourse(course) {
      maxCourse = course;
      refreshVisibility();
    },
    setAssemblyReveal(factor) {
      const clamped = THREE.MathUtils.clamp(factor, 0, 1);
      if (Math.abs(clamped - assemblyReveal) > 0.001) {
        assemblyReveal = clamped;
        refreshVisibility();
      }
    },
    dispose() {
      for (const m of [...layer2Meshes, ...layer3Meshes]) {
        m.geometry.dispose();
      }
      for (const mat of allMaterials) {
        mat.dispose();
      }
      fallbackMat.dispose();
    },
  };
}
