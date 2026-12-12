import * as THREE from 'three';

const DEFAULT_HYDROSTATICS = {
  waterplaneAreaM2: 164.3,
  seawaterDensity: 1.025,
  tpcTonnesPerCm: 1.684,
  hullDepthToDeckABotM: 6.64,
  deckATopFromKeelM: 7.492,
  zoneBBotFromKeelM: 4.084,
  maxDisplacementTonnes: 1118.2,
  lightshipTonnes: 632.0,
  gmBaselineM: 1.46,
  hullRadiusM: 7.2,
  zoneDTotM3: 88.99,
  zoneBTotM3: 43.03,
};

function buildInsetCellGeometry(cell, insetMeters = 0.025) {
  const rawPts = cell.points || [];
  if (rawPts.length < 3) return null;

  // Compute centroid if not provided
  let cx = 0;
  let cz = 0;
  if (Array.isArray(cell.centerXZ) && cell.centerXZ.length >= 2) {
    cx = cell.centerXZ[0];
    cz = cell.centerXZ[1];
  } else {
    for (const [x, z] of rawPts) {
      cx += x;
      cz += z;
    }
    cx /= rawPts.length;
    cz /= rawPts.length;
  }

  // Gently inset polygon toward centroid to prevent z-fighting with brick cavity walls
  const pts2d = rawPts.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const shrink = Math.min(insetMeters, len * 0.15);
    const ix = x - (dx / len) * shrink;
    const iz = z - (dz / len) * shrink;
    return new THREE.Vector2(ix, -iz);
  });

  if (THREE.ShapeUtils.isClockWise(pts2d)) {
    pts2d.reverse();
  }
  const shape = new THREE.Shape(pts2d);
  // Extrude unit height [0, 1] along +Y so fill level is a zero-allocation scale.y update!
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return { geom, centerXZ: [cx, cz] };
}

function buildCapRingGeometry(cell, insetMeters = 0.025) {
  const rawPts = cell.points || [];
  if (rawPts.length < 3) return null;
  let cx = 0;
  let cz = 0;
  if (Array.isArray(cell.centerXZ)) {
    cx = cell.centerXZ[0];
    cz = cell.centerXZ[1];
  } else {
    for (const [x, z] of rawPts) {
      cx += x;
      cz += z;
    }
    cx /= rawPts.length;
    cz /= rawPts.length;
  }

  const pts3 = rawPts.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const shrink = Math.min(insetMeters, len * 0.12);
    return new THREE.Vector3(x - (dx / len) * shrink, 0, z - (dz / len) * shrink);
  });
  pts3.push(pts3[0].clone());
  return new THREE.BufferGeometry().setFromPoints(pts3);
}

function selectDefaultPunctureCells(cells, mode) {
  if (mode === 'intact') return [];
  const byCls = (cls) => cells.filter((c) => c.cls === cls || (c.id && c.id.startsWith(cls)));

  if (mode === '2b_side') {
    const bOutA = byCls('B_outA');
    if (bOutA.length >= 2) {
      // Pick 2 adjacent B_outA cells on the visible SE/E flank (+X/+Z)
      const sorted = [...bOutA].sort(
        (a, b) => Math.atan2(a.centerXZ[1], a.centerXZ[0]) - Math.atan2(b.centerXZ[1], b.centerXZ[0])
      );
      return [sorted[0].id, sorted[1].id];
    }
    return cells.filter((c) => c.zone === 'B').slice(0, 2).map((c) => c.id);
  }

  if (mode === '2d_bottom') {
    const dMid = byCls('D_mid');
    if (dMid.length >= 2) {
      return [dMid[0].id, dMid[1].id];
    }
    return cells
      .filter((c) => c.zone === 'D')
      .sort((a, b) => (b.volumeM3 || 0) - (a.volumeM3 || 0))
      .slice(0, 2)
      .map((c) => c.id);
  }

  if (mode === 'bd_stack') {
    const bOutA = byCls('B_outA');
    const dOutA = byCls('D_outA');
    if (bOutA.length > 0 && dOutA.length > 0) {
      const bCell = bOutA[0];
      // Find the D_outA directly beneath bCell
      let bestD = dOutA[0];
      let bestDist = Infinity;
      for (const d of dOutA) {
        const dist = Math.hypot(d.centerXZ[0] - bCell.centerXZ[0], d.centerXZ[1] - bCell.centerXZ[1]);
        if (dist < bestDist) {
          bestDist = dist;
          bestD = d;
        }
      }
      return [bCell.id, bestD.id];
    }
    const b0 = cells.find((c) => c.zone === 'B');
    const d0 = cells.find((c) => c.zone === 'D');
    return [b0?.id, d0?.id].filter(Boolean);
  }

  return [];
}

