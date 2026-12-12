import * as THREE from 'three';
import * as archModule from './model/bunkhouseArchitecture.js';
import { PALETTE_CATALOG } from './bricks/brickRegistry.js';
import { createEnvironment } from './scene/environment.js';
import { createBrickRenderer } from './scene/brickRenderer.js';
import { createGelRenderer } from './scene/gelRenderer.js';
import { createInteriorRenderer } from './scene/interiorRenderer.js';
import { createBallastRenderer } from './scene/ballastRenderer.js';
import { createAssemblyPlayer } from './scene/assemblyPlayer.js';
import { createCameraController } from './scene/cameraController.js';
import { createPaletteShowcase } from './ui/paletteShowcase.js';

const $ = (id) => document.getElementById(id);

function setLoadingText(msg) {
  const el = $('loadingStatus');
  if (el) el.textContent = msg;
}

function hideLoadingOverlay() {
  const ov = $('loadingOverlay');
  if (!ov) return;
  ov.classList.add('fade-out');
  setTimeout(() => {
    ov.hidden = true;
  }, 460);
}

function showFatalError(err) {
  console.error('[SeaBrick3D] Startup failed:', err);
  setLoadingText(`Error loading 3D SeaBrick viewer: ${err?.message || err}`);
}

function loadStructureById(structureId) {
  if (typeof archModule.buildStructureData === 'function') {
    return archModule.buildStructureData(structureId);
  }
  return archModule.buildBunkhouseData();
}

function getStructureCatalogList() {
  if (Array.isArray(archModule.STRUCTURE_CATALOG) && archModule.STRUCTURE_CATALOG.length > 0) {
    return archModule.STRUCTURE_CATALOG;
  }
  return [
    {
      id: 'bunkhouse',
      name: 'Floating Bunkhouse',
      shortName: 'Houseboat V4',
      tagline: '12-sided cellular marine habitat',
    },
  ];
}

