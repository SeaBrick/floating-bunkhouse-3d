import { getBrickMetadata } from '../bricks/brickRegistry.js';

function easeOutCubic(t) {
  const u = 1 - t;
  return 1 - u * u * u;
}

export function createAssemblyPlayer(bunkhouseData, onUpdate, options = {}) {
  const bricks = bunkhouseData.bricks || [];
  const zones = bunkhouseData.meta?.zones || [];
  const courseLabels = bunkhouseData.meta?.courseLabels || {};
  const zoneLabelMap = new Map(zones.map((z) => [z.id, z.label]));
  const cables = bunkhouseData.tensionSystem?.cables || [];
  const gelPours = bunkhouseData.meta?.gelSystem?.pours || [];

  const isTensionEnabled = () => (typeof options.isTensionEnabled === 'function' ? !!options.isTensionEnabled() : true);
  const isGelEnabled = () => (typeof options.isGelEnabled === 'function' ? !!options.isGelEnabled() : true);

  // Sort bricks strictly by (course, assemblyOrder, idx) so per-course beats remain 100% monotonic for incremental sync!
  const ordered = bricks
    .map((b, idx) => ({
      brick: b,
      course: b.course ?? 0,
      order: typeof b.assemblyOrder === 'number' ? b.assemblyOrder : idx,
      idx,
    }))
    .sort((a, b) => a.course - b.course || a.order - b.order || a.idx - b.idx);

  const totalCount = ordered.length;
  const maxCourse = bricks.reduce((m, b) => Math.max(m, b.courseTop ?? b.course ?? 0), 0);

  // Group bricks, cable segment ends, and gel pours per course
  const bricksByCourse = new Map();
  for (let i = 0; i < totalCount; i++) {
    const c = ordered[i].course;
    if (!bricksByCourse.has(c)) bricksByCourse.set(c, []);
    bricksByCourse.get(c).push(ordered[i]);
  }
  const cableEndCourses = new Set();
  for (const cab of cables) {
    cableEndCourses.add(cab.courseEnd ?? cab.courseReady ?? maxCourse);
  }
  const pourCourseSet = new Set();
  for (const p of gelPours) {
    pourCourseSet.add(p.course ?? 0);
  }

  // Timeline allocation:
  // [0.000 .. 0.015] Concrete Ballast Pad settles
  // [0.015 .. 0.945] Course-by-course 3-beat assembly:
  //                  Beat 1: Placing Bricks
  //                  Beat 2: Clamping Tier A/B Segmented Tension Rods (dropping from +3.5 m!)
  //                  Beat 3: Pouring Hot Oleo Gel Waterproofing Cracks
  // [0.945 .. 1.000] Final cure & Layer 2 / Layer 3 reveal
  const BALLAST_END = 0.015;
  const BRICK_PHASE_END = 0.945;
  const TOTAL_SPAN = BRICK_PHASE_END - BALLAST_END;

  const courseBeats = new Map();
  const weights = [];
  let totalWeight = 0;
  for (let c = 0; c <= maxCourse; c++) {
    const bList = bricksByCourse.get(c) || [];
    const hasCable = cableEndCourses.has(c);
    const hasPour = pourCourseSet.has(c);
    const w =
      Math.max(4, Math.sqrt(Math.max(1, bList.length)) * 1.45) +
      (hasCable ? 6.5 : 0) +
      (hasPour ? 8.5 : 0);
    weights.push({ c, w, bList, hasCable, hasPour });
    totalWeight += w;
  }

  const brickWindows = new Map();
  const courseStartProgress = new Map();
  const courseEndProgress = new Map();
  let cursor = BALLAST_END;

  for (const item of weights) {
    const { c, w, bList, hasCable, hasPour } = item;
    const span = totalWeight > 0 ? (w / totalWeight) * TOTAL_SPAN : 0;
    const cStart = cursor;
    const cEnd = cursor + span;
    cursor = cEnd;

    const brickShare = hasCable && hasPour ? 0.52 : hasPour ? 0.64 : hasCable ? 0.72 : 1.0;
    const cableShare = hasCable ? (hasPour ? 0.20 : 0.28) : 0;
    const gelShare = hasPour ? 1.0 - brickShare - cableShare : 0;

    const brickEnd = cStart + span * brickShare;
    const cableStart = brickEnd;
    const cableEnd = cableStart + span * cableShare;
    const gelStart = cableEnd;
    const gelEnd = cEnd;

    courseBeats.set(c, {
      cStart,
      cEnd,
      brickEnd,
      cableStart,
      cableEnd,
      gelStart,
      gelEnd,
      hasCable,
      hasPour,
    });
    courseStartProgress.set(c, cStart);
    courseEndProgress.set(c, cEnd);

    const nB = bList.length;
    if (nB > 0) {
      const bSpan = Math.max(0.0005, brickEnd - cStart);
      const dropW = Math.min(bSpan * 0.42, Math.max(0.004, bSpan * (80 / Math.max(80, nB))));
      const staggerSpan = Math.max(0.0001, bSpan - dropW);
      for (let k = 0; k < nB; k++) {
        const frac = nB > 1 ? k / (nB - 1) : 0;
        const tStart = cStart + frac * staggerSpan;
        const tEnd = tStart + dropW;
        brickWindows.set(bList[k].brick, { tStart, tEnd });
      }
    }
  }

  // State
  let progress = 1.0; // Start fully assembled for hero view
  let playing = false;
  let speed = 1; // 1 | 3 | 8 | 20
  const BASE_DURATION_SEC = maxCourse > 15 ? 58 : 30;
  const DROP_HEIGHT = 2.4;
  const CABLE_DROP_HEIGHT = 3.5;

  // Reusable return objects to keep Play loop GC-free
  const _resHidden = { visible: false, dropY: DROP_HEIGHT, scale: 0, settled: false };
  const _resSettled = { visible: true, dropY: 0, scale: 1, settled: true };
  const _resAnim = { visible: true, dropY: 0, scale: 1, settled: false };

  const evaluator = {
    isAssemblyComplete() {
      return progress >= 0.995;
    },

    evalBallast() {
      if (progress >= BALLAST_END) return { visible: true, dropY: 0 };
      if (progress <= 0.0005) return { visible: false, dropY: 1.5 };
      const u = progress / BALLAST_END;
      return { visible: true, dropY: (1 - easeOutCubic(u)) * 1.4 };
    },

    evalBrick(brick) {
      if (progress >= 0.999) return _resSettled;
      const w = brickWindows.get(brick);
      if (!w) return _resSettled;
      if (progress <= w.tStart) return _resHidden;
      if (progress >= w.tEnd) return _resSettled;
      const u = (progress - w.tStart) / (w.tEnd - w.tStart);
      const eased = easeOutCubic(u);
      _resAnim.dropY = (1 - eased) * DROP_HEIGHT;
      _resAnim.scale = Math.min(1, 0.78 + 0.22 * Math.min(1, u * 3.5));
      return _resAnim;
    },

    evalCable(cable) {
      if (progress >= 0.999) {
        return { visible: true, progress: 1, dropY: 0 };
      }
      const endCourse = cable.courseEnd ?? cable.courseReady ?? maxCourse;
      const beat = courseBeats.get(endCourse);
      if (!beat) return { visible: true, progress: 1, dropY: 0 };
      const t0 = beat.cableStart;
      const t1 = Math.max(t0 + 0.002, beat.cableStart + (beat.cableEnd - beat.cableStart) * 0.72);
      if (progress <= t0) {
        return { visible: false, progress: 0, dropY: CABLE_DROP_HEIGHT };
      }
      if (progress >= t1) {
        return { visible: true, progress: 1, dropY: 0 };
      }
      const u = (progress - t0) / (t1 - t0);
      const e = easeOutCubic(u);
      // Full segmented rod drops straight down from +3.5 m above into the brick channel!
      return {
        visible: true,
        progress: 1,
        dropY: (1 - e) * CABLE_DROP_HEIGHT,
      };
    },

    evalYoke(yoke) {
      if (progress >= 0.999) {
        return { visible: true, dropY: 0, scale: 1 };
      }
      if (!yoke.isTopCap) {
        // Bottom anchor yoke seats right at the start of its segment's bottom course
        const sc = yoke.courseStart ?? 0;
        const beat = courseBeats.get(sc);
        const t0 = beat ? beat.cStart : BALLAST_END;
        const t1 = t0 + 0.008;
        if (progress <= t0) return { visible: false, dropY: 0.45, scale: 0 };
        if (progress >= t1) return { visible: true, dropY: 0, scale: 1 };
        const e = easeOutCubic((progress - t0) / (t1 - t0));
        return { visible: true, dropY: (1 - e) * 0.45, scale: 0.65 + 0.35 * e };
      }

      // Top clamping yoke snaps onto the rod top right after the rod drops into place!
      const ec = yoke.courseEnd ?? yoke.courseReady ?? maxCourse;
      const beat = courseBeats.get(ec);
      if (!beat) return { visible: true, dropY: 0, scale: 1 };
      const cableDur = Math.max(0.003, beat.cableEnd - beat.cableStart);
      const t0 = beat.cableStart + cableDur * 0.62;
      const t1 = beat.cableEnd + 0.002;
      if (progress <= t0) {
        return { visible: false, dropY: 0.85, scale: 0 };
      }
      if (progress >= t1) {
        return { visible: true, dropY: 0, scale: 1 };
      }
      const e = easeOutCubic((progress - t0) / (t1 - t0));
      return {
        visible: true,
        dropY: (1 - e) * 0.85,
        scale: 0.6 + 0.4 * e,
      };
    },

    evalGelPour(pour) {
      if (progress >= 0.999) {
        return { visible: true, progress: 1, heat: 0, streamPhase: 0 };
      }
      const c = pour.course ?? 0;
      const beat = courseBeats.get(c);
      if (!beat) return { visible: false, progress: 0, heat: 0, streamPhase: 0 };
      const t0 = beat.gelStart;
      const t1 = beat.gelEnd;
      const coolEnd = t1 + Math.max(0.008, (t1 - t0) * 0.45);
      if (progress <= t0) {
        return { visible: false, progress: 0, heat: 0, streamPhase: 0 };
      }
      if (progress >= coolEnd) {
        return { visible: true, progress: 1, heat: 0, streamPhase: 0 };
      }
      if (progress <= t1) {
        const u = Math.max(0, Math.min(1, (progress - t0) / Math.max(0.0005, t1 - t0)));
        const fillP = Math.min(1, u / 0.82);
        const heat = u < 0.78 ? 1.0 : Math.max(0.45, 1.0 - (u - 0.78) * 2.2);
        return { visible: true, progress: fillP, heat, streamPhase: u };
      }
      // Cooling smoothly from molten amber-orange into glossy cured amber resin!
      const coolU = (progress - t1) / Math.max(0.0005, coolEnd - t1);
      return { visible: true, progress: 1, heat: Math.max(0, 0.45 * (1 - coolU)), streamPhase: 0 };
    },
  };

  function getInteriorReveal() {
    if (progress >= 0.995) return 1.0;
    if (progress <= BRICK_PHASE_END) return 0.0;
    return easeOutCubic((progress - BRICK_PHASE_END) / (1.0 - BRICK_PHASE_END));
  }

  function findCourseForProgress(p) {
    for (let c = 0; c <= maxCourse; c++) {
      const b = courseBeats.get(c);
      if (b && p >= b.cStart && p <= b.cEnd) return c;
    }
    return maxCourse;
  }

  function getStatus() {
    if (totalCount === 0) {
      return {
        progress,
        playing,
        speed,
        course: 0,
        maxCourse: 0,
        zone: '',
        zoneLabel: 'Ready',
        stage: 'complete',
        stageLabel: 'Ready',
        activeBrickType: '',
        activeBrickName: '',
        placedCount: 0,
        totalCount: 0,
        isComplete: true,
        interiorReveal: 1,
      };
    }

    if (progress >= 0.999) {
      return {
        progress: 1,
        playing,
        speed,
        course: maxCourse,
        maxCourse,
        zone: 'complete',
        zoneLabel: 'Complete Structure',
        stage: 'complete',
        stageLabel: 'All courses locked & waterproofed',
        activeBrickType: '',
        activeBrickName: 'All courses locked & waterproofed',
        placedCount: totalCount,
        totalCount,
        isComplete: true,
        interiorReveal: 1,
      };
    }

    if (progress < BALLAST_END) {
      return {
        progress,
        playing,
        speed,
        course: 0,
        maxCourse,
        zone: 'ballast',
        zoneLabel: 'Concrete Ballast Pad',
        stage: 'ballast',
        stageLabel: 'Seating Ballast Foundation',
        activeBrickType: 'keel_ballast',
        activeBrickName: 'Dry-Dock Concrete Ballast Foundation',
        placedCount: 0,
        totalCount,
        isComplete: false,
        interiorReveal: 0,
      };
    }

    // Binary search last brick whose tStart <= progress
    let lo = 0;
    let hi = totalCount - 1;
    let activeIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = brickWindows.get(ordered[mid].brick);
      if (w && w.tStart <= progress) {
        activeIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const placedCount = activeIdx + 1;
    const activeBrick = activeIdx >= 0 ? ordered[activeIdx].brick : ordered[0].brick;
    const curCourse = findCourseForProgress(progress);
    const beat = courseBeats.get(curCourse);
    const meta = getBrickMetadata(activeBrick.type);
    const rawZoneLabel =
      courseLabels[curCourse] ||
      zoneLabelMap.get(activeBrick.zoneTop || activeBrick.zone) ||
      activeBrick.zone ||
      `Course ${curCourse}`;
    const zoneLabel = String(rawZoneLabel).replace(/^Course\s+\d+\s*[·:\-–]\s*/i, '');

    let stage = 'bricks';
    let stageLabel = 'Placing Bricks';
    let detailName = activeBrick.brickTitle || meta?.name || activeBrick.label || activeBrick.type;

    if (beat) {
      if (beat.hasPour && progress >= beat.gelStart && isGelEnabled()) {
        stage = 'gel';
        stageLabel = '🔥 Pouring Hot Oleo Gel';
        detailName = `Waterproofing Course ${curCourse} Cracks`;
      } else if (beat.hasCable && progress >= beat.cableStart && progress < beat.cableEnd && isTensionEnabled()) {
        stage = 'tension';
        stageLabel = 'Clamping Tier A/B Rods';
        detailName = `Dropping Tension Rods & Locking Yokes (C${curCourse})`;
      }
    }

    return {
      progress,
      playing,
      speed,
      course: curCourse,
      maxCourse,
      zone: activeBrick.zoneTop || activeBrick.zone || '',
      zoneLabel,
      stage,
      stageLabel,
      activeBrickType: activeBrick.type,
      activeBrickName: detailName,
      placedCount,
      totalCount,
      isComplete: false,
      interiorReveal: getInteriorReveal(),
    };
  }

  function emit(incremental = false) {
    const hint = incremental ? { incremental: true, ordered } : null;
    onUpdate?.(evaluator, getStatus(), hint);
  }

  function setProgress(p) {
    progress = Math.max(0, Math.min(1, p));
    emit(false);
  }

  function play() {
    let restarted = false;
    if (progress >= 0.995) {
      progress = 0;
      restarted = true;
    }
    playing = true;
    emit(!restarted);
  }

  function pause() {
    playing = false;
    emit(false);
  }

  function togglePlay() {
    if (playing) pause();
    else play();
  }

  function restart(autoPlay = true) {
    progress = 0;
    playing = autoPlay;
    emit(false);
  }

  function stepCourse(delta) {
    playing = false;
    const cur = getStatus().course;
    let targetCourse;
    if (delta > 0) {
      targetCourse = Math.min(maxCourse, progress < BALLAST_END ? 0 : cur + 1);
      if (cur >= maxCourse && progress >= (courseEndProgress.get(maxCourse) ?? BRICK_PHASE_END)) {
        progress = 1.0;
        emit(false);
        return;
      }
    } else {
      targetCourse = Math.max(-1, progress >= 0.995 ? maxCourse : cur - 1);
    }

    if (targetCourse < 0) {
      progress = 0;
    } else {
      progress = courseEndProgress.get(targetCourse) ?? BRICK_PHASE_END;
    }
    emit(false);
  }

  function setSpeed(s) {
    speed = Math.max(0.5, Math.min(30, Number(s) || 1));
    emit(false);
  }

  function update(dt) {
    if (!playing) return;
    const safeDt = Math.min(dt, 0.05);
    progress += (safeDt * speed) / BASE_DURATION_SEC;
    if (progress >= 1.0) {
      progress = 1.0;
      playing = false;
      emit(false);
      return;
    }
    emit(true);
  }

  return {
    evaluator,
    play,
    pause,
    togglePlay,
    restart,
    stepCourse,
    setSpeed,
    setProgress,
    update,
    getStatus,
    getProgress: () => progress,
    getSpeed: () => speed,
    isPlaying: () => playing,
    getMaxCourse: () => maxCourse,
    getCourseBeat: (c) => courseBeats.get(c) || null,
  };
}