export function createBallastRenderer(parentGroup, bunkhouseData, vesselPivot, bunkhouseRoot) {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'BallastAndPunctureCells';
  parentGroup.add(rootGroup);

  const meta = bunkhouseData.meta || {};
  const hydroSpec = { ...DEFAULT_HYDROSTATICS, ...(meta.hydrostatics || {}) };
  const nominalWaterlineY = meta.dimensions?.waterlineY ?? 4.09;
  const cells = Array.isArray(meta.ballastCells) ? meta.ballastCells : [];
  const bricks = bunkhouseData.bricks || [];
  const courseH = meta.constants?.COURSE_H ?? 0.426;
  const totalMaxCourse = bricks.reduce((m, b) => Math.max(m, b.course ?? 0), 28);

  // Per-course top elevation for clean elevation-slice clipping
  const ballastTopY = (meta.ballastPad?.yBottom ?? 0) + (meta.ballastPad?.height ?? 0.25);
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

  // Collect exact hull/deck footprint vertices for accurate directional roll/pitch lever arm on anisotropic hulls
  const footprintVertices = [];
  const addPolyVerts = (poly) => {
    if (!Array.isArray(poly)) return;
    for (const pt of poly) {
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        footprintVertices.push([pt[0], pt[1]]);
      }
    }
  };
  if (Array.isArray(meta.waterCutoutPolys)) {
    for (const poly of meta.waterCutoutPolys) addPolyVerts(poly);
  }
  if (Array.isArray(meta.ballastPads)) {
    for (const pad of meta.ballastPads) addPolyVerts(pad?.points);
  } else if (meta.ballastPad?.points) {
    addPolyVerts(meta.ballastPad.points);
  }
  if (meta.footprints) {
    addPolyVerts(meta.footprints.deck_A || meta.footprints.deck || meta.footprints.hull);
  }

  function computeDirectionalArm(ux, uz, fallbackR) {
    if (footprintVertices.length === 0) return fallbackR;
    let maxArm = 0;
    for (let i = 0; i < footprintVertices.length; i++) {
      const proj = footprintVertices[i][0] * ux + footprintVertices[i][1] * uz;
      if (proj > maxArm) maxArm = proj;
    }
    return maxArm > 0.5 ? maxArm : fallbackR;
  }

  // Materials
  const ballastMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e96cc,
    emissive: new THREE.Color(0x0b4b6e),
    emissiveIntensity: 0.45,
    roughness: 0.14,
    metalness: 0.05,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const punctureMat = new THREE.MeshPhysicalMaterial({
    color: 0xff3b54,
    emissive: new THREE.Color(0xc91a36),
    emissiveIntensity: 0.78,
    roughness: 0.18,
    metalness: 0.08,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const punctureRingMat = new THREE.LineBasicMaterial({
    color: 0xff8093,
    transparent: true,
    opacity: 0.92,
  });

  // Build meshes for all 31 watertight compartments
  const cellItems = [];
  const cellById = new Map();

  for (const cell of cells) {
    const built = buildInsetCellGeometry(cell, 0.025);
    if (!built) continue;
    const { geom, centerXZ } = built;
    const mesh = new THREE.Mesh(geom, ballastMat);
    mesh.name = `BallastCell_${cell.id}`;
    mesh.position.y = cell.yBottom;
    mesh.renderOrder = 5;
    mesh.visible = false;
    rootGroup.add(mesh);

    const ringGeom = buildCapRingGeometry(cell, 0.02);
    const ringLine = ringGeom ? new THREE.Line(ringGeom, punctureRingMat) : null;
    if (ringLine) {
      ringLine.position.y = cell.yTop + 0.015;
      ringLine.renderOrder = 6;
      ringLine.visible = false;
      rootGroup.add(ringLine);
    }

    const item = {
      cell: { ...cell, centerXZ },
      mesh,
      ringLine,
      height: Math.max(0.05, (cell.yTop ?? cell.yBottom + 2.0) - (cell.yBottom ?? 0)),
    };
    cellItems.push(item);
    cellById.set(cell.id, item);
  }

  // Build lookup & ordered list of puncture cases from meta.hydrostatics.punctureCases (supports ANY structure!)
  const punctureCasesList = [];
  const punctureCasesMap = new Map();
  if (Array.isArray(hydroSpec.punctureCases) && hydroSpec.punctureCases.length > 0) {
    for (const pc of hydroSpec.punctureCases) {
      if (pc && pc.id) {
        punctureCasesList.push(pc);
        punctureCasesMap.set(pc.id, pc);
      }
    }
  } else {
    const defaults = [
      { id: 'intact', shortLabel: 'Intact', label: 'Intact', heelDeg: 0 },
      { id: '2b_side', shortLabel: '2×B Side', label: '2×B Side', heelDeg: 3.86 },
      { id: '2d_bottom', shortLabel: '2×D Bot', label: '2×D Bot', heelDeg: 1.4 },
      { id: 'bd_stack', shortLabel: 'B+D Stack', label: 'B+D Stack', heelDeg: 3.54 },
    ];
    for (const pc of defaults) {
      punctureCasesList.push(pc);
      punctureCasesMap.set(pc.id, pc);
    }
  }

  // Determine which cells participate in the controllable ballast water slider:
  // On Bunkhouse (D + B cells): Zone D cells; on platforms (all D / hull cells): all hull cells!
  const hasZoneD = cellItems.some((ci) => ci.cell.zone === 'D');
  const isControllableCell = (c) => (hasZoneD ? c.zone === 'D' : true);

  // State
  let ballastFill = typeof hydroSpec.defaultBallastFill === 'number' ? hydroSpec.defaultBallastFill : 0.35;
  let punctureMode = punctureCasesList[0]?.id || 'intact';
  let maxCourse = totalMaxCourse;
  let assemblyComplete = true;

  // Dynamic floating heave & heel animation targets
  let targetHeaveY = 0;
  let currentHeaveY = 0;
  const targetQuat = new THREE.Quaternion();
  const currentQuat = new THREE.Quaternion();
  const _axisTmp = new THREE.Vector3();

  function resolvePunctureCase(mode) {
    if (punctureCasesMap.has(mode)) {
      const pc = punctureCasesMap.get(mode);
      const rawIds = Array.isArray(pc.floodedCells)
        ? pc.floodedCells
        : Array.isArray(pc.cellIds)
        ? pc.cellIds
        : [];
      const ids =
        mode === 'intact'
          ? []
          : rawIds.length > 0
          ? rawIds
          : selectDefaultPunctureCells(cellItems.map((ci) => ci.cell), mode);
      return { ...pc, cellIds: ids };
    }
    const ids = selectDefaultPunctureCells(cellItems.map((ci) => ci.cell), mode);
    const fallbackHeels = { intact: 0, '2b_side': 3.86, '2d_bottom': 1.4, bd_stack: 3.54 };
    return {
      id: mode,
      label: mode,
      cellIds: ids,
      heelDeg: fallbackHeels[mode] ?? 0,
    };
  }

  function computeState() {
    const rho = hydroSpec.seawaterDensity ?? 1.025;
    const awp = hydroSpec.waterplaneAreaM2 ?? 164.3;
    const lightship = hydroSpec.lightshipTonnes ?? hydroSpec.lightshipTonnes500 ?? 632.0;
    const maxDisp = hydroSpec.maxDisplacementTonnes ?? 1118.2;
    const hullDepth = hydroSpec.hullDepthToDeckABotM ?? 6.64;
    const deckTop = hydroSpec.deckATopFromKeelM ?? 7.492;
    const hullR = hydroSpec.hullRadiusM ?? 7.2;
    const gm = hydroSpec.gmBaselineM ?? 1.46;

    const pCase = resolvePunctureCase(punctureMode);
    const floodedSet = new Set(pCase.cellIds || []);

    let ballastVolM3 = 0;
    let punctureVolM3 = 0;
    let momentX = 0;
    let momentZ = 0;

    if (cellItems.length > 0) {
      for (const item of cellItems) {
        const c = item.cell;
        const vol = c.volumeM3 ?? 0;
        if (floodedSet.has(c.id)) {
          punctureVolM3 += vol;
          const mass = vol * rho;
          momentX += mass * (c.centerXZ?.[0] ?? 0);
          momentZ += mass * (c.centerXZ?.[1] ?? 0);
        } else if (isControllableCell(c)) {
          ballastVolM3 += vol * ballastFill;
        }
      }
    } else {
      // Fallback if cells metadata not present
      ballastVolM3 = (hydroSpec.zoneDTotM3 ?? 88.99) * ballastFill;
      if (punctureMode === '2b_side') punctureVolM3 = 12.22;
      else if (punctureMode === '2d_bottom') punctureVolM3 = 15.71;
      else if (punctureMode === 'bd_stack') punctureVolM3 = 11.20;
    }

    const ballastMassTonnes = ballastVolM3 * rho;
    const punctureMassTonnes = punctureVolM3 * rho;
    const totalDisp = lightship + ballastMassTonnes + punctureMassTonnes;
    const draftM = totalDisp / (awp * rho);

    const freeboardToDeckABotM = hullDepth - draftM;
    const freeboardToDeckATopM = deckTop - draftM;
    const reserveBuoyancyTonnes = maxDisp - totalDisp;

    // Static heel angle from asymmetric flooded cells
    const momentMag = Math.hypot(momentX, momentZ);
    let heelDeg = 0;
    if (punctureMode !== 'intact') {
      if (typeof pCase.heelDeg === 'number') {
        heelDeg = pCase.heelDeg;
      } else if (momentMag > 0.01) {
        heelDeg = THREE.MathUtils.radToDeg(Math.atan(momentMag / Math.max(1, totalDisp * gm)));
      }
    }
    // Direction of heel tilt: prefer precomputed heelTowardXZ from hydrostatics, else compute from flooded moment
    // Right-hand rotation around axis (uz, 0, -ux) tilts point (+ux, 0, +uz) DOWNWARD into the water!
    let heelAxisX = 0;
    let heelAxisZ = 1;
    if (Array.isArray(pCase.heelTowardXZ) && pCase.heelTowardXZ.length >= 2) {
      const ux = pCase.heelTowardXZ[0];
      const uz = pCase.heelTowardXZ[1];
      const mag = Math.hypot(ux, uz);
      if (mag > 0.001) {
        heelAxisX = uz / mag;
        heelAxisZ = -ux / mag;
      }
    } else if (momentMag > 0.01) {
      heelAxisX = momentZ / momentMag;
      heelAxisZ = -momentX / momentMag;
    }

    // Exact directional lever arm along heel-downward unit vector (ux, uz) = (-heelAxisZ, heelAxisX)
    const downUx = -heelAxisZ;
    const downUz = heelAxisX;
    const directionalArmM = heelDeg > 0.01 ? computeDirectionalArm(downUx, downUz, hullR) : hullR;
    const heelRad = THREE.MathUtils.degToRad(heelDeg);
    const lowestDeckAEdgeFreeboardM = freeboardToDeckABotM - directionalArmM * Math.sin(heelRad);
    const passesTwoPunctureRule =
      freeboardToDeckABotM > 0.1 && reserveBuoyancyTonnes > 10 && lowestDeckAEdgeFreeboardM > 0.1;

    return {
      ballastFill,
      punctureMode,
      punctureLabel: pCase.label || punctureMode,
      floodedCellIds: [...floodedSet],
      ballastVolM3,
      punctureVolM3,
      ballastMassTonnes,
      punctureMassTonnes,
      totalDisplacementTonnes: totalDisp,
      draftM,
      nominalWaterlineY,
      heaveOffsetY: nominalWaterlineY - draftM,
      freeboardToDeckABotM,
      freeboardToDeckATopM,
      lowestDeckAEdgeFreeboardM,
      directionalArmM,
      reserveBuoyancyTonnes,
      heelDeg,
      heelAxisX,
      heelAxisZ,
      passesTwoPunctureRule,
      cellCount: cellItems.length,
    };
  }

  let cachedState = computeState();

  function refreshMeshesAndTargets(immediate = false) {
    cachedState = computeState();
    const floodedSet = new Set(cachedState.floodedCellIds);
    const cutY = maxCourse >= totalMaxCourse ? 999 : (courseTopY.get(maxCourse) ?? 999);

    for (const item of cellItems) {
      const c = item.cell;
      const isFlooded = floodedSet.has(c.id);
      const fill = isFlooded ? 1.0 : isControllableCell(c) ? ballastFill : 0.0;

      if (!assemblyComplete || fill <= 0.005 || c.yBottom >= cutY - 0.02) {
        item.mesh.visible = false;
        if (item.ringLine) item.ringLine.visible = false;
        continue;
      }

      const targetTopY = c.yBottom + fill * item.height;
      const clippedTopY = Math.min(targetTopY, cutY - 0.015);
      const visibleH = clippedTopY - c.yBottom;
      if (visibleH <= 0.015) {
        item.mesh.visible = false;
        if (item.ringLine) item.ringLine.visible = false;
        continue;
      }

      item.mesh.visible = true;
      item.mesh.material = isFlooded ? punctureMat : ballastMat;
      item.mesh.renderOrder = isFlooded ? 6 : 5;
      item.mesh.position.y = c.yBottom;
      item.mesh.scale.set(1, visibleH, 1);

      if (item.ringLine) {
        item.ringLine.visible = isFlooded;
        item.ringLine.position.y = clippedTopY + 0.015;
      }
    }

    // Update floating heave & heel targets on the rigid vessel root
    targetHeaveY = cachedState.heaveOffsetY;
    if (cachedState.heelDeg > 0.01) {
      _axisTmp.set(cachedState.heelAxisX, 0, cachedState.heelAxisZ).normalize();
      targetQuat.setFromAxisAngle(_axisTmp, THREE.MathUtils.degToRad(cachedState.heelDeg));
    } else {
      targetQuat.identity();
    }

    if (immediate) {
      currentHeaveY = targetHeaveY;
      currentQuat.copy(targetQuat);
      applyVesselPose();
    }
  }

  function applyVesselPose() {
    if (vesselPivot && bunkhouseRoot) {
      vesselPivot.position.set(0, nominalWaterlineY, 0);
      vesselPivot.quaternion.copy(currentQuat);
      bunkhouseRoot.position.set(0, -nominalWaterlineY + currentHeaveY, 0);
    }
  }

  function update(dt, elapsed) {
    // Smooth critically-damped floating vessel heave & heel settle
    const smooth = 1 - Math.exp(-5.5 * Math.min(dt, 0.05));
    const heaveDiff = Math.abs(targetHeaveY - currentHeaveY);
    const angleDiff = currentQuat.angleTo(targetQuat);
    if (heaveDiff > 0.0005 || angleDiff > 0.0002) {
      currentHeaveY = THREE.MathUtils.lerp(currentHeaveY, targetHeaveY, smooth);
      currentQuat.slerp(targetQuat, smooth);
      applyVesselPose();
    }

    // Subtle luminous pulse on punctured compartments & gentle shimmer on ballast water
    if (punctureMode !== 'intact') {
      punctureMat.emissiveIntensity = 0.72 + 0.24 * Math.sin(elapsed * 4.2);
    }
    ballastMat.emissiveIntensity = 0.42 + 0.06 * Math.sin(elapsed * 1.8);
  }

  // Initial pose
  refreshMeshesAndTargets(true);

  return {
    rootGroup,
    setBallastFill(frac, immediate = false) {
      ballastFill = THREE.MathUtils.clamp(Number(frac) || 0, 0, 1);
      refreshMeshesAndTargets(immediate);
      return cachedState;
    },
    getBallastFill: () => ballastFill,
    setPunctureMode(mode, immediate = false) {
      if (punctureCasesMap.has(mode)) {
        punctureMode = mode;
      } else {
        punctureMode = punctureCasesList[0]?.id || 'intact';
      }
      refreshMeshesAndTargets(immediate);
      return cachedState;
    },
    getPunctureMode: () => punctureMode,
    getPunctureCases: () => punctureCasesList.map((p) => ({ ...p })),
    setMaxCourse(course) {
      maxCourse = course;
      refreshMeshesAndTargets(false);
    },
    setAssemblyComplete(done) {
      const next = !!done;
      if (next !== assemblyComplete) {
        assemblyComplete = next;
        refreshMeshesAndTargets(false);
      }
    },
    getHydrostaticsState: () => ({ ...cachedState }),
    update,
    dispose() {
      for (const item of cellItems) {
        item.mesh.geometry.dispose();
        item.ringLine?.geometry.dispose();
      }
      ballastMat.dispose();
      punctureMat.dispose();
      punctureRingMat.dispose();
    },
  };
}
