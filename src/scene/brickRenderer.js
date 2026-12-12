import * as THREE from 'three';
import {
  getBrickGeometry,
  getBrickMetadata,
  PALETTE_CATALOG,
  onPaletteChange,
} from '../bricks/brickRegistry.js';

const ARCHITECTURAL_ROLE_COLORS = {
  keel: 0x5c646b,          // Cast marine concrete ballast
  hull_e: 0x3b4953,        // Zone E dark marine bottom plate
  hull_d: 0x455661,        // Zone D 19-cell marine double bottom
  hull_c: 0x526470,        // Zone C mid seal slab
  hull_b: 0x42535f,        // Zone B 12-cell marine buoyancy ring
  hull_dark: 0x42535e,     // Potassium-silicate coated marine hull
  hull_apron: 0x526470,    // Sloped hull apron
  hull_inner: 0xb7a793,    // Structural inner radial bulkheads
  deck: 0xcbb38f,          // Zone A overhanging warm sand/cedar deck ring
  deck_a: 0xcbb38f,        // Zone A deck ring alias
  shell_l1: 0xd3a26b,      // Warm KelpStone golden-cedar superstructure L1
  shell_l2: 0xdab07b,      // Sun-warmed KelpStone superstructure L2
  super: 0xd5a670,         // V2 3-brick superstructure KelpStone
  shell_accent: 0xb8844f,  // Corner accent bricks
  pillar: 0xc8b69b,        // Internal structural SeaBrick pillars
  staple: 0xc29867,        // Neutral Staple 530 masonry lock
  bridge_10J: 0xc08b52,    // Double-height 10J vertical course bridge
  stair_white: 0xeef3f4,   // Spiral staircase white petal bricks
  stair_teal: 0x49a697,    // Spiral staircase teal petal bricks
  stair_rim: 0x2c6f75,     // Deep sea-teal beveled rim bar
};

const PHASE_COLORS = {
  A: 0x2876b5,        // SeaBrick Ocean Blue (V5 Zipper Phase A / L0 Even)
  B: 0xe3b14f,        // SeaBrick Warm Gold (V5 Zipper Phase B / L0 Odd)
  C: 0x52b09f,        // SeaBrick Seafoam Teal (Legacy L2)
  STAIR_A: 0xeaf1f3,  // Spiral White
  STAIR_B: 0x3b968a,  // Spiral Teal
};

// Ultra-legible V5 Single-Lattice tiling palette (double_10J & wedge_insert_2 pop unmistakably!)
export const V2_TYPE_COLORS = {
  hex_10: '#ded6c6',            // Warm sandstone cream (single-height hex starter/cap)
  double_10J: '#e5b857',        // Rich warm golden-ochre (2-course vertical zipper bridge!)
  keel_ballast: '#727b82',      // Cast marine concrete ballast
  edge_504A: '#2a7f6f',         // Deep marine teal (150-deg corner / B-wall)
  edge_504B: '#3b9582',         // Coastal teal (ShortBack)
  edge_504C: '#4fa690',         // Seafoam green (LongBack)
  edge_504D: '#58b896',         // Bright sea green (Half-Socket)
  edge_504E: '#6ac294',         // Mint sea green (Half-Head)
  edge_504F: '#226e62',         // Deep jade (Row-3 SHS)
  edge_504G: '#348a78',         // Jade teal (Row-3 HSH)
  staple_530: '#d95b2b',        // Terracotta coral-orange (Neutral Staple 530)
  edge_500A: '#569c88',         // Sage-teal (FIG 19A 5-lock flat wall)
  edge_500B: '#4a8f7b',         // Deep sage-teal (FIG 19A 5-lock flat wall)
  edge_500C: '#5a90ad',         // Coastal blue (FIG 19A 3-lock half flat & Y-crotch)
  edge_500D: '#4c809e',         // Slate coastal blue (FIG 19A 3-lock half flat & Y-crotch)
  edge_500E: '#9b6ec2',         // Violet-plum (FIG 19A 1/3 corner)
  edge_500G: '#8c60b5',         // Deep violet-plum (FIG 19A 120-deg corner)
  edge_500J: '#4a76c9',         // Cobalt blue (4-lock concave corner / T-junction / moonpool!)
  edge_2lock_bump: '#e58d4e',   // Warm amber-coral (rounded marine prow bumpers)
  wedge_insert_1: '#c66f3e',    // Deep copper-terracotta cladding wedge
  wedge_insert_2: '#d97c46',    // Warm copper-terracotta (flat B-wall & flat cavity liner!)
  float_dodec_corner: '#3f6a8a',
  float_edge_primary: '#4f7d9e',
  float_edge_chamfer: '#5e90b3',
  float_batter_506: '#3e6b89',  // Deep marine slate-blue wave-deflector skirt
  stair_hex: '#eef3f4',
  stair_half: '#49a697',
  stair_third: '#6fc2b3',
  stair_wedge: '#b6e0d6',
  stair_rim: '#245e66',
  yoke_tribone: '#ffd56e',
  yoke_ring: '#d9e4ee',
  tension_cable: '#e5a93b',
};

const ZONE_FALLBACK_COLORS = {
  ballast: 0x677078,
  e_bottom: 0x385770,
  d_cells: 0x2d8680,
  c_floor: 0x5c7d94,
  b_buoyancy: 0x3c9d7e,
  a_deck: 0xd9a854,
  superstructure: 0xc9824a,
  spiral_stair: 0x7ad0c2,
};

