/**
 * SeaBrick Floating Bunkhouse 3D — 33-Brick Dual-LOD Procedural Palette Registry & Hot-Swap Loader
 *
 * Coordinate & Scale Convention:
 * - Three.js right-handed (Y UP, meters).
 * - 2D profiles in profiles.json are (px, py) meters, CCW exterior winding, centered at canonical (0, 0).
 * - Mapping into Three.js 3D: x = px, y = UP, z = -py.
 * - Azimuths: 0 deg = +X (East), 90 deg = -Z (North), 180 deg = -X (West), 270 deg = +Z (South).
 *   Positive Three.js rotation.y (+theta rad CCW from +Y) adds directly to azimuth: az_world = az_local + rotY_deg.
 * - Dual LOD via getBrickGeometry(id, lod = 'high'):
 *   - 'high': full contour resolution + top/bottom hexagonal stacking pad relief (Palette Showcase).
 *   - 'fast': sharpness-weighted simplified H/S dovetail contours (~130 avg tris, zero coplanar seams,
 *             1.5 mm inter-course reveal) engineered for 18,000–20,000+ instanced MILP-interlocked bricks at 60 FPS.
 * - Vertical local origin (y = 0):
 *   - Standard 1-course brick: wall faces [-COURSE_H/2, +COURSE_H/2], high-LOD pads [-BRICK_T/2, +BRICK_T/2].
 *   - double_10J: spans 2 courses, high [-BRICK_T/2, +COURSE_H + BRICK_T/2], fast [-COURSE_H/2, +1.5*COURSE_H].
 *   - staple_530: vertical prism [-0.245, +0.245] m (490 mm tall, clears adjacent pads).
 *   - stair_* pieces: [-STAIR_H/2, +STAIR_H/2] with raised circular pin bosses on top.
 *   - tension_cable: unit height y in [0, 1], radius 0.018 m (for clean instanced vertical scaling).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import profilesData from './profiles.json' with { type: 'json' };

// Exact structural CAD / patent scale constants (meters)
export const BRICK_CONSTANTS = Object.freeze({
  PITCH: 0.70545,
  APOTHEM: 0.352725,
  HEX_SIDE: 0.40729,
  COURSE_H: 0.50087,
  BRICK_T: 0.55098,
  STAIR_H: 0.1875,
  CHANNEL_R: 0.04469,
  // Scaled small-staircase pin lattice (~2.10 m outer stairwell diameter)
  STAIR_PITCH: 0.54,
  STAIR_BODY_F: 0.5292,
  STAIR_SIDE: 0.30553,
  STAIR_PIN_D: 0.15588,
});

export const COORDINATE_SPEC = Object.freeze({ ...profilesData.coordinateMapping });

const PROFILES = profilesData.profiles;
const PAD_H = (BRICK_CONSTANTS.BRICK_T - BRICK_CONSTANTS.COURSE_H) * 0.5; // 0.025055 m
const FAST_COURSE_REVEAL = 0.0015; // 1.5 mm inset per face -> crisp 3 mm CAD-scale course line, zero inter-course z-fighting

// ---------------------------------------------------------------------------
// Fast-LOD Contour Simplification (Sharpness-Weighted Visvalingam-Whyatt)
// ---------------------------------------------------------------------------

function segsIntersect2D(a, b, c, d) {
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const c1 = cross(a, b, c), c2 = cross(a, b, d);
  const c3 = cross(c, d, a), c4 = cross(c, d, b);
  return (
    ((c1 > 1e-9 && c2 < -1e-9) || (c1 < -1e-9 && c2 > 1e-9)) &&
    ((c3 > 1e-9 && c4 < -1e-9) || (c3 < -1e-9 && c4 > 1e-9))
  );
}

function hasSelfIntersection2D(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segsIntersect2D(a, b, pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

/**
 * Simplify a closed 2D contour for 'fast' LOD while preserving 100% of flat architectural
 * faces and sharp T-head / twin-jaw socket corners symmetrically with zero self-intersections.
 */
function simplifyContourFast(contour, targetMaxPts, maxScore = 0.005) {
  if (!contour || contour.length <= Math.max(8, targetMaxPts)) {
    return contour ? contour.map((p) => [...p]) : [];
  }
  const n0 = contour.length;
  const locked = new Set();
  // Lock endpoints of long flat architectural faces (> 0.14 m) AND outer bounding-box extrema
  // so flat walls and canonical XZ extents match 'high' LOD to 0.0 mm!
  let iMinX = 0, iMaxX = 0, iMinY = 0, iMaxY = 0;
  for (let i = 0; i < n0; i++) {
    const a = contour[i], b = contour[(i + 1) % n0];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.14) {
      locked.add(i);
      locked.add((i + 1) % n0);
    }
    if (a[0] < contour[iMinX][0]) iMinX = i;
    if (a[0] > contour[iMaxX][0]) iMaxX = i;
    if (a[1] < contour[iMinY][1]) iMinY = i;
    if (a[1] > contour[iMaxY][1]) iMaxY = i;
  }
  locked.add(iMinX);
  locked.add(iMaxX);
  locked.add(iMinY);
  locked.add(iMaxY);

  let active = contour.map((pt, idx) => ({ pt: [pt[0], pt[1]], locked: locked.has(idx) }));

  while (active.length > targetMaxPts) {
    let bestIdx = -1;
    let bestScore = Infinity;
    const m = active.length;

    for (let i = 0; i < m; i++) {
      if (active[i].locked) continue;
      const prev = active[(i - 1 + m) % m].pt;
      const cur = active[i].pt;
      const next = active[(i + 1) % m].pt;
      const v1x = cur[0] - prev[0], v1y = cur[1] - prev[1];
      const v2x = next[0] - cur[0], v2y = next[1] - cur[1];
      const l1 = Math.hypot(v1x, v1y) || 1e-9;
      const l2 = Math.hypot(v2x, v2y) || 1e-9;
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
      const triArea = Math.abs(v1x * (next[1] - prev[1]) - (next[0] - prev[0]) * v1y) * 0.5;
      // Weight sharp corners up to 13x so smooth arcs collapse first while dovetail corners stay crisp
      const score = triArea * (1.0 + 6.0 * (1.0 - dot));
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx === -1 || bestScore > maxScore) break;

    const cand = active.slice(0, bestIdx).concat(active.slice(bestIdx + 1));
    if (hasSelfIntersection2D(cand.map((x) => x.pt))) {
      active[bestIdx].locked = true;
      continue;
    }
    active = cand;
  }

  return active.map((x) => x.pt);
}

// Tuned fast-LOD vertex targets [targetMaxPts, maxScore] — verified <= 0.66% pairwise H/S overlap on MILP layouts
const FAST_CONTOUR_CFG = {
  hex_10: [52, 0.0072],
  edge_500A: [46, 0.0068],
  edge_500B: [46, 0.0068],
  edge_500C: [32, 0.006],
  edge_500D: [32, 0.006],
  edge_500E: [24, 0.006],
  edge_500G: [42, 0.0065],
  edge_500J: [42, 0.0078],
  edge_2lock_bump: [30, 0.0035],
  wedge_insert_1: [44, 0.00058],
  wedge_insert_2: [44, 0.00058],
  edge_504A: [33, 0.003],
  edge_504B: [33, 0.003],
  edge_504C: [34, 0.003],
  edge_504D: [19, 0.0035],
  edge_504E: [20, 0.0035],
  edge_504F: [42, 0.0035],
  edge_504G: [44, 0.0035],
  staple_530: [48, 0.004],
  float_edge_primary: [46, 0.0065],
  float_edge_chamfer: [40, 0.006],
  float_dodec_corner: [42, 0.0065],
  float_batter_506: [33, 0.003],
  yoke_tribone: [32, 0.0025],
};

function getFastContour(profileId) {
  const prof = PROFILES[profileId];
  const cfg = FAST_CONTOUR_CFG[profileId];
  return cfg ? simplifyContourFast(prof.contour, cfg[0], cfg[1]) : prof.contour;
}

function getFastHoles(profileId) {
  const prof = PROFILES[profileId];
  if (!prof.holes || prof.holes.length === 0) return null;
  return prof.holes.map((h) => simplifyContourFast(h, 10, 0.002));
}

// ---------------------------------------------------------------------------
// Low-Level Clean Geometry Builders (Crease-Normal Extrusion & Merging)
// ---------------------------------------------------------------------------

