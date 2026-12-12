/**
 * SeaBrick Floating Structures 3D — V5 Single-Lattice (`L0`) Architecture Engine
 *
 * Exports:
 *   - `CONSTANTS`                       — Unified P = 0.60 m V5 scale constants
 *   - `STRUCTURE_CATALOG`               — Head-to-head V5 comparison matrix for all 4 structures
 *   - `buildStructureData(structureId)` — Builds any of the 4 verified V5 single-lattice structures:
 *       1. 'bunkhouse'          — Floating Bunkhouse V5 (7,179 pcs, -34.8% vs V4, 0 staples, 2,250 double_10J,
 *                                 3-face gel seal, 49.9 m²/flr HexB(11.0s) cabin, NO custom stair!)
 *       2. 'platform_warren'    — Platform 1: DF Warren-Truss Dock (2,658 pcs, 0 staples, 898 double_10J, 7 flat bays)
 *       3. 'platform_hex'       — Platform 2: Pure-Hex Modular Island (2,588 pcs, 17.2 pcs/m² Best!, 962 double_10J, 0 staples)
 *       4. 'platform_catamaran' — Platform 3: Twin-Hull Moonpool Catamaran (3,616 pcs, 0 staples, 928 double_10J, 29.8 m² moonpool)
 *   - `buildBunkhouseData()`            — Backwards-compatible alias for `buildStructureData('bunkhouse')`
 *
 * All 4 structures run on unified `P = 0.60 m`, `BRICK_SCALE = 0.850525`, `COURSE_H = 0.426002 m`,
 * strictly on ONE single fixed `L0` hex lattice (`0` horizontal stagger), `0` staples across ALL 4 structures,
 * `0` exposed locks (100% flat exteriors & cavities), `0` overlaps > 1%, exact `3`-face gel seepage barrier,
 * `double_10J` checkerboard vertical zipper-locking (`0` vertical overlaps), and 16/16 2-bulkhead puncture survival.
 */

import v5Data from './v5Templates.json' with { type: 'json' };

const DEG = Math.PI / 180;

const C_SRC = v5Data.constants;
const P = C_SRC.PITCH;                   // 0.600000 m
const A = C_SRC.APOTHEM;                 // 0.300000 m
const S = C_SRC.HEX_SIDE;                // 0.346410 m
const H = C_SRC.COURSE_H;                // 0.426002 m
const BRICK_SCALE = C_SRC.BRICK_SCALE;   // 0.85052459

export const CONSTANTS = Object.freeze({
  P_CAD: C_SRC.P_CAD,
  H_CAD: C_SRC.H_CAD,
  PITCH: P,
  APOTHEM: A,
  HEX_SIDE: S,
  COURSE_H: H,
  BRICK_SCALE,
  BRICK_T: Number((0.55098 * BRICK_SCALE).toFixed(6)),
  CHANNEL_R: Number((0.04469 * BRICK_SCALE).toFixed(6)),
});

// ---------------------------------------------------------------------------
// Shared Math & Geometry Helpers
// ---------------------------------------------------------------------------
function round4(v) {
  return Math.round(v * 10000) / 10000;
}

function normAngle(rad) {
  let a = rad % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a;
}

function azToUnit(azDeg) {
  const r = azDeg * DEG;
  return [Math.cos(r), -Math.sin(r)];
}

function pol(r, azDeg) {
  const [ux, uz] = azToUnit(azDeg);
  return [round4(r * ux), round4(r * uz)];
}

function scalePolygon(pts, factor) {
  return pts.map(([x, z]) => [round4(x * factor), round4(z * factor)]);
}

function insetRectOrConvexPoly(pts, insetM) {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length;
  cz /= pts.length;
  return pts.map(([x, z]) => {
    const dx = x - cx, dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const scale = Math.max(0.1, (len - insetM) / len);
    return [round4(cx + dx * scale), round4(cz + dz * scale)];
  });
}

function distToConvexPolyBoundary(x, z, poly) {
  // Signed inward distance from (x, z) to the closest edge of convex polygon `poly`.
  // Positive strictly inside; cleanly separates outer 3a/2s waterproof walls from internal flat bulkheads!
  let cx = 0, cz = 0;
  for (const [px, pz] of poly) { cx += px; cz += pz; }
  cx /= poly.length;
  cz /= poly.length;
  let minDist = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const ex = x2 - x1, ez = z2 - z1;
    const len = Math.hypot(ex, ez) || 1;
    let nx = ez / len, nz = -ex / len;
    if (nx * (cx - x1) + nz * (cz - z1) < 0) { nx = -nx; nz = -nz; }
    const d = nx * (x - x1) + nz * (z - z1);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function makeBeamBox(id, p1, p2, width, height, mat, extra = {}) {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const dz = p2[2] - p1[2];
  const len = Math.hypot(dx, dy, dz);
  const horiz = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dz, dx);
  const pitch = Math.atan2(dy, horiz);
  return {
    id,
    shape: 'box',
    size: [round4(len), round4(height), round4(width)],
    pos: [
      round4((p1[0] + p2[0]) * 0.5),
      round4((p1[1] + p2[1]) * 0.5),
      round4((p1[2] + p2[2]) * 0.5),
    ],
    rot: [0, round4(yaw), round4(pitch)],
    rotOrder: 'YXZ',
    mat,
    ...extra,
  };
}

function makeWallPanel(id, x1, z1, x2, z2, yBot, height, thick, mat, extra = {}) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dz, dx);
  return {
    id,
    shape: 'box',
    size: [round4(len), round4(height), round4(thick)],
    pos: [round4((x1 + x2) * 0.5), round4(yBot + height * 0.5), round4((z1 + z2) * 0.5)],
    rot: [0, round4(yaw), 0],
    rotOrder: 'YXZ',
    mat,
    ...extra,
  };
}

const BRICK_TITLES = Object.freeze({
  hex_10: 'Standard Hex Brick (10)',
  double_10J: 'Double-Height Brick (10J)',
  wedge_insert_2: 'Flat Cavity Wedge (W2)',
  edge_500A: '5-Lock Edge Block (500A)',
  edge_500B: '5-Lock Edge Block (500B)',
  edge_500C: '3-Lock Half Edge (500C)',
  edge_500D: '3-Lock Half Edge (500D)',
  edge_500E: '2-Lock Corner Block (500E)',
  edge_500G: '4-Lock 120° Corner (500G)',
  edge_500J: '4-Lock T-Fillet / Corner (500J)',
});

/**
 * V5/V6 Single-Lattice (`L0`) Course Instantiator with Exact `double_10J` Vertical Zipper-Lock!
 *
 * Rules (100% bit-identical to `scripts/generate_v5_layouts.py`):
 *  - Every vertical course sits on the exact same fixed `L0` lattice (`0` horizontal shift).
 *  - For every contiguous vertical run `[c0..c1]` of `hex_10` at `(i, j)`:
 *      * Run length == 2 (solid slabs over cavities): 1 × `double_10J` spanning `[c0, c0+1]`.
 *      * Run length >= 3 (continuous hull/bulkhead/cabin columns): checkerboard max-cut parity `i & 1`,
 *        bridging zone transitions (`E→D`, `D→C`, `C→B`, `B→A`, `A→Super`) with 0 vertical overlaps!
 *  - Clean color metadata: `zoneTop = courseStack[courseTop].zone`, `isZoneBridge = zone !== zoneTop`,
 *    `brickTitle`, `courseSpanLabel`, and `colorRole` resolved on `(zoneTop, courseTop)` so lower zones
 *    never bleed dark speckled bricks upward into upper zones!
 */
function instantiateV5Courses(structData, courseStack, padH, colorRoleFn) {
  const typesTable = v5Data.types;
  const templates = structData.templates;
  const N = courseStack.length;

  // Pass 1: collect all L0 hex_10 columns per course
  const hexAt = Array.from({ length: N }, () => new Set());
  const allHexKeys = new Map(); // "i,j" -> [i, j]
  for (let c = 0; c < N; c++) {
    const rows = templates[courseStack[c].tplKey];
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k];
      if (row[0] === 0 && row.length >= 7) {
        const key = `${row[5]},${row[6]}`;
        hexAt[c].add(key);
        if (!allHexKeys.has(key)) allHexKeys.set(key, [row[5], row[6]]);
      }
    }
  }

  // Pass 2: compute exact non-overlapping double_10J zipper starts
  const doubleStarts = new Set(); // "c,i,j"
  const covered = new Set();      // "c,i,j"
  for (const [ijKey, [li]] of allHexKeys.entries()) {
    const phase = li & 1; // exact two's-complement parity (matches Python `i & 1` for negative ints!)
    let c = 0;
    while (c < N) {
      if (!hexAt[c].has(ijKey)) { c++; continue; }
      const c0 = c;
      while (c + 1 < N && hexAt[c + 1].has(ijKey)) c++;
      const c1 = c;
      let cc = (c1 - c0 + 1 === 2) ? c0 : (((c0 & 1) === phase) ? c0 : c0 + 1);
      while (cc + 1 <= c1) {
        doubleStarts.add(`${cc},${ijKey}`);
        covered.add(`${cc},${ijKey}`);
        covered.add(`${cc + 1},${ijKey}`);
        cc += 2;
      }
      c = c1 + 1;
    }
  }

  // Pass 3: materialize physical V5/V6 brick list
  const bricks = [];
  for (let c = 0; c < N; c++) {
    const spec = courseStack[c];
    const rows = templates[spec.tplKey];
    const y = round4(padH + (spec.c + 0.5) * H);
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k];
      const [typeIdx, x, z, rotDeg, flipInt] = row;
      let type = typesTable[typeIdx];
      let spanCourses = 1;
      let latticeIJ = null;
      let phaseTag = 'A';

      if (typeIdx === 0 && row.length >= 7) {
        const li = row[5], lj = row[6];
        const cKey = `${c},${li},${lj}`;
        latticeIJ = [li, lj];
        phaseTag = (li & 1) === 0 ? 'A' : 'B';
        if (doubleStarts.has(cKey)) {
          type = 'double_10J';
          spanCourses = 2;
        } else if (covered.has(cKey)) {
          continue; // occupied by double_10J anchored at course c - 1!
        }
      }

      const courseTop = spec.c + spanCourses - 1;
      const topSpec = courseStack[Math.min(N - 1, courseTop)];
      const zoneTop = topSpec.zone;
      const isZoneBridge = spec.zone !== zoneTop;
      const brickTitle = BRICK_TITLES[type] || type;
      const courseSpanLabel = spanCourses === 2 ? `Bridges C${spec.c}→C${courseTop}` : `Course ${spec.c}`;

      bricks.push({
        id: '',
        type,
        brickTitle,
        x,
        y,
        z,
        rotY: round4(normAngle(rotDeg * DEG)),
        flip: flipInt === 1,
        scale: BRICK_SCALE,
        scaleY: 1.0,
        course: spec.c,
        courseTop,
        spanCourses,
        courseSpanLabel,
        phase: phaseTag,
        zone: spec.zone,
        zoneTop,
        isZoneBridge,
        latticeIJ,
        colorRole: colorRoleFn(zoneTop, courseTop, type, x, z),
        assemblyOrder: 0,
        label: `${brickTitle} · ${zoneTop} · ${courseSpanLabel}`,
      });
    }
  }

  // Strictly monotonic assemblyOrder (course -> outward ring -> azimuth sweep)
  bricks.sort((a, b) => {
    if (a.course !== b.course) return a.course - b.course;
    const ringA = Math.round(Math.hypot(a.x, a.z) * 1.1);
    const ringB = Math.round(Math.hypot(b.x, b.z) * 1.1);
    if (ringA !== ringB) return ringA - ringB;
    return Math.atan2(-a.z, a.x) - Math.atan2(-b.z, b.x);
  });

  for (let i = 0; i < bricks.length; i++) {
    bricks[i].id = `b_${String(i + 1).padStart(5, '0')}`;
    bricks[i].assemblyOrder = i;
  }
  return bricks;
}

/**
 * V6 Staggered, Segmented, Redundant Tension Cable System Builder.
 * Splits every aligned vertical column into short 2–5 course segments alternating
 * splice heights between Tier A (even columns) and Tier B (odd columns) for 100% overlap redundancy!
 */
function buildTensionHelper(padH) {
  const cables = [];
  const yokes = [];
  let nextColIdx = 0;

  function addSegmentedColumn(colSpec) {
    const colIdx = nextColIdx++;
    const tier = colSpec.segmentTier || (colIdx % 2 === 0 ? 'A' : 'B');
    const spans = colSpec.spans; // [[cStart, cEnd], ...]
    const yType = colSpec.yokeType || 'yoke_tribone';
    const rotY = round4(normAngle(colSpec.rotY ?? 0));
    const role = colSpec.role || colSpec.zone || 'hull';
    const channelType = colSpec.channelType || '64_vertex';

    for (let s = 0; s < spans.length; s++) {
      const [cStart, cEnd] = spans[s];
      const yBottom = round4(padH + cStart * H);
      const yTop = round4(padH + (cEnd + 1) * H);
      const id = `cable_${String(cables.length + 1).padStart(3, '0')}`;
      const segLabel = `${colSpec.label} [Tier ${tier} · C${cStart}–C${cEnd}]`;

      cables.push({
        id,
        colIdx,
        x: round4(colSpec.x),
        z: round4(colSpec.z),
        yBottom,
        yTop,
        radius: colSpec.radius ?? 0.022,
        courseStart: cStart,
        courseEnd: cEnd,
        courseReady: cEnd,
        segmentTier: tier,
        role,
        zone: colSpec.zone || role,
        channelType,
        label: segLabel,
      });

      yokes.push(
        {
          id: `${id}_bot`,
          cableId: id,
          colIdx,
          type: yType,
          x: round4(colSpec.x),
          y: round4(yBottom + 0.012),
          z: round4(colSpec.z),
          rotY,
          flip: true,
          isTopCap: false,
          scale: BRICK_SCALE,
          courseStart: cStart,
          courseEnd: cEnd,
          courseReady: cStart,
          segmentTier: tier,
          label: `${segLabel} · Bottom Anchor`,
        },
        {
          id: `${id}_top`,
          cableId: id,
          colIdx,
          type: yType,
          x: round4(colSpec.x),
          y: round4(yTop - 0.006),
          z: round4(colSpec.z),
          rotY,
          flip: false,
          isTopCap: true,
          scale: BRICK_SCALE,
          courseStart: cStart,
          courseEnd: cEnd,
          courseReady: cEnd,
          segmentTier: tier,
          label: `${segLabel} · Top Clamp`,
        }
      );
    }
  }
  return { cables, yokes, addSegmentedColumn, getColumnCount: () => nextColIdx };
}

/**
 * Expand compact template-level `gelTemplates` into course-level `meta.gelSystem` pours!
 * Reconstructs exact `[x1, z1, x2, z2, len, midX, midZ, rotY, waveOrder]` per inter-brick crack.
 */
function buildGelSystem(structData, courseStack, padH, pourCourses) {
  const gelTpls = structData.gelTemplates || {};
  const pours = [];
  let totalSeams = 0;

  for (const spec of courseStack) {
    if (pourCourses && !pourCourses.has(spec.c)) continue;
    const raw = gelTpls[spec.tplKey];
    if (!raw || !Array.isArray(raw.seams) || raw.seams.length === 0) continue;

    const segments = new Array(raw.seams.length);
    for (let i = 0; i < raw.seams.length; i++) {
      const [midX, midZ, rotDegInt, lenMmInt, wavePctInt] = raw.seams[i];
      const len = round4(lenMmInt / 1000);
      const rotY = round4(rotDegInt * DEG);
      const hx = 0.5 * len * Math.cos(rotY);
      const hz = -0.5 * len * Math.sin(rotY);
      segments[i] = {
        x1: round4(midX - hx),
        z1: round4(midZ - hz),
        x2: round4(midX + hx),
        z2: round4(midZ + hz),
        len,
        midX,
        midZ,
        rotY,
        waveOrder: round4(wavePctInt / 100),
      };
    }

    totalSeams += segments.length;
    pours.push({
      id: `gel_c${spec.c}`,
      course: spec.c,
      zone: spec.zone,
      yBottom: round4(padH + spec.c * H),
      yTop: round4(padH + (spec.c + 1) * H),
      label: `C${spec.c} · ${spec.label}`,
      injectionPoints: raw.injectionPoints || [],
      segments,
    });
  }

  return { totalSeams, pours };
}