function buildTypeColorMap() {
  const map = new Map();
  for (const [id, hex] of Object.entries(V2_TYPE_COLORS)) {
    map.set(id, new THREE.Color(hex));
  }
  for (const item of PALETTE_CATALOG || []) {
    if (!map.has(item.id)) {
      map.set(item.id, new THREE.Color(item.defaultColor || 0xdcd5c5));
    }
  }
  return map;
}

function hashUnit(seed) {
  let x = (seed * 2654435761) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 2246822507) >>> 0;
  x ^= x >>> 13;
  return (x & 0xffff) / 65535;
}

function buildBallastPadMesh(spec) {
  if (!spec || !Array.isArray(spec.points) || spec.points.length < 3) return null;
  const pts2d = spec.points.map(([x, z]) => new THREE.Vector2(x, -z));
  if (THREE.ShapeUtils.isClockWise(pts2d)) {
    pts2d.reverse();
  }
  const shape = new THREE.Shape(pts2d);
  if (Array.isArray(spec.holes)) {
    for (const holePts of spec.holes) {
      if (!Array.isArray(holePts) || holePts.length < 3) continue;
      const h2d = holePts.map(([x, z]) => new THREE.Vector2(x, -z));
      if (!THREE.ShapeUtils.isClockWise(h2d)) h2d.reverse();
      shape.holes.push(new THREE.Path(h2d));
    }
  }
  const height = Math.max(0.05, spec.height ?? 0.34);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, spec.yBottom ?? 0, 0);
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: spec.color ?? 0x6d757c,
    roughness: 0.88,
    metalness: 0.03,
    transparent: false,
    opacity: 1.0,
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'BallastPad_Concrete';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createInstancedEdgeLines(sourceGeom, instanceMatrixArray, count) {
  // 80-deg threshold preserves crisp 90-deg top/bottom brick outlines & wall seams without dense vertical hatching
  const edgesRaw = new THREE.EdgesGeometry(sourceGeom, 80);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.setAttribute('position', edgesRaw.getAttribute('position'));
  instGeo.instanceCount = count;

  const interleaved = new THREE.InstancedInterleavedBuffer(instanceMatrixArray, 16, 1);
  instGeo.setAttribute('aMat0', new THREE.InterleavedBufferAttribute(interleaved, 4, 0));
  instGeo.setAttribute('aMat1', new THREE.InterleavedBufferAttribute(interleaved, 4, 4));
  instGeo.setAttribute('aMat2', new THREE.InterleavedBufferAttribute(interleaved, 4, 8));
  instGeo.setAttribute('aMat3', new THREE.InterleavedBufferAttribute(interleaved, 4, 12));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xb4dcf0) },
      uOpacity: { value: 0.24 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aMat0;
      attribute vec4 aMat1;
      attribute vec4 aMat2;
      attribute vec4 aMat3;
      varying float vHidden;
      void main() {
        float sx = length(aMat0.xyz);
        if (sx < 0.001) {
          vHidden = 1.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vHidden = 0.0;
        mat4 instMat = mat4(aMat0, aMat1, aMat2, aMat3);
        vec4 wp = modelMatrix * instMat * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vHidden;
      void main() {
        if (vHidden > 0.5 || uOpacity <= 0.005) discard;
        gl_FragColor = vec4(uColor, uOpacity);
      }
    `,
  });

  const lines = new THREE.LineSegments(instGeo, mat);
  lines.frustumCulled = false;
  lines.renderOrder = 5;
  lines.visible = false;
  return { lines, interleaved, edgesRaw };
}

export function createBrickRenderer(scene, bunkhouseData) {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'SeaBrickStructure';
  scene.add(rootGroup);

  const bricksGroup = new THREE.Group();
  bricksGroup.name = 'SeaBricks';
  rootGroup.add(bricksGroup);

  const tensionGroup = new THREE.Group();
  tensionGroup.name = 'TensionSystem';
  rootGroup.add(tensionGroup);

  const bricks = bunkhouseData.bricks || [];
  const tensionSystem = bunkhouseData.tensionSystem || { cables: [], yokes: [] };
  const meta = bunkhouseData.meta || {};
  const constants = meta.constants || {};
  const brickScale = constants.BRICK_SCALE ?? 1.0;
  const stairScale = constants.STAIR_SCALE ?? 1.0;
  const courseH = constants.COURSE_H ?? 0.3408;

  const zones = meta.zones || [];
  const zoneColorMap = new Map();
  for (const [zid, hex] of Object.entries(ZONE_FALLBACK_COLORS)) {
    zoneColorMap.set(zid, new THREE.Color(hex));
  }
  for (const z of zones) {
    if (z.color != null) zoneColorMap.set(z.id, new THREE.Color(z.color));
  }
  const typeColorMap = buildTypeColorMap();

  // Compute maxCourse and per-course max Y (supporting double_10J courseTop & spanCourses!)
  let totalMaxCourse = 0;
  const courseTopY = new Map();
  const zoneCourseBounds = new Map();
  for (let i = 0; i < bricks.length; i++) {
    const b = bricks[i];
    const c = b.course ?? 0;
    const cTop = b.courseTop ?? c;
    if (cTop > totalMaxCourse) totalMaxCourse = cTop;
    const topY = b.y + courseH * 0.55;
    if (!courseTopY.has(c) || topY > courseTopY.get(c)) {
      courseTopY.set(c, topY);
    }
    if (cTop > c) {
      const span = b.spanCourses ?? (cTop - c + 1);
      const topYUpper = b.y + (span - 0.45) * courseH;
      if (!courseTopY.has(cTop) || topYUpper > courseTopY.get(cTop)) {
        courseTopY.set(cTop, topYUpper);
      }
    }
    if (b.zone) {
      const zr = zoneCourseBounds.get(b.zone);
      if (!zr) {
        zoneCourseBounds.set(b.zone, { min: c, max: cTop });
      } else {
        if (c < zr.min) zr.min = c;
        if (cTop > zr.max) zr.max = cTop;
      }
    }
  }
  let runningTopY = (meta.ballastPad?.yBottom ?? 0) + (meta.ballastPad?.height ?? 0);
  for (let c = 0; c <= totalMaxCourse; c++) {
    if (courseTopY.has(c)) {
      runningTopY = Math.max(runningTopY, courseTopY.get(c));
    } else {
      runningTopY += courseH;
    }
    courseTopY.set(c, runningTopY);
  }

  // Layer 1 Concrete Ballast Pad(s) beneath hull (1 pad for single hulls, 2 separate pads for Catamaran!)
  const rawPads =
    Array.isArray(meta.ballastPads) && meta.ballastPads.length > 0
      ? meta.ballastPads
      : meta.ballastPad
      ? [meta.ballastPad]
      : [];
  const ballastPadMeshes = [];
  for (let i = 0; i < rawPads.length; i++) {
    const padMesh = buildBallastPadMesh(rawPads[i]);
    if (padMesh) {
      padMesh.name = `BallastPad_Concrete_${i}`;
      bricksGroup.add(padMesh);
      ballastPadMeshes.push(padMesh);
    }
  }

  // State
  let colorMode = 'architectural'; // 'architectural' | 'zone' | 'type' | 'course'
  let brickOpacity = 1.0;
  let wireframeMode = false;
  let maxCourse = totalMaxCourse;
  let highlightedType = null;
  let tensionVisible = false;
  let lightingMode = 'golden';

  // Reusable math scratch (zero per-frame allocations)
  const _dummy = new THREE.Object3D();
  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const _colorTmp = new THREE.Color();
  const _dimColor = new THREE.Color(0x6d7f8c);
  const _highlightTint = new THREE.Color(0xffc95c);

  // Group bricks by palette type and keep lookup from global brick index -> (batch, localIdx)
  const groupsByType = new Map();
  const brickSlots = new Array(bricks.length);

  for (let i = 0; i < bricks.length; i++) {
    const b = bricks[i];
    if (!groupsByType.has(b.type)) {
      groupsByType.set(b.type, []);
    }
    const list = groupsByType.get(b.type);
    const localIdx = list.length;
    list.push({ brick: b, globalIndex: i });
    brickSlots[i] = { typeId: b.type, localIdx, batch: null };
  }

  // Per-type InstancedMeshes using high-FPS 'fast' LOD (edges built LAZILY only in Wireframe/Highlight!)
  const brickBatches = new Map();

  function ensureBatchEdges(batch) {
    if (batch.lines) return batch.lines;
    const geom = batch.mesh.geometry;
    const { lines, interleaved, edgesRaw } = createInstancedEdgeLines(
      geom,
      batch.mesh.instanceMatrix.array,
      batch.entries.length
    );
    batch.lines = lines;
    batch.edgeInterleaved = interleaved;
    batch.edgesRaw = edgesRaw;
    bricksGroup.add(lines);
    return lines;
  }

  function buildBrickBatch(typeId, entries) {
    const geom = getBrickGeometry(typeId, 'fast');
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
      transparent: false,
      opacity: 1.0,
      depthWrite: true,
    });

    const mesh = new THREE.InstancedMesh(geom, mat, entries.length);
    mesh.name = `Bricks_${typeId}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.brickType = typeId;
    bricksGroup.add(mesh);

    const batch = {
      typeId,
      entries,
      mesh,
      material: mat,
      lines: null,
      edgeInterleaved: null,
      edgesRaw: null,
    };
    brickBatches.set(typeId, batch);
    for (let i = 0; i < entries.length; i++) {
      brickSlots[entries[i].globalIndex].batch = batch;
    }
    return batch;
  }

  for (const [typeId, entries] of groupsByType.entries()) {
    buildBrickBatch(typeId, entries);
  }

  // Build Tension Cables InstancedMesh (Tier A gold #f5c84c vs Tier B copper-amber #ea8c38)
  const TIER_A_COLOR = new THREE.Color(0xf5c84c);
  const TIER_B_COLOR = new THREE.Color(0xea8c38);
  const cables = tensionSystem.cables || [];
  let cableMesh = null;
  let tierACables = 0;
  let tierBCables = 0;
  let lastVisibleCables = 0;
  let lastVisibleYokes = 0;
  if (cables.length > 0) {
    const cableGeom = getBrickGeometry('tension_cable', 'fast');
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.82,
      emissive: new THREE.Color(0x6e4106),
      emissiveIntensity: 0.95,
    });
    cableMesh = new THREE.InstancedMesh(cableGeom, cableMat, cables.length);
    cableMesh.name = 'TensionCables';
    cableMesh.castShadow = true;
    cableMesh.receiveShadow = true;
    cableMesh.frustumCulled = false;
    cableMesh.renderOrder = 6;
    for (let i = 0; i < cables.length; i++) {
      const isB = cables[i].segmentTier === 'B';
      if (isB) tierBCables++;
      else tierACables++;
      cableMesh.setColorAt(i, isB ? TIER_B_COLOR : TIER_A_COLOR);
    }
    if (cableMesh.instanceColor) cableMesh.instanceColor.needsUpdate = true;
    tensionGroup.add(cableMesh);
  }

  // Build Tension Yokes InstancedMeshes (by yoke type, colored by Tier A gold / Tier B copper!)
  const yokes = tensionSystem.yokes || [];
  const yokeGroups = new Map();
  for (let i = 0; i < yokes.length; i++) {
    const yk = yokes[i];
    const t = yk.type || 'yoke_tribone';
    if (!yokeGroups.has(t)) yokeGroups.set(t, []);
    yokeGroups.get(t).push({ yoke: yk, index: i });
  }

  const yokeBatches = new Map();
  for (const [yokeType, entries] of yokeGroups.entries()) {
    const geom = getBrickGeometry(yokeType, 'fast');
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.84,
      emissive: new THREE.Color(0x613c08),
      emissiveIntensity: 0.92,
    });
    const mesh = new THREE.InstancedMesh(geom, mat, entries.length);
    mesh.name = `TensionYokes_${yokeType}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    for (let i = 0; i < entries.length; i++) {
      const isB = entries[i].yoke.segmentTier === 'B';
      mesh.setColorAt(i, isB ? TIER_B_COLOR : TIER_A_COLOR);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    tensionGroup.add(mesh);
    yokeBatches.set(yokeType, { typeId: yokeType, entries, mesh, material: mat });
  }

  tensionGroup.visible = tensionVisible;

  // V5 Exact 3-Face Gel Waterproof Barrier Overlay (electric-blue inter-brick path + crimson cavity barrier node)
  const seepageGroup = new THREE.Group();
  seepageGroup.name = 'SeepagePaths_3FaceGel';
  rootGroup.add(seepageGroup);

  const rawSeepagePaths = Array.isArray(meta.seepagePaths) ? meta.seepagePaths : [];
  const seepageDisposables = [];
  const seepageEntries = [];

  const seepTubeMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: new THREE.Color(0x00b4ff),
    emissiveIntensity: 1.55,
    roughness: 0.18,
    metalness: 0.12,
  });
  const seepHaloMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.46,
    depthTest: false,
    depthWrite: false,
  });
  const seepCurtainMat = new THREE.MeshBasicMaterial({
    color: 0x00c8ff,
    transparent: true,
    opacity: 0.30,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const seepOuterNodeMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: new THREE.Color(0x0284c7),
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  const seepMidNodeMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: new THREE.Color(0x00b8ff),
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  const seepBarrierNodeMat = new THREE.MeshStandardMaterial({
    color: 0xff4560,
    emissive: new THREE.Color(0xff1e42),
    emissiveIntensity: 1.65,
    roughness: 0.2,
  });
  seepageDisposables.push(
    seepTubeMat,
    seepHaloMat,
    seepCurtainMat,
    seepOuterNodeMat,
    seepMidNodeMat,
    seepBarrierNodeMat
  );

  const nodeGeoSmall = new THREE.SphereGeometry(0.048, 12, 10);
  const nodeGeoEnd = new THREE.SphereGeometry(0.068, 14, 12);
  seepageDisposables.push(nodeGeoSmall, nodeGeoEnd);

  for (let idx = 0; idx < rawSeepagePaths.length; idx++) {
    const sp = rawSeepagePaths[idx];
    const pts = Array.isArray(sp.pointsXZ) ? sp.pointsXZ : [];
    if (pts.length < 2) continue;

    const grp = new THREE.Group();
    grp.name = `SeepPath_${sp.id || idx}`;
    const curtainH = courseH * 0.92;

    for (let s = 0; s < pts.length - 1; s++) {
      const [x0, z0] = pts[s];
      const [x1, z1] = pts[s + 1];
      const p0 = new THREE.Vector3(x0, 0, z0);
      const p1 = new THREE.Vector3(x1, 0, z1);
      const lineCurve = new THREE.LineCurve3(p0, p1);

      const tubeGeo = new THREE.TubeGeometry(lineCurve, 2, 0.036, 10, false);
      const tubeMesh = new THREE.Mesh(tubeGeo, seepTubeMat);
      tubeMesh.renderOrder = 7;
      grp.add(tubeMesh);
      seepageDisposables.push(tubeGeo);

      const haloGeo = new THREE.TubeGeometry(lineCurve, 2, 0.022, 8, false);
      const haloMesh = new THREE.Mesh(haloGeo, seepHaloMat);
      haloMesh.renderOrder = 8;
      grp.add(haloMesh);
      seepageDisposables.push(haloGeo);

      // Translucent vertical gel seam curtain descending down the brick face
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen > 0.01) {
        const planeGeo = new THREE.PlaneGeometry(segLen, curtainH);
        const planeMesh = new THREE.Mesh(planeGeo, seepCurtainMat);
        planeMesh.position.set((x0 + x1) * 0.5, -curtainH * 0.5 - 0.02, (z0 + z1) * 0.5);
        planeMesh.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
        planeMesh.renderOrder = 6;
        grp.add(planeMesh);
        seepageDisposables.push(planeGeo);
      }
    }

    for (let k = 0; k < pts.length; k++) {
      const [xk, zk] = pts[k];
      const isOuter = k === 0;
      const isInner = k === pts.length - 1;
      const sphere = new THREE.Mesh(
        isOuter || isInner ? nodeGeoEnd : nodeGeoSmall,
        isOuter ? seepOuterNodeMat : isInner ? seepBarrierNodeMat : seepMidNodeMat
      );
      sphere.position.set(xk, 0, zk);
      sphere.renderOrder = 8;
      grp.add(sphere);
    }

    const zb = sp.zone ? zoneCourseBounds.get(sp.zone) : null;
    const minC = zb ? zb.min : (sp.course ?? 0);
    const maxC = zb ? Math.max(zb.max, sp.course ?? zb.max) : (sp.course ?? 0);
    const nominalC = sp.course ?? maxC;
    grp.visible = false;
    seepageGroup.add(grp);
    seepageEntries.push({ spec: sp, group: grp, minC, maxC, nominalC });
  }

  let seepageMode = 'auto'; // 'auto' | true | false
  let assemblyCompleteForSeepage = true;

  function refreshSeepageOverlay() {
    let activeCount = 0;
    const isSliced = maxCourse < totalMaxCourse;
    for (const entry of seepageEntries) {
      let show = false;
      let targetCourse = entry.nominalC;
      if (seepageMode === false || !assemblyCompleteForSeepage) {
        show = false;
      } else if (seepageMode === true) {
        show = true;
        targetCourse = isSliced && maxCourse >= entry.minC && maxCourse <= entry.maxC ? maxCourse : Math.min(entry.nominalC, maxCourse);
      } else {
        // 'auto': show cleanly when slicing into this path's cellular zone!
        if (isSliced && maxCourse >= entry.minC && maxCourse <= entry.maxC) {
          show = true;
          targetCourse = maxCourse;
        }
      }
      entry.group.visible = show;
      if (show) {
        const cutY = courseTopY.get(targetCourse) ?? ((meta.ballastPad?.height ?? 0.2) + (targetCourse + 1) * courseH);
        entry.group.position.y = cutY + 0.055;
        activeCount++;
      }
    }
    seepageGroup.visible = activeCount > 0;
    return activeCount;
  }

  function getSeepageState() {
    const activeLabels = [];
    for (const entry of seepageEntries) {
      if (entry.group.visible) activeLabels.push(entry.spec.label || entry.spec.id);
    }
    return {
      mode: seepageMode,
      activeCount: activeLabels.length,
      totalCount: seepageEntries.length,
      activeLabels,
    };
  }

  function resolveBrickScale(brick) {
    if (typeof brick.scale === 'number') return brick.scale;
    if (brick.type && brick.type.startsWith('stair_')) return stairScale;
    return brickScale;
  }

  function writeBrickMatrix(mesh, localIdx, brick, dropOffset = 0, scaleFactor = 1.0) {
    _dummy.position.set(brick.x, brick.y + dropOffset, brick.z);
    // Euler YXZ: local flip R_x(PI) first, then world R_y(rotY) CCW — exact match to v2-tiling-spec §3.1
    _dummy.rotation.order = 'YXZ';
    _dummy.rotation.set(brick.flip ? Math.PI : 0, brick.rotY || 0, 0);
    const baseScale = resolveBrickScale(brick);
    const sXZ = baseScale * scaleFactor;
    const sY = baseScale * (brick.scaleY ?? 1.0) * scaleFactor;
    _dummy.scale.set(sXZ, sY, sXZ);
    _dummy.updateMatrix();
    mesh.setMatrixAt(localIdx, _dummy.matrix);
  }

  function computeBrickColor(brick, globalIndex, outColor) {
    if (colorMode === 'architectural') {
      let hex = ARCHITECTURAL_ROLE_COLORS[brick.colorRole];
      if (hex == null) {
        if (brick.zone === 'e_bottom') hex = ARCHITECTURAL_ROLE_COLORS.hull_e;
        else if (brick.zone === 'd_cells') hex = ARCHITECTURAL_ROLE_COLORS.hull_d;
        else if (brick.zone === 'c_floor') hex = ARCHITECTURAL_ROLE_COLORS.hull_c;
        else if (brick.zone === 'b_buoyancy') hex = ARCHITECTURAL_ROLE_COLORS.hull_b;
        else if (brick.zone === 'a_deck') hex = ARCHITECTURAL_ROLE_COLORS.deck;
        else if (brick.zone === 'superstructure') hex = ARCHITECTURAL_ROLE_COLORS.super;
        else hex = 0xd3a26b;
      }
      outColor.setHex(hex);
      // Subtle authentic masonry tone variation per brick (cohesive, zero blotches!)
      const jitter = (hashUnit(globalIndex + 17) - 0.5) * 0.042;
      outColor.offsetHSL(0, jitter * 0.22, jitter);
    } else if (colorMode === 'zone') {
      // Use upper/dominant zone (zoneTop) for double_10J zone-bridge bricks so lower zones never speckle upper cavities;
      // at an active slice ceiling (course === maxCourse), keep the brick's current slice zone uniform too!
      const effZone =
        maxCourse < totalMaxCourse && (brick.course ?? 0) === maxCourse
          ? brick.zone
          : (brick.zoneTop || brick.zone);
      const zc = zoneColorMap.get(effZone);
      if (zc) outColor.copy(zc);
      else outColor.setHex(0x52b09f);
      const jitter = (hashUnit(globalIndex + 31) - 0.5) * 0.032;
      outColor.offsetHSL(0, 0, jitter);
    } else if (colorMode === 'type') {
      const tc = typeColorMap.get(brick.type);
      if (tc) outColor.copy(tc);
      else outColor.setHex(0xdcd5c5);
    } else if (colorMode === 'course') {
      const hex = PHASE_COLORS[brick.phase] ?? PHASE_COLORS.A;
      outColor.setHex(hex);
      const elevBoost = ((brick.course || 0) / Math.max(1, totalMaxCourse)) * 0.07 - 0.03;
      outColor.offsetHSL(0, 0, elevBoost);
    }

    if (highlightedType) {
      if (brick.type === highlightedType) {
        outColor.lerp(_highlightTint, 0.34);
      } else {
        outColor.lerp(_dimColor, 0.72);
      }
    }
    return outColor;
  }

  function refreshColors() {
    for (const batch of brickBatches.values()) {
      for (let i = 0; i < batch.entries.length; i++) {
        const { brick, globalIndex } = batch.entries[i];
        computeBrickColor(brick, globalIndex, _colorTmp);
        batch.mesh.setColorAt(i, _colorTmp);
      }
      if (batch.mesh.instanceColor) {
        batch.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function refreshMaterialAppearance() {
    const isHighlighting = !!highlightedType;
    const edgeColorHex = lightingMode === 'studio' ? 0x1b4e70 : 0x9ad4eb;

    for (const batch of brickBatches.values()) {
      const isTarget = isHighlighting && batch.typeId === highlightedType;
      const mat = batch.material;

      let effectiveOpacity = brickOpacity;
      if (wireframeMode) {
        effectiveOpacity = isTarget ? 0.68 : 0.012;
      } else if (isHighlighting) {
        effectiveOpacity = isTarget ? 1.0 : Math.min(Math.max(brickOpacity * 0.2, 0.17), 0.21);
      }

      const transparent = effectiveOpacity < 0.99;
      mat.transparent = transparent;
      mat.opacity = effectiveOpacity;
      mat.depthWrite = wireframeMode ? isTarget : (!transparent || effectiveOpacity > 0.84);
      mat.roughness = transparent ? 0.25 : 0.72;
      mat.metalness = transparent ? 0.08 : 0.04;

      if (isTarget) {
        mat.emissive.setHex(0xc47d16);
        mat.emissiveIntensity = 0.72;
      } else if (transparent && !wireframeMode) {
        // Pure clean luminous architectural glass — zero edge-line clutter on 19K bricks!
        mat.emissive.setHex(lightingMode === 'studio' ? 0x3b5f73 : 0x243c48);
        mat.emissiveIntensity = isHighlighting ? 0.13 : 0.10;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0.0;
      }
      mat.needsUpdate = true;

      batch.mesh.castShadow = !transparent && !wireframeMode;
      batch.mesh.receiveShadow = !wireframeMode;
      // Water renders at renderOrder 0; keep transparent bricks (3), highlighted bricks (4), edges (5), tension (6)
      batch.mesh.renderOrder = transparent ? (isTarget ? 4 : 3) : 0;

      // High-FPS 19K optimization: ONLY allocate/draw edge lines in explicit Wireframe mode or for the highlighted type!
      const needLines = wireframeMode || isTarget;
      if (needLines) {
        const lines = ensureBatchEdges(batch);
        // Ultra-delicate 0.025 edge alpha across 18.8K dense bricks keeps Wireframe a crystal-clear CAD blueprint!
        const edgeAlpha = isTarget ? 0.82 : (lightingMode === 'studio' ? 0.045 : 0.026);
        lines.visible = true;
        lines.renderOrder = isTarget ? 5 : 4;
        lines.material.uniforms.uOpacity.value = edgeAlpha;
        lines.material.uniforms.uColor.value.setHex(isTarget ? 0xffe484 : edgeColorHex);
        batch.edgeInterleaved.needsUpdate = true;
      } else if (batch.lines) {
        batch.lines.visible = false;
      }
    }

    // Sync Layer 1 Concrete Ballast Pad(s) with opacity / highlight / wireframe
    for (const padMesh of ballastPadMeshes) {
      const pMat = padMesh.material;
      let padOpacity = brickOpacity;
      if (wireframeMode) padOpacity = 0.08;
      else if (isHighlighting) padOpacity = 0.18;
      const padTrans = padOpacity < 0.99;
      pMat.transparent = padTrans;
      pMat.opacity = padOpacity;
      pMat.depthWrite = !padTrans || padOpacity > 0.84;
      pMat.needsUpdate = true;
      padMesh.castShadow = !padTrans;
      padMesh.renderOrder = padTrans ? 3 : 0;
    }

    const cableHighlighted = highlightedType === 'tension_cable';
    if (cableMesh) {
      cableMesh.material.emissiveIntensity = cableHighlighted ? 1.65 : 1.05;
    }
    for (const yb of yokeBatches.values()) {
      const yHit = highlightedType === yb.typeId;
      yb.material.emissiveIntensity = yHit ? 1.55 : 0.88;
    }
  }

  // Sliding-window state for 60 FPS incremental Play animation over 19,000+ bricks
  const brickVisualState = new Uint8Array(bricks.length); // 0=hidden, 1=animating, 2=settled
  let firstUnsettledSeq = 0;

  function updateTensionAndBallast(evalFn) {
    // Concrete Ballast Pad(s) appear first right before Zone E Course 0
    if (ballastPadMeshes.length > 0) {
      const bSt = evalFn && evalFn.evalBallast ? evalFn.evalBallast() : { visible: true, dropY: 0 };
      for (const padMesh of ballastPadMeshes) {
        padMesh.visible = bSt.visible;
        padMesh.position.y = bSt.dropY || 0;
      }
    }
    assemblyCompleteForSeepage = !evalFn || (evalFn.isAssemblyComplete ? evalFn.isAssemblyComplete() : (evalFn.evalCable ? evalFn.evalCable({ courseReady: totalMaxCourse }).progress >= 0.95 : true));
    refreshSeepageOverlay();

    const sliceTopY = maxCourse >= totalMaxCourse ? 999 : (courseTopY.get(maxCourse) ?? 999) + 0.05;
    let visCables = 0;
    let visYokes = 0;

    if (cableMesh) {
      const baseRadius = 0.018;
      for (let i = 0; i < cables.length; i++) {
        const c = cables[i];
        const st = evalFn ? evalFn.evalCable(c) : { visible: true, progress: 1, dropY: 0 };
        if (!st.visible || (c.courseStart ?? 0) > maxCourse) {
          cableMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        const segCompletedInSlice = (c.courseEnd ?? 0) <= maxCourse;
        const curTop = segCompletedInSlice ? c.yTop + 0.025 : Math.min(c.yTop, sliceTopY);
        if (curTop <= c.yBottom + 0.04) {
          cableMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        const fullLen = curTop - c.yBottom;
        const curLen = Math.max(0.01, fullLen * (st.progress ?? 1));
        const dropOffset = st.dropY || 0;
        const curBottom = curTop - curLen + dropOffset;
        const visRadius = Math.max(0.024, c.radius || 0.022);
        const rScale = visRadius / baseRadius;

        _dummy.position.set(c.x, curBottom, c.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(rScale, curLen, rScale);
        _dummy.updateMatrix();
        cableMesh.setMatrixAt(i, _dummy.matrix);
        visCables++;
      }
      cableMesh.instanceMatrix.needsUpdate = true;
    }

    for (const yb of yokeBatches.values()) {
      for (let i = 0; i < yb.entries.length; i++) {
        const { yoke } = yb.entries[i];
        const st = evalFn ? evalFn.evalYoke(yoke) : { visible: true, dropY: 0, scale: 1 };
        const courseGate = yoke.isTopCap ? (yoke.courseEnd ?? yoke.courseReady ?? 0) : (yoke.courseStart ?? 0);
        if (!st.visible || courseGate > maxCourse || (!yoke.isTopCap && yoke.y > sliceTopY + 0.14)) {
          yb.mesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        // Proud +0.025 m cap detail on top clamping yokes so they're unmistakable on top & sliced decks!
        const capProud = yoke.isTopCap ? 0.025 : 0.0;
        const yScale = (yoke.scale ?? brickScale) * 1.06 * st.scale;
        _dummy.position.set(yoke.x, yoke.y + capProud + (st.dropY || 0), yoke.z);
        _dummy.rotation.order = 'YXZ';
        _dummy.rotation.set(yoke.flip ? Math.PI : 0, yoke.rotY || 0, 0);
        _dummy.scale.setScalar(yScale);
        _dummy.updateMatrix();
        yb.mesh.setMatrixAt(i, _dummy.matrix);
        visYokes++;
      }
      yb.mesh.instanceMatrix.needsUpdate = true;
    }
    lastVisibleCables = visCables;
    lastVisibleYokes = visYokes;
  }

  // Full sync (on load, scrub, elevation slice, or restart) OR ultra-fast incremental sliding window (during Play!)
  function applyAssemblyState(evalFn, updateHint = null) {
    const canIncremental =
      updateHint &&
      updateHint.incremental === true &&
      Array.isArray(updateHint.ordered) &&
      evalFn;

    if (canIncremental) {
      const ordered = updateHint.ordered;
      const n = ordered.length;
      const dirtyBatches = new Set();

      // Advance firstUnsettledSeq past bricks already settled (or skipped above maxCourse)
      while (firstUnsettledSeq < n && brickVisualState[ordered[firstUnsettledSeq].idx] === 2) {
        firstUnsettledSeq++;
      }

      for (let seq = firstUnsettledSeq; seq < n; seq++) {
        const item = ordered[seq];
        const brick = item.brick;
        const gIdx = item.idx;
        const slot = brickSlots[gIdx];
        if (!slot || !slot.batch) continue;

        if ((brick.course ?? 0) > maxCourse) {
          if (brickVisualState[gIdx] !== 0) {
            slot.batch.mesh.setMatrixAt(slot.localIdx, _zeroMat);
            brickVisualState[gIdx] = 0;
            dirtyBatches.add(slot.batch);
          }
          continue;
        }

        const st = evalFn.evalBrick(brick);
        if (!st.visible) {
          // Since assemblyOrder is monotonic in tStart, every brick after this is also not started yet!
          break;
        }

        if (st.settled) {
          if (brickVisualState[gIdx] !== 2) {
            writeBrickMatrix(slot.batch.mesh, slot.localIdx, brick, 0, 1.0);
            brickVisualState[gIdx] = 2;
            dirtyBatches.add(slot.batch);
          }
        } else {
          writeBrickMatrix(slot.batch.mesh, slot.localIdx, brick, st.dropY, st.scale);
          brickVisualState[gIdx] = 1;
          dirtyBatches.add(slot.batch);
        }
      }

      for (const batch of dirtyBatches) {
        batch.mesh.instanceMatrix.needsUpdate = true;
        if (batch.edgeInterleaved && batch.lines?.visible) {
          batch.edgeInterleaved.needsUpdate = true;
        }
      }

      updateTensionAndBallast(evalFn);
      return;
    }

    // Full sync pass
    firstUnsettledSeq = 0;
    for (const batch of brickBatches.values()) {
      for (let i = 0; i < batch.entries.length; i++) {
        const { brick, globalIndex } = batch.entries[i];
        if ((brick.course ?? 0) > maxCourse) {
          batch.mesh.setMatrixAt(i, _zeroMat);
          brickVisualState[globalIndex] = 0;
          continue;
        }
        const st = evalFn ? evalFn.evalBrick(brick) : { visible: true, dropY: 0, scale: 1, settled: true };
        if (!st.visible) {
          batch.mesh.setMatrixAt(i, _zeroMat);
          brickVisualState[globalIndex] = 0;
        } else {
          writeBrickMatrix(batch.mesh, i, brick, st.dropY, st.scale);
          brickVisualState[globalIndex] = st.settled ? 2 : 1;
        }
      }
      batch.mesh.instanceMatrix.needsUpdate = true;
      if (batch.edgeInterleaved && batch.lines?.visible) {
        batch.edgeInterleaved.needsUpdate = true;
      }
    }

    updateTensionAndBallast(evalFn);
  }

  // Hot-swap listener when user loads a refined GLB/STL in the Palette Drawer
  const unsubscribePalette = onPaletteChange((event) => {
    const changedId = event?.id;
    if (!changedId) return;
    const newFastGeom = getBrickGeometry(changedId, 'fast');
    if (!newFastGeom) return;

    const batch = brickBatches.get(changedId);
    if (batch) {
      batch.mesh.geometry = newFastGeom;
      if (batch.lines) {
        bricksGroup.remove(batch.lines);
        batch.lines.geometry.dispose();
        batch.lines.material.dispose();
        batch.edgesRaw.dispose();
        batch.lines = null;
        batch.edgeInterleaved = null;
        batch.edgesRaw = null;
      }
      refreshMaterialAppearance();
    }

    const yb = yokeBatches.get(changedId);
    if (yb) {
      yb.mesh.geometry = newFastGeom;
    }

    if (changedId === 'tension_cable' && cableMesh) {
      cableMesh.geometry = newFastGeom;
    }
  });

  // Raycast brick inspector
  function pickBrick(raycaster) {
    const meshes = [];
    for (const batch of brickBatches.values()) {
      if (batch.mesh.visible) meshes.push(batch.mesh);
    }
    const hits = raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      if (hit.instanceId == null) continue;
      const typeId = hit.object.userData.brickType;
      const batch = brickBatches.get(typeId);
      const entry = batch?.entries[hit.instanceId];
      if (!entry) continue;
      const metaInfo = getBrickMetadata(typeId);
      return {
        brick: entry.brick,
        metadata: metaInfo,
        point: hit.point,
        distance: hit.distance,
      };
    }
    return null;
  }

  // Initialize full static layout & colors
  refreshColors();
  refreshMaterialAppearance();
  applyAssemblyState(null);

  return {
    rootGroup,
    bricksGroup,
    tensionGroup,
    setColorMode(mode) {
      colorMode = mode;
      refreshColors();
    },
    getColorMode: () => colorMode,
    setBrickOpacity(val) {
      brickOpacity = THREE.MathUtils.clamp(val, 0, 1);
      refreshMaterialAppearance();
    },
    getBrickOpacity: () => brickOpacity,
    setWireframeMode(enabled) {
      wireframeMode = !!enabled;
      refreshMaterialAppearance();
    },
    getWireframeMode: () => wireframeMode,
    setMaxCourse(course) {
      maxCourse = course;
      if (colorMode === 'zone') refreshColors();
      refreshSeepageOverlay();
    },
    getMaxCourse: () => maxCourse,
    getTotalMaxCourse: () => totalMaxCourse,
    setSeepageMode(mode) {
      seepageMode = mode === true ? true : mode === false ? false : 'auto';
      return refreshSeepageOverlay();
    },
    getSeepageMode: () => seepageMode,
    getSeepageState,
    setHighlightedType(typeId) {
      highlightedType = typeId || null;
      refreshColors();
      refreshMaterialAppearance();
    },
    getHighlightedType: () => highlightedType,
    setTensionVisible(visible) {
      tensionVisible = !!visible;
      tensionGroup.visible = tensionVisible;
    },
    isTensionVisible: () => tensionVisible,
    getTensionState() {
      return {
        visible: tensionVisible,
        totalCables: cables.length,
        totalYokes: yokes.length,
        tierACables,
        tierBCables,
        visibleCables: tensionVisible ? lastVisibleCables : 0,
        visibleYokes: tensionVisible ? lastVisibleYokes : 0,
      };
    },
    setLightingMode(mode) {
      lightingMode = mode;
      refreshMaterialAppearance();
    },
    applyAssemblyState,
    pickBrick,
    dispose() {
      if (typeof unsubscribePalette === 'function') unsubscribePalette();
      for (const padMesh of ballastPadMeshes) {
        padMesh.geometry.dispose();
        padMesh.material.dispose();
      }
      for (const batch of brickBatches.values()) {
        batch.material.dispose();
        if (batch.lines) {
          batch.lines.geometry.dispose();
          batch.lines.material.dispose();
          batch.edgesRaw.dispose();
        }
      }
      if (cableMesh) cableMesh.material.dispose();
      for (const yb of yokeBatches.values()) {
        yb.material.dispose();
      }
      for (const d of seepageDisposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}