function pointInPolygon2D(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function minDistToRing2D(px, py, ring) {
  let minD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    let t = l2 > 1e-14 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Merge multiple non-indexed or indexed BufferGeometries into a single clean non-indexed
 * BufferGeometry with uniform (position, normal, uv) Float32 attributes.
 */
function mergeParts(geoms) {
  const normalized = [];
  let totalVerts = 0;

  for (const raw of geoms) {
    if (!raw) continue;
    const g = raw.index ? raw.toNonIndexed() : raw;
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) continue;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const norm = g.getAttribute('normal');
    let uv = g.getAttribute('uv');
    if (!uv) {
      const uvArr = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvArr[i * 2] = pos.getX(i);
        uvArr[i * 2 + 1] = pos.getZ(i);
      }
      uv = new THREE.BufferAttribute(uvArr, 2);
    }
    normalized.push({ pos, norm, uv, count: pos.count, ownsClone: g !== raw, g });
    totalVerts += pos.count;
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const part of normalized) {
    for (let i = 0; i < part.count; i++) {
      const i3 = (vOffset + i) * 3;
      const i2 = (vOffset + i) * 2;
      outPos[i3] = part.pos.getX(i);
      outPos[i3 + 1] = part.pos.getY(i);
      outPos[i3 + 2] = part.pos.getZ(i);

      outNorm[i3] = part.norm.getX(i);
      outNorm[i3 + 1] = part.norm.getY(i);
      outNorm[i3 + 2] = part.norm.getZ(i);

      outUv[i2] = part.uv.getX(i);
      outUv[i2 + 1] = part.uv.getY(i);
    }
    vOffset += part.count;
    if (part.ownsClone) part.g.dispose();
  }

  for (const raw of geoms) {
    if (raw) raw.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Build a razor-crisp vertical extrusion directly in Three.js Y-up coordinates (x=px, z=-py)
 * from CCW outer contour + optional CW hole rings, with crease-angle vertex normals so flat
 * architectural walls stay razor-sharp while curved lock flanks shade smoothly.
 */
function buildCrispExtrusion(contour, holes, yBottom, yTop, creaseAngleDeg = 38) {
  const contourVecs = contour.map(([px, py]) => new THREE.Vector2(px, py));
  const holeVecs = (holes || []).map((h) => h.map(([px, py]) => new THREE.Vector2(px, py)));
  const capTris = THREE.ShapeUtils.triangulateShape(contourVecs, holeVecs);

  // Combined vertex table matching triangulateShape indexing
  const allPts2D = [...contour];
  for (const h of holes || []) {
    for (const pt of h) allPts2D.push(pt);
  }

  const rings = [{ pts: contour, isHole: false }, ...(holes || []).map((h) => ({ pts: h, isHole: true }))];
  const wallQuads = rings.reduce((acc, r) => acc + r.pts.length, 0);
  const totalTris = capTris.length * 2 + wallQuads * 2;

  const pos = new Float32Array(totalTris * 9);
  const norm = new Float32Array(totalTris * 9);
  const uv = new Float32Array(totalTris * 6);
  let vi = 0;

  const pushTri = (a, b, c, na, nb, nc, ua, ub, uc) => {
    const p3 = vi * 3;
    const p2 = vi * 2;
    pos[p3] = a[0]; pos[p3 + 1] = a[1]; pos[p3 + 2] = a[2];
    pos[p3 + 3] = b[0]; pos[p3 + 4] = b[1]; pos[p3 + 5] = b[2];
    pos[p3 + 6] = c[0]; pos[p3 + 7] = c[1]; pos[p3 + 8] = c[2];

    norm[p3] = na[0]; norm[p3 + 1] = na[1]; norm[p3 + 2] = na[2];
    norm[p3 + 3] = nb[0]; norm[p3 + 4] = nb[1]; norm[p3 + 5] = nb[2];
    norm[p3 + 6] = nc[0]; norm[p3 + 7] = nc[1]; norm[p3 + 8] = nc[2];

    uv[p2] = ua[0]; uv[p2 + 1] = ua[1];
    uv[p2 + 2] = ub[0]; uv[p2 + 3] = ub[1];
    uv[p2 + 4] = uc[0]; uv[p2 + 5] = uc[1];
    vi += 3;
  };

  // Top cap (+Y normal):
  // In 2D (px, py) CCW, mapping (x=px, z=-py) keeps CCW viewed from +Y!
  // Verify cross product: (b - a) x (c - a) has +Y component when (a, b, c) is CCW in (px, py):
  // dx1*( -dy2 ) - (-dy1)*dx2 = dy1*dx2 - dx1*dy2 = -cross2D -> wait!
  // Let's verify: a=(0,0), b=(1,0), c=(0,1) [CCW in 2D].
  // In 3D (x=px, z=-py): A=(0,y,0), B=(1,y,0), C=(0,y,-1).
  // (B-A) x (C-A) = (1,0,0) x (0,0,-1) = (0, +1, 0) = +Y! Confirmed!
  const nUp = [0, 1, 0];
  const nDown = [0, -1, 0];

  for (const [ia, ib, ic] of capTris) {
    const pa = allPts2D[ia], pb = allPts2D[ib], pc = allPts2D[ic];
    pushTri(
      [pa[0], yTop, -pa[1]],
      [pb[0], yTop, -pb[1]],
      [pc[0], yTop, -pc[1]],
      nUp, nUp, nUp,
      [pa[0], pa[1]], [pb[0], pb[1]], [pc[0], pc[1]]
    );
    // Bottom cap (-Y normal): reverse winding (a, c, b)
    pushTri(
      [pa[0], yBottom, -pa[1]],
      [pc[0], yBottom, -pc[1]],
      [pb[0], yBottom, -pb[1]],
      nDown, nDown, nDown,
      [pa[0], pa[1]], [pc[0], pc[1]], [pb[0], pb[1]]
    );
  }

  // Side walls with crease-angle normal smoothing
  const cosCrease = Math.cos((creaseAngleDeg * Math.PI) / 180);
  for (const { pts } of rings) {
    const n = pts.length;
    // Outward normal for each edge i -> (i+1)%n:
    // For CCW exterior ring, moving a->b has interior on LEFT, outward on RIGHT:
    // 2D right normal = (dy, -dx) / len -> in 3D (x=px, z=-py): nx = dy/len, nz = +dx/len!
    // Check: a=(0,0), b=(1,0) bottom edge of unit square -> 2D right normal=(0,-1) -> 3D (0, 0, +1) = outward!
    // For CW hole ring, moving a->b has hole on RIGHT, solid material on LEFT -> 2D right normal points INTO hole (outward from solid)!
    // So the exact same formula works for BOTH CCW exterior and CW hole rings!
    const edgeNormals = new Array(n);
    const edgeLengths = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1e-9;
      edgeLengths[i] = len;
      edgeNormals[i] = [dy / len, 0, dx / len];
    }

    let uAccum = 0;
    for (let i = 0; i < n; i++) {
      const prevIdx = (i - 1 + n) % n;
      const nextIdx = (i + 1) % n;
      const nCur = edgeNormals[i];
      const nPrev = edgeNormals[prevIdx];
      const nNext = edgeNormals[nextIdx];

      let nStart = nCur;
      if (nCur[0] * nPrev[0] + nCur[2] * nPrev[2] >= cosCrease) {
        const sx = nCur[0] + nPrev[0], sz = nCur[2] + nPrev[2];
        const sl = Math.hypot(sx, sz) || 1;
        nStart = [sx / sl, 0, sz / sl];
      }
      let nEnd = nCur;
      if (nCur[0] * nNext[0] + nCur[2] * nNext[2] >= cosCrease) {
        const ex = nCur[0] + nNext[0], ez = nCur[2] + nNext[2];
        const el = Math.hypot(ex, ez) || 1;
        nEnd = [ex / el, 0, ez / el];
      }

      const a = pts[i], b = pts[nextIdx];
      const u0 = uAccum;
      const u1 = uAccum + edgeLengths[i];
      uAccum = u1;

      const aBot = [a[0], yBottom, -a[1]];
      const bBot = [b[0], yBottom, -b[1]];
      const bTop = [b[0], yTop, -b[1]];
      const aTop = [a[0], yTop, -a[1]];

      // Check winding: (bBot - aBot) x (bTop - aBot):
      // For a=(0,0), b=(1,0): bBot-aBot = (1,0,0), bTop-aBot = (1,H,0) -> cross = (0, 0, +H) = +Z outward!
      pushTri(aBot, bBot, bTop, nStart, nEnd, nEnd, [u0, yBottom], [u1, yBottom], [u1, yTop]);
      pushTri(aBot, bTop, aTop, nStart, nEnd, nStart, [u0, yBottom], [u1, yTop], [u0, yTop]);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geom;
}

/**
 * Create a lean tapered hexagonal or circular frustum boss (pad, stair pin, keel wear pad, or nut)
 * placed at 2D (px, py). Omits the flush interior base cap at y = yBase so zero triangles are ever
 * coplanar with the parent brick's top/bottom face (eliminating z-fighting & X-ray clutter).
 * If flipDown is true, tapers downward from yBase to yBase - height.
 */
function buildTaperedBoss(px, py, yBase, height, rBase, rTip, radialSegments = 6, rotY = 0, flipDown = false) {
  const yTip = flipDown ? yBase - height : yBase + height;
  const n = radialSegments;
  // Total triangles: n*2 (side wall quads) + n (outer tip cap fan) = 3*n (no interior base cap!)
  const pos = new Float32Array(n * 3 * 9);
  const norm = new Float32Array(n * 3 * 9);
  const uv = new Float32Array(n * 3 * 6);
  let vi = 0;

  const pushTri = (a, b, c, na, nb, nc, ua, ub, uc) => {
    const p3 = vi * 3;
    const p2 = vi * 2;
    pos[p3] = a[0]; pos[p3 + 1] = a[1]; pos[p3 + 2] = a[2];
    pos[p3 + 3] = b[0]; pos[p3 + 4] = b[1]; pos[p3 + 5] = b[2];
    pos[p3 + 6] = c[0]; pos[p3 + 7] = c[1]; pos[p3 + 8] = c[2];

    norm[p3] = na[0]; norm[p3 + 1] = na[1]; norm[p3 + 2] = na[2];
    norm[p3 + 3] = nb[0]; norm[p3 + 4] = nb[1]; norm[p3 + 5] = nb[2];
    norm[p3 + 6] = nc[0]; norm[p3 + 7] = nc[1]; norm[p3 + 8] = nc[2];

    uv[p2] = ua[0]; uv[p2 + 1] = ua[1];
    uv[p2 + 2] = ub[0]; uv[p2 + 3] = ub[1];
    uv[p2 + 4] = uc[0]; uv[p2 + 5] = uc[1];
    vi += 3;
  };

  const cz = -py;
  const smoothSides = n >= 10;
  const slopeR = rBase - rTip;
  const slopeLen = Math.hypot(height, slopeR) || 1;
  const nySide = (flipDown ? -1 : 1) * (slopeR / slopeLen);
  const nrSide = height / slopeLen;
  const nTip = [0, flipDown ? -1 : 1, 0];
  const tipCenter = [px, yTip, cz];

  for (let i = 0; i < n; i++) {
    const a0 = rotY + (i / n) * Math.PI * 2;
    const a1 = rotY + ((i + 1) / n) * Math.PI * 2;
    const aMid = (a0 + a1) * 0.5;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const cm = Math.cos(aMid), sm = Math.sin(aMid);

    // Note: advancing a0 -> a1 in (x = cos a, z = -sin a) moves CCW viewed from +Y
    const b0 = [px + rBase * c0, yBase, cz - rBase * s0];
    const b1 = [px + rBase * c1, yBase, cz - rBase * s1];
    const t0 = [px + rTip * c0, yTip, cz - rTip * s0];
    const t1 = [px + rTip * c1, yTip, cz - rTip * s1];

    const n0 = smoothSides ? [c0 * nrSide, nySide, -s0 * nrSide] : [cm * nrSide, nySide, -sm * nrSide];
    const n1 = smoothSides ? [c1 * nrSide, nySide, -s1 * nrSide] : [cm * nrSide, nySide, -sm * nrSide];

    const u0 = i / n, u1 = (i + 1) / n;
    if (!flipDown) {
      // Upward boss: outward winding is (b0, b1, t1) & (b0, t1, t0); tip cap CCW (center, t0, t1)
      pushTri(b0, b1, t1, n0, n1, n1, [u0, 0], [u1, 0], [u1, 1]);
      pushTri(b0, t1, t0, n0, n1, n0, [u0, 0], [u1, 1], [u0, 1]);
      pushTri(tipCenter, t0, t1, nTip, nTip, nTip, [0.5, 0.5], [0.5 + 0.5 * c0, 0.5 + 0.5 * s0], [0.5 + 0.5 * c1, 0.5 + 0.5 * s1]);
    } else {
      // Downward boss: outward winding is (b0, t1, b1) & (b0, t0, t1); bottom tip cap CW from +Y (center, t1, t0)
      pushTri(b0, t1, b1, n0, n1, n1, [u0, 0], [u1, 1], [u1, 0]);
      pushTri(b0, t0, t1, n0, n0, n1, [u0, 0], [u0, 1], [u1, 1]);
      pushTri(tipCenter, t1, t0, nTip, nTip, nTip, [0.5, 0.5], [0.5 + 0.5 * c1, 0.5 + 0.5 * s1], [0.5 + 0.5 * c0, 0.5 + 0.5 * s0]);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geom;
}

/**
 * Add signature SeaBrick top/bottom hexagonal stacking pads (FIG. 1 & 15) strictly inside contour.
 * Pads NEVER overhang flat walls or cut edges, preserving flush architectural seams while giving
 * bricks unmistakable SeaBrick pad/pocket surface relief!
 */
function createStackingPadParts(contour, yTop, yBottom, opts = {}) {
  const { includeTop = true, includeBottom = true, padHeight = PAD_H, wideRow = false } = opts;
  const parts = [];
  const centerR = 0.088;
  const ringR = 0.056;
  const margin = 0.018;

  // Candidate pad sites in 2D (px, py)
  const topCandidates = [{ x: 0, y: 0, r: centerR, tip: 0.072 }];
  const botCandidates = [{ x: 0, y: 0, r: centerR, tip: 0.072 }];

  // Standard 6-fold ring of pads at r = 0.212 m (top & bottom offset by 30 deg as real pad/pocket complement)
  const ringDist = 0.212;
  for (let k = 0; k < 6; k++) {
    const aTop = ((30 + 60 * k) * Math.PI) / 180;
    const aBot = ((60 * k) * Math.PI) / 180;
    topCandidates.push({ x: ringDist * Math.cos(aTop), y: ringDist * Math.sin(aTop), r: ringR, tip: 0.04 });
    botCandidates.push({ x: ringDist * Math.cos(aBot), y: ringDist * Math.sin(aBot), r: ringR, tip: 0.04 });
  }

  // Compact inner-arc fallback sites for half/third cut bricks (500C/500D/500E) so both faces carry pads
  const halfThirdSites = [
    { x: -0.14, y: -0.145, r: 0.046, tip: 0.032 },
    { x: 0.14, y: -0.145, r: 0.046, tip: 0.032 },
    { x: -0.14, y: 0.145, r: 0.046, tip: 0.032 },
    { x: 0.14, y: 0.145, r: 0.046, tip: 0.032 },
    { x: 0.075, y: 0.155, r: 0.044, tip: 0.031 },
  ];
  for (const s of halfThirdSites) {
    topCandidates.push(s);
    botCandidates.push(s);
  }

  // Extra linear pad terrace sites for wide FIG. 19B row bricks (504B/C/D/E/F/G)
  if (wideRow) {
    const xs = [-0.61, -0.407, -0.204, 0, 0.204, 0.407, 0.61];
    for (const cx of xs) {
      topCandidates.push({ x: cx, y: -0.145, r: 0.054, tip: 0.038 });
      botCandidates.push({ x: cx, y: -0.145, r: 0.054, tip: 0.038 });
    }
  }

  const placeSet = (candidates, yFace, flipDown) => {
    const placed = [];
    for (const c of candidates) {
      if (!pointInPolygon2D(c.x, c.y, contour)) continue;
      if (minDistToRing2D(c.x, c.y, contour) < c.r + margin) continue;
      // Avoid overlapping previously placed pads
      let overlap = false;
      for (const p of placed) {
        if (Math.hypot(c.x - p.x, c.y - p.y) < c.r + p.r + 0.015) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      placed.push(c);
      parts.push(buildTaperedBoss(c.x, c.y, yFace, padHeight, c.r, c.tip, 6, Math.PI / 6, flipDown));
    }
  };

  if (includeTop) placeSet(topCandidates, yTop, false);
  if (includeBottom) placeSet(botCandidates, yBottom, true);
  return parts;
}

/**
 * Build FIG. 19K battered sloping hull apron extension (506/508/509) projecting toward 90 deg (-Z North)
 * from flat wall plane z = -baseLineY to nose tip z = -(baseLineY + noseReach).
 */
function buildBatterApronPart(batter, yBottom, yTop) {
  const { baseLineY, noseReach, width, noseHeight } = batter;
  const hw = width * 0.5;
  const zBack = -baseLineY;
  const zFront = -(baseLineY + noseReach);
  const yNoseTop = yBottom + noseHeight;
  const sideBevel = 0.045; // subtle miter taper at outer nose corners for crisp 12-sided wrapping

  // 8 vertices of battered trapezoidal wave-deflector apron
  const bl = [-hw, yBottom, zBack];
  const br = [hw, yBottom, zBack];
  const tl = [-hw, yTop, zBack];
  const tr = [hw, yTop, zBack];

  const fbl = [-hw + sideBevel, yBottom, zFront];
  const fbr = [hw - sideBevel, yBottom, zFront];
  const ftl = [-hw + sideBevel, yNoseTop, zFront];
  const ftr = [hw - sideBevel, yNoseTop, zFront];

  const quad = (a, b, c, d) => [a, b, c, a, c, d];
  const verts = [
    // Sloped top-front deflector ramp 508 (normal up & -Z)
    ...quad(tl, tr, ftr, ftl),
    // Blunt vertical nose land 509 (normal -Z)
    ...quad(ftl, ftr, fbr, fbl),
    // Bottom flat face (normal -Y)
    ...quad(fbl, fbr, br, bl),
    // Left miter side (normal -X)
    ...quad(bl, tl, ftl, fbl),
    // Right miter side (normal +X)
    ...quad(br, fbr, ftr, tr),
    // (Back face omitted: flush against 504A flat wall face at z = zBack, zero coplanar overlap)
  ];

  const pos = new Float32Array(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    pos[i * 3] = verts[i][0];
    pos[i * 3 + 1] = verts[i][1];
    pos[i * 3 + 2] = verts[i][2];
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  return geom;
}

// ---------------------------------------------------------------------------
// Per-ID Procedural 3D Geometry Generators (All 29 Palette Items, Dual LOD)
// ---------------------------------------------------------------------------

function buildStandardBrick(profileId, opts = {}, lod = 'high') {
  const prof = PROFILES[profileId];
  const halfH = BRICK_CONSTANTS.COURSE_H * 0.5;
  if (lod === 'fast') {
    const contour = getFastContour(profileId);
    const holes = getFastHoles(profileId);
    // Clean 1.5 mm architectural course reveal per face (zero inter-course z-fighting in X-Ray/Glass)
    const yBot = -halfH + FAST_COURSE_REVEAL;
    const yTop = halfH - FAST_COURSE_REVEAL;
    return mergeParts([buildCrispExtrusion(contour, holes, yBot, yTop, 38)]);
  }
  const parts = [buildCrispExtrusion(prof.contour, prof.holes, -halfH, halfH, 38)];
  parts.push(
    ...createStackingPadParts(prof.contour, halfH, -halfH, {
      includeTop: opts.includeTop !== false,
      includeBottom: opts.includeBottom !== false,
      wideRow: !!opts.wideRow,
    })
  );
  return mergeParts(parts);
}

function buildDouble10J(lod = 'high') {
  const prof = PROFILES.hex_10;
  const yBot = -BRICK_CONSTANTS.COURSE_H * 0.5;
  const yTop = BRICK_CONSTANTS.COURSE_H * 1.5;
  if (lod === 'fast') {
    return mergeParts([
      buildCrispExtrusion(getFastContour('hex_10'), null, yBot + FAST_COURSE_REVEAL, yTop - FAST_COURSE_REVEAL, 38),
    ]);
  }
  const parts = [buildCrispExtrusion(prof.contour, null, yBot, yTop, 38)];
  // Subtle mid-course architectural collar ring at y = +COURSE_H/2 marking the 2-course bridge span
  const seamBelt = new THREE.CylinderGeometry(0.36, 0.36, 0.016, 6, 1, false);
  seamBelt.rotateY(Math.PI / 6);
  seamBelt.translate(0, BRICK_CONSTANTS.COURSE_H * 0.5, 0);
  parts.push(seamBelt);
  parts.push(...createStackingPadParts(prof.contour, yTop, yBot, { includeTop: true, includeBottom: true }));
  return mergeParts(parts);
}

function buildKeelBallast(lod = 'high') {
  const prof = PROFILES.hex_10;
  const yTop = BRICK_CONSTANTS.COURSE_H * 0.5;
  if (lod === 'fast') {
    return mergeParts([
      buildCrispExtrusion(
        getFastContour('hex_10'),
        null,
        -BRICK_CONSTANTS.COURSE_H * 0.5 + FAST_COURSE_REVEAL,
        yTop - FAST_COURSE_REVEAL,
        38
      ),
    ]);
  }
  const yWallBot = -BRICK_CONSTANTS.COURSE_H * 0.5 + 0.045;
  const yKeelBot = -BRICK_CONSTANTS.BRICK_T * 0.5;
  const parts = [buildCrispExtrusion(prof.contour, null, yWallBot, yTop, 38)];
  // Heavy concrete dry-dock wear chamfer base (flat bottom at -BRICK_T/2, no bottom pads)
  const basePad = buildTaperedBoss(0, 0, yWallBot, yWallBot - yKeelBot, 0.38, 0.335, 6, Math.PI / 6, true);
  parts.push(basePad);
  // Top pads so Course 1 locks cleanly onto keel ballast
  parts.push(...createStackingPadParts(prof.contour, yTop, yWallBot, { includeTop: true, includeBottom: false }));
  return mergeParts(parts);
}

function buildStaple530(lod = 'high') {
  const contour = lod === 'fast' ? getFastContour('staple_530') : PROFILES.staple_530.contour;
  // Straight vertical prism y in [-0.245, +0.245] m (490 mm tall, clears adjacent course pads)
  return mergeParts([buildCrispExtrusion(contour, null, -0.245, 0.245, 38)]);
}

function buildFloatBatter506(lod = 'high') {
  const prof = PROFILES.float_batter_506;
  const halfH = BRICK_CONSTANTS.COURSE_H * 0.5;
  if (lod === 'fast') {
    const yBot = -halfH + FAST_COURSE_REVEAL;
    const yTop = halfH - FAST_COURSE_REVEAL;
    return mergeParts([
      buildCrispExtrusion(getFastContour('float_batter_506'), null, yBot, yTop, 38),
      buildBatterApronPart(prof.batter, yBot, yTop),
    ]);
  }
  const parts = [
    buildCrispExtrusion(prof.contour, null, -halfH, halfH, 38),
    buildBatterApronPart(prof.batter, -halfH, halfH),
    ...createStackingPadParts(prof.contour, halfH, -halfH, { includeTop: true, includeBottom: true }),
  ];
  return mergeParts(parts);
}

function buildStairPiece(profileId, lod = 'high') {
  const prof = PROFILES[profileId];
  const halfH = BRICK_CONSTANTS.STAIR_H * 0.5; // 0.09375 m
  const pinH = 0.014;
  const pinR = prof.pinRadius || 0.038;
  const segs = lod === 'fast' ? 6 : 12;
  const parts = [buildCrispExtrusion(prof.contour, null, -halfH, halfH, 32)];
  for (const [px, py] of prof.pins || []) {
    parts.push(buildTaperedBoss(px, py, halfH, pinH, pinR, pinR * 0.86, segs, 0, false));
  }
  return mergeParts(parts);
}

function buildYokeTribone(lod = 'high') {
  const prof = PROFILES.yoke_tribone;
  const halfT = (prof.thickness || 0.04) * 0.5; // 0.020 m
  if (lod === 'fast') {
    return mergeParts([
      buildCrispExtrusion(getFastContour('yoke_tribone'), getFastHoles('yoke_tribone'), -halfT, halfT, 34),
    ]);
  }
  const parts = [buildCrispExtrusion(prof.contour, prof.holes, -halfT, halfT, 34)];
  // Raised central cable-retaining boss ring around the bore (open bottom, no coplanar face on y=halfT)
  const collarProfile = [
    new THREE.Vector2(0.038, halfT),
    new THREE.Vector2(0.034, halfT + 0.008),
    new THREE.Vector2(0.019, halfT + 0.008),
    new THREE.Vector2(0.019, halfT),
  ];
  parts.push(new THREE.LatheGeometry(collarProfile, 16));
  return mergeParts(parts);
}

function buildYokeRing(lod = 'high') {
  // Flanged circular saddle/tensioner yoke (FIGS. 17D, 31B, 32C-D)
  // Recessed bearing flange OD=0.260 m (y in [-0.025, +0.025]), downward channel shank OD=0.084 m (to -0.065),
  // central cable through-bore r=0.020 m, plus open-base top hex tensioner collar!
  const lathePts =
    lod === 'fast'
      ? [
          new THREE.Vector2(0.02, -0.065),
          new THREE.Vector2(0.04, -0.065),
          new THREE.Vector2(0.042, -0.025),
          new THREE.Vector2(0.13, -0.025),
          new THREE.Vector2(0.13, 0.025),
          new THREE.Vector2(0.02, 0.025),
          new THREE.Vector2(0.02, -0.065),
        ]
      : [
          new THREE.Vector2(0.02, -0.065),
          new THREE.Vector2(0.038, -0.065),
          new THREE.Vector2(0.042, -0.055),
          new THREE.Vector2(0.042, -0.025),
          new THREE.Vector2(0.124, -0.025),
          new THREE.Vector2(0.13, -0.018),
          new THREE.Vector2(0.13, 0.018),
          new THREE.Vector2(0.122, 0.025),
          new THREE.Vector2(0.048, 0.025),
          new THREE.Vector2(0.02, 0.025),
          new THREE.Vector2(0.02, -0.065),
        ];
  const body = new THREE.LatheGeometry(lathePts, lod === 'fast' ? 12 : 20);
  // Hexagonal top tensioning clasp nut (open bottom so zero coplanar overlap with flange top at y = 0.025)
  const nut = buildTaperedBoss(0, 0, 0.025, 0.018, 0.048, 0.044, 6, 0, false);
  return mergeParts([body, nut]);
}

function buildTensionCable(lod = 'high') {
  // Strictly unit height y in [0, 1], radius 0.018 m, with subtle swaged terminal sleeves inside [0, 1]
  // so instancing/scaling vertically by (yTop - yBottom) stretches cleanly between any two courses!
  const lathePts = [
    new THREE.Vector2(0.0001, 0.0),
    new THREE.Vector2(0.023, 0.0),
    new THREE.Vector2(0.024, 0.012),
    new THREE.Vector2(0.018, 0.016),
    new THREE.Vector2(0.018, 0.984),
    new THREE.Vector2(0.024, 0.988),
    new THREE.Vector2(0.023, 1.0),
    new THREE.Vector2(0.0001, 1.0),
  ];
  return mergeParts([new THREE.LatheGeometry(lathePts, lod === 'fast' ? 8 : 12)]);
}

// ---------------------------------------------------------------------------
// Master 33-Brick Palette Catalog
// ---------------------------------------------------------------------------

const CATALOG_DEFS = [
  // Core (3)
  {
    id: 'hex_10',
    name: 'Full Hex Brick (10)',
    shortName: 'Hex 10',
    family: 'core',
    familyLabel: 'Core Structural',
    patentRef: 'FIGS. 1–16',
    description: 'Standard 6-lock interlocking SeaBrick Jewel unit with alternating T-heads, twin-jaw sockets, 6 corner cable channels, and complementary top/bottom hexagonal stacking pads.',
    defaultColor: '#D9CBB5',
    reversible: true,
    source: 'SeaBrick Core Standard (full hex P0)',
    builder: (lod) => buildStandardBrick('hex_10', {}, lod),
  },
  {
    id: 'double_10J',
    name: 'Double-Height Bridge Brick (10J)',
    shortName: 'Double 10J',
    family: 'core',
    familyLabel: 'Core Structural',
    patentRef: 'FIG. 17C',
    description: 'Two-course vertical zipper-lock bridge brick (1,051 mm tall) tying staggered running-bond courses and corner columns against uplift and shear.',
    defaultColor: '#E3B14F',
    reversible: true,
    source: 'SeaBrick Core Standard (2-course vertical zipper)',
    builder: (lod) => buildDouble10J(lod),
  },
  {
    id: 'keel_ballast',
    name: 'Concrete Keel Ballast Brick',
    shortName: 'Keel Ballast',
    family: 'core',
    familyLabel: 'Core Structural',
    patentRef: 'Draft Slide 7 / Bunkhouse Layer E',
    description: 'High-density concrete SeaBrick forming Course 0 bottom ballast and abrasion-resistant dry-dock wear plate beneath the cellular buoyant hull.',
    defaultColor: '#7A8288',
    reversible: false,
    source: 'SeaBrick Core Standard (chamfered keel ballast base)',
    builder: (lod) => buildKeelBallast(lod),
  },

  // Existing FIG. 19B + Neutral Staple (8)
  {
    id: 'edge_504A',
    name: 'Corner 2-Lock Edge Brick (504A)',
    shortName: '504A Corner',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B, 19J',
    description: 'Perpendicular-face 2-lock corner brick (1.0P = 705 mm primary flat face + two 1S side flats) forming crisp 12-sided dodecagonal and orthogonal corners.',
    defaultColor: '#6EA37B',
    reversible: true,
    source: 'SeaBrick FIG. 19B Edge Series (504A)',
    builder: (lod) => buildStandardBrick('edge_504A', {}, lod),
  },
  {
    id: 'edge_504B',
    name: 'Row-2 ShortBack Edge Brick (504B)',
    shortName: '504B ShortBack',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B, 19J',
    description: 'Inward-tapered 2-lock trapezoid (1S = 407 mm flat back) forming inner concave dodecagonal and utility-basement chamber walls.',
    defaultColor: '#D6B05A',
    reversible: true,
    source: 'SeaBrick FIG. 19B Edge Series (504B)',
    builder: (lod) => buildStandardBrick('edge_504B', { wideRow: true }, lod),
  },
  {
    id: 'edge_504C',
    name: 'Row-2 LongBack Edge Brick (504C)',
    shortName: '504C LongBack',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B, 19J',
    description: 'Outward-flaring 2-lock wide trapezoid (3S = 1,222 mm flat back, 60° miters) forming long flush exterior walls and deck fascias.',
    defaultColor: '#5B92B8',
    reversible: true,
    source: 'SeaBrick FIG. 19B Edge Series (504C)',
    builder: (lod) => buildStandardBrick('edge_504C', { wideRow: true }, lod),
  },
  {
    id: 'edge_504D',
    name: 'Half-Socket Edge Brick (504D)',
    shortName: '504D Socket',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B',
    description: 'Compact 2S (815 mm) flat-backed termination brick with a single centered twin-jaw socket for window jambs, doorways, and bulkhead ends.',
    defaultColor: '#6E9EB8',
    reversible: false,
    source: 'SeaBrick FIG. 19B Edge Series (504D)',
    builder: (lod) => buildStandardBrick('edge_504D', { wideRow: true }, lod),
  },
  {
    id: 'edge_504E',
    name: 'Half-Head Edge Brick (504E)',
    shortName: '504E Head',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B',
    description: 'Compact 2S (815 mm) flat-backed termination brick with a single centered T-head lock complementing 504D.',
    defaultColor: '#78A89A',
    reversible: false,
    source: 'SeaBrick FIG. 19B Edge Series (504E)',
    builder: (lod) => buildStandardBrick('edge_504E', { wideRow: true }, lod),
  },
  {
    id: 'edge_504F',
    name: 'Row-3 S-H-S Panel Brick (504F)',
    shortName: '504F Row3 SHS',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B',
    description: 'Wide 4S (1,629 mm) flat-backed architectural wall & hull panel carrying three co-linear locks (Socket–Head–Socket).',
    defaultColor: '#5A89AD',
    reversible: false,
    source: 'SeaBrick FIG. 19B Edge Series (504F)',
    builder: (lod) => buildStandardBrick('edge_504F', { wideRow: true }, lod),
  },
  {
    id: 'edge_504G',
    name: 'Row-3 H-S-H Panel Brick (504G)',
    shortName: '504G Row3 HSH',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIG. 19B',
    description: 'Wide 4S (1,629 mm) flat-backed architectural wall & hull panel carrying three co-linear locks (Head–Socket–Head).',
    defaultColor: '#6397A8',
    reversible: false,
    source: 'SeaBrick FIG. 19B Edge Series (504G)',
    builder: (lod) => buildStandardBrick('edge_504G', { wideRow: true }, lod),
  },
  {
    id: 'staple_530',
    name: 'Neutral Staple Prism (530)',
    shortName: 'Staple 530',
    family: 'fig19b',
    familyLabel: 'FIG. 19B + Staple 530',
    patentRef: 'FIGS. 19F–19H',
    description: 'Reversible straight-extruded rhombic 4-lock staple (588 × 466 × 490 mm) bridging 4-block wall cavities while leaving corner cable channels open.',
    defaultColor: '#B85A4A',
    reversible: true,
    source: 'SeaBrick Neutral Staple Series (530)',
    builder: (lod) => buildStaple530(lod),
  },

  // Patent FIG. 19A Edge Bricks (6)
  {
    id: 'edge_500A',
    name: '5-Lock Flat Edge — Claw (500A)',
    shortName: '500A 5-Lock',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Whole-footprint hex brick with the 90° T-head replaced by a crisp flat exterior wall face (5 locks retained, 6 corner cable recesses).',
    defaultColor: '#8B9AE0',
    reversible: false,
    source: 'SeaBrick FIG. 19A Edge Series (500A)',
    builder: (lod) => buildStandardBrick('edge_500A', {}, lod),
  },
  {
    id: 'edge_500B',
    name: '5-Lock Flat Edge — Tongue (500B)',
    shortName: '500B 5-Lock',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Whole-footprint hex brick with the 270° socket replaced by a crisp flat exterior wall face (5 locks retained, 6 corner cable recesses).',
    defaultColor: '#A2BF6E',
    reversible: false,
    source: 'SeaBrick FIG. 19A Edge Series (500B)',
    builder: (lod) => buildStandardBrick('edge_500B', {}, lod),
  },
  {
    id: 'edge_500C',
    name: 'Half-Hex Block H-S-H (500C)',
    shortName: '500C Half HSH',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Half-hex brick cut through center along a flat 2S (815 mm) wall plane facing 90°, carrying Head–Socket–Head interior locks.',
    defaultColor: '#C983A8',
    reversible: false,
    source: 'SeaBrick FIG. 19A Edge Series (500C)',
    builder: (lod) => buildStandardBrick('edge_500C', {}, lod),
  },
  {
    id: 'edge_500D',
    name: 'Half-Hex Block S-H-S (500D)',
    shortName: '500D Half SHS',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Complementary half-hex brick cut through center facing 270°, carrying Socket–Head–Socket interior locks (500C + 500D = full brick 10).',
    defaultColor: '#E0CF63',
    reversible: false,
    source: 'SeaBrick FIG. 19A Edge Series (500D)',
    builder: (lod) => buildStandardBrick('edge_500D', {}, lod),
  },
  {
    id: 'edge_500E',
    name: 'Third-Hex Rhombus Block (500E/500F)',
    shortName: '500E Third',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Reversible 1/3-hex rhombic corner block with 2 locks (30°S, 90°H) and two 120° flat cut faces through origin; flipping + 180° rotY yields mirror hand 500F.',
    defaultColor: '#4BA88D',
    reversible: true,
    source: 'SeaBrick FIG. 19A Edge Series (500E/500F)',
    builder: (lod) => buildStandardBrick('edge_500E', {}, lod),
  },
  {
    id: 'edge_500G',
    name: '4-Lock 120° Corner Block (500G/500H)',
    shortName: '500G Corner',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A, 19I',
    description: 'Reversible 4-lock exterior corner brick with two adjacent flat faces (90° & 150°) meeting at a sharp 120° corner; flipping + 180° rotY yields 500H.',
    defaultColor: '#D2A679',
    reversible: true,
    source: 'SeaBrick FIG. 19A Edge Series (500G/500H)',
    builder: (lod) => buildStandardBrick('edge_500G', {}, lod),
  },
  {
    id: 'edge_500J',
    name: 'Two-Thirds 4-Lock Reflex Block (500J/500K)',
    shortName: '500J Two-Thirds',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'FIG. 19A ([0192])',
    description: 'Reversible 2/3-hex 4-lock block (locks at 30°S, 210°H, 270°S, 330°H) with an internal 120° reflex notch cut through origin; flipping + 180° rotY yields mirror 500K (500J + 500F = full hex).',
    defaultColor: '#D55E00',
    reversible: true,
    source: 'SeaBrick FIG. 19A Edge Series (500J/500K)',
    builder: (lod) => buildStandardBrick('edge_500J', {}, lod),
  },
  {
    id: 'edge_2lock_bump',
    name: '2-Lock Rounded Bump Edge Brick',
    shortName: '2-Lock Bump',
    family: 'fig19a',
    familyLabel: 'Patent FIG. 19A Edge',
    patentRef: 'SeaBrick Edge Variant 02',
    description: 'Compact 2-lock corner/wall brick (locks at 30°S, 90°H) with a smooth rounded exterior bump facing 240° for tight interior bulkhead corners and organic honeycomb transitions; reversible mirror hand.',
    defaultColor: '#E69F00',
    reversible: true,
    source: 'SeaBrick Rounded 2-Lock Edge Profile',
    builder: (lod) => buildStandardBrick('edge_2lock_bump', {}, lod),
  },

  // SeaBrick Floats Deck, Hull Edge & Cladding Wedges (6)
  {
    id: 'float_dodec_corner',
    name: 'Float 150° Dodecagon Corner Brick',
    shortName: 'Float 150° Corner',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'SeaBrick Floats Slides 1 & 6 (D4/G4)',
    description: 'Watertight 150° exterior dodecagonal corner brick bridging a 0°/60° primary hull facet and an adjacent 30°/90° chamfer facet with 4 intact interior locks.',
    defaultColor: '#485661',
    reversible: true,
    source: 'Derived from hex_10 P0 (exact 150° corner)',
    builder: (lod) => buildStandardBrick('float_dodec_corner', {}, lod),
  },
  {
    id: 'float_edge_primary',
    name: 'Float Primary Flat Hull Edge',
    shortName: 'Float Primary',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'SeaBrick Floats Slide 6 (G4)',
    description: 'Unbroken watertight primary marine hull & deck edge brick (flat face normal 90° at z = -A, solid outer shoulders with zero exterior cable flute).',
    defaultColor: '#3E4B56',
    reversible: false,
    source: 'Derived from hex_10 P0 (unbroken hull face)',
    builder: (lod) => buildStandardBrick('float_edge_primary', {}, lod),
  },
  {
    id: 'float_edge_chamfer',
    name: 'Float 30°/90° Chamfer Hull Edge',
    shortName: 'Float Chamfer',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'SeaBrick Floats Slide 6 (G4)',
    description: 'Watertight chamfer hull edge cut perpendicular to hex sides (1.0P = 705 mm unbroken flat face at z = -S/2, 4 intact interior locks).',
    defaultColor: '#4E5D69',
    reversible: true,
    source: 'Derived from hex_10 P0 (+30° sliced at +S/2)',
    builder: (lod) => buildStandardBrick('float_edge_chamfer', {}, lod),
  },
  {
    id: 'float_batter_506',
    name: 'Sloped Hull Apron / Wave Deflector (506)',
    shortName: 'Batter 506',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'Patent FIG. 19K (506/508/509)',
    description: 'Battered marine hull flare and wave-deflector apron extending 353 mm outward at ~47° slope to a blunt vertical nose land around the waterline.',
    defaultColor: '#566978',
    reversible: false,
    source: 'SeaBrick FIG. 19K Sloped Hull Apron',
    builder: (lod) => buildFloatBatter506(lod),
  },
  {
    id: 'wedge_insert_1',
    name: 'Upright Cladding Wedge Insert 1',
    shortName: 'Wedge Insert 1',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'SeaBrick Upright Cladding Series (Wedge 1)',
    description: 'Staple-free upright exterior B-wall cladding wedge (501 mm tall, flat outer face normal 120° at d=+S, length 1.0P) snapping directly into adjacent hex 90°(H) and 30°-neighbor 150°(S) locks.',
    defaultColor: '#D9954F',
    reversible: false,
    source: 'SeaBrick Cladding Wedge Profile 1',
    builder: (lod) => buildStandardBrick('wedge_insert_1', { includeTop: false, includeBottom: false }, lod),
  },
  {
    id: 'wedge_insert_2',
    name: 'Upright Cladding Wedge Insert 2',
    shortName: 'Wedge Insert 2',
    family: 'floats',
    familyLabel: 'SeaBrick Floats Hull',
    patentRef: 'SeaBrick Upright Cladding Series (Wedge 2)',
    description: 'Mirror-hand upright exterior B-wall cladding wedge (501 mm tall, flat outer face normal 0° at x=+S, length 1.0P) snapping directly into adjacent hex 30°(S) and 90°-neighbor 330°(H) locks.',
    defaultColor: '#C77364',
    reversible: false,
    source: 'SeaBrick Cladding Wedge Profile 2',
    builder: (lod) => buildStandardBrick('wedge_insert_2', { includeTop: false, includeBottom: false }, lod),
  },

  // Spiral Staircase Petal Brick Set (5)
  {
    id: 'stair_hex',
    name: 'Spiral Stair Full Hex Tread Brick',
    shortName: 'Stair Hex',
    family: 'staircase',
    familyLabel: 'Spiral Staircase Set',
    patentRef: 'SeaBrick Spiral Staircase Concept (Full Hex)',
    description: 'Full hexagonal spiral-stair tread brick (529 mm flat-to-flat, 187.5 mm riser) forming the central spine core and laminated helical treads, with 7 top pin bosses.',
    defaultColor: '#E8EEF0',
    reversible: false,
    source: 'SeaBrick Pin-Lattice Staircase Set (F=540 mm)',
    builder: (lod) => buildStairPiece('stair_hex', lod),
  },
  {
    id: 'stair_half',
    name: 'Spiral Stair Half-Hex Tread Brick',
    shortName: 'Stair Half',
    family: 'staircase',
    familyLabel: 'Spiral Staircase Set',
    patentRef: 'SeaBrick Spiral Staircase Concept (0.50 Hex)',
    description: 'Half-hexagonal modular stair tread unit cut point-to-point for crisp radial tread edges and laminated step overlaps.',
    defaultColor: '#52B09F',
    reversible: false,
    source: 'SeaBrick Pin-Lattice Staircase Set (0.50 hex)',
    builder: (lod) => buildStairPiece('stair_half', lod),
  },
  {
    id: 'stair_third',
    name: 'Spiral Stair Third-Hex Rhombus Brick',
    shortName: 'Stair Third',
    family: 'staircase',
    familyLabel: 'Spiral Staircase Set',
    patentRef: 'SeaBrick Spiral Staircase Concept (0.34 Hex)',
    description: 'One-third hex rhombic petal brick transitioning radial step faces around the central 100%-aligned tension spine.',
    defaultColor: '#75C3B5',
    reversible: false,
    source: 'SeaBrick Pin-Lattice Staircase Set (0.34 hex)',
    builder: (lod) => buildStairPiece('stair_third', lod),
  },
  {
    id: 'stair_wedge',
    name: 'Spiral Stair Corner Wedge Brick',
    shortName: 'Stair Wedge',
    family: 'staircase',
    familyLabel: 'Spiral Staircase Set',
    patentRef: 'SeaBrick Spiral Staircase Concept (0.18 Hex)',
    description: 'One-sixth hex equilateral corner wedge completing the crisp hexagonal outer perimeter of each 30° spiral petal.',
    defaultColor: '#CFE8DF',
    reversible: false,
    source: 'SeaBrick Pin-Lattice Staircase Set (0.18 hex)',
    builder: (lod) => buildStairPiece('stair_wedge', lod),
  },
  {
    id: 'stair_rim',
    name: 'Spiral Stair Beveled Rim / Nosing Bar',
    shortName: 'Stair Rim',
    family: 'staircase',
    familyLabel: 'Spiral Staircase Set',
    patentRef: 'SeaBrick Spiral Staircase Concept (Rim Trim)',
    description: '1-pin-wide (86.5 mm) 60°-mitered outer rim and step-nosing bar framing each spiral petal tread.',
    defaultColor: '#2B6E75',
    reversible: false,
    source: 'SeaBrick Pin-Lattice Staircase Set (rim trim)',
    builder: (lod) => buildStairPiece('stair_rim', lod),
  },

  // Tension Hardware (3)
  {
    id: 'yoke_tribone',
    name: 'Tri-Bone Anchor Yoke (348)',
    shortName: 'Tri-Bone Yoke',
    family: 'tension',
    familyLabel: 'Post-Tension Hardware',
    patentRef: 'FIGS. 32F–32G (348)',
    description: '3-lobe dog-bone steel anchor yoke seated flush in top/bottom 3-way corner recesses, clamping all three meeting SeaBricks in shear and tension.',
    defaultColor: '#D98F36',
    reversible: true,
    source: 'SeaBrick Post-Tension Hardware Profile (Yoke 348)',
    builder: (lod) => buildYokeTribone(lod),
  },
  {
    id: 'yoke_ring',
    name: 'Flanged Circular Saddle Yoke (94/311)',
    shortName: 'Ring Yoke',
    family: 'tension',
    familyLabel: 'Post-Tension Hardware',
    patentRef: 'FIGS. 17D, 31B, 32C–D',
    description: 'Flanged circular tensioner saddle with alignment shank and hex clasp nut for central bore and pillar vertical cable terminations.',
    defaultColor: '#C87D28',
    reversible: false,
    source: 'Patent FIGS. 31B/32C parametric lathe',
    builder: (lod) => buildYokeRing(lod),
  },
  {
    id: 'tension_cable',
    name: 'Vertical Post-Tension Cable / Rod (92/304)',
    shortName: 'Tension Cable',
    family: 'tension',
    familyLabel: 'Post-Tension Hardware',
    patentRef: 'FIGS. 17D, 17H, 31A',
    description: 'High-tensile stainless/basalt vertical post-tensioning cable (Ø36 mm, unit-height instanced) threading aligned corner channels and central bores from keel to roof.',
    defaultColor: '#E5A93B',
    reversible: false,
    source: 'Unit-height [0, 1] parametric lathe + swage sleeves',
    builder: (lod) => buildTensionCable(lod),
  },
];

// ---------------------------------------------------------------------------
// Registry State, Dual-LOD Caching & Hot-Swap Pub/Sub
// ---------------------------------------------------------------------------

const _activeGeomsHigh = new Map();
const _activeGeomsFast = new Map();
const _defaultGeomsHigh = new Map();
const _defaultGeomsFast = new Map();
const _metaMap = new Map();
const _listeners = new Set();

function computeGeometryMetrics(geom) {
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const pos = geom.getAttribute('position');
  const triCount = geom.index ? Math.floor(geom.index.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
  return {
    triangleCount: triCount,
    dimensionsMm: {
      w: Math.round(size.x * 1000),
      h: Math.round(size.y * 1000),
      d: Math.round(size.z * 1000),
    },
    bounds: {
      min: [Number(bb.min.x.toFixed(4)), Number(bb.min.y.toFixed(4)), Number(bb.min.z.toFixed(4))],
      max: [Number(bb.max.x.toFixed(4)), Number(bb.max.y.toFixed(4)), Number(bb.max.z.toFixed(4))],
    },
  };
}

// Initialize all 33 geometries (both 'high' and 'fast' LODs) and catalog metadata synchronously at module load
export const PALETTE_CATALOG = CATALOG_DEFS.map((def) => {
  const highGeom = def.builder('high');
  highGeom.name = `${def.id}:high`;
  const fastGeom = def.builder('fast');
  fastGeom.name = `${def.id}:fast`;

  const highMetrics = computeGeometryMetrics(highGeom);
  const fastMetrics = computeGeometryMetrics(fastGeom);
  const prof = PROFILES[def.id] || null;

  const meta = {
    id: def.id,
    name: def.name,
    shortName: def.shortName,
    family: def.family,
    familyLabel: def.familyLabel,
    patentRef: def.patentRef,
    description: def.description,
    defaultColor: def.defaultColor,
    reversible: def.reversible,
    source: def.source,
    flatFaces: prof ? [...(prof.flatFaces || [])] : [],
    locks: prof ? structuredClone(prof.locks || {}) : {},
    dimensionsMm: highMetrics.dimensionsMm,
    bounds: highMetrics.bounds,
    triangleCount: highMetrics.triangleCount,
    fastTriangleCount: fastMetrics.triangleCount,
    isSwapped: false,
    swappedFileName: null,
  };

  _defaultGeomsHigh.set(def.id, highGeom);
  _defaultGeomsFast.set(def.id, fastGeom);
  _activeGeomsHigh.set(def.id, highGeom);
  _activeGeomsFast.set(def.id, fastGeom);
  _metaMap.set(def.id, meta);
  return meta;
});

export const PALETTE_IDS = Object.freeze(PALETTE_CATALOG.map((m) => m.id));

/**
 * Retrieve the cached active BufferGeometry for a SeaBrick palette ID.
 * @param {string} id Palette ID (e.g. 'hex_10', 'edge_504A', 'staple_530')
 * @param {'high'|'fast'} [lod='high'] 'high' (detailed showcase) or 'fast' (~130 avg tris for 19K-brick instancing)
 */
export function getBrickGeometry(id, lod = 'high') {
  if (lod !== 'high' && lod !== 'fast') {
    throw new Error(`Invalid LOD "${lod}" for getBrickGeometry("${id}"). Expected "high" or "fast".`);
  }
  const map = lod === 'fast' ? _activeGeomsFast : _activeGeomsHigh;
  const geom = map.get(id);
  if (!geom) {
    throw new Error(`Unknown SeaBrick palette ID "${id}". Valid IDs: ${PALETTE_IDS.join(', ')}`);
  }
  return geom;
}

export function getBrickMetadata(id) {
  const meta = _metaMap.get(id);
  if (!meta) {
    throw new Error(`Unknown SeaBrick palette ID "${id}".`);
  }
  return meta;
}

export function onPaletteChange(cb) {
  if (typeof cb !== 'function') {
    throw new TypeError('onPaletteChange expects a callback function.');
  }
  _listeners.add(cb);
  return () => _listeners.delete(cb);
}

function notifyPaletteChange(event) {
  for (const cb of _listeners) {
    try {
      cb(event);
    } catch (err) {
      console.error('[brickRegistry] onPaletteChange listener error:', err);
    }
  }
}

/**
 * Hot-swap the active Three.js BufferGeometry for a given brick ID across BOTH 'high' and 'fast' LOD caches
 * so both the 3D Palette Showcase and the live 19K-instance building update immediately.
 */
export function swapBrickGeometry(id, geom, info = {}) {
  const meta = getBrickMetadata(id);
  if (!geom || !geom.isBufferGeometry) {
    throw new TypeError(`swapBrickGeometry("${id}") requires a THREE.BufferGeometry.`);
  }
  if (!geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  geom.name = id;

  const prevHigh = _activeGeomsHigh.get(id);
  const prevFast = _activeGeomsFast.get(id);
  const defHigh = _defaultGeomsHigh.get(id);
  const defFast = _defaultGeomsFast.get(id);

  const toDispose = new Set();
  if (prevHigh && prevHigh !== defHigh && prevHigh !== defFast && prevHigh !== geom) toDispose.add(prevHigh);
  if (prevFast && prevFast !== defHigh && prevFast !== defFast && prevFast !== geom) toDispose.add(prevFast);
  for (const g of toDispose) g.dispose();

  _activeGeomsHigh.set(id, geom);
  _activeGeomsFast.set(id, geom);

  const metrics = computeGeometryMetrics(geom);
  meta.triangleCount = metrics.triangleCount;
  meta.fastTriangleCount = metrics.triangleCount;
  meta.dimensionsMm = metrics.dimensionsMm;
  meta.bounds = metrics.bounds;
  meta.isSwapped = geom !== defHigh;
  meta.swappedFileName = meta.isSwapped ? info.fileName || 'custom-geometry' : null;

  const event = {
    id,
    geometry: geom,
    highGeometry: geom,
    fastGeometry: geom,
    metadata: meta,
    action: meta.isSwapped ? 'swap' : 'reset',
  };
  notifyPaletteChange(event);
  return event;
}

/**
 * Restore a brick ID back to its built-in procedural 'high' and 'fast' geometries.
 */
export function resetBrickGeometry(id) {
  const meta = getBrickMetadata(id);
  const defHigh = _defaultGeomsHigh.get(id);
  const defFast = _defaultGeomsFast.get(id);
  const prevHigh = _activeGeomsHigh.get(id);
  const prevFast = _activeGeomsFast.get(id);

  const toDispose = new Set();
  if (prevHigh && prevHigh !== defHigh && prevHigh !== defFast) toDispose.add(prevHigh);
  if (prevFast && prevFast !== defHigh && prevFast !== defFast) toDispose.add(prevFast);
  for (const g of toDispose) g.dispose();

  _activeGeomsHigh.set(id, defHigh);
  _activeGeomsFast.set(id, defFast);

  const highMetrics = computeGeometryMetrics(defHigh);
  const fastMetrics = computeGeometryMetrics(defFast);
  meta.triangleCount = highMetrics.triangleCount;
  meta.fastTriangleCount = fastMetrics.triangleCount;
  meta.dimensionsMm = highMetrics.dimensionsMm;
  meta.bounds = highMetrics.bounds;
  meta.isSwapped = false;
  meta.swappedFileName = null;

  const event = {
    id,
    geometry: defHigh,
    highGeometry: defHigh,
    fastGeometry: defFast,
    metadata: meta,
    action: 'reset',
  };
  notifyPaletteChange(event);
  return event;
}

// ---------------------------------------------------------------------------
// GLB / GLTF / STL File & URL Hot-Swap Loader
// ---------------------------------------------------------------------------

function extractMergedGeometryFromScene(root) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((node) => {
    if (node.isMesh && node.geometry && node.geometry.isBufferGeometry) {
      const cloned = node.geometry.clone();
      cloned.applyMatrix4(node.matrixWorld);
      parts.push(cloned);
    }
  });
  if (parts.length === 0) {
    throw new Error('Loaded GLB/GLTF file contains no renderable Mesh geometry.');
  }
  return mergeParts(parts);
}

function normalizeSwappedGeometry(geom, refGeom) {
  geom.computeBoundingBox();
  refGeom.computeBoundingBox();

  const srcSize = new THREE.Vector3();
  const refSize = new THREE.Vector3();
  const srcCenter = new THREE.Vector3();
  const refCenter = new THREE.Vector3();
  geom.boundingBox.getSize(srcSize);
  refGeom.boundingBox.getSize(refSize);
  geom.boundingBox.getCenter(srcCenter);
  refGeom.boundingBox.getCenter(refCenter);

  const srcMax = Math.max(srcSize.x, srcSize.y, srcSize.z);
  const refMax = Math.max(refSize.x, refSize.y, refSize.z);

  // Detect common CAD unit differences:
  // 1) Millimeter exports (extent > 5 m -> scale by 0.001)
  // 2) Small tabletop PLA exports or unit-normalized P=1.0 exports (scale uniformly to match target brick scale)
  let scale = 1.0;
  if (srcMax > 5.0) {
    scale = 0.001;
  }
  const scaledMax = srcMax * scale;
  if (scaledMax > 1e-6 && (scaledMax < refMax * 0.25 || scaledMax > refMax * 2.5)) {
    scale = refMax / srcMax;
  }

  // Center at origin, scale, then align to reference brick's canonical bounding box center
  geom.translate(-srcCenter.x, -srcCenter.y, -srcCenter.z);
  if (Math.abs(scale - 1.0) > 1e-4) {
    geom.scale(scale, scale, scale);
  }
  geom.translate(refCenter.x, refCenter.y, refCenter.z);
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Load a refined .glb, .gltf, or .stl model from a browser File/Blob or URL string
 * and hot-swap it into the live palette for the specified brick ID.
 */
export async function loadBrickFileAndSwap(id, fileOrUrl, options = {}) {
  getBrickMetadata(id); // validate ID upfront
  const autoNormalize = options.autoNormalize !== false;

  const isFileLike =
    typeof File !== 'undefined' && fileOrUrl instanceof File
      ? true
      : typeof Blob !== 'undefined' && fileOrUrl instanceof Blob;

  let fileName = options.fileName || '';
  let ext = '';
  let buffer = null;

  if (isFileLike) {
    fileName = fileName || fileOrUrl.name || 'uploaded-brick.glb';
    ext = fileName.split('.').pop().toLowerCase();
    buffer = await fileOrUrl.arrayBuffer();
  } else if (typeof fileOrUrl === 'string') {
    fileName = fileName || fileOrUrl.split('/').pop().split('?')[0] || 'remote-brick.glb';
    ext = fileName.split('.').pop().toLowerCase();
  } else {
    throw new TypeError('loadBrickFileAndSwap expects a File/Blob or URL string.');
  }

  let loadedGeom = null;

  if (ext === 'stl') {
    const loader = new STLLoader();
    if (buffer) {
      loadedGeom = loader.parse(buffer);
    } else {
      loadedGeom = await loader.loadAsync(fileOrUrl);
    }
    // Convert non-indexed & add clean planar UVs via mergeParts
    loadedGeom = mergeParts([loadedGeom]);
  } else if (ext === 'glb' || ext === 'gltf') {
    const loader = new GLTFLoader();
    const gltf = buffer
      ? await new Promise((resolve, reject) => loader.parse(buffer, '', resolve, reject))
      : await loader.loadAsync(fileOrUrl);
    loadedGeom = extractMergedGeometryFromScene(gltf.scene);
  } else {
    throw new Error(`Unsupported brick model format ".${ext}". Use .glb, .gltf, or .stl.`);
  }

  if (autoNormalize) {
    const refGeom = _defaultGeomsHigh.get(id);
    normalizeSwappedGeometry(loadedGeom, refGeom);
  }

  return swapBrickGeometry(id, loadedGeom, { fileName });
}