function init() {
  const canvas = $('sceneCanvas');
  if (!canvas) throw new Error('Missing #sceneCanvas');

  const catalog = getStructureCatalogList();
  let currentStructureId = catalog[0]?.id || 'bunkhouse';

  setLoadingText('Generating MILP-interlocked SeaBrick architecture & BOM…');
  let activeData = loadStructureById(currentStructureId);

  // WebGL Renderer
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  let lastShadowUpdateMs = 0;
  function requestShadowUpdate(force = false) {
    const now = performance.now();
    if (force || now - lastShadowUpdateMs > 180) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdateMs = now;
    }
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 650);
  camera.position.set(16.5, 9.8, 17.5);

  const initialWaterlineY = activeData.meta?.dimensions?.waterlineY ?? 3.7;
  const environment = createEnvironment(scene, renderer, initialWaterlineY);

  // Rigid Floating Vessel Hierarchy (heave + roll/pitch heel about waterplane)
  const vesselPivot = new THREE.Group();
  vesselPivot.name = 'FloatingVesselPivot';
  scene.add(vesselPivot);

  const bunkhouseRoot = new THREE.Group();
  bunkhouseRoot.name = 'BunkhouseRoot';
  vesselPivot.add(bunkhouseRoot);

  // Dynamic per-structure module handles
  let brickRenderer = null;
  let gelRenderer = null;
  let interiorRenderer = null;
  let ballastRenderer = null;
  let assemblyPlayer = null;
  let lastAssemblyStatus = null;
  let currentWaterlineY = initialWaterlineY;
  let currentMaxCourse = 28;
  let currentRawZoneSlices = [];
  let currentPresets = [];
  let currentCourseTopY = new Map();
  let waterAutoHiddenForSlice = false;
  let gelVisible = true;
  let autoGlassForTension = false;
  let opacityGlide = null; // { from, to, startMs, durationMs }
  let tourAutoStyle = true;
  let lastPickedType = null;
  let toastTimer = null;

  function prepareForTour() {
    if (brickRenderer && brickRenderer.getMaxCourse() < currentMaxCourse) {
      setMaxCourse(currentMaxCourse);
    }
    setRoofVisible(true);
    if (waterAutoHiddenForSlice || !environment.isWaterVisible()) {
      waterAutoHiddenForSlice = false;
      setWaterVisible(true);
    }
  }

  // Persistent Camera Controller & Palette Showcase
  const cameraController = createCameraController(camera, canvas, {
    onModeChange(mode) {
      updateCameraModeUI(mode);
      if (mode === 'tour') {
        prepareForTour();
      }
    },
    onDroneTelemetry(t) {
      const altSign = t.altitudeWaterline >= 0 ? '+' : '';
      $('hudAlt').textContent = `${altSign}${t.altitudeWaterline.toFixed(1)} m`;
      $('hudHdg').textContent = `${String(Math.round(t.headingDeg)).padStart(3, '0')}°`;
      $('hudSpd').textContent = `${t.speed.toFixed(1)} m/s`;
      const envTag = $('hudEnvTag');
      envTag.textContent = t.underwater ? 'UNDERWATER' : 'ABOVE WATER';
      envTag.classList.toggle('underwater', t.underwater);
    },
    onDroneSpeedChange(spd) {
      $('droneSpeedSlider').value = String(spd);
      $('droneSpeedOut').textContent = `${spd.toFixed(1)} m/s`;
    },
    onPointerLockChange(locked) {
      const btn = $('btnPointerLock');
      if (btn) btn.textContent = locked ? 'Locked (Esc)' : 'Lock Mouse';
    },
    onTourUpdate(info) {
      $('tourScrubber').value = String(Math.round(info.progress * 1000));
      $('tourProgressOut').textContent = `${Math.round(info.progress * 100)}%`;
      $('tourCapStep').textContent = `Waypoint ${info.waypointIndex + 1} / ${info.totalWaypoints}`;
      $('tourCapTitle').textContent = info.caption;
      $('tourCapSub').textContent = info.subtitle || '';
      $('btnTourPlayPause').textContent = info.playing ? '⏸ Pause Tour' : '▶ Resume Tour';

      if (tourAutoStyle && info.waypointChanged) {
        if (info.recommendedSlice) {
          setZoneSlice(info.recommendedSlice);
        } else if (brickRenderer && brickRenderer.getMaxCourse() < currentMaxCourse) {
          setMaxCourse(currentMaxCourse);
        }
        if (typeof info.recommendedRoof === 'boolean') {
          setRoofVisible(info.recommendedRoof);
        } else if (interiorRenderer && !interiorRenderer.isRoofVisible()) {
          setRoofVisible(true);
        }
        if (typeof info.recommendedLayer === 'number') {
          setLayer(info.recommendedLayer);
        }
        if (typeof info.recommendedOpacity === 'number') {
          setBrickOpacity(info.recommendedOpacity, false);
        }
        if (typeof info.showTension === 'boolean') {
          setTensionVisible(info.showTension, { allowAutoGlass: false });
        }
      }
    },
  });

  const paletteShowcase = createPaletteShowcase({
    drawerEl: $('paletteDrawer'),
    previewCanvas: $('palettePreviewCanvas'),
    detailContainer: $('paletteDetail'),
    listContainer: $('paletteList'),
    tabsContainer: $('paletteTabs'),
    summaryEl: $('paletteSummary'),
    bunkhouseData: activeData,
    onHighlightChange(typeId) {
      brickRenderer?.setHighlightedType(typeId);
      if (typeId === 'tension_cable' || typeId === 'yoke_tribone' || typeId === 'yoke_ring') {
        setTensionVisible(true, { allowAutoGlass: false });
      }
    },
    onSwapNotification(msg) {
      showPickToast(msg, null);
    },
  });

  // --- Shared State Mutators ---
  function setLayer(layerNum) {
    const n = Math.max(1, Math.min(3, Number(layerNum) || 1));
    interiorRenderer?.setActiveLayer(n);
    document.querySelectorAll('.layer-pill').forEach((btn) => {
      const active = Number(btn.dataset.layer) === n;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (assemblyPlayer) updateAssemblyUI(assemblyPlayer.getStatus());
    requestShadowUpdate(true);
  }

  function setBrickOpacity(val01, enableWireframe = false, fromUser = false) {
    if (fromUser) {
      autoGlassForTension = false;
      opacityGlide = null;
    }
    const clamped = THREE.MathUtils.clamp(Number(val01), 0, 1);
    brickRenderer?.setWireframeMode(!!enableWireframe);
    brickRenderer?.setBrickOpacity(clamped);
    gelRenderer?.setBrickOpacityHint(clamped, !!enableWireframe);

    const pct = Math.round(clamped * 100);
    $('opacitySlider').value = String(pct);
    $('opacityOut').textContent = enableWireframe ? 'Wireframe' : `${pct}%`;

    document.querySelectorAll('#opacityPresets .mini-pill').forEach((btn) => {
      const isWf = btn.dataset.wireframe === 'true';
      const active = enableWireframe ? isWf : !isWf && Math.abs(Number(btn.dataset.opacity) - pct) <= 2;
      btn.classList.toggle('active', active);
    });

    if (clamped >= 0.95 && !enableWireframe && !lastPickedType) {
      hidePickToast();
    }
  }

  function startOpacityGlide(targetVal, durationMs = 220) {
    const startVal = brickRenderer?.getBrickOpacity() ?? 1.0;
    if (Math.abs(startVal - targetVal) < 0.01) {
      opacityGlide = null;
      setBrickOpacity(targetVal, false, false);
      return;
    }
    opacityGlide = { from: startVal, to: targetVal, startMs: performance.now(), durationMs };
    const pct = Math.round(targetVal * 100);
    $('opacitySlider').value = String(pct);
    $('opacityOut').textContent = `${pct}%`;
  }

  function updateOpacityGlide() {
    if (!opacityGlide) return;
    const u = Math.min(1, (performance.now() - opacityGlide.startMs) / opacityGlide.durationMs);
    const eased = 1 - Math.pow(1 - u, 3);
    const v = opacityGlide.from + (opacityGlide.to - opacityGlide.from) * eased;
    setBrickOpacity(v, false, false);
    if (u >= 1) opacityGlide = null;
  }

  function setWireframe(enabled) {
    setBrickOpacity(brickRenderer?.getBrickOpacity() ?? 1.0, !!enabled, true);
  }

  const COLOR_MODE_DESC = {
    architectural: 'Architectural: Coated marine hull & sandstone',
    zone: 'By Zone: Structural strata E→D→C→B→A→Super',
    type: 'By Brick Type: Palette shape (Gold = Dbl-10J)',
    course: 'Zipper Phase: Vertical Double-10J interlock',
  };

  function renderColorLegend(mode) {
    const descEl = $('colorModeDesc');
    if (descEl) {
      descEl.textContent = COLOR_MODE_DESC[mode] || COLOR_MODE_DESC.architectural;
      descEl.title = descEl.textContent;
    }
    const el = $('colorLegend');
    if (!el) return;
    const meta = activeData.meta || {};
    let items = [];
    if (mode === 'architectural') {
      const isBunkhouse = currentStructureId === 'bunkhouse';
      items = isBunkhouse
        ? [
            ['#d5a670', 'Superstructure'],
            ['#cbb38f', 'Deck A'],
            ['#42535f', 'Marine Hull E–B'],
            ['#5c646b', 'Concrete Pad'],
          ]
        : [
            ['#cbb38f', 'Working Deck'],
            ['#42535f', '3a Hull (3-Face)'],
            ['#5c646b', 'Ballast Pad'],
          ];
    } else if (mode === 'zone') {
      const zList = meta.zones || [];
      items = zList.map((z) => {
        const raw = z.shortLabel || z.label || z.id;
        const compact = String(raw).split('·')[0].replace(/\s*\([^)]*\)/g, '').trim();
        return [
          typeof z.color === 'number' ? `#${z.color.toString(16).padStart(6, '0')}` : z.color || '#52b09f',
          compact || z.id,
        ];
      });
    } else if (mode === 'type') {
      const counts = paletteShowcase.getBomCounts();
      items = [];
      if ((counts.double_10J || 0) > 0) items.push(['#e5b857', 'Double 10J']);
      if ((counts.hex_10 || 0) > 0) items.push(['#ded6c6', 'Hex 10']);
      if ((counts.wedge_insert_2 || 0) + (counts.wedge_insert_1 || 0) > 0) items.push(['#d97c46', 'Wedge 2']);
      if ((counts.edge_500A || 0) + (counts.edge_500B || 0) > 0) items.push(['#569c88', '500A/B']);
      if ((counts.edge_500C || 0) + (counts.edge_500D || 0) > 0) items.push(['#5a90ad', '500C/D']);
      if ((counts.edge_500J || 0) > 0) items.push(['#4a76c9', '500J/K']);
      if ((counts.edge_500E || 0) + (counts.edge_500G || 0) > 0) items.push(['#9b6ec2', '500E/G']);
      if ((counts.edge_504A || 0) + (counts.edge_504B || 0) + (counts.edge_504C || 0) > 0) {
        items.push(['#3b9582', '504 Edge']);
      }
      if ((counts.edge_2lock_bump || 0) > 0) items.push(['#e58d4e', '2-Lk Bump']);
      if ((counts.float_batter_506 || 0) > 0) items.push(['#3e6b89', 'Batter 506']);
      if ((counts.staple_530 || 0) > 0) items.push(['#d95b2b', 'Staple 530']);
      if (items.length === 0) items = [['#ded6c6', 'Hex 10']];
    } else if (mode === 'course') {
      const hasPhaseC = (activeData.bricks || []).some((b) => b.phase === 'C');
      items = hasPhaseC
        ? [
            ['#2876b5', 'Phase A (L0)'],
            ['#e3b14f', 'Phase B (L1)'],
            ['#52b09f', 'Phase C (L2)'],
          ]
        : [
            ['#2876b5', 'Zipper A (L0 Even)'],
            ['#e3b14f', 'Zipper B (L0 Odd)'],
          ];
    }
    el.innerHTML = items.map(([c, lbl]) => `<span><i style="background:${c}"></i>${lbl}</span>`).join('');
  }

  function setColorMode(mode) {
    brickRenderer?.setColorMode(mode);
    document.querySelectorAll('#colorModeGroup .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.colorMode === mode);
    });
    renderColorLegend(mode);
  }

  function updateZoneSliceHighlight(courseVal) {
    document.querySelectorAll('#zoneSliceBar .zone-slice-btn').forEach((btn) => {
      const mc = Number(btn.dataset.maxCourse);
      btn.classList.toggle('active', mc === courseVal);
    });
  }

  function syncSeepageUI() {
    const pill = $('seepagePill');
    if (!pill || !brickRenderer) return;
    const st = brickRenderer.getSeepageState();
    const curCourse = brickRenderer.getMaxCourse();
    const isSliced = curCourse < currentMaxCourse;
    const showPill = st.totalCount > 0 && (st.activeCount > 0 || (isSliced && st.mode === false));
    pill.hidden = !showPill;
    if (!showPill) return;
    const isHiddenByUser = st.mode === false;
    pill.classList.toggle('muted', isHiddenByUser);
    const labelText = isHiddenByUser
      ? '3-Face Gel Seal Hidden'
      : st.activeCount === 1
      ? st.activeLabels[0]
      : `3-Face Gel Seal (${st.activeCount} Paths · Exact 3 Faces)`;
    $('seepagePillText').textContent = labelText;
    $('btnSeepageToggle').textContent = isHiddenByUser ? 'Show' : 'Hide';
  }

  function setMaxCourse(course) {
    const clamped = Math.max(0, Math.min(currentMaxCourse, Number(course)));
    brickRenderer?.setMaxCourse(clamped);
    gelRenderer?.setMaxCourse(clamped);
    interiorRenderer?.setMaxCourse(clamped);
    ballastRenderer?.setMaxCourse(clamped);
    if (brickRenderer && assemblyPlayer) {
      brickRenderer.applyAssemblyState(assemblyPlayer.evaluator);
      gelRenderer?.applyAssemblyState(assemblyPlayer.evaluator);
    }

    $('sliceSlider').value = String(clamped);
    const labelMap = activeData.meta?.courseLabels || {};
    const rawLbl = labelMap[clamped] ? String(labelMap[clamped]).replace(/^Course\s+\d+\s*[·:\-–]\s*/i, '') : '';
    $('sliceOut').textContent =
      clamped >= currentMaxCourse ? 'Full Height' : `Course ${clamped}${rawLbl ? ` · ${rawLbl}` : ''}`;
    updateZoneSliceHighlight(clamped);
    syncSeepageUI();
    syncGelUI();
    requestShadowUpdate(true);
  }

  function setZoneSlice(idOrLabel) {
    if (typeof idOrLabel === 'number' && Number.isFinite(idOrLabel)) {
      const clampedCourse = Math.max(0, Math.min(currentMaxCourse, Math.round(idOrLabel)));
      setMaxCourse(clampedCourse);
      const cutTopY = currentCourseTopY.get(clampedCourse) ?? 999;
      const submergedSlice = clampedCourse < currentMaxCourse && cutTopY < currentWaterlineY - 0.1;
      if (submergedSlice) {
        if (environment.isWaterVisible()) {
          waterAutoHiddenForSlice = true;
          setWaterVisible(false);
        }
      } else if (waterAutoHiddenForSlice) {
        waterAutoHiddenForSlice = false;
        setWaterVisible(true);
      }
      return true;
    }
    const key = String(idOrLabel || '').toLowerCase();
    let match = currentRawZoneSlices.find(
      (z) =>
        String(z.id).toLowerCase() === key ||
        String(z.label).toLowerCase() === key ||
        String(z.shortLabel || '').toLowerCase() === key
    );
    if (!match && (key === 'full' || key === 'full height' || key === 'full deck')) {
      match =
        currentRawZoneSlices.find((z) => z.maxCourse === currentMaxCourse) ||
        currentRawZoneSlices[currentRawZoneSlices.length - 1] ||
        { maxCourse: currentMaxCourse };
    }
    if (!match) return false;
    setMaxCourse(match.maxCourse);

    // Dynamically auto-hide fjord water ONLY when the sliced course top sits below the waterline!
    const cutTopY = currentCourseTopY.get(match.maxCourse) ?? 999;
    const submergedSlice = match.maxCourse < currentMaxCourse && cutTopY < currentWaterlineY - 0.1;
    if (submergedSlice) {
      if (environment.isWaterVisible()) {
        waterAutoHiddenForSlice = true;
        setWaterVisible(false);
      }
    } else if (waterAutoHiddenForSlice) {
      waterAutoHiddenForSlice = false;
      setWaterVisible(true);
    }
    return true;
  }

  function syncGelUI(stateOverride = null) {
    const btn = $('btnGelQuick');
    if (btn) {
      btn.classList.toggle('active-gel', gelVisible);
      btn.setAttribute('aria-pressed', gelVisible ? 'true' : 'false');
    }
    const pourBtn = $('btnPourGelDemo');
    const pourLbl = $('pourGelLabel');
    if (pourBtn && pourLbl) {
      const st = stateOverride || gelRenderer?.getState();
      const hasPours = (st?.totalPours ?? 0) > 0;
      pourBtn.hidden = !hasPours;
      const pouring = !!(st?.demoActive && st?.demoPlaying);
      pourBtn.classList.toggle('pouring', pouring);
      pourLbl.textContent = pouring ? `Pouring C${st.demoTargetCourse}…` : 'Pour Gel';
    }
  }

  function setGelVisible(visible) {
    gelVisible = !!visible;
    gelRenderer?.setVisible(gelVisible);
    syncGelUI();
  }

  function triggerGelPourDemo(explicitCourse = null) {
    if (!gelRenderer) return false;
    if (!gelVisible) {
      gelVisible = true;
      gelRenderer.setVisible(true);
    }
    if (assemblyPlayer && assemblyPlayer.getProgress() < 0.995) {
      assemblyPlayer.pause();
      assemblyPlayer.setProgress(1.0);
    }
    const ok = gelRenderer.triggerPourDemo(explicitCourse);
    syncGelUI();
    return ok;
  }

  function setTensionVisible(visible, opts = {}) {
    const v = !!visible;
    const wasVisible = brickRenderer?.isTensionVisible() ?? false;
    brickRenderer?.setTensionVisible(v);
    $('chkTension').checked = v;
    const qBtn = $('btnTensionQuick');
    qBtn.classList.toggle('active-amber', v);
    qBtn.setAttribute('aria-pressed', v ? 'true' : 'false');

    const allowAutoGlass = opts.allowAutoGlass !== false;
    const immediate = !!opts.immediate;
    if (allowAutoGlass && brickRenderer) {
      if (
        v &&
        !wasVisible &&
        brickRenderer.getBrickOpacity() >= 0.95 &&
        !brickRenderer.getWireframeMode() &&
        brickRenderer.getMaxCourse() >= currentMaxCourse &&
        (assemblyPlayer?.getProgress() ?? 1) >= 0.99
      ) {
        autoGlassForTension = true;
        opacityGlide = null;
        setBrickOpacity(0.35, false, false);
        showPickToast('Glass 35% enabled so you can see the staggered internal tension cables', null, 3800);
      } else if (!v && wasVisible && autoGlassForTension) {
        autoGlassForTension = false;
        opacityGlide = null;
        setBrickOpacity(1.0, false, false);
      }
    }
    if (!v && !lastPickedType) {
      hidePickToast();
    }
  }

  function setRoofVisible(visible) {
    const v = !!visible;
    interiorRenderer?.setRoofVisible(v);
    const btn = $('btnRoofQuick');
    btn.classList.toggle('active', v);
    btn.setAttribute('aria-pressed', v ? 'true' : 'false');
    requestShadowUpdate(true);
  }

  function setWaterVisible(visible) {
    const v = !!visible;
    environment.setWaterVisible(v);
    const btn = $('btnWaterQuick');
    btn.classList.toggle('active', v);
    btn.setAttribute('aria-pressed', v ? 'true' : 'false');
  }

  function setLightingMode(mode) {
    environment.setLightingMode(mode);
    brickRenderer?.setLightingMode(mode);
    document.querySelectorAll('#lightingModeGroup .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lightMode === mode);
    });
    requestShadowUpdate(true);
  }

  function updateHydrostaticsUI(st) {
    if (!st) return;
    const pct = Math.round(st.ballastFill * 100);
    const totalWaterT = st.ballastMassTonnes + st.punctureMassTonnes;
    $('ballastSlider').value = String(pct);
    $('ballastOut').textContent =
      st.punctureMode === 'intact'
        ? `${pct}% · ${st.ballastMassTonnes.toFixed(1)} t`
        : `${pct}% · ${totalWaterT.toFixed(1)} t (+${st.punctureMassTonnes.toFixed(1)}t)`;

    $('hydroDraft').textContent = `${st.draftM.toFixed(2)} m`;
    const fbEl = $('hydroFB');
    fbEl.textContent = `${st.freeboardToDeckABotM >= 0 ? '+' : ''}${st.freeboardToDeckABotM.toFixed(2)} m`;
    fbEl.classList.toggle('ok', st.freeboardToDeckABotM > 0.5);

    const resEl = $('hydroRes');
    resEl.textContent = `${st.reserveBuoyancyTonnes >= 0 ? '+' : ''}${Math.round(st.reserveBuoyancyTonnes)} t`;
    resEl.classList.toggle('ok', st.reserveBuoyancyTonnes > 50);

    const heelEl = $('hydroHeel');
    heelEl.textContent = `${st.heelDeg.toFixed(1)}°`;
    heelEl.classList.toggle('heeled', st.heelDeg > 0.1);

    const badge = $('hydroStatusBadge');
    badge.textContent = st.passesTwoPunctureRule ? '2-PUNCTURE SAFE' : 'CHECK FREEBOARD';
    badge.title = st.passesTwoPunctureRule
      ? 'Passes 2-Bulkhead Puncture Rule: positive freeboard & reserve buoyancy under all 2-compartment floods'
      : 'Check freeboard margin';
    badge.classList.toggle('warn', !st.passesTwoPunctureRule);

    document.querySelectorAll('#punctureModeGroup .punc-btn').forEach((btn) => {
      const m = btn.dataset.puncture;
      const isActive = m === st.punctureMode;
      btn.classList.toggle('active', isActive && m === 'intact');
      btn.classList.toggle('active-danger', isActive && m !== 'intact');
    });
  }

  function setBallastFill(frac, immediate = false) {
    if (!ballastRenderer) return null;
    const st = ballastRenderer.setBallastFill(frac, immediate);
    updateHydrostaticsUI(st);
    requestShadowUpdate(true);
    return st;
  }

  function setPunctureMode(mode, immediate = false) {
    if (!ballastRenderer) return null;
    const st = ballastRenderer.setPunctureMode(mode, immediate);
    updateHydrostaticsUI(st);
    requestShadowUpdate(true);
    return st;
  }

  function updateCameraModeUI(mode) {
    $('cameraModeTag').textContent = mode === 'orbit' ? 'Orbit' : mode === 'drone' ? 'Free Drone' : 'Drone Tour';
    document.querySelectorAll('#cameraModeGroup .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.camMode === mode);
    });
    $('orbitControls').hidden = mode !== 'orbit';
    $('droneControls').hidden = mode !== 'drone';
    $('tourControls').hidden = mode !== 'tour';
    $('droneHud').hidden = mode !== 'drone';
    $('tourCaption').hidden = mode !== 'tour';
  }

  function updateAssemblyUI(status) {
    if (!status) return;
    const playBtn = $('btnAsmPlay');
    playBtn.classList.toggle('playing', status.playing);
    $('asmPlayIcon').textContent = status.playing ? '⏸' : '▶';
    $('asmPlayLabel').textContent = status.playing ? 'Pause' : status.isComplete ? 'Play' : 'Resume';

    $('asmCourseReadout').textContent = `Course ${status.course} / ${status.maxCourse}`;
    const stageEl = $('asmStageBadge');
    if (stageEl) {
      const showStage = !status.isComplete && !!status.stageLabel;
      stageEl.hidden = !showStage;
      if (showStage) {
        stageEl.textContent = status.stageLabel;
        stageEl.className = `asm-stage-badge stage-${status.stage || 'bricks'}`;
      }
    }
    $('asmZoneReadout').textContent = status.zoneLabel;
    const brickOut = $('asmBrickReadout');
    const hideDetail = !status.isComplete && status.stage && status.stage !== 'bricks';
    brickOut.hidden = hideDetail;
    brickOut.textContent = status.activeBrickName;
    $('asmCountReadout').textContent = `${status.placedCount.toLocaleString()} / ${status.totalCount.toLocaleString()} Bricks`;
    $('asmScrubber').value = String(Math.round(status.progress * 1000));

    const showHint = !status.isComplete && (interiorRenderer?.getActiveLayer() ?? 1) >= 2;
    $('asmInteriorHint').hidden = !showHint;

    document.querySelectorAll('#asmSpeedGroup .spd-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === status.speed);
    });
  }

  function selectViewPreset(presetId, immediate = false, applySmartHints = false) {
    const presetObj = currentPresets.find((p) => p.id === presetId || p.label === presetId);
    const ok = cameraController.goToPreset(presetId, immediate ? 0 : 0.95);
    if (!ok) return false;
    document.querySelectorAll('#viewPresetsGrid .preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.presetId === presetId);
    });
    if (applySmartHints) {
      if (presetObj?.recommendedSlice) {
        setZoneSlice(presetObj.recommendedSlice);
      } else if (presetId === 'hero' || presetId === 'underwater' || presetId === 'tension_xray' || presetId === 'top_plan') {
        setZoneSlice('full');
      }

      if (presetObj?.recommendedColorMode) {
        setColorMode(presetObj.recommendedColorMode);
      }

      if (presetId === 'tension_xray') {
        setTensionVisible(true, { allowAutoGlass: false });
        if (brickRenderer.getWireframeMode() || brickRenderer.getBrickOpacity() > 0.45) {
          setBrickOpacity(0.18, false, false);
        }
      } else {
        if (brickRenderer.getWireframeMode() || brickRenderer.getBrickOpacity() < 0.9) {
          setBrickOpacity(1.0, false);
        }
        if (typeof presetObj?.recommendedLayer === 'number') {
          setLayer(presetObj.recommendedLayer);
        } else if ((interiorRenderer?.getActiveLayer() ?? 3) === 1) {
          setLayer(3);
        }
        if (presetId === 'cutaway' || presetId === 'top_plan') {
          setRoofVisible(false);
        } else {
          setRoofVisible(true);
        }
        if (presetId === 'underwater') {
          setWaterVisible(true);
        }
      }
    }
    return true;
  }

  // --- Mount / Switch Any of the 4 V4 SeaBrick Structures Cleanly ---
  function mountStructure(structureId, preserveCamera = false) {
    const validEntry = catalog.find((c) => c.id === structureId) || catalog[0];
    currentStructureId = validEntry.id;

    // 1. Dispose old scene renderers cleanly (zero GPU memory leaks!)
    if (brickRenderer) {
      brickRenderer.dispose();
      brickRenderer = null;
    }
    if (gelRenderer) {
      gelRenderer.dispose();
      gelRenderer = null;
    }
    if (interiorRenderer) {
      interiorRenderer.dispose();
      interiorRenderer = null;
    }
    if (ballastRenderer) {
      ballastRenderer.dispose();
      ballastRenderer = null;
    }
    bunkhouseRoot.clear();
    autoGlassForTension = false;
    opacityGlide = null;
    hidePickToast();

    // 2. Build fresh structure data
    activeData = loadStructureById(currentStructureId);
    const meta = activeData.meta || {};
    const dims = meta.dimensions || {};
    currentWaterlineY = dims.waterlineY ?? 3.5;

    vesselPivot.position.set(0, currentWaterlineY, 0);
    vesselPivot.quaternion.identity();
    bunkhouseRoot.position.set(0, -currentWaterlineY, 0);

    // 3. Sync Coastal Waterline & Multi-Polygon Convex Hull Cutout (1 hull or 2 twin catamaran hulls!)
    environment.setWaterlineY(currentWaterlineY);
    const fallbackR =
      dims.hullOuterR ??
      meta.hydrostatics?.hullRadiusM ??
      (dims.hullOuterDiameter ?? dims.hullOuterDia ?? 14.4) * 0.5;
    environment.setWaterCutoutPolys(meta.waterCutoutPolys, fallbackR);
    waterAutoHiddenForSlice = false;
    setWaterVisible(true);

    // 4. Create fresh renderers & assembly player
    brickRenderer = createBrickRenderer(bunkhouseRoot, activeData);
    brickRenderer.setLightingMode(environment.getLightingMode());
    gelRenderer = createGelRenderer(bunkhouseRoot, activeData, {
      onDemoStateChange: (st) => syncGelUI(st),
    });
    gelRenderer.setVisible(gelVisible);
    interiorRenderer = createInteriorRenderer(bunkhouseRoot, activeData);
    ballastRenderer = createBallastRenderer(bunkhouseRoot, activeData, vesselPivot, bunkhouseRoot);

    assemblyPlayer = createAssemblyPlayer(
      activeData,
      (evaluator, status, updateHint) => {
        lastAssemblyStatus = status;
        brickRenderer.applyAssemblyState(evaluator, updateHint);
        gelRenderer.applyAssemblyState(evaluator);
        interiorRenderer.setAssemblyReveal(status.interiorReveal);
        ballastRenderer.setAssemblyComplete(status.isComplete || status.progress >= 0.94);
        updateAssemblyUI(status);
        syncSeepageUI();
        requestShadowUpdate(!updateHint?.incremental);
      },
      {
        isTensionEnabled: () => brickRenderer?.isTensionVisible() ?? false,
        isGelEnabled: () => gelVisible,
      }
    );

    // Compute per-course top Y for smart submerged-slice water auto-hide
    const courseH = meta.constants?.COURSE_H ?? 0.426;
    currentMaxCourse = assemblyPlayer.getMaxCourse();
    currentCourseTopY = new Map();
    for (const b of activeData.bricks || []) {
      const c = b.course ?? 0;
      const topY = b.y + courseH * 0.55;
      if (!currentCourseTopY.has(c) || topY > currentCourseTopY.get(c)) {
        currentCourseTopY.set(c, topY);
      }
      const cTop = b.courseTop ?? c;
      if (cTop > c) {
        const span = b.spanCourses ?? (cTop - c + 1);
        const topYUpper = b.y + (span - 0.45) * courseH;
        if (!currentCourseTopY.has(cTop) || topYUpper > currentCourseTopY.get(cTop)) {
          currentCourseTopY.set(cTop, topYUpper);
        }
      }
    }
    let runY = (meta.ballastPad?.yBottom ?? 0) + (meta.ballastPad?.height ?? 0.2);
    for (let c = 0; c <= currentMaxCourse; c++) {
      runY = currentCourseTopY.has(c) ? Math.max(runY, currentCourseTopY.get(c)) : runY + courseH;
      currentCourseTopY.set(c, runY);
    }

    // 5. Update Header Brand & Structure Switcher Pills
    $('brandStructTitle').textContent = meta.shortName || validEntry.shortName || validEntry.name;
    const totalBricks = (activeData.bricks || []).length;
    const totalCables = (activeData.tensionSystem?.cables || []).length;
    const totalYokes = (activeData.tensionSystem?.yokes || []).length;
    const cellCount = (meta.ballastCells || []).length;
    const v5 = meta.v5Stats || null;
    const staples = v5 ? v5.stapleCount : (activeData.bricks || []).filter((b) => b.type === 'staple_530').length;
    if (v5) {
      $('modelMetaBadge').textContent =
        `${totalBricks.toLocaleString()} pcs · ${v5.double10JCount.toLocaleString()} Dbl-10J · ${Math.round(v5.brickMassTonnes)}t · ${staples} Stpl`;
      $('modelMetaBadge').title =
        `${totalBricks.toLocaleString()} physical pieces · ${v5.double10JCount.toLocaleString()} double_10J zipper bricks · ${v5.brickMassTonnes.toFixed(1)} t brick mass · ${staples} staples · ${v5.minSeepFaces}-face gel seal`;
    } else {
      const stapleBadge = staples === 0 ? '0 Staples' : `${cellCount} Cells`;
      $('modelMetaBadge').textContent = meta.tagline
        ? `${totalBricks.toLocaleString()} Bricks · ${stapleBadge} · ${meta.tagline}`
        : `${totalBricks.toLocaleString()} Bricks · ${stapleBadge} · ${cellCount} Cavities`;
    }
    $('tensionMetaLabel').textContent = `${totalCables} Tier A/B rods · ${totalYokes} yokes`;
    $('ballastSliderLabel').textContent =
      currentStructureId === 'bunkhouse' ? 'Zone D Ballast Water' : 'Hull Ballast Water';

    document.querySelectorAll('#structureSwitcher .struct-pill').forEach((btn) => {
      const active = btn.dataset.structure === currentStructureId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    // 6. Populate Zone Slice Bar
    currentRawZoneSlices =
      Array.isArray(meta.zoneSlicePresets) && meta.zoneSlicePresets.length > 0
        ? meta.zoneSlicePresets
        : [{ id: 'full', shortLabel: 'Full', label: 'Full Height', maxCourse: currentMaxCourse }];

    const sliceSlider = $('sliceSlider');
    sliceSlider.max = String(currentMaxCourse);
    sliceSlider.value = String(currentMaxCourse);

    const dCellsCount = (meta.ballastCells || []).filter((c) => c.zone === 'D' || c.zone === 'd_cells').length;
    const bCellsCount = (meta.ballastCells || []).filter((c) => c.zone === 'B' || c.zone === 'b_buoyancy').length;
    const COMPACT_ZONE_LABELS = {
      e_bottom: 'E',
      d_cells: dCellsCount > 0 ? `D·${dCellsCount}` : 'Cells',
      c_floor: 'C',
      b_buoyancy: bCellsCount > 0 ? `B·${bCellsCount}` : 'B',
      a_deck: 'A',
      superstructure: 'Super',
      full: 'Full',
    };
    const zoneSliceBar = $('zoneSliceBar');
    zoneSliceBar.innerHTML = '';
    const isDenseBar = currentRawZoneSlices.length >= 6;
    for (const zs of currentRawZoneSlices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `zone-slice-btn${zs.maxCourse === currentMaxCourse ? ' active' : ''}`;
      btn.dataset.zoneSliceId = zs.id;
      btn.dataset.maxCourse = String(zs.maxCourse);
      btn.textContent = isDenseBar
        ? (COMPACT_ZONE_LABELS[zs.id] || zs.shortLabel || zs.label || zs.id)
        : (zs.shortLabel || zs.label || zs.id);
      btn.title = zs.description || `Slice to ${zs.label} (Course ${zs.maxCourse})`;
      btn.addEventListener('click', () => setZoneSlice(zs.id));
      zoneSliceBar.appendChild(btn);
    }

    // 7. Populate Dynamic 2-Bulkhead Puncture Buttons
    const puncGroup = $('punctureModeGroup');
    puncGroup.innerHTML = '';
    const pCases = ballastRenderer.getPunctureCases();
    puncGroup.style.gridTemplateColumns = `repeat(${Math.max(1, pCases.length)}, minmax(0, 1fr))`;
    for (const pc of pCases) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `punc-btn${pc.id === 'intact' ? ' active' : ''}`;
      btn.dataset.puncture = pc.id;
      btn.textContent = pc.shortLabel || pc.label || pc.id;
      btn.title = pc.description || pc.label || pc.id;
      btn.addEventListener('click', () => setPunctureMode(pc.id, false));
      puncGroup.appendChild(btn);
    }

    // 8. Populate View Presets & Flythrough Tour
    currentPresets = activeData.cameraPresets || [];
    cameraController.setPresets(currentPresets);
    cameraController.setFlythroughPath(activeData.flythroughPath || []);
    $('tourScrubber').value = '0';
    $('tourProgressOut').textContent = '0%';
    $('btnTourPlayPause').textContent = '▶ Start Tour';

    const presetsGrid = $('viewPresetsGrid');
    presetsGrid.innerHTML = '';
    currentPresets.forEach((p, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `preset-btn${idx === 0 ? ' active' : ''}`;
      btn.dataset.presetId = p.id;
      btn.textContent = p.shortLabel || p.label || p.id;
      btn.title = p.description ? `${p.label}: ${p.description}` : p.label || p.id;
      btn.addEventListener('click', () => selectViewPreset(p.id, false, true));
      presetsGrid.appendChild(btn);
    });

    // 9. Refresh Palette Showcase BOM & Compare Table
    paletteShowcase.setStructureData(activeData);
    paletteShowcase.setHighlightedExternal(null);
    renderCompareTable();

    // 10. Reset Visual State cleanly for new structure
    setLayer(3);
    setBrickOpacity(1.0, false, false);
    setColorMode('architectural');
    setMaxCourse(currentMaxCourse);
    setRoofVisible(true);
    setTensionVisible(false, { allowAutoGlass: false });
    syncGelUI();
    updateHydrostaticsUI(ballastRenderer.getHydrostaticsState());
    updateAssemblyUI(assemblyPlayer.getStatus());

    if (!preserveCamera) {
      cameraController.setMode('orbit');
      if (currentPresets.length > 0) {
        cameraController.goToPreset(currentPresets[0], 0);
      } else {
        cameraController.setCameraImmediate([18, 11, 20], [0, 4.5, 0]);
      }
    }
    requestShadowUpdate(true);
    return currentStructureId;
  }

  // --- Build Structure Switcher Pills Dynamically from STRUCTURE_CATALOG ---
  function renderStructureSwitcher() {
    const nav = $('structureSwitcher');
    nav.innerHTML = '';
    for (const item of catalog) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `struct-pill${item.id === currentStructureId ? ' active' : ''}`;
      btn.dataset.structure = item.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', item.id === currentStructureId ? 'true' : 'false');
      btn.textContent = item.shortName || item.name || item.id;
      btn.title = item.tagline || item.name || item.id;
      btn.addEventListener('click', () => {
        if (item.id !== currentStructureId) {
          mountStructure(item.id, false);
        }
      });
      nav.appendChild(btn);
    }
  }

  // --- Head-to-Head Comparison Modal ---
  let compareOpen = false;

  function renderCompareTable() {
    const tbody = $('compareTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    for (const item of catalog) {
      const row = item.comparisonRow || item;
      const isCur = item.id === currentStructureId;
      const tr = document.createElement('tr');
      if (isCur) tr.className = 'active-row';

      const bricksStr =
        typeof row.bricks === 'number'
          ? row.bricks.toLocaleString()
          : row.totalBricks != null
          ? Number(row.totalBricks).toLocaleString()
          : '—';
      const pcsDeltaHtml =
        typeof row.piecesSavedPctVsV4 === 'number' && row.piecesSavedPctVsV4 > 0
          ? `<span class="cmp-delta">−${row.piecesSavedPctVsV4.toFixed(1)}% vs V4</span>`
          : '';
      const d10jHtml =
        typeof row.double10JCount === 'number'
          ? `<span class="cmp-badge-gold">${row.double10JCount.toLocaleString()}</span>`
          : '—';
      const massStr =
        typeof row.brickMassTonnes === 'number' ? `<strong>${row.brickMassTonnes.toFixed(1)} t</strong>` : '—';
      const massDeltaHtml =
        typeof row.massSavedPctVsV4 === 'number' && row.massSavedPctVsV4 > 0
          ? `<span class="cmp-delta">−${row.massSavedPctVsV4.toFixed(1)}% vs V4</span>`
          : '';
      const staplesNum = row.staples ?? 0;
      const staplesHtml =
        staplesNum === 0
          ? '<span class="cmp-badge-zero">0 (ZERO)</span>'
          : Number(staplesNum).toLocaleString();
      const gelFaces = row.gelBarrierFaces ?? 3;
      const gelHtml = `<span class="cmp-badge-cyan">${gelFaces} Faces</span>`;
      const voidBallastHtml = `<strong>${row.voidPct || '—'}</strong><span class="cmp-meta-sub">${row.ballastCapacity || row.ballast || ''}</span>`;

      tr.innerHTML = `
        <td>
          <span class="cmp-name">${item.name || item.shortName}</span>
          <span class="cmp-sub">${row.footprint || item.tagline || ''}</span>
        </td>
        <td><strong>${bricksStr}</strong>${pcsDeltaHtml}</td>
        <td>${d10jHtml}</td>
        <td>${massStr}${massDeltaHtml}</td>
        <td>${staplesHtml}</td>
        <td>${gelHtml}</td>
        <td>${voidBallastHtml}</td>
        <td>${row.usableSpaceOrPayload || row.areaOrPayload || '—'}</td>
        <td>${row.punctureResult || row.twoPuncture || '—'}</td>
        <td>${row.keyAdvantage || row.advantage || item.tagline || '—'}</td>
        <td>
          <button type="button" class="cmp-view-btn${isCur ? ' current' : ''}" data-view-struct="${item.id}">
            ${isCur ? 'Viewing' : 'View in 3D →'}
          </button>
        </td>
      `;
      tr.querySelector('.cmp-view-btn')?.addEventListener('click', () => {
        if (item.id !== currentStructureId) {
          mountStructure(item.id, false);
        }
        openCompare(false);
      });
      tbody.appendChild(tr);
    }
  }

  function openCompare(forceOpen) {
    const next = forceOpen !== undefined ? !!forceOpen : !compareOpen;
    compareOpen = next;
    $('compareModal').hidden = !next;
    $('btnCompareToggle').classList.toggle('active', next);
    $('btnCompareToggle').setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) renderCompareTable();
  }

  // --- Wire Static UI Events ---
  document.querySelectorAll('.layer-pill').forEach((btn) => {
    btn.addEventListener('click', () => setLayer(Number(btn.dataset.layer)));
  });

  $('btnTensionQuick').addEventListener('click', () => {
    setTensionVisible(!brickRenderer?.isTensionVisible(), { allowAutoGlass: true });
  });
  $('chkTension').addEventListener('change', (e) => {
    setTensionVisible(e.target.checked, { allowAutoGlass: true });
  });
  $('btnGelQuick')?.addEventListener('click', () => {
    setGelVisible(!gelVisible);
  });
  $('btnPourGelDemo')?.addEventListener('click', () => {
    triggerGelPourDemo();
  });
  $('btnRoofQuick').addEventListener('click', () => {
    setRoofVisible(!interiorRenderer?.isRoofVisible());
  });
  $('btnWaterQuick').addEventListener('click', () => {
    waterAutoHiddenForSlice = false;
    setWaterVisible(!environment.isWaterVisible());
  });

  $('btnCompareToggle').addEventListener('click', () => openCompare());
  $('btnCompareClose').addEventListener('click', () => openCompare(false));
  $('compareBackdrop').addEventListener('click', () => openCompare(false));
  $('btnSeepageToggle')?.addEventListener('click', () => {
    if (!brickRenderer) return;
    const nextMode = brickRenderer.getSeepageMode() === false ? 'auto' : false;
    brickRenderer.setSeepageMode(nextMode);
    syncSeepageUI();
  });

  function togglePalette(forceOpen, brickId = null) {
    const next = forceOpen !== undefined ? !!forceOpen : !paletteShowcase.isOpen();
    paletteShowcase.setOpen(next, brickId);
    document.body.classList.toggle('palette-open', next);
    $('btnPaletteToggle').setAttribute('aria-expanded', next ? 'true' : 'false');
    $('btnPaletteToggle').classList.toggle('active', next);
  }
  $('btnPaletteToggle').addEventListener('click', () => togglePalette());
  $('btnPaletteClose').addEventListener('click', () => togglePalette(false));

  $('btnDockToggle').addEventListener('click', () => {
    const dock = $('controlDock');
    const collapsed = dock.classList.toggle('collapsed');
    $('dockToggleIcon').textContent = collapsed ? '›' : '‹';
  });

  document.querySelectorAll('#cameraModeGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.camMode;
      if (m === 'tour') cameraController.startTour(false);
      else cameraController.setMode(m);
    });
  });

  $('droneSpeedSlider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    cameraController.setDroneSpeed(v);
    $('droneSpeedOut').textContent = `${v.toFixed(1)} m/s`;
  });
  $('btnPointerLock').addEventListener('click', () => cameraController.requestDronePointerLock());

  $('btnTourPlayPause').addEventListener('click', () => cameraController.toggleTour());
  $('btnTourRestart').addEventListener('click', () => cameraController.startTour(true));
  $('tourScrubber').addEventListener('input', (e) => {
    const val = Number(e.target.value) / 1000;
    cameraController.pauseTour();
    cameraController.seekTour(val);
  });
  $('chkTourAutoStyle').addEventListener('change', (e) => {
    tourAutoStyle = e.target.checked;
  });

  $('opacitySlider').addEventListener('input', (e) => {
    setBrickOpacity(Number(e.target.value) / 100, false, true);
  });
  document.querySelectorAll('#opacityPresets .mini-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.wireframe === 'true') {
        setBrickOpacity(brickRenderer?.getBrickOpacity() ?? 1.0, true, true);
      } else {
        setBrickOpacity(Number(btn.dataset.opacity) / 100, false, true);
      }
    });
  });

  $('sliceSlider').addEventListener('input', (e) => {
    setMaxCourse(Number(e.target.value));
  });

  document.querySelectorAll('#colorModeGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setColorMode(btn.dataset.colorMode));
  });

  document.querySelectorAll('#lightingModeGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setLightingMode(btn.dataset.lightMode));
  });

  $('ballastSlider').addEventListener('input', (e) => {
    setBallastFill(Number(e.target.value) / 100, false);
  });

  $('btnAsmPlay').addEventListener('click', () => assemblyPlayer?.togglePlay());
  $('btnAsmRestart').addEventListener('click', () => assemblyPlayer?.restart());
  $('btnAsmPrevCourse').addEventListener('click', () => assemblyPlayer?.stepCourse(-1));
  $('btnAsmNextCourse').addEventListener('click', () => assemblyPlayer?.stepCourse(1));
  document.querySelectorAll('#asmSpeedGroup .spd-btn').forEach((btn) => {
    btn.addEventListener('click', () => assemblyPlayer?.setSpeed(Number(btn.dataset.speed)));
  });
  $('asmScrubber').addEventListener('input', (e) => {
    const val = Number(e.target.value) / 1000;
    assemblyPlayer?.pause();
    assemblyPlayer?.setProgress(val);
  });

  // --- Click-to-Inspect & Live Hover Brick Raycasting ---
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  let pointerDownActive = false;
  let lastHoverMs = 0;

  function formatZoneLabel(zoneId) {
    const zList = activeData.meta?.zones || [];
    const match = zList.find((z) => z.id === zoneId);
    return match?.label || zoneId || 'Structure';
  }

  function hideHoverTooltip() {
    const tt = $('hoverTooltip');
    if (tt) tt.hidden = true;
  }

  function hidePickToast() {
    const toast = $('pickToast');
    if (toast) toast.hidden = true;
    lastPickedType = null;
    clearTimeout(toastTimer);
  }

  function showPickToast(text, brickTypeId, durationMs = 6500) {
    const toast = $('pickToast');
    $('pickToastText').textContent = text;
    lastPickedType = brickTypeId || null;
    $('pickToastInspect').hidden = !brickTypeId;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, durationMs);
  }

  $('pickToastInspect').addEventListener('click', () => {
    if (lastPickedType) togglePalette(true, lastPickedType);
  });
  $('pickToastClose').addEventListener('click', () => {
    $('pickToast').hidden = true;
  });

  canvas.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
    pointerDownActive = true;
    hideHoverTooltip();
  });

  window.addEventListener('pointerup', () => {
    pointerDownActive = false;
  });

  canvas.addEventListener('pointerleave', hideHoverTooltip);
  canvas.addEventListener('wheel', hideHoverTooltip, { passive: true });

  canvas.addEventListener('pointermove', (e) => {
    if (
      pointerDownActive ||
      compareOpen ||
      !brickRenderer ||
      document.pointerLockElement === canvas
    ) {
      hideHoverTooltip();
      return;
    }
    const now = performance.now();
    if (now - lastHoverMs < 48) return;
    lastHoverMs = now;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    const hit = brickRenderer.pickBrick(raycaster);
    const tt = $('hoverTooltip');
    if (!tt) return;
    if (!hit) {
      tt.hidden = true;
      return;
    }
    const b = hit.brick;
    const title = b.brickTitle || hit.metadata?.name || b.type;
    const effZone =
      brickRenderer.getMaxCourse() < currentMaxCourse && (b.course ?? 0) === brickRenderer.getMaxCourse()
        ? b.zone
        : (b.zoneTop || b.zone);
    const zName = formatZoneLabel(effZone);
    const spanTxt = b.courseSpanLabel || `Course ${b.course ?? 0}`;
    tt.innerHTML = `<strong>${title}</strong><span>${zName} · ${spanTxt}</span>`;
    tt.hidden = false;

    const pad = 14;
    const ttW = tt.offsetWidth || 220;
    const ttH = tt.offsetHeight || 42;
    const left = Math.min(window.innerWidth - ttW - 10, Math.max(10, e.clientX + pad));
    const top = Math.min(window.innerHeight - ttH - 10, Math.max(10, e.clientY + pad));
    tt.style.left = `${left}px`;
    tt.style.top = `${top}px`;
  });

  canvas.addEventListener('pointerup', (e) => {
    if (cameraController.getMode() !== 'orbit' || !brickRenderer) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

    const rect = canvas.getBoundingClientRect();
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    const hit = brickRenderer.pickBrick(raycaster);
    if (hit) {
      const b = hit.brick;
      const name = b.brickTitle || hit.metadata?.name || b.type;
      const zName = formatZoneLabel(b.zoneTop || b.zone);
      const spanTxt = b.courseSpanLabel || `Course ${b.course}`;
      showPickToast(`${name} · ${zName} · ${spanTxt}`, b.type);
    }
  });

  // Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
      return;
    }
    if (e.code === 'Escape') {
      if (compareOpen) openCompare(false);
      else if (brickRenderer?.getHighlightedType()) {
        brickRenderer.setHighlightedType(null);
        paletteShowcase.setHighlightedExternal(null);
      } else if (paletteShowcase.isOpen()) {
        togglePalette(false);
      }
      return;
    }
    if (cameraController.getMode() === 'drone') return;

    if (e.code === 'Digit1') setLayer(1);
    else if (e.code === 'Digit2') setLayer(2);
    else if (e.code === 'Digit3') setLayer(3);
    else if (e.code === 'KeyT') setTensionVisible(!brickRenderer?.isTensionVisible(), { allowAutoGlass: true });
    else if (e.code === 'KeyG') setGelVisible(!gelVisible);
    else if (e.code === 'KeyR') setRoofVisible(!interiorRenderer?.isRoofVisible());
    else if (e.code === 'KeyC') openCompare();
    else if (e.code === 'KeyP') togglePalette();
    else if (e.code === 'Space') {
      e.preventDefault();
      assemblyPlayer?.togglePlay();
    }
  });

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }
  window.addEventListener('resize', onResize);

  // Initial Structure Mount
  renderStructureSwitcher();
  mountStructure(currentStructureId, false);

  // --- Deterministic QA / Debug Hook ---
  window.__BUNKHOUSE_DEBUG__ = {
    getState() {
      return {
        structureId: currentStructureId,
        layer: interiorRenderer?.getActiveLayer() ?? 3,
        brickOpacity: brickRenderer?.getBrickOpacity() ?? 1,
        wireframe: brickRenderer?.getWireframeMode() ?? false,
        colorMode: brickRenderer?.getColorMode() ?? 'architectural',
        maxCourse: brickRenderer?.getMaxCourse() ?? 0,
        highlightedType: brickRenderer?.getHighlightedType() ?? null,
        tensionVisible: brickRenderer?.isTensionVisible() ?? false,
        roofVisible: interiorRenderer?.isRoofVisible() ?? true,
        waterVisible: environment.isWaterVisible(),
        lightingMode: environment.getLightingMode(),
        cameraMode: cameraController.getMode(),
        activePreset: cameraController.getActivePresetId(),
        tourPlaying: cameraController.isTourPlaying(),
        tourProgress: cameraController.getTourProgress(),
        assembly: lastAssemblyStatus || assemblyPlayer?.getStatus(),
        paletteOpen: paletteShowcase.isOpen(),
        paletteSelected: paletteShowcase.getSelectedId(),
        compareOpen,
        seepage: brickRenderer?.getSeepageState() ?? null,
        gel: gelRenderer?.getState() ?? null,
        tension: brickRenderer?.getTensionState() ?? null,
        hydrostatics: ballastRenderer?.getHydrostaticsState() ?? null,
        camera: {
          pos: [camera.position.x, camera.position.y, camera.position.z],
          target: [
            cameraController.controls.target.x,
            cameraController.controls.target.y,
            cameraController.controls.target.z,
          ],
          fov: camera.fov,
        },
      };
    },
    getBrickCounts() {
      return {
        totalBricks: (activeData.bricks || []).length,
        cables: (activeData.tensionSystem?.cables || []).length,
        yokes: (activeData.tensionSystem?.yokes || []).length,
        paletteSize: PALETTE_CATALOG.length,
        bomByType: paletteShowcase.getBomCounts(),
      };
    },
    getStructureCatalog: () => catalog.map((c) => ({ ...c })),
    getCurrentStructureId: () => currentStructureId,
    setStructure: (id) => mountStructure(id, false),
    openCompare: (flag = true) => openCompare(flag),
    getPresets: () => currentPresets.map((p) => p.id),
    setLayer,
    setBrickOpacity: (v) => setBrickOpacity(v, false),
    setWireframe,
    setColorMode,
    setMaxCourse,
    setZoneSlice,
    getZoneSlicePresets: () => currentRawZoneSlices,
    setBallastFill: (frac, immediate = true) => setBallastFill(frac, immediate),
    setPunctureMode: (mode, immediate = true) => setPunctureMode(mode, immediate),
    getHydrostaticsState: () => ballastRenderer?.getHydrostaticsState() ?? null,
    setTensionVisible: (v, opts) => setTensionVisible(v, opts ?? { allowAutoGlass: true, immediate: true }),
    getTensionState: () => brickRenderer?.getTensionState() ?? null,
    setGelVisible,
    triggerGelPourDemo,
    setGelDemoProgress: (t) => {
      const ok = gelRenderer?.setDemoProgress(t) ?? false;
      syncGelUI();
      return ok;
    },
    getGelState: () => gelRenderer?.getState() ?? null,
    setSeepageMode(mode) {
      brickRenderer?.setSeepageMode(mode);
      syncSeepageUI();
      return brickRenderer?.getSeepageState() ?? null;
    },
    getSeepageState: () => brickRenderer?.getSeepageState() ?? null,
    setRoofVisible,
    setWaterVisible,
    setLightingMode,
    setAssemblyProgress(t) {
      assemblyPlayer?.pause();
      assemblyPlayer?.setProgress(t);
    },
    playAssembly: () => assemblyPlayer?.play(),
    pauseAssembly: () => assemblyPlayer?.pause(),
    stepCourse: (d) => assemblyPlayer?.stepCourse(d),
    setCameraMode: (m) => cameraController.setMode(m),
    setViewPreset: (id, immediate = true) => selectViewPreset(id, immediate),
    setCameraImmediate: (pos, target) => cameraController.setCameraImmediate(pos, target),
    startTour: (fromStart = true) => cameraController.startTour(fromStart),
    pauseTour: () => cameraController.pauseTour(),
    seekTour: (t) => cameraController.seekTour(t),
    seekTourWaypoint: (idx) => cameraController.seekTourWaypoint(idx),
    getTourWaypointProgress: (idx) => cameraController.getTourWaypointProgress(idx),
    openPalette: (brickId = null) => togglePalette(true, brickId),
    closePalette: () => togglePalette(false),
    highlightBrick(typeId) {
      brickRenderer?.setHighlightedType(typeId || null);
      paletteShowcase.setHighlightedExternal(typeId || null);
    },
  };

  // --- Main Render Loop ---
  let lastTimeMs = performance.now();
  let elapsed = 0;

  function animate(nowMs) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
    lastTimeMs = nowMs;
    elapsed += dt;

    updateOpacityGlide();
    assemblyPlayer?.update(dt);
    gelRenderer?.update(dt);
    ballastRenderer?.update(dt, elapsed);
    cameraController.update(dt, currentWaterlineY);
    environment.update(dt, elapsed, camera);
    paletteShowcase.update(dt);

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);
  hideLoadingOverlay();
}

try {
  init();
} catch (err) {
  showFatalError(err);
}