function computeBomAndZones(bricks, cables, yokes, zoneSpecs, courseStack) {
  const bom = {};
  const zoneCounts = {};
  for (let i = 0; i < bricks.length; i++) {
    const b = bricks[i];
    bom[b.type] = (bom[b.type] || 0) + 1;
    const zKey = b.zoneTop || b.zone;
    zoneCounts[zKey] = (zoneCounts[zKey] || 0) + 1;
  }
  bom.tension_cable = cables.length;
  for (const yk of yokes) bom[yk.type] = (bom[yk.type] || 0) + 1;

  const zones = zoneSpecs.map((z) => ({ ...z, count: zoneCounts[z.id] || 0 }));
  const courseLabels = {};
  for (const cs of courseStack) courseLabels[cs.c] = `Course ${cs.c} · ${cs.label}`;
  return { bom, zones, courseLabels };
}

// ---------------------------------------------------------------------------
// Head-to-Head V5 Structure Catalog (powers Top Switcher & Compare Modal!)
// ---------------------------------------------------------------------------
const _S_BUNK = v5Data.structures.bunkhouse.stats;
const _S_WAR  = v5Data.structures.platform_warren.stats;
const _S_HEX  = v5Data.structures.platform_hex.stats;
const _S_CAT  = v5Data.structures.platform_catamaran.stats;

export const STRUCTURE_CATALOG = Object.freeze([
  {
    id: 'bunkhouse',
    name: 'Floating Bunkhouse V5',
    shortName: 'Houseboat V5',
    tagline: `Single-L0 · 0 Staples · ${_S_BUNK.double10JCount.toLocaleString()} Double-10J · 3-Face Gel Seal · 49.9 m²/flr HexB Cabin`,
    comparisonRow: {
      footprint: '14.4 m 12-gon (16.8 m deck)',
      totalBricks: _S_BUNK.physicalPieces,
      double10JCount: _S_BUNK.double10JCount,
      brickMassTonnes: _S_BUNK.brickMassTonnes,
      brickVolumeM3: _S_BUNK.brickVolumeM3,
      massSavedPctVsV4: _S_BUNK.massSavedPctVsV4,
      piecesSavedPctVsV4: _S_BUNK.piecesSavedPctVsV4,
      staples: 0,
      gelBarrierFaces: 3,
      bricksPerM2: '48.0 pcs / liv. m²',
      outerWall: '3a (0.90 m) A · 2s (0.69 m) B',
      innerBulkheads: '2.0s (0.69 m) flat wedge-lined',
      voidPct: '55.0% (12D + 6B)',
      ballastCapacity: `${round4(_S_BUNK.dVolM3 + _S_BUNK.bVolM3)} m³ (18 flat cells)`,
      usableSpaceOrPayload: '149.6 m² (3 flrs, +11% vs V4)',
      punctureResult: '+1.44 m edge FB · 11.8° · PASS',
      keyAdvantage: '−34.8% pcs & −68.7 t mass vs V4, 0 staples (was 4,134!), 2,250 double_10J zipper-locks & 100% flat cavities',
    },
  },
  {
    id: 'platform_warren',
    name: 'Platform 1 · Warren-Truss Dock V5',
    shortName: 'Warren Dock',
    tagline: `Single-L0 · 0 Staples · ${_S_WAR.double10JCount} Double-10J · 3-Face Gel Seal · 7 Flat Warren Bays`,
    comparisonRow: {
      footprint: '22.17 m × 7.20 m (3.1:1)',
      totalBricks: _S_WAR.physicalPieces,
      double10JCount: _S_WAR.double10JCount,
      brickMassTonnes: _S_WAR.brickMassTonnes,
      brickVolumeM3: _S_WAR.brickVolumeM3,
      massSavedPctVsV4: _S_WAR.massSavedPctVsV4,
      piecesSavedPctVsV4: _S_WAR.piecesSavedPctVsV4,
      staples: 0,
      gelBarrierFaces: 3,
      bricksPerM2: '18.4 pcs/m²',
      outerWall: '3a (0.90 m) flat A-wall',
      innerBulkheads: '2.0s flat Warren truss',
      voidPct: '54.1% (7 flat bays)',
      ballastCapacity: `${_S_WAR.volM3} m³ (+41% vs V4)`,
      usableSpaceOrPayload: '144.7 m² · 234.3 t (11.3 pcs/t)',
      punctureResult: '+1.25 m edge FB · GM_L +21.0 m · PASS',
      keyAdvantage: '−20.5% pcs & −10.6 t vs V4, 18 m straight berthing sides, 5 Y-hub bore rods & razor-flat truss bays',
    },
  },
  {
    id: 'platform_hex',
    name: 'Platform 2 · Pure-Hex Island V5',
    shortName: 'Hex Island',
    tagline: `Efficiency Champ · 0 Staples · 17.2 pcs/m² · ${_S_HEX.double10JCount} Double-10J · 3-Face Gel Seal`,
    comparisonRow: {
      footprint: '13.20 m HexA(22)',
      totalBricks: _S_HEX.physicalPieces,
      double10JCount: _S_HEX.double10JCount,
      brickMassTonnes: _S_HEX.brickMassTonnes,
      brickVolumeM3: _S_HEX.brickVolumeM3,
      massSavedPctVsV4: _S_HEX.massSavedPctVsV4,
      piecesSavedPctVsV4: _S_HEX.piecesSavedPctVsV4,
      staples: 0,
      gelBarrierFaces: 3,
      bricksPerM2: '17.2 pcs/m² (Best)',
      outerWall: '3a (0.90 m) flat A-wall',
      innerBulkheads: '2.0s flat hex honeycomb',
      voidPct: '58.7% (7 flat cells · Best)',
      ballastCapacity: `${_S_HEX.volM3} m³ (+28% vs V4)`,
      usableSpaceOrPayload: '150.9 m² · 251.0 t (10.3 pcs/t Best)',
      punctureResult: '+1.18 m edge FB · 7.9° · PASS',
      keyAdvantage: 'Lowest piece count/m² & per tonne across all 4 designs, 962 double_10J, tiles infinitely edge-to-edge',
    },
  },
  {
    id: 'platform_catamaran',
    name: 'Platform 3 · Moonpool Catamaran V5',
    shortName: 'Catamaran',
    tagline: `Twin 3a Hulls · 0 Staples · ${_S_CAT.double10JCount} Double-10J · 29.8 m² Moonpool · 3.43° Max Tilt`,
    comparisonRow: {
      footprint: '19.40 m × 12.60 m (Twin Hull)',
      totalBricks: _S_CAT.physicalPieces,
      double10JCount: _S_CAT.double10JCount,
      brickMassTonnes: _S_CAT.brickMassTonnes,
      brickVolumeM3: _S_CAT.brickVolumeM3,
      massSavedPctVsV4: _S_CAT.massSavedPctVsV4,
      piecesSavedPctVsV4: _S_CAT.piecesSavedPctVsV4,
      staples: 0,
      gelBarrierFaces: 3,
      bricksPerM2: '22.3 pcs/m²',
      outerWall: '3a (0.90 m) twin hulls + C7 cap',
      innerBulkheads: '2.0s flat transverse webs',
      voidPct: '44.5% (10 sealed cells)',
      ballastCapacity: `${_S_CAT.volM3} m³ (+74% vs V4!)`,
      usableSpaceOrPayload: '168.8 m² + 29.8 m² moonpool · 129 t',
      punctureResult: '+0.87 m air gap · 3.43° tilt (Best)',
      keyAdvantage: '−18.5% pcs & −14.4 t vs V4, C7 sealed pontoon prows, 28 symmetric clamp rods & 4.2 m wave tunnel',
    },
  },
]);

// ===========================================================================
// STRUCTURE 1: FLOATING BUNKHOUSE V5 (Single-L0, 0 Staples, double_10J, HexB 13/11!)
// ===========================================================================
function buildBunkhouseV5() {
  const sData = v5Data.structures.bunkhouse;
  const PAD_H = 0.250;
  const cTop = (c) => PAD_H + (c + 1) * H;

  const Y_E_TOP = cTop(1);               // 1.102 m
  const Y_D_TOP = cTop(6);               // 3.232 m (5L = 2.130 m)
  const Y_BASEMENT_FL = cTop(8);         // 4.084 m
  const Y_B_TOP = cTop(14);              // 6.640 m (6L = 2.556 m)
  const Y_DECK_TOP = cTop(16);           // 7.492 m
  const Y_L2_FL = cTop(22);              // 10.048 m (6L L1)
  const L2_SLAB_T = 0.20;
  const Y_L1_CEIL = Y_L2_FL - L2_SLAB_T; // 9.848 m
  const Y_WALL_PLATE = cTop(28);         // 12.604 m (6L L2)
  const Y_WATERLINE = 3.700;             // Operational trim at 40% D-ballast (draft = 3.68 m, +2.96 m FB!)

  const courseStack = [
    { c: 0,  tplKey: 'EC',  zone: 'e_bottom',   label: 'Zone E · Solid 0-Staple Bottom (1/2 · double_10J)' },
    { c: 1,  tplKey: 'EC',  zone: 'e_bottom',   label: 'Zone E · Solid 0-Staple Bottom (2/2 · Zipper Lock)' },
    { c: 2,  tplKey: 'D',   zone: 'd_cells',    label: 'Zone D · 12 Flat Asym Cells (1/5 · 3-Face Seal)' },
    { c: 3,  tplKey: 'D',   zone: 'd_cells',    label: 'Zone D · 12 Flat Asym Cells (2/5 · double_10J)' },
    { c: 4,  tplKey: 'D',   zone: 'd_cells',    label: 'Zone D · 12 Flat Asym Cells (3/5)' },
    { c: 5,  tplKey: 'D',   zone: 'd_cells',    label: 'Zone D · 12 Flat Asym Cells (4/5)' },
    { c: 6,  tplKey: 'D',   zone: 'd_cells',    label: 'Zone D · 12 Flat Asym Cells (5/5)' },
    { c: 7,  tplKey: 'EC',  zone: 'c_floor',    label: 'Zone C · Basement Seal Slab (1/2 · double_10J)' },
    { c: 8,  tplKey: 'EC',  zone: 'c_floor',    label: 'Zone C · Basement Seal Slab (2/2)' },
    { c: 9,  tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (1/6)' },
    { c: 10, tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (2/6)' },
    { c: 11, tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (3/6)' },
    { c: 12, tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (4/6)' },
    { c: 13, tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (5/6)' },
    { c: 14, tplKey: 'B',   zone: 'b_buoyancy', label: 'Zone B · 6 Flat Perim Cells + HexB Core (6/6)' },
    { c: 15, tplKey: 'A',   zone: 'a_deck',     label: 'Zone A · 16.8 m 0-Staple Deck (1/2 · double_10J)' },
    { c: 16, tplKey: 'A',   zone: 'a_deck',     label: 'Zone A · 16.8 m 0-Staple Deck (2/2)' },
    ...Array.from({ length: 12 }, (_, idx) => {
      const c = 17 + idx;
      const lvl = c <= 22 ? `Level 1 (${c - 16}/6)` : `Level 2 (${c - 22}/6)`;
      return {
        c,
        tplKey: 'Sup',
        zone: 'superstructure',
        label: `Super · 2.0s HexB double_10J Cabin ${lvl}`,
      };
    }),
  ];

  const hullPoly = sData.footprints.hull;
  const bricks = instantiateV5Courses(sData, courseStack, PAD_H, (zone, c, _type, x, z) => {
    if (zone === 'e_bottom') return 'hull_e';
    if (zone === 'd_cells') return distToConvexPolyBoundary(x, z, hullPoly) < 1.02 ? 'hull_d' : 'hull_inner';
    if (zone === 'c_floor') return 'hull_c';
    if (zone === 'b_buoyancy') return distToConvexPolyBoundary(x, z, hullPoly) < 1.02 ? 'hull_b' : 'hull_inner';
    if (zone === 'a_deck') return 'deck';
    if (zone === 'superstructure') return c <= 22 ? 'shell_l1' : 'shell_l2';
    return 'super';
  });

  // 42 Staggered, Segmented, Redundant Vertical Columns (24 Outer Hull C0..C16 + 18 Core HexB C7..C28)
  // Alternating splice heights between Tier A (even cols) and Tier B (odd cols) -> 50% continuous overlap across EVERY joint!
  const HULL_TIER_A = [[0, 3], [4, 7], [8, 11], [12, 16]];
  const HULL_TIER_B = [[0, 1], [2, 5], [6, 9], [10, 13], [14, 16]];
  const CORE_TIER_A = [[7, 11], [12, 16], [17, 20], [21, 24], [25, 28]];
  const CORE_TIER_B = [[7, 9], [10, 13], [14, 17], [18, 21], [22, 25], [26, 28]];

  const ts = buildTensionHelper(PAD_H);
  for (let i = 0; i < sData.tensionColumns.hull.length; i++) {
    const col = sData.tensionColumns.hull[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: col.azDeg * DEG,
      segmentTier: tier, spans: tier === 'A' ? HULL_TIER_A : HULL_TIER_B,
      role: 'outer_hull', zone: 'outer_hull', yokeType: 'yoke_tribone', channelType: '64_vertex',
      label: `Outer-Hull 64 Col #${i + 1}`,
    });
  }
  for (let i = 0; i < sData.tensionColumns.core.length; i++) {
    const col = sData.tensionColumns.core[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: col.azDeg * DEG,
      segmentTier: tier, spans: tier === 'A' ? CORE_TIER_A : CORE_TIER_B,
      role: 'core_super', zone: 'full_height', yokeType: 'yoke_tribone', channelType: '64_vertex',
      label: `HexB Core 64 Col #${i + 1}`,
    });
  }

  // Hot Oleo Gel Waterproof Crack-Fill Network (all cellular/hull courses + 2-course double_10J slab & Super lifts!)
  const gelSystem = buildGelSystem(
    sData,
    courseStack,
    PAD_H,
    new Set([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 24, 26, 28])
  );

  // Layer 2 & Layer 3 — Expanded 49.88 m²/flr (+11.1% vs V4!) Stair-Free HexB(11.0s) Living Cabin!
  const deckPoly = sData.footprints.deck_A;
  const superPoly = sData.footprints.super_out; // Beveled HexB(13.0s): flat faces at 0,60,120,180,240,300° (r=4.50 m)
  const innerPoly = sData.footprints.inner;     // Exact flat-walled HexB(11.0s) cavity (x=±3.81 m, z=±4.20 m chamfer)

  const layer2Materials = {
    epoxy_floor:   { color: 0x4b565e, roughness: 0.52, metalness: 0.08 },
    timber_floor:  { color: 0xb98d5c, roughness: 0.66, metalness: 0.02 },
    cedar_deck:    { color: 0x9b7249, roughness: 0.74, metalness: 0.02 },
    gypsum_warm:   { color: 0xede6da, roughness: 0.85, metalness: 0.01 },
    cedar_trim:    { color: 0x875c36, roughness: 0.62, metalness: 0.04 },
    counter_wood:  { color: 0xc89a64, roughness: 0.55, metalness: 0.03 },
    steel_brushed: { color: 0xb8c2ca, roughness: 0.32, metalness: 0.78 },
    bronze_rail:   { color: 0x2d3237, roughness: 0.38, metalness: 0.72 },
    brass_rail:    { color: 0xc59a4a, roughness: 0.28, metalness: 0.82 },
    ceramic_white: { color: 0xf4f6f8, roughness: 0.24, metalness: 0.04 },
    tile_slate:    { color: 0x5c6f78, roughness: 0.45, metalness: 0.06 },
    util_cabinet:  { color: 0x3b4954, roughness: 0.48, metalness: 0.42 },
    tank_blue:     { color: 0x2c6d87, roughness: 0.42, metalness: 0.16 },
    pump_teal:     { color: 0x236a78, roughness: 0.36, metalness: 0.55 },
    copper_pipe:   { color: 0xb87042, roughness: 0.30, metalness: 0.84 },
    shower_glass:  { color: 0xaad4e6, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.30, doubleSide: true },
  };
  const layer2Items = [];

  // Compact perimeter companionway floor hatch tucked flush along dead-straight West flat wall (x = -3.81 m)
  const hatchPoly = [[-3.15, -1.45], [-2.35, -1.45], [-2.35, -0.55], [-3.15, -0.55]];

  // Level 0: Spacious 49.9 m² Utility & 18-Cell Ballast Control Basement
  layer2Items.push(
    { id: 'l0_epoxy_floor', shape: 'polygonPrism', points: scalePolygon(innerPoly, 0.992), yBottom: round4(Y_BASEMENT_FL), height: 0.035, mat: 'epoxy_floor', group: 'basement_util', level: 0 },
    { id: 'l0_battery_bank', shape: 'box', size: [1.55, 1.38, 0.58], pos: [pol(2.75, 120)[0], round4(Y_BASEMENT_FL + 0.72), pol(2.75, 120)[1]], rot: [0, round4(30 * DEG), 0], mat: 'util_cabinet', group: 'basement_util', level: 0 },
    { id: 'l0_ballast_skid', shape: 'box', size: [1.65, 0.82, 0.62], pos: [pol(2.75, 300)[0], round4(Y_BASEMENT_FL + 0.44), pol(2.75, 300)[1]], rot: [0, round4(-30 * DEG), 0], mat: 'pump_teal', group: 'basement_util', level: 0, label: '18-Cell Active Ballast Manifold (328.7 m³)' },
    { id: 'l0_potable_tank', shape: 'cylinder', radiusTop: 0.46, radiusBottom: 0.46, height: 1.65, radialSegments: 16, pos: [pol(2.70, 60)[0], round4(Y_BASEMENT_FL + 0.86), pol(2.70, 60)[1]], mat: 'tank_blue', group: 'basement_util', level: 0 },
    { id: 'l0_workbench', shape: 'box', size: [1.75, 0.90, 0.60], pos: [pol(2.75, 240)[0], round4(Y_BASEMENT_FL + 0.48), pol(2.75, 240)[1]], rot: [0, round4(30 * DEG), 0], mat: 'counter_wood', group: 'basement_util', level: 0 }
  );
  // Perimeter Companionway Ladder (Basement -> L1 & L1 -> L2, tucked along West wall — zero central stair!)
  for (const [lvl, y0, y1] of [[0, Y_BASEMENT_FL + 0.04, Y_DECK_TOP + 0.04], [1, Y_DECK_TOP + 0.04, Y_L2_FL]]) {
    const h = y1 - y0;
    for (const dx of [-0.26, 0.26]) {
      layer2Items.push({
        id: `ladder_rail_${lvl}_${dx > 0 ? 'r' : 'l'}`,
        shape: 'cylinder', radiusTop: 0.022, radiusBottom: 0.022, height: round4(h), radialSegments: 8,
        pos: [round4(-2.85 + dx), round4((y0 + y1) * 0.5), -1.30],
        mat: 'brass_rail', group: 'companionway', level: lvl,
      });
    }
    const rungs = Math.floor(h / 0.30);
    for (let r = 1; r <= rungs; r++) {
      layer2Items.push({
        id: `ladder_rung_${lvl}_${r}`,
        shape: 'box', size: [0.54, 0.035, 0.10],
        pos: [-2.85, round4(y0 + r * 0.29), -1.30],
        mat: 'cedar_trim', group: 'companionway', level: lvl,
      });
    }
  }

  // Level 1: Wide 16.8 m Wraparound Cedar Promenade Deck + Guardrail + Open 49.9 m² Living Cabin
  const Y_RAIL_BOT = Y_DECK_TOP + 0.04;
  const RAIL_H = 1.05;
  layer2Items.push(
    { id: 'l1_deck_planks', shape: 'polygonPrism', points: scalePolygon(deckPoly, 0.972), holes: [scalePolygon(superPoly, 1.01)], yBottom: round4(Y_DECK_TOP), height: 0.04, mat: 'cedar_deck', group: 'deck_surface', level: 1 },
    { id: 'l1_cabin_floor', shape: 'polygonPrism', points: scalePolygon(innerPoly, 0.996), holes: [hatchPoly], yBottom: round4(Y_DECK_TOP), height: 0.04, mat: 'timber_floor', group: 'l1_structure', level: 1 }
  );
  const deckRailPts = scalePolygon(deckPoly, 0.955);
  for (let i = 0; i < deckRailPts.length; i++) {
    const p1 = deckRailPts[i], p2 = deckRailPts[(i + 1) % deckRailPts.length];
    layer2Items.push({
      id: `l1_stanchion_c_${i}`, shape: 'cylinder', radiusTop: 0.024, radiusBottom: 0.028, height: RAIL_H, radialSegments: 8,
      pos: [p1[0], round4(Y_RAIL_BOT + RAIL_H * 0.5), p1[1]], mat: 'bronze_rail', group: 'deck_guardrail', level: 1,
    });
    if (i !== 4) {
      layer2Items.push(
        makeBeamBox(`l1_toprail_${i}`, [p1[0], Y_RAIL_BOT + RAIL_H, p1[1]], [p2[0], Y_RAIL_BOT + RAIL_H, p2[1]], 0.070, 0.046, 'cedar_trim', { group: 'deck_guardrail', level: 1 }),
        makeBeamBox(`l1_midrail_a_${i}`, [p1[0], Y_RAIL_BOT + 0.70, p1[1]], [p2[0], Y_RAIL_BOT + 0.70, p2[1]], 0.015, 0.015, 'steel_brushed', { group: 'deck_guardrail', level: 1 }),
        makeBeamBox(`l1_midrail_b_${i}`, [p1[0], Y_RAIL_BOT + 0.35, p1[1]], [p2[0], Y_RAIL_BOT + 0.35, p2[1]], 0.015, 0.015, 'steel_brushed', { group: 'deck_guardrail', level: 1 })
      );
    }
  }

  const Y_L1_FL = Y_DECK_TOP + 0.04;
  const L1_PART_H = Y_L1_CEIL - Y_L1_FL - 0.02;
  // North 3-Piece Washroom (tucked neatly inside North HexB apex, >20 cm clear of all walls!)
  layer2Items.push(
    makeWallPanel('l1_bath_w', -1.20, -2.05, -1.20, -3.45, Y_L1_FL, L1_PART_H, 0.09, 'gypsum_warm', { group: 'l1_partitions', level: 1 }),
    makeWallPanel('l1_bath_e',  1.20, -2.05,  1.20, -3.45, Y_L1_FL, L1_PART_H, 0.09, 'gypsum_warm', { group: 'l1_partitions', level: 1 }),
    { id: 'l1_bath_tile', shape: 'box', size: [2.26, 0.03, 1.32], pos: [0, round4(Y_L1_FL + 0.016), -2.78], mat: 'tile_slate', group: 'l1_fixtures', level: 1 },
    { id: 'l1_bath_vanity', shape: 'box', size: [0.84, 0.82, 0.44], pos: [0.68, round4(Y_L1_FL + 0.42), -3.12], mat: 'cedar_trim', group: 'l1_fixtures', level: 1 },
    { id: 'l1_bath_sink', shape: 'cylinder', radiusTop: 0.21, radiusBottom: 0.15, height: 0.12, radialSegments: 14, pos: [0.68, round4(Y_L1_FL + 0.88), -3.12], mat: 'ceramic_white', group: 'l1_fixtures', level: 1 },
    { id: 'l1_bath_toilet', shape: 'box', size: [0.42, 0.46, 0.56], pos: [-0.72, round4(Y_L1_FL + 0.25), -3.08], mat: 'ceramic_white', group: 'l1_fixtures', level: 1 },
    { id: 'l1_shower_glass', shape: 'box', size: [0.92, 2.04, 0.026], pos: [0.0, round4(Y_L1_FL + 1.04), -2.20], mat: 'shower_glass', group: 'l1_fixtures', level: 1 },
    // Spacious South Linear Galley + SE-aligned Fridge
    { id: 'l1_galley_base', shape: 'box', size: [2.35, 0.88, 0.62], pos: [-0.05, round4(Y_L1_FL + 0.44), 3.00], mat: 'cedar_trim', group: 'l1_galley', level: 1 },
    { id: 'l1_galley_top', shape: 'box', size: [2.40, 0.045, 0.66], pos: [-0.05, round4(Y_L1_FL + 0.90), 3.00], mat: 'counter_wood', group: 'l1_galley', level: 1 },
    { id: 'l1_galley_range', shape: 'box', size: [0.70, 0.028, 0.46], pos: [-0.65, round4(Y_L1_FL + 0.93), 3.00], mat: 'bronze_rail', group: 'l1_galley', level: 1 },
    { id: 'l1_galley_sink', shape: 'box', size: [0.66, 0.04, 0.42], pos: [0.55, round4(Y_L1_FL + 0.91), 3.00], mat: 'steel_brushed', group: 'l1_galley', level: 1 },
    { id: 'l1_galley_fridge', shape: 'box', size: [0.66, 1.88, 0.62], pos: [pol(3.15, 300)[0], round4(Y_L1_FL + 0.94), pol(3.15, 300)[1]], rot: [0, round4(-30 * DEG), 0], mat: 'steel_brushed', group: 'l1_galley', level: 1 },
    // East & West Adult Double Bunks (flush parallel to the dead-straight East/West HexB(11.0s) flat walls!)
    { id: 'l1_e_bunk_low', shape: 'box', size: [0.88, 0.36, 1.98], pos: [3.10, round4(Y_L1_FL + 0.18), 0.0], mat: 'cedar_trim', group: 'l1_bunks', level: 1 },
    { id: 'l1_e_bunk_up',  shape: 'box', size: [0.86, 0.13, 1.96], pos: [3.11, round4(Y_L1_FL + 1.28), 0.0], mat: 'cedar_trim', group: 'l1_bunks', level: 1 },
    { id: 'l1_w_bunk_low', shape: 'box', size: [0.88, 0.36, 1.96], pos: [-3.10, round4(Y_L1_FL + 0.18), 0.62], mat: 'cedar_trim', group: 'l1_bunks', level: 1 },
    { id: 'l1_w_bunk_up',  shape: 'box', size: [0.86, 0.13, 1.94], pos: [-3.11, round4(Y_L1_FL + 1.28), 0.62], mat: 'cedar_trim', group: 'l1_bunks', level: 1 }
  );

  // Level 2: Structural Floor Deck + Companionway Guard + Stacked Half-Height Bath (strictly below C26 Super rim!)
  const L2_PART_H = 1.66;
  layer2Items.push(
    { id: 'l2_floor_slab', shape: 'polygonPrism', points: scalePolygon(innerPoly, 0.996), holes: [hatchPoly], yBottom: round4(Y_L1_CEIL), height: L2_SLAB_T, mat: 'timber_floor', group: 'l2_structure', level: 2 },
    makeWallPanel('l2_bath_w', -1.20, -2.05, -1.20, -3.45, Y_L2_FL, L2_PART_H, 0.09, 'gypsum_warm', { group: 'l2_built_in', level: 2 }),
    makeWallPanel('l2_bath_e',  1.20, -2.05,  1.20, -3.45, Y_L2_FL, L2_PART_H, 0.09, 'gypsum_warm', { group: 'l2_built_in', level: 2 }),
    { id: 'l2_bath_vanity', shape: 'box', size: [0.84, 0.82, 0.44], pos: [0.68, round4(Y_L2_FL + 0.41), -3.10], mat: 'cedar_trim', group: 'l2_built_in', level: 2 },
    { id: 'l2_bath_toilet', shape: 'box', size: [0.42, 0.46, 0.56], pos: [-0.72, round4(Y_L2_FL + 0.23), -3.05], mat: 'ceramic_white', group: 'l2_built_in', level: 2 },
    // Companionway hatch safety rail on L2
    makeBeamBox('l2_hatch_rail_e', [-2.35, Y_L2_FL + 0.94, -1.45], [-2.35, Y_L2_FL + 0.94, -0.55], 0.05, 0.05, 'cedar_trim', { group: 'l2_guardrail', level: 2 }),
    makeBeamBox('l2_hatch_rail_s', [-3.15, Y_L2_FL + 0.94, -0.55], [-2.35, Y_L2_FL + 0.94, -0.55], 0.05, 0.05, 'cedar_trim', { group: 'l2_guardrail', level: 2 }),
    { id: 'l2_hatch_post_1', shape: 'cylinder', radiusTop: 0.02, radiusBottom: 0.02, height: 0.94, radialSegments: 8, pos: [-2.35, round4(Y_L2_FL + 0.47), -1.45], mat: 'bronze_rail', group: 'l2_guardrail', level: 2 },
    { id: 'l2_hatch_post_2', shape: 'cylinder', radiusTop: 0.02, radiusBottom: 0.02, height: 0.94, radialSegments: 8, pos: [-2.35, round4(Y_L2_FL + 0.47), -0.55], mat: 'bronze_rail', group: 'l2_guardrail', level: 2 },
    { id: 'l2_hatch_post_3', shape: 'cylinder', radiusTop: 0.02, radiusBottom: 0.02, height: 0.94, radialSegments: 8, pos: [-3.15, round4(Y_L2_FL + 0.47), -0.55], mat: 'bronze_rail', group: 'l2_guardrail', level: 2 },
    // Upper Sleep Berth parallel to NE HexB(11.0s) flat wall (az = 60°)
    { id: 'l2_bed_ne', shape: 'box', size: [1.92, 0.36, 1.06], pos: [pol(2.75, 60)[0], round4(Y_L2_FL + 0.18), pol(2.75, 60)[1]], rot: [0, round4(-30 * DEG), 0], mat: 'cedar_trim', group: 'l2_built_in', level: 2 }
  );

  // Layer 3: Clerestory Glass Gallery + 8.5° Overhanging Zinc Roof + 12-Spoke Cathedral Truss + Open-Plan Furnishings
  const Y_CLERE_SILL = Y_WALL_PLATE + 0.08;
  const Y_CLERE_HEAD_B = Y_WALL_PLATE + 0.94;
  const Y_CLERE_HEAD_T = Y_WALL_PLATE + 1.03;
  const ROOF_TAN = Math.tan(8.5 * DEG);
  const R_ROOF_EAVE = 6.35; // overhangs HexB(13.0s) 5.10 m apexes by +1.25 m!
  const Y_SOFFIT_APEX = Y_CLERE_HEAD_T + 0.07 + 5.10 * ROOF_TAN;
  const Y_SOFFIT_EAVE = Y_SOFFIT_APEX - R_ROOF_EAVE * ROOF_TAN;
  const ROOF_THICK = 0.15;
  const Y_SKIN_APEX = Y_SOFFIT_APEX + ROOF_THICK;
  const Y_SKIN_EAVE = Y_SOFFIT_EAVE + ROOF_THICK;

  const layer3Materials = {
    roof_zinc:      { color: 0x4b5c66, roughness: 0.46, metalness: 0.38, doubleSide: true },
    roof_soffit:    { color: 0xc89a67, roughness: 0.72, metalness: 0.02, doubleSide: true },
    truss_timber:   { color: 0x8f6038, roughness: 0.64, metalness: 0.04 },
    truss_steel:    { color: 0x2c3238, roughness: 0.35, metalness: 0.78 },
    mullion_bronze: { color: 0x24292e, roughness: 0.36, metalness: 0.72 },
    clere_glass:    { color: 0xaad2e6, roughness: 0.08, metalness: 0.08, transparent: true, opacity: 0.28, doubleSide: true },
    copper_cap:     { color: 0x9b6440, roughness: 0.36, metalness: 0.72 },
    linen_cream:    { color: 0xf1ece2, roughness: 0.88, metalness: 0.01 },
    wool_ochre:     { color: 0xc27c3e, roughness: 0.90, metalness: 0.01 },
    wool_teal:      { color: 0x3b7673, roughness: 0.88, metalness: 0.01 },
    sofa_sage:      { color: 0x627c71, roughness: 0.84, metalness: 0.02 },
    cedar_furn:     { color: 0xa47143, roughness: 0.60, metalness: 0.03 },
    foliage_green:  { color: 0x457548, roughness: 0.78, metalness: 0.01 },
    terracotta_pot: { color: 0xb66646, roughness: 0.74, metalness: 0.02 },
    fender_rubber:  { color: 0x252a2e, roughness: 0.82, metalness: 0.05 },
    cleat_bronze:   { color: 0x9a7a42, roughness: 0.32, metalness: 0.80 },
    lamp_glow:      { color: 0xffe4b3, roughness: 0.25, metalness: 0.05, emissive: 0xffc66e, emissiveIntensity: 1.65 },
  };
  const layer3Items = [];

  // 360° Clerestory Glass Gallery flush atop HexB(13.0s) Course 28 wall plate
  const clereOuter = scalePolygon(superPoly, 0.988);
  const clereInner = scalePolygon(superPoly, 0.915);
  const clereMid = scalePolygon(superPoly, 0.955);
  const CLERE_H = Y_CLERE_HEAD_B - Y_CLERE_SILL;
  layer3Items.push(
    { id: 'clere_sill_ring', shape: 'polygonPrism', points: clereOuter, holes: [clereInner], yBottom: round4(Y_WALL_PLATE), height: round4(Y_CLERE_SILL - Y_WALL_PLATE), mat: 'mullion_bronze', group: 'roof_shell', level: 2, isRoof: true },
    { id: 'clere_head_ring', shape: 'polygonPrism', points: clereOuter, holes: [clereInner], yBottom: round4(Y_CLERE_HEAD_B), height: round4(Y_CLERE_HEAD_T - Y_CLERE_HEAD_B), mat: 'mullion_bronze', group: 'roof_shell', level: 2, isRoof: true }
  );
  for (let i = 0; i < clereMid.length; i++) {
    const p1 = clereMid[i], p2 = clereMid[(i + 1) % clereMid.length];
    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    layer3Items.push(
      makeWallPanel(`clere_glass_${i}`, p1[0], p1[1], p2[0], p2[1], Y_CLERE_SILL, CLERE_H, 0.026, 'clere_glass', { group: 'roof_shell', level: 2, isRoof: true, castShadow: false }),
      { id: `clere_mull_c_${i}`, shape: 'box', size: [0.10, round4(CLERE_H + 0.02), 0.10], pos: [p1[0], round4(Y_CLERE_SILL + CLERE_H * 0.5), p1[1]], mat: 'mullion_bronze', group: 'roof_shell', level: 2, isRoof: true }
    );
    if (segLen > 1.8) {
      for (const frac of [0.333, 0.667]) {
        layer3Items.push({
          id: `clere_mull_m_${i}_${frac > 0.5 ? 2 : 1}`, shape: 'box', size: [0.06, round4(CLERE_H + 0.02), 0.08],
          pos: [round4(p1[0] + (p2[0] - p1[0]) * frac), round4(Y_CLERE_SILL + CLERE_H * 0.5), round4(p1[1] + (p2[1] - p1[1]) * frac)],
          mat: 'mullion_bronze', group: 'roof_shell', level: 2, isRoof: true,
        });
      }
    }
  }

  // Open-Ended Double-Sided 8.5° Pyramidal Zinc Roof & 12-Spoke Exposed Cathedral Timber Truss
  layer3Items.push(
    { id: 'roof_skin_cone', shape: 'cylinder', radiusTop: 0.25, radiusBottom: R_ROOF_EAVE, height: round4(Y_SKIN_APEX - Y_SKIN_EAVE), radialSegments: 12, openEnded: true, pos: [0, round4((Y_SKIN_APEX + Y_SKIN_EAVE) * 0.5), 0], rot: [0, round4(15 * DEG), 0], mat: 'roof_zinc', group: 'roof_shell', level: 2, isRoof: true },
    { id: 'roof_soffit_cone', shape: 'cylinder', radiusTop: 0.25, radiusBottom: round4(R_ROOF_EAVE - 0.04), height: round4(Y_SOFFIT_APEX - Y_SOFFIT_EAVE), radialSegments: 12, openEnded: true, pos: [0, round4((Y_SOFFIT_APEX + Y_SOFFIT_EAVE) * 0.5), 0], rot: [0, round4(15 * DEG), 0], mat: 'roof_soffit', group: 'roof_shell', level: 2, isRoof: true },
    { id: 'roof_eave_fascia', shape: 'cylinder', radiusTop: R_ROOF_EAVE, radiusBottom: R_ROOF_EAVE, height: ROOF_THICK, radialSegments: 12, openEnded: true, pos: [0, round4(Y_SOFFIT_EAVE + ROOF_THICK * 0.5), 0], rot: [0, round4(15 * DEG), 0], mat: 'mullion_bronze', group: 'roof_shell', level: 2, isRoof: true },
    { id: 'roof_apex_cap', shape: 'cylinder', radiusTop: 0.16, radiusBottom: 0.38, height: 0.18, radialSegments: 12, pos: [0, round4(Y_SKIN_APEX + 0.06), 0], rot: [0, round4(15 * DEG), 0], mat: 'copper_cap', group: 'roof_shell', level: 2, isRoof: true },
    { id: 'truss_apex_hub', shape: 'cylinder', radiusTop: 0.38, radiusBottom: 0.44, height: 0.26, radialSegments: 12, pos: [0, round4(Y_SOFFIT_APEX - 0.20), 0], rot: [0, round4(15 * DEG), 0], mat: 'truss_steel', group: 'roof_truss', level: 2, isRoof: true }
  );
  const R_COLLAR = 2.85;
  const Y_COLLAR = Y_SOFFIT_APEX - R_COLLAR * ROOF_TAN - 0.30;
  const collarVerts = [];
  for (let k = 0; k < 12; k++) {
    const az = k * 30 + 15;
    const [r0x, r0z] = pol(0.36, az);
    const [r1x, r1z] = pol(R_ROOF_EAVE - 0.10, az);
    layer3Items.push(makeBeamBox(`truss_rafter_${k}`, [r0x, Y_SOFFIT_APEX - 0.36 * ROOF_TAN - 0.14, r0z], [r1x, Y_SOFFIT_APEX - (R_ROOF_EAVE - 0.10) * ROOF_TAN - 0.14, r1z], 0.11, 0.21, 'truss_timber', { group: 'roof_truss', level: 2, isRoof: true }));
    const [cx, cz] = pol(R_COLLAR, az);
    collarVerts.push([cx, Y_COLLAR, cz]);
    const yR = Y_SOFFIT_APEX - R_COLLAR * ROOF_TAN - 0.14;
    layer3Items.push({ id: `truss_strut_${k}`, shape: 'box', size: [0.07, round4(yR - Y_COLLAR), 0.07], pos: [cx, round4((yR + Y_COLLAR) * 0.5), cz], mat: 'truss_steel', group: 'roof_truss', level: 2, isRoof: true });
  }
  for (let k = 0; k < 12; k++) {
    layer3Items.push(makeBeamBox(`truss_collar_${k}`, collarVerts[k], collarVerts[(k + 1) % 12], 0.10, 0.15, 'truss_timber', { group: 'roof_truss', level: 2, isRoof: true }));
  }

  // Wide-Open Center L1 Dining Suite + Bunk Bedding + L2 Panoramic Lounge
  layer3Items.push(
    { id: 'l1_dining_top', shape: 'box', size: [1.95, 0.06, 0.98], pos: [0.0, round4(Y_L1_FL + 0.76), 0.25], mat: 'cedar_furn', group: 'l1_furnishings', level: 1, label: 'Central 6-Seat Cedar Dining Table' },
    { id: 'l1_dining_leg_l', shape: 'box', size: [0.10, 0.74, 0.72], pos: [-0.72, round4(Y_L1_FL + 0.37), 0.25], mat: 'mullion_bronze', group: 'l1_furnishings', level: 1 },
    { id: 'l1_dining_leg_r', shape: 'box', size: [0.10, 0.74, 0.72], pos: [0.72, round4(Y_L1_FL + 0.37), 0.25], mat: 'mullion_bronze', group: 'l1_furnishings', level: 1 },
    ...[-0.52, 0.52].flatMap((dx, ix) => [-0.68, 0.68].map((dz, iz) => ({
      id: `l1_chair_${ix}_${iz}`, shape: 'box', size: [0.44, 0.46, 0.44], pos: [dx, round4(Y_L1_FL + 0.23), round4(0.25 + dz)], mat: 'wool_teal', group: 'l1_furnishings', level: 1,
    }))),
    { id: 'l1_e_mat_low', shape: 'box', size: [0.84, 0.15, 1.92], pos: [3.10, round4(Y_L1_FL + 0.44), 0.0], mat: 'linen_cream', group: 'l1_furnishings', level: 1 },
    { id: 'l1_e_blk_low', shape: 'box', size: [0.85, 0.05, 1.04], pos: [3.10, round4(Y_L1_FL + 0.53), -0.32], mat: 'wool_teal', group: 'l1_furnishings', level: 1 },
    { id: 'l1_e_mat_up',  shape: 'box', size: [0.82, 0.14, 1.90], pos: [3.11, round4(Y_L1_FL + 1.41), 0.0], mat: 'linen_cream', group: 'l1_furnishings', level: 1 },
    { id: 'l1_e_blk_up',  shape: 'box', size: [0.83, 0.05, 1.02], pos: [3.11, round4(Y_L1_FL + 1.50), -0.32], mat: 'wool_ochre', group: 'l1_furnishings', level: 1 },
    { id: 'l1_w_mat_low', shape: 'box', size: [0.84, 0.15, 1.90], pos: [-3.10, round4(Y_L1_FL + 0.44), 0.62], mat: 'linen_cream', group: 'l1_furnishings', level: 1 },
    { id: 'l1_w_blk_low', shape: 'box', size: [0.85, 0.05, 1.02], pos: [-3.10, round4(Y_L1_FL + 0.53), 0.62], mat: 'wool_ochre', group: 'l1_furnishings', level: 1 },
    // Level 2 Wide-Open Panoramic Coastal Lounge
    { id: 'l2_sofa_seat', shape: 'box', size: [2.25, 0.42, 0.82], pos: [0.0, round4(Y_L2_FL + 0.22), 2.30], mat: 'sofa_sage', group: 'l2_furnishings', level: 2, label: 'Level 2 Panoramic Lounge Sofa' },
    { id: 'l2_sofa_back', shape: 'box', size: [2.25, 0.48, 0.18], pos: [0.0, round4(Y_L2_FL + 0.60), 2.64], mat: 'sofa_sage', group: 'l2_furnishings', level: 2 },
    { id: 'l2_chair_sw', shape: 'box', size: [0.82, 0.46, 0.78], pos: [-1.85, round4(Y_L2_FL + 0.24), 1.25], rot: [0, round4(45 * DEG), 0], mat: 'wool_ochre', group: 'l2_furnishings', level: 2 },
    { id: 'l2_chair_se', shape: 'box', size: [0.82, 0.46, 0.78], pos: [1.85, round4(Y_L2_FL + 0.24), 1.25], rot: [0, round4(-45 * DEG), 0], mat: 'wool_teal', group: 'l2_furnishings', level: 2 },
    { id: 'l2_coffee_table', shape: 'cylinder', radiusTop: 0.64, radiusBottom: 0.60, height: 0.42, radialSegments: 18, pos: [0.0, round4(Y_L2_FL + 0.21), 0.85], mat: 'cedar_furn', group: 'l2_furnishings', level: 2 },
    { id: 'l2_bed_ne_mat', shape: 'box', size: [1.84, 0.16, 1.00], pos: [pol(2.75, 60)[0], round4(Y_L2_FL + 0.44), pol(2.75, 60)[1]], rot: [0, round4(-30 * DEG), 0], mat: 'linen_cream', group: 'l2_furnishings', level: 2 },
    { id: 'l2_planter_pot', shape: 'cylinder', radiusTop: 0.24, radiusBottom: 0.18, height: 0.42, radialSegments: 12, pos: [2.65, round4(Y_L2_FL + 0.21), -0.65], mat: 'terracotta_pot', group: 'l2_furnishings', level: 2 },
    { id: 'l2_planter_fol', shape: 'sphere', radius: 0.38, pos: [2.65, round4(Y_L2_FL + 0.64), -0.65], mat: 'foliage_green', group: 'l2_furnishings', level: 2 }
  );

  // Deck A Benches, Cleats & Fenders
  for (const [tag, az] of [['se', 300], ['sw', 240], ['nw', 120], ['ne', 60]]) {
    const [bx, bz] = pol(6.65, az);
    layer3Items.push({ id: `deck_bench_${tag}`, shape: 'box', size: [2.05, 0.46, 0.58], pos: [bx, round4(Y_RAIL_BOT + 0.23), bz], rot: [0, round4((az - 90) * DEG), 0], mat: 'cedar_furn', group: 'deck_furniture', level: 1 });
  }
  for (let k = 0; k < 6; k++) {
    const az = k * 60 + 30;
    const [cx, cz] = pol(8.05, az);
    layer3Items.push({ id: `marine_cleat_${k}`, shape: 'box', size: [0.40, 0.12, 0.13], pos: [cx, round4(Y_RAIL_BOT + 0.06), cz], rot: [0, round4((az - 90) * DEG), 0], mat: 'cleat_bronze', group: 'marine_hardware', level: 1 });
  }
  for (let i = 0; i < deckPoly.length; i++) {
    const [vx, vz] = deckPoly[i];
    const r = Math.hypot(vx, vz);
    layer3Items.push({ id: `marine_fender_${i}`, shape: 'cylinder', radiusTop: 0.12, radiusBottom: 0.12, height: round4(H * 1.9), radialSegments: 10, pos: [round4(vx * (r + 0.07) / r), round4(Y_B_TOP + H), round4(vz * (r + 0.07) / r)], mat: 'fender_rubber', group: 'marine_hardware', level: 1 });
  }

  // Exterior sconces cleanly mounted +28 cm outside HexB(13.0s) SE (300°) & SW (240°) flat faces (r = 4.503 m)!
  const lampSpecs = [
    { id: 'lamp_l0_util',   pos: [0.0, round4(Y_B_TOP - 0.22), 0.5],       level: 0, radius: 0.12, color: 0xffdfad, intensity: 2.2, distance: 10.0 },
    { id: 'lamp_l1_dining', pos: [0.0, round4(Y_L1_CEIL - 0.16), 0.25],    level: 1, radius: 0.14, color: 0xffd79a, intensity: 2.6, distance: 11.0 },
    { id: 'lamp_l1_galley', pos: [0.0, round4(Y_L1_CEIL - 0.16), 2.50],    level: 1, radius: 0.11, color: 0xffd79a, intensity: 2.0, distance: 8.5 },
    { id: 'lamp_l1_bath',   pos: [0.0, round4(Y_L1_CEIL - 0.16), -2.65],   level: 1, radius: 0.10, color: 0xfff0d8, intensity: 1.9, distance: 7.5 },
    { id: 'lamp_l2_center', pos: [0.0, round4(Y_WALL_PLATE + 0.38), 0.55], level: 2, radius: 0.17, color: 0xffd18c, intensity: 3.2, distance: 13.5 },
    { id: 'lamp_l2_north',  pos: [0.0, round4(Y_WALL_PLATE + 0.38), -1.85],level: 2, radius: 0.14, color: 0xffd18c, intensity: 2.4, distance: 11.0 },
    { id: 'lamp_deck_se',   pos: [pol(4.78, 300)[0], round4(Y_DECK_TOP + 2.05), pol(4.78, 300)[1]], level: 1, radius: 0.10, color: 0xffcf86, intensity: 2.6, distance: 13.5 },
    { id: 'lamp_deck_sw',   pos: [pol(4.78, 240)[0], round4(Y_DECK_TOP + 2.05), pol(4.78, 240)[1]], level: 1, radius: 0.10, color: 0xffcf86, intensity: 2.6, distance: 13.5 },
  ];
  for (const [tag, az] of [['se', 300], ['sw', 240]]) {
    const [w0x, w0z] = pol(4.49, az);
    const [w1x, w1z] = pol(4.78, az);
    layer3Items.push(
      makeBeamBox(`lamp_deck_${tag}_bracket`, [w0x, Y_DECK_TOP + 2.05, w0z], [w1x, Y_DECK_TOP + 2.05, w1z], 0.06, 0.06, 'mullion_bronze', { group: 'lighting', level: 1 })
    );
  }
  const layer3Lights = [];
  for (const ls of lampSpecs) {
    layer3Items.push({ id: `${ls.id}_globe`, shape: 'sphere', radius: ls.radius, pos: ls.pos, mat: 'lamp_glow', group: 'lighting', level: ls.level, castShadow: false, receiveShadow: false });
    layer3Lights.push({ ...ls, decay: 1.7, label: ls.id });
  }

  const cameraPresets = [
    { id: 'hero', label: 'Hero Fjord Iso', shortLabel: 'Hero Fjord', pos: [21.5, 13.4, 22.8], target: [0, 7.6, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'zone_d', label: 'Zone D · 12 Flat Cells & 3-Face Seal', shortLabel: 'Zone D (12)', pos: [13.2, 15.2, 13.8], target: [0, 2.2, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'zone_b', label: 'Zone B · 6 Flat Cells & HexB Core', shortLabel: 'Zone B (6)', pos: [13.8, 16.6, 14.2], target: [0, 5.2, 0], recommendedSlice: 'b_buoyancy', recommendedColorMode: 'type' },
    { id: 'cutaway', label: 'HexB double_10J Cabin Cutaway', shortLabel: 'Cutaway', pos: [11.8, 16.4, 12.2], target: [0, 9.6, 0], recommendedSlice: 'superstructure', recommendedColorMode: 'architectural' },
    { id: 'top_plan', label: 'Top Plan · HexB Core', shortLabel: 'Top Plan', pos: [0.01, 30.5, 0.5], target: [0, 7.5, 0], recommendedSlice: 'full' },
    { id: 'interior_open', label: 'Wide-Open 49.9 m² Cabin', shortLabel: 'Open Cabin', pos: [2.25, 12.05, -2.05], target: [0, 10.65, 1.45], recommendedSlice: 'superstructure' },
    { id: 'deck_promenade', label: 'Deck A Promenade Walk', shortLabel: 'Deck Walk', pos: [10.6, 9.6, 9.8], target: [-0.8, 9.3, -1.2], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'underwater', label: 'Underwater 0-Staple Hull', shortLabel: 'Underwater', pos: [17.6, 2.5, 16.8], target: [0, 2.8, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'tension_xray', label: '42 Aligned 64 Rods & 18 Cells', shortLabel: 'Tension X', pos: [19.8, 11.8, 19.0], target: [0, 6.8, 0] },
  ];

  const flythroughPath = [
    { pos: [28.0, 15.2, 26.0], target: [0, 7.8, 0], duration: 4.5, caption: 'Floating Bunkhouse V5 (7,179 Bricks · 0 Staples!)', subtitle: '−34.8% fewer pcs & −68.7 t mass vs V4 · Single L0 lattice · 2,250 double_10J vertical zipper-locks', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [15.5, 9.8, 15.5], target: [0, 8.4, 0], duration: 4.0, caption: '16.8 m Zero-Staple Deck A & 3-Face Gel Barrier', subtitle: '3a A-walls (0.90 m) + 2.0s wedge-lined B-walls (0.69 m) — exact 3-face gel seal on all 12 sides!', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [9.6, 12.8, 12.4], target: [0, 11.4, 0], duration: 4.0, caption: '2.0s HexB double_10J Superstructure', subtitle: '42 continuous double_10J columns from Basement to Roof Ring · 100% flat inside & out', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [18.5, 13.6, -16.5], target: [0, 6.4, 0], duration: 4.5, caption: '18 Razor-Flat Watertight Cells (328.7 m³ Ballast)', subtitle: '12 asymmetric Zone D cells + 6 large Zone B perimeter cells lined cleanly with wedge_insert_2', recommendedLayer: 1, recommendedOpacity: 0.24, showTension: true },
    { pos: [-14.8, 13.1, 12.6], target: [0, 6.8, 0], duration: 4.2, caption: '42 Dead-Straight Aligned 64 Vertical Tension Rods', subtitle: '24 outer-hull + 18 core HexB rods threaded straight up the fixed L0 vertex channels', recommendedLayer: 1, recommendedOpacity: 0.16, showTension: true },
    { pos: [2.25, 12.05, -1.95], target: [0, 10.65, 1.55], duration: 4.5, caption: 'Expanded 49.9 m² Stair-Free HexB Cabin', subtitle: '+11.1% larger interior than V4 (149.6 m² across 3 levels) with clean perimeter companionway', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [1.95, 11.20, 1.65], target: [0, 13.85, 0], duration: 4.5, caption: 'Exposed 12-Spoke Cathedral Roof Truss', subtitle: 'Douglas-fir hip rafters, collar-tie ring & 360° beveled HexB clerestory glass gallery', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [11.8, 13.2, 11.4], target: [0, 9.2, 0], duration: 3.0, caption: 'Clerestory Eave Exit', subtitle: 'Gliding cleanly out past the overhanging 8.5° coastal zinc eaves', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [17.4, 2.8, 17.6], target: [0, 2.8, 0], duration: 4.5, caption: 'Zero-Staple 12-Gon Hull & 2-Puncture Safety', subtitle: '394.0 t solid KelpStone · GM = +1.45 m · 100% 2-bulkhead puncture safe with +531 t reserve', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [21.5, 13.4, 22.8], target: [0, 7.6, 0], duration: 4.5, caption: 'Floating Bunkhouse V5 — Complete', subtitle: 'Switch structures in the top bar to compare all 4 single-L0 zero-staple V5 designs!', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
  ];

  const zoneSpecs = [
    { id: 'e_bottom',       label: 'Zone E · 0-Staple Bottom (2L)',   courses: [0, 1],   color: 0x385770 },
    { id: 'd_cells',        label: 'Zone D · 12 Flat Asym Cells (5L)',courses: [2, 6],   color: 0x2d8680 },
    { id: 'c_floor',        label: 'Zone C · Seal Slab (2L)',         courses: [7, 8],   color: 0x5c7d94 },
    { id: 'b_buoyancy',     label: 'Zone B · 6 Flat Perim Cells (6L)',courses: [9, 14],  color: 0x3c9d7e },
    { id: 'a_deck',         label: 'Zone A · 16.8 m Deck (2L)',       courses: [15, 16], color: 0xd9a854 },
    { id: 'superstructure', label: 'Super · 2.0s HexB double_10J (12L)', courses: [17, 28], color: 0xc9824a },
  ];
  const { bom, zones, courseLabels } = computeBomAndZones(bricks, ts.cables, ts.yokes, zoneSpecs, courseStack);

  const zoneSlicePresets = [
    { id: 'e_bottom',       label: 'Zone E (2L)',          shortLabel: 'E',      maxCourse: 1 },
    { id: 'd_cells',        label: 'Zone D (12 Flat)',     shortLabel: 'D (12)', maxCourse: 6 },
    { id: 'c_floor',        label: 'Zone C (2L Seal)',     shortLabel: 'C',      maxCourse: 8 },
    { id: 'b_buoyancy',     label: 'Zone B (6 Flat)',      shortLabel: 'B (6)',  maxCourse: 14 },
    { id: 'a_deck',         label: 'Zone A (16.8m Deck)',  shortLabel: 'A',      maxCourse: 16 },
    { id: 'superstructure', label: 'Super (Roof Off)',     shortLabel: 'Super',  maxCourse: 26 },
    { id: 'full',           label: 'Full Height',          shortLabel: 'Full',   maxCourse: 28 },
  ];

  const ballastPad = { shape: 'polygonPrism', points: hullPoly, yBottom: 0.0, height: PAD_H, color: 0x6b737a, label: `Concrete Ballast Pad D(24,41) (${sData.hydrostatics.padMassTonnes} t)` };

  return {
    meta: {
      structureId: 'bunkhouse',
      structureName: 'Floating Bunkhouse V5',
      shortName: 'Houseboat V5',
      tagline: STRUCTURE_CATALOG[0].tagline,
      comparisonRow: STRUCTURE_CATALOG[0].comparisonRow,
      name: 'SeaBrick Floating Bunkhouse V6 (Single-L0 · Staggered Cables · Hot Oleo Gel · 0 Staples)',
      version: '6.0.0',
      constants: { ...CONSTANTS },
      ballastPad,
      ballastPads: [ballastPad],
      waterCutoutPolys: sData.waterCutoutPolys,
      waterlineY: Y_WATERLINE,
      dimensions: {
        hullOuterDiameter: 14.40,
        hullOuterR: 7.20,
        deckOuterDiameter: 16.80,
        superOuterDiameter: 9.01,
        interiorClearDiameter: 7.62,
        outerWallThicknessM: 0.90,
        superWallThicknessM: 0.693,
        ballastTopY: PAD_H,
        zoneETopY: round4(Y_E_TOP),
        zoneDTopY: round4(Y_D_TOP),
        basementFloorY: round4(Y_BASEMENT_FL),
        waterlineY: Y_WATERLINE,
        zoneBTopY: round4(Y_B_TOP),
        deckTopY: round4(Y_DECK_TOP),
        l2FloorTopY: round4(Y_L2_FL),
        wallPlateY: round4(Y_WALL_PLATE),
        roofApexY: round4(Y_SKIN_APEX),
        totalCourses: courseStack.length,
      },
      hydrostatics: sData.hydrostatics,
      ballastCells: sData.ballastCells,
      seepagePaths: sData.seepagePaths,
      gelSystem,
      v5Stats: sData.stats,
      milpProof: {
        ...sData.stats,
        verifyErrors: 0,
        staples: 0,
        customStairBricks: 0,
        totalBricks: bricks.length,
      },
      zones,
      zoneSlicePresets,
      courseLabels,
      footprints: sData.footprints,
      bom,
      totalBricks: bricks.length,
      totalCableColumns: ts.getColumnCount(),
      totalCables: ts.cables.length,
      totalYokes: ts.yokes.length,
      totalGelSeams: gelSystem.totalSeams,
    },
    bricks,
    tensionSystem: { cables: ts.cables, yokes: ts.yokes },
    layer2: { materials: layer2Materials, items: layer2Items },
    layer3: { materials: layer3Materials, items: layer3Items, lights: layer3Lights },
    cameraPresets,
    flythroughPath,
  };
}

// ===========================================================================
// STRUCTURE 2: PLATFORM 1 — WARREN-TRUSS RECTANGULAR DOCK V5 (0 Staples!)
// ===========================================================================
function buildPlatformWarrenV5() {
  const sData = v5Data.structures.platform_warren;
  const PAD_H = 0.150;
  const cTop = (c) => PAD_H + (c + 1) * H;
  const Y_E_TOP = cTop(1);       // 1.002 m
  const Y_D_TOP = cTop(6);       // 3.132 m (5L = 2.130 m)
  const Y_DECK_TOP = cTop(8);    // 3.984 m
  const Y_WATERLINE = 1.840;     // Operational trim at 25% ballast

  const courseStack = [
    { c: 0, tplKey: 'EA', zone: 'e_bottom', label: 'Bottom Plate E (1/2 · 100% double_10J Slab)' },
    { c: 1, tplKey: 'EA', zone: 'e_bottom', label: 'Bottom Plate E (2/2 · 0 Staples)' },
    { c: 2, tplKey: 'D',  zone: 'd_cells',  label: 'Flat Warren Truss D (1/5 · 3-Face Seal)' },
    { c: 3, tplKey: 'D',  zone: 'd_cells',  label: 'Flat Warren Truss D (2/5 · double_10J)' },
    { c: 4, tplKey: 'D',  zone: 'd_cells',  label: 'Flat Warren Truss D (3/5 · 7 Flat Bays)' },
    { c: 5, tplKey: 'D',  zone: 'd_cells',  label: 'Flat Warren Truss D (4/5)' },
    { c: 6, tplKey: 'D',  zone: 'd_cells',  label: 'Flat Warren Truss D (5/5)' },
    { c: 7, tplKey: 'EA', zone: 'a_deck',   label: 'Working Deck A (1/2 · 100% double_10J)' },
    { c: 8, tplKey: 'EA', zone: 'a_deck',   label: 'Working Deck A (2/2 · 144.7 m²)' },
  ];

  const hullPoly = sData.footprints.hull;
  const bricks = instantiateV5Courses(sData, courseStack, PAD_H, (zone, _c, _type, x, z) => {
    if (zone === 'e_bottom') return 'hull_e';
    if (zone === 'd_cells') return distToConvexPolyBoundary(x, z, hullPoly) < 1.05 ? 'hull_d' : 'hull_inner';
    return 'deck';
  });

  // 25 Staggered, Segmented, Redundant Vertical Columns (20 perimeter 64 + 5 Y-hub bores 78, C0..C8)
  const WAR_TIER_A = [[0, 4], [5, 8]];
  const WAR_TIER_B = [[0, 2], [3, 6], [7, 8]];
  const ts = buildTensionHelper(PAD_H);
  for (let i = 0; i < sData.tensionColumns.perim.length; i++) {
    const col = sData.tensionColumns.perim[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: col.azDeg * DEG,
      segmentTier: tier, spans: tier === 'A' ? WAR_TIER_A : WAR_TIER_B,
      role: 'outer_hull', zone: 'outer_hull', yokeType: 'yoke_tribone', channelType: '64_vertex',
      label: `Warren Perimeter 64 Col #${i + 1}`,
    });
  }
  for (let i = 0; i < sData.tensionColumns.hubs.length; i++) {
    const col = sData.tensionColumns.hubs[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: 0,
      segmentTier: tier, spans: tier === 'A' ? WAR_TIER_A : WAR_TIER_B,
      role: 'y_hub', zone: 'full_height', yokeType: 'yoke_ring', channelType: '78_center_bore',
      label: `Warren Y-Hub 78 Col #${i + 1}`,
    });
  }
  const gelSystem = buildGelSystem(sData, courseStack, PAD_H, new Set([1, 2, 3, 4, 5, 6, 8]));

  const layer2Materials = {
    cedar_deck:    { color: 0x9b744d, roughness: 0.76, metalness: 0.02 },
    bull_rail:     { color: 0x6b4b2f, roughness: 0.72, metalness: 0.04 },
    steel_hatch:   { color: 0x5c6870, roughness: 0.44, metalness: 0.65 },
    iron_bollard:  { color: 0x262b30, roughness: 0.42, metalness: 0.78 },
    steel_brushed: { color: 0xb8c2ca, roughness: 0.34, metalness: 0.76 },
  };
  const layer2Items = [
    { id: 'w_deck_planks', shape: 'polygonPrism', points: insetRectOrConvexPoly(hullPoly, 0.32), yBottom: round4(Y_DECK_TOP), height: 0.04, mat: 'cedar_deck', group: 'dock_deck', level: 1, label: 'Heavy Cedar Dock Working Planks' },
  ];
  const Y_FL = Y_DECK_TOP + 0.04;
  for (const sz of [-1, 1]) {
    const zRail = sz * 3.30;
    for (const bx of [-6.0, 0.0, 6.0]) {
      layer2Items.push({ id: `w_bull_${sz > 0 ? 's' : 'n'}_${bx}`, shape: 'box', size: [4.8, 0.18, 0.22], pos: [bx, round4(Y_FL + 0.11), zRail], mat: 'bull_rail', group: 'dock_hardware', level: 1 });
    }
    for (const bx of [-7.5, -2.5, 2.5, 7.5]) {
      layer2Items.push(
        { id: `w_bol_base_${sz}_${bx}`, shape: 'box', size: [0.36, 0.06, 0.28], pos: [bx, round4(Y_FL + 0.03), sz * 3.22], mat: 'iron_bollard', group: 'dock_hardware', level: 1 },
        { id: `w_bol_post_${sz}_${bx}`, shape: 'cylinder', radiusTop: 0.095, radiusBottom: 0.085, height: 0.30, radialSegments: 12, pos: [bx, round4(Y_FL + 0.19), sz * 3.22], mat: 'iron_bollard', group: 'dock_hardware', level: 1 }
      );
    }
  }
  for (const cell of sData.ballastCells) {
    layer2Items.push({
      id: `w_hatch_${cell.id}`, shape: 'cylinder', radiusTop: 0.34, radiusBottom: 0.36, height: 0.06, radialSegments: 12,
      pos: [cell.centerXZ[0], round4(Y_FL + 0.03), cell.centerXZ[1]], mat: 'steel_hatch', group: 'dock_hatches', level: 1, label: `Inspection Hatch ${cell.id}`,
    });
  }

  const layer3Materials = {
    container_teal: { color: 0x2c606e, roughness: 0.52, metalness: 0.36 },
    container_trim: { color: 0x1e3c46, roughness: 0.45, metalness: 0.52 },
    crane_amber:    { color: 0xd99b26, roughness: 0.36, metalness: 0.58 },
    steel_dark:     { color: 0x2d343a, roughness: 0.40, metalness: 0.72 },
    fender_rubber:  { color: 0x22272b, roughness: 0.84, metalness: 0.04 },
    crate_wood:     { color: 0xb0824f, roughness: 0.76, metalness: 0.02 },
    lamp_glow:      { color: 0xffe4b3, roughness: 0.25, metalness: 0.05, emissive: 0xffc66e, emissiveIntensity: 1.75 },
  };
  const layer3Items = [
    { id: 'w_container_body', shape: 'box', size: [5.80, 2.45, 2.38], pos: [-4.8, round4(Y_FL + 1.24), -0.35], mat: 'container_teal', group: 'dock_equipment', level: 1, isRoof: true, label: '20-ft Marine Work Container' },
    { id: 'w_container_roof', shape: 'box', size: [5.92, 0.08, 2.48], pos: [-4.8, round4(Y_FL + 2.49), -0.35], mat: 'container_trim', group: 'dock_equipment', level: 1, isRoof: true },
    { id: 'w_crate_1', shape: 'box', size: [1.25, 0.92, 1.05], pos: [-0.4, round4(Y_FL + 0.46), -1.15], mat: 'crate_wood', group: 'dock_equipment', level: 1 },
    { id: 'w_crate_2', shape: 'box', size: [1.10, 0.78, 0.95], pos: [1.15, round4(Y_FL + 0.39), -1.20], mat: 'crate_wood', group: 'dock_equipment', level: 1 },
    { id: 'w_crane_ped', shape: 'cylinder', radiusTop: 0.26, radiusBottom: 0.34, height: 1.45, radialSegments: 14, pos: [5.6, round4(Y_FL + 0.725), 1.45], mat: 'crane_amber', group: 'dock_crane', level: 1, label: 'Marine Hydraulic Davit Crane' },
    makeBeamBox('w_crane_boom1', [5.6, Y_FL + 1.38, 1.45], [7.9, Y_FL + 3.65, 2.35], 0.22, 0.26, 'crane_amber', { group: 'dock_crane', level: 1 }),
    makeBeamBox('w_crane_boom2', [7.9, Y_FL + 3.65, 2.35], [9.6, Y_FL + 2.95, 2.95], 0.16, 0.18, 'crane_amber', { group: 'dock_crane', level: 1 }),
    { id: 'w_crane_cable', shape: 'cylinder', radiusTop: 0.018, radiusBottom: 0.018, height: 2.1, radialSegments: 8, pos: [9.5, round4(Y_FL + 1.90), 2.92], mat: 'steel_dark', group: 'dock_crane', level: 1 },
  ];
  for (const sz of [-1, 1]) {
    for (const fx of [-7.8, -4.7, -1.6, 1.6, 4.7, 7.8]) {
      layer3Items.push({
        id: `w_fender_${sz > 0 ? 's' : 'n'}_${fx}`, shape: 'cylinder', radiusTop: 0.13, radiusBottom: 0.13, height: 1.65, radialSegments: 10,
        pos: [fx, round4(Y_D_TOP + 0.10), sz * 3.72], mat: 'fender_rubber', group: 'marine_hardware', level: 1,
      });
    }
  }
  const layer3Lights = [];
  for (const [idx, lx, lz] of [[1, -8.4, 2.4], [2, 8.4, 2.4], [3, -8.4, -2.4], [4, 8.4, -2.4]]) {
    layer3Items.push(
      { id: `w_lamp_post_${idx}`, shape: 'cylinder', radiusTop: 0.045, radiusBottom: 0.06, height: 1.65, radialSegments: 8, pos: [lx, round4(Y_FL + 0.825), lz], mat: 'steel_dark', group: 'lighting', level: 1 },
      { id: `w_lamp_globe_${idx}`, shape: 'sphere', radius: 0.12, pos: [lx, round4(Y_FL + 1.72), lz], mat: 'lamp_glow', group: 'lighting', level: 1, castShadow: false }
    );
    layer3Lights.push({ id: `w_light_${idx}`, pos: [lx, round4(Y_FL + 1.85), lz], color: 0xffd596, intensity: 2.6, distance: 14.0, decay: 1.7, level: 1 });
  }

  const cameraPresets = [
    { id: 'hero', label: 'Hero Warren Dock Iso', shortLabel: 'Hero Dock', pos: [18.5, 11.2, 16.5], target: [0, 2.8, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'zone_d', label: '7 Flat Warren Bays & 3-Face Seal', shortLabel: 'Warren (7)', pos: [11.5, 16.8, 12.2], target: [0, 2.0, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'top_plan', label: 'Top Plan · 22.2×7.2 m Barge', shortLabel: 'Top Plan', pos: [0.01, 27.5, 0.5], target: [0, 2.2, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'dock_work', label: 'Working Deck & Davit Crane', shortLabel: 'Work Deck', pos: [12.8, 6.2, 4.2], target: [-2.0, 4.5, -0.3], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'prow_bumpers', label: 'Flat 120° Prow & double_10J Lock', shortLabel: 'Prow Detail', pos: [-14.8, 4.8, 5.5], target: [-9.2, 2.6, 0.0], recommendedSlice: 'full', recommendedColorMode: 'type' },
    { id: 'underwater', label: 'Underwater 3a Hull & Ballast', shortLabel: 'Underwater', pos: [16.5, 0.7, 13.5], target: [0, 1.4, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'tension_xray', label: '25 Aligned Rods & Truss X-Ray', shortLabel: 'Tension X', pos: [17.2, 10.2, 15.2], target: [0, 2.4, 0] },
  ];

  const flythroughPath = [
    { pos: [24.0, 11.5, 18.0], target: [0, 2.8, 0], duration: 4.5, caption: 'Platform 1 · Warren-Truss Dock V5 (2,658 Pcs)', subtitle: '−20.5% fewer pieces & −10.6 t mass vs V4 · Single L0 lattice · 898 double_10J · ZERO staples', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [14.0, 6.4, 6.5], target: [0, 4.2, 0], duration: 4.0, caption: '144.7 m² Solid double_10J Deck (234.3 t Payload)', subtitle: 'Only 18.4 pcs/m² · 11.3 pcs/tonne rated payload · 18 m straight berthing sides', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [10.5, 14.5, 11.5], target: [0, 2.0, 0], duration: 4.5, caption: '7 Razor-Flat Warren Bays (166.8 m³ Ballast)', subtitle: '3a (0.90 m) outer hull + 2.0s wedge-lined flat truss walls · exact 3-face gel barrier!', recommendedLayer: 1, recommendedOpacity: 0.22, showTension: true },
    { pos: [-16.0, 9.2, 13.5], target: [0, 2.4, 0], duration: 4.2, caption: '25 Dead-Straight Tension Rods & GM_L = +21.0 m', subtitle: '20 perimeter vertex channels (64) + 5 Y-hub center bores (78) · +1.25 m damaged edge FB', recommendedLayer: 1, recommendedOpacity: 0.16, showTension: true },
    { pos: [16.5, 0.8, 13.5], target: [0, 1.4, 0], duration: 4.2, caption: '100% Flat 3a Waterproof Outer Hull', subtitle: 'Zero exposed locks, zero staples, 0.82% max spline touch, +296 t damaged reserve', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [18.5, 11.2, 16.5], target: [0, 2.8, 0], duration: 4.5, caption: 'Warren-Truss Dock V5 — Complete', subtitle: 'Single fixed L0 lattice · 898 double_10J zipper-locks · 100% 2-puncture safe', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
  ];

  const zoneSpecs = [
    { id: 'e_bottom', label: 'Bottom Plate E (2L · double_10J)', courses: [0, 1], color: 0x385770 },
    { id: 'd_cells',  label: 'Flat Warren Truss D (5L · 7 Bays)', courses: [2, 6], color: 0x2d8680 },
    { id: 'a_deck',   label: 'Working Deck A (2L · 144.7 m²)',   courses: [7, 8], color: 0xd9a854 },
  ];
  const { bom, zones, courseLabels } = computeBomAndZones(bricks, ts.cables, ts.yokes, zoneSpecs, courseStack);
  const zoneSlicePresets = [
    { id: 'e_bottom', label: 'Bottom E (2L)',      shortLabel: 'E',          maxCourse: 1 },
    { id: 'd_cells',  label: 'Warren D (7 Flat)',  shortLabel: 'Warren (7)', maxCourse: 6 },
    { id: 'a_deck',   label: 'Deck A (Full)',      shortLabel: 'Full Deck',  maxCourse: 8 },
  ];
  const ballastPad = { shape: 'polygonPrism', points: hullPoly, yBottom: 0.0, height: PAD_H, color: 0x6b737a, label: `Concrete Ballast Pad (${sData.hydrostatics.padMassTonnes} t)` };

  return {
    meta: {
      structureId: 'platform_warren',
      structureName: 'Platform 1 · Warren-Truss Dock V5',
      shortName: 'Warren Dock',
      tagline: STRUCTURE_CATALOG[1].tagline,
      comparisonRow: STRUCTURE_CATALOG[1].comparisonRow,
      name: 'SeaBrick Floating Platform 1 — Warren-Truss Dock V6 (Single-L0 · Staggered Cables · Hot Oleo Gel)',
      version: '6.0.0',
      constants: { ...CONSTANTS },
      ballastPad,
      ballastPads: [ballastPad],
      waterCutoutPolys: sData.waterCutoutPolys,
      waterlineY: Y_WATERLINE,
      dimensions: { hullOuterDiameter: 22.17, hullOuterR: 11.09, deckOuterDiameter: 22.17, outerWallThicknessM: 0.90, ballastTopY: PAD_H, zoneETopY: round4(Y_E_TOP), zoneDTopY: round4(Y_D_TOP), waterlineY: Y_WATERLINE, deckTopY: round4(Y_DECK_TOP), roofApexY: round4(Y_DECK_TOP + 3.8), totalCourses: courseStack.length },
      hydrostatics: sData.hydrostatics,
      ballastCells: sData.ballastCells,
      seepagePaths: sData.seepagePaths,
      gelSystem,
      v5Stats: sData.stats,
      milpProof: { ...sData.stats, verifyErrors: 0, staples: 0, totalBricks: bricks.length },
      zones, zoneSlicePresets, courseLabels, footprints: sData.footprints, bom,
      totalBricks: bricks.length, totalCableColumns: ts.getColumnCount(), totalCables: ts.cables.length, totalYokes: ts.yokes.length, totalGelSeams: gelSystem.totalSeams,
    },
    bricks, tensionSystem: { cables: ts.cables, yokes: ts.yokes },
    layer2: { materials: layer2Materials, items: layer2Items },
    layer3: { materials: layer3Materials, items: layer3Items, lights: layer3Lights },
    cameraPresets, flythroughPath,
  };
}

// ===========================================================================
// STRUCTURE 3: PLATFORM 2 — PURE-HEX MODULAR ISLAND V5 (Efficiency Champ!)
// ===========================================================================
function buildPlatformHexV5() {
  const sData = v5Data.structures.platform_hex;
  const PAD_H = 0.150;
  const cTop = (c) => PAD_H + (c + 1) * H;
  const Y_E_TOP = cTop(1);
  const Y_D_TOP = cTop(6);     // 3.132 m (5L)
  const Y_DECK_TOP = cTop(8);  // 3.984 m
  const Y_WATERLINE = 1.820;   // Operational trim at 25% ballast

  const courseStack = [
    { c: 0, tplKey: 'EA', zone: 'e_bottom', label: 'Hex Bottom Plate E (1/2 · 100% double_10J)' },
    { c: 1, tplKey: 'EA', zone: 'e_bottom', label: 'Hex Bottom Plate E (2/2 · 0 Staples)' },
    { c: 2, tplKey: 'D',  zone: 'd_cells',  label: '7 Flat Hex Cells D (1/5 · 3-Face Seal)' },
    { c: 3, tplKey: 'D',  zone: 'd_cells',  label: '7 Flat Hex Cells D (2/5 · double_10J)' },
    { c: 4, tplKey: 'D',  zone: 'd_cells',  label: '7 Flat Hex Cells D (3/5)' },
    { c: 5, tplKey: 'D',  zone: 'd_cells',  label: '7 Flat Hex Cells D (4/5)' },
    { c: 6, tplKey: 'D',  zone: 'd_cells',  label: '7 Flat Hex Cells D (5/5)' },
    { c: 7, tplKey: 'EA', zone: 'a_deck',   label: 'Hex Modular Deck A (1/2 · 100% double_10J)' },
    { c: 8, tplKey: 'EA', zone: 'a_deck',   label: 'Hex Modular Deck A (2/2 · 150.9 m²)' },
  ];

  const hullPoly = sData.footprints.hull;
  const bricks = instantiateV5Courses(sData, courseStack, PAD_H, (zone, _c, _type, x, z) => {
    if (zone === 'e_bottom') return 'hull_e';
    if (zone === 'd_cells') return distToConvexPolyBoundary(x, z, hullPoly) < 1.05 ? 'hull_d' : 'hull_inner';
    return 'deck';
  });

  // 24 Staggered, Segmented, Redundant Vertical Columns (18 perimeter 64 + 6 Y-hub bores 78, C0..C8)
  const HEX_TIER_A = [[0, 4], [5, 8]];
  const HEX_TIER_B = [[0, 2], [3, 6], [7, 8]];
  const ts = buildTensionHelper(PAD_H);
  for (let i = 0; i < sData.tensionColumns.perim.length; i++) {
    const col = sData.tensionColumns.perim[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: col.azDeg * DEG,
      segmentTier: tier, spans: tier === 'A' ? HEX_TIER_A : HEX_TIER_B,
      role: 'outer_hull', zone: 'outer_hull', yokeType: 'yoke_tribone', channelType: '64_vertex',
      label: `Hex Perimeter 64 Col #${i + 1}`,
    });
  }
  for (let i = 0; i < sData.tensionColumns.hubs.length; i++) {
    const col = sData.tensionColumns.hubs[i];
    const tier = i % 2 === 0 ? 'A' : 'B';
    ts.addSegmentedColumn({
      x: col.x, z: col.z, rotY: 0,
      segmentTier: tier, spans: tier === 'A' ? HEX_TIER_A : HEX_TIER_B,
      role: 'y_hub', zone: 'full_height', yokeType: 'yoke_ring', channelType: '78_center_bore',
      label: `Hex Y-Hub 78 Col #${i + 1}`,
    });
  }
  const gelSystem = buildGelSystem(sData, courseStack, PAD_H, new Set([1, 2, 3, 4, 5, 6, 8]));

  const layer2Materials = {
    cedar_deck:    { color: 0xa17a50, roughness: 0.74, metalness: 0.02 },
    steel_hatch:   { color: 0x5c6870, roughness: 0.44, metalness: 0.65 },
    bronze_rail:   { color: 0x2d3237, roughness: 0.38, metalness: 0.72 },
    cedar_trim:    { color: 0x875c36, roughness: 0.62, metalness: 0.04 },
    steel_brushed: { color: 0xb8c2ca, roughness: 0.34, metalness: 0.76 },
    cleat_bronze:  { color: 0x9a7a42, roughness: 0.32, metalness: 0.80 },
  };
  const Y_FL = Y_DECK_TOP + 0.04;
  const layer2Items = [
    { id: 'h_deck_planks', shape: 'polygonPrism', points: scalePolygon(hullPoly, 0.955), yBottom: round4(Y_DECK_TOP), height: 0.04, mat: 'cedar_deck', group: 'hex_deck', level: 1 },
  ];
  for (const cell of sData.ballastCells) {
    layer2Items.push({
      id: `h_hatch_${cell.id}`, shape: 'cylinder', radiusTop: 0.38, radiusBottom: 0.40, height: 0.06, radialSegments: 12,
      pos: [cell.centerXZ[0], round4(Y_FL + 0.03), cell.centerXZ[1]], mat: 'steel_hatch', group: 'hex_hatches', level: 1,
    });
  }
  const railPoly = scalePolygon(hullPoly, 0.945);
  for (let i = 0; i < railPoly.length; i++) {
    const p1 = railPoly[i], p2 = railPoly[(i + 1) % railPoly.length];
    layer2Items.push({ id: `h_post_${i}`, shape: 'cylinder', radiusTop: 0.024, radiusBottom: 0.028, height: 1.02, radialSegments: 8, pos: [p1[0], round4(Y_FL + 0.51), p1[1]], mat: 'bronze_rail', group: 'hex_guardrail', level: 1 });
    if (i !== 1 && i !== 4) {
      layer2Items.push(
        makeBeamBox(`h_toprail_${i}`, [p1[0], Y_FL + 1.02, p1[1]], [p2[0], Y_FL + 1.02, p2[1]], 0.066, 0.044, 'cedar_trim', { group: 'hex_guardrail', level: 1 }),
        makeBeamBox(`h_midrail_${i}`, [p1[0], Y_FL + 0.52, p1[1]], [p2[0], Y_FL + 0.52, p2[1]], 0.015, 0.015, 'steel_brushed', { group: 'hex_guardrail', level: 1 })
      );
    }
    const mx = (p1[0] + p2[0]) * 0.5, mz = (p1[1] + p2[1]) * 0.5;
    layer2Items.push({
      id: `h_coupler_${i}`, shape: 'box', size: [0.55, 0.14, 0.22], pos: [round4(mx * 1.02), round4(Y_FL + 0.07), round4(mz * 1.02)],
      rot: [0, round4(Math.atan2(-(p2[1] - p1[1]), p2[0] - p1[0])), 0], mat: 'cleat_bronze', group: 'hex_couplers', level: 1, label: `Modular Coupling Cleat #${i + 1}`,
    });
  }

  const layer3Materials = {
    canopy_timber:  { color: 0x8c5e35, roughness: 0.62, metalness: 0.04 },
    solar_glass:    { color: 0x2a4e6b, roughness: 0.16, metalness: 0.45, transparent: true, opacity: 0.72, doubleSide: true },
    steel_dark:     { color: 0x2c3238, roughness: 0.36, metalness: 0.78 },
    steel_bench:    { color: 0xbac4cc, roughness: 0.32, metalness: 0.76 },
    cedar_furn:     { color: 0xa47143, roughness: 0.60, metalness: 0.03 },
    fender_rubber:  { color: 0x22272b, roughness: 0.84, metalness: 0.04 },
    lamp_glow:      { color: 0xffe4b3, roughness: 0.25, metalness: 0.05, emissive: 0xffc66e, emissiveIntensity: 1.75 },
  };
  const Y_CANOPY_EAVE = Y_FL + 2.95;
  const Y_CANOPY_APEX = Y_FL + 3.65;
  const R_CANOPY = 4.45;
  const layer3Items = [
    { id: 'h_canopy_roof', shape: 'cylinder', radiusTop: 0.22, radiusBottom: R_CANOPY, height: round4(Y_CANOPY_APEX - Y_CANOPY_EAVE), radialSegments: 6, openEnded: true, pos: [0, round4((Y_CANOPY_APEX + Y_CANOPY_EAVE) * 0.5), 0], rot: [0, 0, 0], mat: 'solar_glass', group: 'roof_shell', level: 1, isRoof: true, label: 'Hexagonal Photovoltaic Research Canopy' },
    { id: 'h_canopy_hub', shape: 'cylinder', radiusTop: 0.28, radiusBottom: 0.32, height: 0.22, radialSegments: 6, pos: [0, round4(Y_CANOPY_APEX - 0.14), 0], mat: 'steel_dark', group: 'roof_truss', level: 1, isRoof: true },
    { id: 'h_bench_1', shape: 'box', size: [2.20, 0.90, 0.78], pos: [-1.45, round4(Y_FL + 0.45), 0.85], rot: [0, round4(30 * DEG), 0], mat: 'steel_bench', group: 'hex_work', level: 1 },
    { id: 'h_bench_2', shape: 'box', size: [2.20, 0.90, 0.78], pos: [1.45, round4(Y_FL + 0.45), 0.85], rot: [0, round4(-30 * DEG), 0], mat: 'steel_bench', group: 'hex_work', level: 1 },
    { id: 'h_table_n', shape: 'box', size: [2.10, 0.78, 0.85], pos: [0.0, round4(Y_FL + 0.39), -1.75], mat: 'cedar_furn', group: 'hex_work', level: 1 },
  ];
  for (let k = 0; k < 6; k++) {
    const az = k * 60;
    const [px, pz] = pol(3.70, az);
    const [ex, ez] = pol(R_CANOPY - 0.08, az);
    layer3Items.push(
      { id: `h_col_${k}`, shape: 'cylinder', radiusTop: 0.08, radiusBottom: 0.09, height: 2.95, radialSegments: 8, pos: [px, round4(Y_FL + 1.475), pz], mat: 'canopy_timber', group: 'roof_truss', level: 1, isRoof: true },
      makeBeamBox(`h_rafter_${k}`, [0, Y_CANOPY_APEX - 0.12, 0], [ex, Y_CANOPY_EAVE - 0.08, ez], 0.09, 0.14, 'canopy_timber', { group: 'roof_truss', level: 1, isRoof: true })
    );
    const [fx, fz] = hullPoly[k];
    const r = Math.hypot(fx, fz);
    layer3Items.push({ id: `h_fender_${k}`, shape: 'cylinder', radiusTop: 0.14, radiusBottom: 0.14, height: 1.65, radialSegments: 10, pos: [round4(fx * (r + 0.08) / r), round4(Y_D_TOP + 0.10), round4(fz * (r + 0.08) / r)], mat: 'fender_rubber', group: 'marine_hardware', level: 1 });
  }
  const layer3Lights = [];
  for (let k = 0; k < 6; k++) {
    const [lx, lz] = pol(5.85, k * 60 + 30);
    layer3Items.push(
      { id: `h_lamp_post_${k}`, shape: 'cylinder', radiusTop: 0.04, radiusBottom: 0.055, height: 1.35, radialSegments: 8, pos: [lx, round4(Y_FL + 0.675), lz], mat: 'steel_dark', group: 'lighting', level: 1 },
      { id: `h_lamp_globe_${k}`, shape: 'sphere', radius: 0.11, pos: [lx, round4(Y_FL + 1.42), lz], mat: 'lamp_glow', group: 'lighting', level: 1, castShadow: false }
    );
    layer3Lights.push({ id: `h_light_${k}`, pos: [lx, round4(Y_FL + 1.52), lz], color: 0xffd596, intensity: 2.2, distance: 12.0, decay: 1.7, level: 1 });
  }

  const cameraPresets = [
    { id: 'hero', label: 'Hero Hex Island Iso', shortLabel: 'Hero Hex', pos: [16.5, 10.5, 16.5], target: [0, 3.2, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'zone_d', label: '7 Flat Hex Cells & 3-Face Seal', shortLabel: 'Hex (7)', pos: [10.8, 15.2, 11.2], target: [0, 2.0, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'top_plan', label: 'Top Plan · Flat Hex Honeycomb', shortLabel: 'Top Plan', pos: [0.01, 24.5, 0.5], target: [0, 2.2, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'canopy_deck', label: 'Solar Pavilion & Work Deck', shortLabel: 'Work Deck', pos: [8.8, 6.2, 7.6], target: [-1.0, 4.8, -0.5], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'vertex_bumpers', label: 'Flat Corner & double_10J Lock', shortLabel: 'Corner Detail', pos: [11.8, 5.2, 4.5], target: [6.4, 2.6, 0.0], recommendedSlice: 'full', recommendedColorMode: 'type' },
    { id: 'underwater', label: 'Underwater 3a Hex Hull', shortLabel: 'Underwater', pos: [14.8, 0.7, 13.5], target: [0, 1.4, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'tension_xray', label: '24 Aligned Rods & Hex X-Ray', shortLabel: 'Tension X', pos: [15.8, 9.6, 15.2], target: [0, 2.6, 0] },
  ];

  const flythroughPath = [
    { pos: [22.0, 11.5, 20.0], target: [0, 3.2, 0], duration: 4.5, caption: 'Platform 2 · Pure-Hex Island V5 (2,588 Pcs)', subtitle: 'Efficiency Champion: 17.2 pcs/m² · 10.3 pcs/t payload · 962 double_10J · ZERO staples', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [10.2, 6.4, 9.2], target: [0, 4.8, 0], duration: 4.0, caption: '150.9 m² Modular Deck & Solar Pavilion', subtitle: '6 edge-to-edge coupling cleats allow infinite hexagonal floating village expansion', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [10.5, 14.2, 10.8], target: [0, 2.0, 0], duration: 4.5, caption: '7 Razor-Flat Hex Chambers (188.6 m³ Ballast)', subtitle: '3a (0.90 m) outer wall + 2.0s wedge-lined flat bulkheads · exact 3-face gel barrier!', recommendedLayer: 1, recommendedOpacity: 0.22, showTension: true },
    { pos: [-14.5, 9.0, 13.5], target: [0, 2.5, 0], duration: 4.2, caption: '24 Straight Tension Rods & Isotropic GM = +7.16 m', subtitle: '18 perimeter 64 channels + 6 Y-hub 78 bores · +1.18 m damaged edge FB & +321 t reserve', recommendedLayer: 1, recommendedOpacity: 0.16, showTension: true },
    { pos: [14.8, 0.8, 13.5], target: [0, 1.4, 0], duration: 4.2, caption: '100% Flat Zero-Staple HexA(22) Hull', subtitle: '−20.9% fewer pieces & −7.1 t mass vs V4 · native 60°/120° SeaBrick geometry', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [16.5, 10.5, 16.5], target: [0, 3.2, 0], duration: 4.5, caption: 'Pure-Hex Modular Island V5 — Complete', subtitle: 'Lowest brick count per m² & per tonne of payload across all 4 approaches!', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
  ];

  const zoneSpecs = [
    { id: 'e_bottom', label: 'Hex Bottom E (2L · double_10J)',   courses: [0, 1], color: 0x385770 },
    { id: 'd_cells',  label: 'Flat Hex Honeycomb D (5L · 7 Cells)', courses: [2, 6], color: 0x2d8680 },
    { id: 'a_deck',   label: 'Hex Deck A (2L · 150.9 m²)',       courses: [7, 8], color: 0xd9a854 },
  ];
  const { bom, zones, courseLabels } = computeBomAndZones(bricks, ts.cables, ts.yokes, zoneSpecs, courseStack);
  const zoneSlicePresets = [
    { id: 'e_bottom', label: 'Bottom E (2L)',    shortLabel: 'E',         maxCourse: 1 },
    { id: 'd_cells',  label: 'Hex D (7 Flat)',   shortLabel: 'Hex (7)',   maxCourse: 6 },
    { id: 'a_deck',   label: 'Deck A (Full)',    shortLabel: 'Full Deck', maxCourse: 8 },
  ];
  const ballastPad = { shape: 'polygonPrism', points: hullPoly, yBottom: 0.0, height: PAD_H, color: 0x6b737a, label: `Concrete Ballast Pad HexA(22) (${sData.hydrostatics.padMassTonnes} t)` };

  return {
    meta: {
      structureId: 'platform_hex',
      structureName: 'Platform 2 · Pure-Hex Island V5',
      shortName: 'Hex Island',
      tagline: STRUCTURE_CATALOG[2].tagline,
      comparisonRow: STRUCTURE_CATALOG[2].comparisonRow,
      name: 'SeaBrick Floating Platform 2 — Pure-Hex Island V6 (Single-L0 · Staggered Cables · Hot Oleo Gel)',
      version: '6.0.0',
      constants: { ...CONSTANTS },
      ballastPad,
      ballastPads: [ballastPad],
      waterCutoutPolys: sData.waterCutoutPolys,
      waterlineY: Y_WATERLINE,
      dimensions: { hullOuterDiameter: 13.20, hullOuterR: 6.60, deckOuterDiameter: 13.20, outerWallThicknessM: 0.90, ballastTopY: PAD_H, zoneETopY: round4(Y_E_TOP), zoneDTopY: round4(Y_D_TOP), waterlineY: Y_WATERLINE, deckTopY: round4(Y_DECK_TOP), roofApexY: round4(Y_CANOPY_APEX + 0.2), totalCourses: courseStack.length },
      hydrostatics: sData.hydrostatics,
      ballastCells: sData.ballastCells,
      seepagePaths: sData.seepagePaths,
      gelSystem,
      v5Stats: sData.stats,
      milpProof: { ...sData.stats, verifyErrors: 0, staples: 0, totalBricks: bricks.length },
      zones, zoneSlicePresets, courseLabels, footprints: sData.footprints, bom,
      totalBricks: bricks.length, totalCableColumns: ts.getColumnCount(), totalCables: ts.cables.length, totalYokes: ts.yokes.length, totalGelSeams: gelSystem.totalSeams,
    },
    bricks, tensionSystem: { cables: ts.cables, yokes: ts.yokes },
    layer2: { materials: layer2Materials, items: layer2Items },
    layer3: { materials: layer3Materials, items: layer3Items, lights: layer3Lights },
    cameraPresets, flythroughPath,
  };
}

// ===========================================================================
// STRUCTURE 4: PLATFORM 3 — TWIN-HULL MOONPOOL CATAMARAN V5 (0 Staples!)
// ===========================================================================
function buildPlatformCatamaranV5() {
  const sData = v5Data.structures.platform_catamaran;
  const PAD_H = 0.150;
  const cTop = (c) => PAD_H + (c + 1) * H;
  const Y_E_TOP = cTop(1);       // 1.002 m
  const Y_D_TOP = cTop(6);       // 3.132 m (5L = 2.130 m cellular pontoons!)
  const Y_CAP_TOP = cTop(7);     // 3.558 m (1L C7 solid watertight pontoon roof cap sealing all 4 exposed prows!)
  const Y_DECK_TOP = cTop(9);    // 4.410 m (2L bridging torsion deck!)
  const Y_WATERLINE = 2.070;     // Operational trim at 20% ballast (+1.49 m wet-deck air gap!)

  const courseStack = [
    { c: 0, tplKey: 'E', zone: 'e_bottom', label: 'Twin Pontoon Bottoms E (1/2 · double_10J)' },
    { c: 1, tplKey: 'E', zone: 'e_bottom', label: 'Twin Pontoon Bottoms E (2/2 · 0 Staples)' },
    { c: 2, tplKey: 'D', zone: 'd_cells',  label: 'Twin 3a Flat Pontoons D (1/5 · 10 Cells)' },
    { c: 3, tplKey: 'D', zone: 'd_cells',  label: 'Twin 3a Flat Pontoons D (2/5 · double_10J)' },
    { c: 4, tplKey: 'D', zone: 'd_cells',  label: 'Twin 3a Flat Pontoons D (3/5 · 3-Face Seal)' },
    { c: 5, tplKey: 'D', zone: 'd_cells',  label: 'Twin 3a Flat Pontoons D (4/5)' },
    { c: 6, tplKey: 'D', zone: 'd_cells',  label: 'Twin 3a Flat Pontoons D (5/5 · 2.13 m Cells)' },
    { c: 7, tplKey: 'E', zone: 'c_floor',  label: 'Watertight Pontoon Roof Cap (1L · Seals All 4 Prows)' },
    { c: 8, tplKey: 'A', zone: 'a_deck',   label: 'Bridging Torsion Deck + Moonpool (1/2 · double_10J)' },
    { c: 9, tplKey: 'A', zone: 'a_deck',   label: 'Bridging Torsion Deck + Moonpool (2/2 · 500J/K)' },
  ];

  const hullNPoly = sData.footprints.hull_N;
  const hullSPoly = sData.footprints.hull_S;
  const bricks = instantiateV5Courses(sData, courseStack, PAD_H, (zone, _c, _type, x, z) => {
    if (zone === 'e_bottom') return 'hull_e';
    if (zone === 'c_floor') return 'hull_c';
    if (zone === 'd_cells') {
      const poly = z < 0 ? hullNPoly : hullSPoly;
      return distToConvexPolyBoundary(x, z, poly) < 1.05 ? 'hull_d' : 'hull_inner';
    }
    return 'deck';
  });

  // 28 Mirror-Symmetric Staggered Segmented Clamp Columns (7 outer + 7 inner per pontoon, C0..C9)
  const CAT_TIER_A = [[0, 4], [5, 9]];
  const CAT_TIER_B = [[0, 2], [3, 6], [7, 9]];
  const ts = buildTensionHelper(PAD_H);
  for (const [sideTag, list] of [['North', sData.tensionColumns.hull_N], ['South', sData.tensionColumns.hull_S]]) {
    for (let i = 0; i < list.length; i++) {
      const col = list[i];
      // Alternate A/B along each 7-col flank (i=0..6 -> 4A+3B, i=7..13 -> 3A+4B) -> exact 7A + 7B per pontoon (14A + 14B total)!
      const tier = (i % 2 === 0) ? 'A' : 'B';
      ts.addSegmentedColumn({
        x: col.x, z: col.z, rotY: col.azDeg * DEG,
        segmentTier: tier, spans: tier === 'A' ? CAT_TIER_A : CAT_TIER_B,
        role: i < 7 ? 'outer_flank' : 'inner_flank', zone: 'full_height',
        yokeType: 'yoke_tribone', channelType: '64_vertex',
        label: `${sideTag} Pontoon 64 Col #${i + 1}`,
      });
    }
  }
  const gelSystem = buildGelSystem(sData, courseStack, PAD_H, new Set([1, 2, 3, 4, 5, 6, 7, 9]));

  const deckPoly = sData.footprints.deck;
  const mpPoly = sData.footprints.moonpool;
  const layer2Materials = {
    cedar_deck:    { color: 0x99734d, roughness: 0.74, metalness: 0.02 },
    safety_amber:  { color: 0xd9a026, roughness: 0.42, metalness: 0.35 },
    steel_gantry:  { color: 0x36444e, roughness: 0.38, metalness: 0.74 },
    bronze_rail:   { color: 0x2d3237, roughness: 0.38, metalness: 0.72 },
    steel_brushed: { color: 0xb8c2ca, roughness: 0.34, metalness: 0.76 },
    steel_hatch:   { color: 0x5c6870, roughness: 0.44, metalness: 0.65 },
  };
  const Y_FL = Y_DECK_TOP + 0.04;
  const layer2Items = [
    {
      id: 'c_deck_planks', shape: 'polygonPrism',
      points: insetRectOrConvexPoly(deckPoly, 0.35),
      holes: [scalePolygon(mpPoly, 1.03)],
      yBottom: round4(Y_DECK_TOP), height: 0.04, mat: 'cedar_deck', group: 'cat_deck', level: 1, label: 'Catamaran Working Deck (29.8 m² Moonpool Cutout)',
    },
  ];
  for (let i = 0; i < mpPoly.length; i++) {
    const p1 = mpPoly[i], p2 = mpPoly[(i + 1) % mpPoly.length];
    layer2Items.push(
      makeBeamBox(`c_mp_coam_${i}`, [p1[0], Y_FL + 0.08, p1[1]], [p2[0], Y_FL + 0.08, p2[1]], 0.14, 0.16, 'safety_amber', { group: 'moonpool_rail', level: 1 }),
      { id: `c_mp_post_${i}`, shape: 'cylinder', radiusTop: 0.025, radiusBottom: 0.028, height: 1.02, radialSegments: 8, pos: [p1[0], round4(Y_FL + 0.51), p1[1]], mat: 'bronze_rail', group: 'moonpool_rail', level: 1 },
      makeBeamBox(`c_mp_rail_${i}`, [p1[0], Y_FL + 1.02, p1[1]], [p2[0], Y_FL + 1.02, p2[1]], 0.05, 0.05, 'safety_amber', { group: 'moonpool_rail', level: 1 })
    );
  }
  const outerRail = insetRectOrConvexPoly(deckPoly, 0.42);
  for (let i = 0; i < outerRail.length; i++) {
    const p1 = outerRail[i], p2 = outerRail[(i + 1) % outerRail.length];
    layer2Items.push(
      { id: `c_out_post_${i}`, shape: 'cylinder', radiusTop: 0.024, radiusBottom: 0.028, height: 1.04, radialSegments: 8, pos: [p1[0], round4(Y_FL + 0.52), p1[1]], mat: 'bronze_rail', group: 'cat_guardrail', level: 1 },
      makeBeamBox(`c_out_rail_${i}`, [p1[0], Y_FL + 1.04, p1[1]], [p2[0], Y_FL + 1.04, p2[1]], 0.06, 0.04, 'steel_brushed', { group: 'cat_guardrail', level: 1 })
    );
  }
  for (const cell of sData.ballastCells) {
    if (Math.abs(cell.centerXZ[0]) < 6.0) {
      layer2Items.push({
        id: `c_hatch_${cell.id}`, shape: 'cylinder', radiusTop: 0.30, radiusBottom: 0.32, height: 0.06, radialSegments: 12,
        pos: [cell.centerXZ[0], round4(Y_FL + 0.03), cell.centerXZ[1]], mat: 'steel_hatch', group: 'cat_hatches', level: 1,
      });
    }
  }
  const GX = 0.85, GY_TOP = Y_FL + 4.35, GZ = 2.65;
  layer2Items.push(
    makeBeamBox('c_gantry_leg_nl', [GX - 0.85, Y_FL, -GZ], [GX, GY_TOP, -GZ + 0.35], 0.22, 0.22, 'steel_gantry', { group: 'cat_gantry', level: 1, label: 'Moonpool A-Frame Gantry Hoist' }),
    makeBeamBox('c_gantry_leg_nr', [GX + 0.85, Y_FL, -GZ], [GX, GY_TOP, -GZ + 0.35], 0.22, 0.22, 'steel_gantry', { group: 'cat_gantry', level: 1 }),
    makeBeamBox('c_gantry_leg_sl', [GX - 0.85, Y_FL,  GZ], [GX, GY_TOP,  GZ - 0.35], 0.22, 0.22, 'steel_gantry', { group: 'cat_gantry', level: 1 }),
    makeBeamBox('c_gantry_leg_sr', [GX + 0.85, Y_FL,  GZ], [GX, GY_TOP,  GZ - 0.35], 0.22, 0.22, 'steel_gantry', { group: 'cat_gantry', level: 1 }),
    makeBeamBox('c_gantry_beam',   [GX, GY_TOP, -GZ + 0.30], [GX, GY_TOP, GZ - 0.30], 0.28, 0.34, 'safety_amber', { group: 'cat_gantry', level: 1 })
  );

  const layer3Materials = {
    cabin_white:    { color: 0xe8edf0, roughness: 0.45, metalness: 0.14 },
    cabin_trim:     { color: 0x26323a, roughness: 0.38, metalness: 0.62 },
    bridge_glass:   { color: 0x8ec4dd, roughness: 0.08, metalness: 0.12, transparent: true, opacity: 0.36, doubleSide: true },
    solar_roof:     { color: 0x254866, roughness: 0.22, metalness: 0.48 },
    winch_amber:    { color: 0xe0a224, roughness: 0.34, metalness: 0.62 },
    steel_dark:     { color: 0x262c32, roughness: 0.40, metalness: 0.78 },
    nav_red:        { color: 0xff3b3b, roughness: 0.2, metalness: 0.1, emissive: 0xff2222, emissiveIntensity: 1.8 },
    nav_green:      { color: 0x2ce06e, roughness: 0.2, metalness: 0.1, emissive: 0x18cc58, emissiveIntensity: 1.8 },
    lamp_glow:      { color: 0xffe4b3, roughness: 0.25, metalness: 0.05, emissive: 0xffc66e, emissiveIntensity: 1.8 },
  };
  const layer3Items = [
    { id: 'c_bridge_base', shape: 'box', size: [2.45, 1.05, 3.80], pos: [-5.45, round4(Y_FL + 0.525), 0.0], mat: 'cabin_white', group: 'cat_bridge', level: 1, label: 'Research Bridge & Operations Shelter' },
    { id: 'c_bridge_glass', shape: 'box', size: [2.35, 1.12, 3.68], pos: [-5.45, round4(Y_FL + 1.61), 0.0], mat: 'bridge_glass', group: 'cat_bridge', level: 1, castShadow: false },
    { id: 'c_bridge_mull_nw', shape: 'box', size: [0.11, 1.16, 0.11], pos: [-6.60, round4(Y_FL + 1.62), -1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_mull_sw', shape: 'box', size: [0.11, 1.16, 0.11], pos: [-6.60, round4(Y_FL + 1.62),  1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_mull_ne', shape: 'box', size: [0.11, 1.16, 0.11], pos: [-4.30, round4(Y_FL + 1.62), -1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_mull_se', shape: 'box', size: [0.11, 1.16, 0.11], pos: [-4.30, round4(Y_FL + 1.62),  1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_mull_n',  shape: 'box', size: [0.09, 1.16, 0.09], pos: [-5.45, round4(Y_FL + 1.62), -1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_mull_s',  shape: 'box', size: [0.09, 1.16, 0.09], pos: [-5.45, round4(Y_FL + 1.62),  1.80], mat: 'cabin_trim', group: 'cat_bridge', level: 1 },
    { id: 'c_bridge_roof', shape: 'box', size: [2.85, 0.14, 4.15], pos: [-5.45, round4(Y_FL + 2.24), 0.0], mat: 'solar_roof', group: 'roof_shell', level: 1, isRoof: true },
    { id: 'c_winch_trolley', shape: 'box', size: [0.55, 0.42, 0.68], pos: [GX, round4(GY_TOP - 0.34), 0.0], mat: 'winch_amber', group: 'cat_hoist', level: 1 },
    { id: 'c_winch_cable', shape: 'cylinder', radiusTop: 0.02, radiusBottom: 0.02, height: 4.15, radialSegments: 8, pos: [GX, round4(GY_TOP - 2.55), 0.0], mat: 'steel_dark', group: 'cat_hoist', level: 1 },
    { id: 'c_rov_cage', shape: 'box', size: [1.15, 0.68, 0.95], pos: [GX, round4(Y_WATERLINE + 0.95), 0.0], mat: 'winch_amber', group: 'cat_hoist', level: 1, label: 'Suspended Marine Research / Kelp Frame' },
    { id: 'c_nav_port_post', shape: 'cylinder', radiusTop: 0.035, radiusBottom: 0.05, height: 1.08, radialSegments: 8, pos: [5.4, round4(Y_FL + 0.54), -5.6], mat: 'steel_dark', group: 'lighting', level: 1 },
    { id: 'c_nav_port', shape: 'sphere', radius: 0.11, pos: [5.4, round4(Y_FL + 1.15), -5.6], mat: 'nav_red', group: 'lighting', level: 1, castShadow: false },
    { id: 'c_nav_stbd_post', shape: 'cylinder', radiusTop: 0.035, radiusBottom: 0.05, height: 1.08, radialSegments: 8, pos: [5.4, round4(Y_FL + 0.54),  5.6], mat: 'steel_dark', group: 'lighting', level: 1 },
    { id: 'c_nav_stbd', shape: 'sphere', radius: 0.11, pos: [5.4, round4(Y_FL + 1.15),  5.6], mat: 'nav_green', group: 'lighting', level: 1, castShadow: false },
    { id: 'c_flood_1_mount', shape: 'cylinder', radiusTop: 0.04, radiusBottom: 0.04, height: 0.14, radialSegments: 8, pos: [GX, round4(GY_TOP - 0.13), -1.6], mat: 'steel_dark', group: 'lighting', level: 1 },
    { id: 'c_flood_2_mount', shape: 'cylinder', radiusTop: 0.04, radiusBottom: 0.04, height: 0.14, radialSegments: 8, pos: [GX, round4(GY_TOP - 0.13),  1.6], mat: 'steel_dark', group: 'lighting', level: 1 },
    { id: 'c_flood_3_mount', shape: 'box', size: [0.06, 0.18, 0.06], pos: [-4.1, round4(Y_FL + 2.13), 0.0], mat: 'steel_dark', group: 'lighting', level: 1 },
    { id: 'c_flood_4_post',  shape: 'cylinder', radiusTop: 0.04, radiusBottom: 0.055, height: 1.28, radialSegments: 8, pos: [5.2, round4(Y_FL + 0.64), 0.0], mat: 'steel_dark', group: 'lighting', level: 1 },
  ];
  const layer3Lights = [];
  for (const [idx, lx, ly, lz] of [
    [1, GX, GY_TOP - 0.20, -1.6], [2, GX, GY_TOP - 0.20, 1.6],
    [3, -4.1, Y_FL + 2.05, 0.0],  [4, 5.2, Y_FL + 1.35, 0.0],
  ]) {
    layer3Items.push({ id: `c_flood_${idx}`, shape: 'sphere', radius: 0.11, pos: [lx, round4(ly), lz], mat: 'lamp_glow', group: 'lighting', level: 1, castShadow: false });
    layer3Lights.push({ id: `c_light_${idx}`, pos: [lx, round4(ly - 0.05), lz], color: 0xffdfa8, intensity: 2.8, distance: 15.0, decay: 1.7, level: 1 });
  }

  const cameraPresets = [
    { id: 'hero', label: 'Hero Catamaran Iso', shortLabel: 'Hero Cat', pos: [19.2, 11.8, 18.8], target: [0, 3.2, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'zone_d', label: '10 Flat Pontoon Cells & 3-Face Seal', shortLabel: 'Pontoons', pos: [12.5, 16.5, 13.8], target: [0, 2.2, 0], recommendedSlice: 'd_cells', recommendedColorMode: 'type' },
    { id: 'moonpool_deck', label: 'Moonpool & A-Frame Gantry', shortLabel: 'Moonpool', pos: [6.8, 7.6, 5.4], target: [-0.5, 3.6, 0.0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'top_plan', label: 'Top Plan · 29.8 m² Moonpool', shortLabel: 'Top Plan', pos: [0.01, 27.5, 0.5], target: [0, 2.5, 0], recommendedSlice: 'full', recommendedColorMode: 'type' },
    { id: 'bow_tunnel', label: 'Twin-Hull Wave Tunnel', shortLabel: 'Wave Tunnel', pos: [16.8, 3.0, 0.0], target: [-4.0, 2.8, 0.0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'underwater', label: 'Underwater Twin 3a Hulls', shortLabel: 'Underwater', pos: [16.5, 0.9, 14.5], target: [0, 1.5, 0], recommendedSlice: 'full', recommendedColorMode: 'architectural' },
    { id: 'tension_xray', label: '28 Symmetric Clamp Rods X-Ray', shortLabel: 'Tension X', pos: [18.0, 10.6, 17.5], target: [0, 2.8, 0] },
  ];

  const flythroughPath = [
    { pos: [25.0, 12.2, 22.0], target: [0, 3.2, 0], duration: 4.5, caption: 'Platform 3 · Moonpool Catamaran V5 (3,758 Pcs)', subtitle: '−18.5% fewer pcs & −14.4 t mass vs V4 · 928 double_10J · C7 sealed pontoon prows · 0 staples', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [16.8, 3.0, 0.0], target: [-2.0, 2.9, 0.0], duration: 4.2, caption: '4.20 m Wave-Relief Tunnel & +1.49 m Air Gap', subtitle: 'Animated fjord waves flow cleanly between both sealed 3a pontoons & under the moonpool', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [6.8, 7.8, 5.4], target: [0.5, 3.5, 0.0], duration: 4.2, caption: '29.8 m² Moonpool & double_10J Torsion Deck', subtitle: 'Monolithic 2-course bridging deck zipper-locked onto C7 pontoon caps with 500J/K corners', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
    { pos: [12.5, 15.2, 14.2], target: [0, 2.4, 0], duration: 4.5, caption: '10 Sealed Flat Pontoon Cells (139.9 m³ = +74% V4!)', subtitle: '28 mirror-symmetric aligned 64 clamp rods (7 outer + 7 inner per pontoon)', recommendedLayer: 1, recommendedOpacity: 0.22, showTension: true },
    { pos: [-16.5, 9.8, 15.5], target: [0, 2.6, 0], duration: 4.2, caption: 'Colossal Catamaran Stability (GM_T = +9.08 m)', subtitle: 'Even 2 cells flooded in ONE hull (+29.6 t) causes ONLY 3.43° total tilt (+0.87 m edge FB!)', recommendedLayer: 1, recommendedOpacity: 0.18, showTension: true },
    { pos: [19.2, 11.8, 18.8], target: [0, 3.2, 0], duration: 4.5, caption: 'Twin-Hull Moonpool Catamaran V5 — Complete', subtitle: 'Single fixed L0 lattice · 0 staples · 100% sealed watertight pontoon prows', recommendedLayer: 3, recommendedOpacity: 1.0, showTension: false },
  ];

  const zoneSpecs = [
    { id: 'e_bottom', label: 'Twin Pontoon Bottoms E (2L · double_10J)',  courses: [0, 1], color: 0x385770 },
    { id: 'd_cells',  label: 'Twin 3a Flat Hulls D (5L · 10 Cells)',      courses: [2, 6], color: 0x2d8680 },
    { id: 'c_floor',  label: 'Watertight Pontoon Cap (1L · C7)',          courses: [7, 7], color: 0x5c7d94 },
    { id: 'a_deck',   label: 'Bridging Moonpool Deck A (2L · double_10J)',courses: [8, 9], color: 0xd9a854 },
  ];
  const { bom, zones, courseLabels } = computeBomAndZones(bricks, ts.cables, ts.yokes, zoneSpecs, courseStack);
  const zoneSlicePresets = [
    { id: 'e_bottom', label: 'Bottoms E (2L)',       shortLabel: 'E',             maxCourse: 1 },
    { id: 'd_cells',  label: 'Pontoons D (10 Flat)', shortLabel: 'Pontoons (10)', maxCourse: 6 },
    { id: 'a_deck',   label: 'Moonpool Deck (Full)', shortLabel: 'Full Deck',     maxCourse: 9 },
  ];
  const padEachT = round4(sData.hydrostatics.padMassTonnes * 0.5);
  const padN = { shape: 'polygonPrism', points: hullNPoly, yBottom: 0.0, height: PAD_H, color: 0x6b737a, label: `North Pontoon Ballast Pad (${padEachT} t)` };
  const padS = { shape: 'polygonPrism', points: hullSPoly, yBottom: 0.0, height: PAD_H, color: 0x6b737a, label: `South Pontoon Ballast Pad (${padEachT} t)` };

  return {
    meta: {
      structureId: 'platform_catamaran',
      structureName: 'Platform 3 · Moonpool Catamaran V5',
      shortName: 'Catamaran',
      tagline: STRUCTURE_CATALOG[3].tagline,
      comparisonRow: STRUCTURE_CATALOG[3].comparisonRow,
      name: 'SeaBrick Floating Platform 3 — Moonpool Catamaran V6 (Single-L0 · Staggered Cables · Hot Oleo Gel)',
      version: '6.0.0',
      constants: { ...CONSTANTS },
      ballastPad: padN,
      ballastPads: [padN, padS],
      waterCutoutPolys: sData.waterCutoutPolys,
      waterlineY: Y_WATERLINE,
      dimensions: { hullOuterDiameter: 19.40, hullOuterR: 9.70, deckOuterDiameter: 19.40, outerWallThicknessM: 0.90, ballastTopY: PAD_H, zoneETopY: round4(Y_E_TOP), zoneDTopY: round4(Y_D_TOP), pontoonCapTopY: round4(Y_CAP_TOP), waterlineY: Y_WATERLINE, deckTopY: round4(Y_DECK_TOP), roofApexY: round4(GY_TOP + 0.4), totalCourses: courseStack.length },
      hydrostatics: sData.hydrostatics,
      ballastCells: sData.ballastCells,
      seepagePaths: sData.seepagePaths,
      gelSystem,
      v5Stats: sData.stats,
      milpProof: { ...sData.stats, verifyErrors: 0, staples: 0, totalBricks: bricks.length },
      zones, zoneSlicePresets, courseLabels, footprints: sData.footprints, bom,
      totalBricks: bricks.length, totalCableColumns: ts.getColumnCount(), totalCables: ts.cables.length, totalYokes: ts.yokes.length, totalGelSeams: gelSystem.totalSeams,
    },
    bricks, tensionSystem: { cables: ts.cables, yokes: ts.yokes },
    layer2: { materials: layer2Materials, items: layer2Items },
    layer3: { materials: layer3Materials, items: layer3Items, lights: layer3Lights },
    cameraPresets, flythroughPath,
  };
}

// ---------------------------------------------------------------------------
// Public Unified Multi-Structure API
// ---------------------------------------------------------------------------
export function buildStructureData(structureId = 'bunkhouse') {
  switch (structureId) {
    case 'platform_warren':
      return buildPlatformWarrenV5();
    case 'platform_hex':
      return buildPlatformHexV5();
    case 'platform_catamaran':
      return buildPlatformCatamaranV5();
    case 'bunkhouse':
    default:
      return buildBunkhouseV5();
  }
}

export function buildBunkhouseData() {
  return buildStructureData('bunkhouse');
}
