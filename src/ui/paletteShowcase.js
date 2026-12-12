import * as THREE from 'three';
import {
  PALETTE_CATALOG,
  getBrickGeometry,
  getBrickMetadata,
  resetBrickGeometry,
  loadBrickFileAndSwap,
  onPaletteChange,
} from '../bricks/brickRegistry.js';
import { V2_TYPE_COLORS } from '../scene/brickRenderer.js';

const FAMILY_LABELS = {
  all: 'All (29)',
  core: 'Core',
  fig19b: 'FIG 19B + Staple',
  fig19a: 'FIG 19A',
  floats: 'Floats Edge',
  staircase: 'Spiral Stair',
  tension: 'Tension',
};

const FAMILY_ORDER = ['core', 'fig19b', 'fig19a', 'floats', 'staircase', 'tension'];

const FAMILY_PREVIEW_COLORS = {
  core: 0xd3a26b,
  fig19b: 0x3b86ba,
  fig19a: 0x4ca999,
  floats: 0x7d6da9,
  staircase: 0x52b09f,
  tension: 0xe3b14f,
};

function formatDimsFromGeometry(geom, meta) {
  if (meta?.dimensionsMm) {
    if (typeof meta.dimensionsMm === 'string') return meta.dimensionsMm;
    const { w, h, d } = meta.dimensionsMm;
    if (w != null && h != null && d != null) {
      return `${w} × ${d} × ${h} mm`;
    }
  }
  if (!geom) return '—';
  if (!geom.boundingBox) geom.computeBoundingBox();
  const size = new THREE.Vector3();
  geom.boundingBox.getSize(size);
  const w = Math.round(size.x * 1000);
  const d = Math.round(size.z * 1000);
  const h = Math.round(size.y * 1000);
  return `${w} × ${d} × ${h} mm`;
}

function resolveColorCss(item, fam) {
  if (item?.id && V2_TYPE_COLORS[item.id]) return V2_TYPE_COLORS[item.id];
  if (typeof item?.defaultColor === 'string') return item.defaultColor;
  if (typeof item?.color === 'string') return item.color;
  if (typeof item?.color === 'number') return `#${item.color.toString(16).padStart(6, '0')}`;
  const hex = FAMILY_PREVIEW_COLORS[fam] || 0xd3a26b;
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function createPaletteShowcase(options) {
  const {
    drawerEl,
    previewCanvas,
    detailContainer,
    listContainer,
    tabsContainer,
    summaryEl,
    bunkhouseData,
    onHighlightChange,
    onSwapNotification,
  } = options;

  const catalog = Array.isArray(PALETTE_CATALOG) ? PALETTE_CATALOG : [];

  let activeData = bunkhouseData;
  let bomCounts = new Map();
  let cables = [];
  let yokes = [];

  function recomputeBom(data) {
    activeData = data || {};
    bomCounts = new Map();
    for (const b of activeData.bricks || []) {
      bomCounts.set(b.type, (bomCounts.get(b.type) || 0) + 1);
    }
    cables = activeData.tensionSystem?.cables || [];
    yokes = activeData.tensionSystem?.yokes || [];
    if (cables.length > 0) bomCounts.set('tension_cable', cables.length);
    for (const y of yokes) {
      const t = y.type || 'yoke_tribone';
      bomCounts.set(t, (bomCounts.get(t) || 0) + 1);
    }
  }
  recomputeBom(bunkhouseData);

  let activeFamily = 'all';
  let selectedId = catalog[0]?.id || 'hex_10';
  let highlightedId = null;
  let isOpen = false;

  // --- Dedicated 3D Rotating Mini-Preview Renderer ---
  let miniRenderer = null;
  const miniScene = new THREE.Scene();
  const miniCamera = new THREE.PerspectiveCamera(36, 16 / 10, 0.02, 40);
  const pivotGroup = new THREE.Group();
  miniScene.add(pivotGroup);

  const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.4);
  keyLight.position.set(2.5, 3.8, 3.0);
  miniScene.add(keyLight);

  const fillLight = new THREE.HemisphereLight(0xd9eefb, 0x2f4350, 1.25);
  miniScene.add(fillLight);

  const backRim = new THREE.DirectionalLight(0x7cc8d6, 0.9);
  backRim.position.set(-2.5, 1.4, -2.5);
  miniScene.add(backRim);

  let previewMesh = null;
  let previewEdges = null;
  let dragSpinning = false;
  let lastDragX = 0;
  let lastDragY = 0;
  let rotY = 0.65;
  let rotX = 0.28;

  function ensureMiniRenderer() {
    if (miniRenderer || !previewCanvas) return;
    miniRenderer = new THREE.WebGLRenderer({
      canvas: previewCanvas,
      antialias: true,
      alpha: true,
    });
    miniRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    miniRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    miniRenderer.toneMappingExposure = 1.05;
    resizeMiniRenderer();
  }

  function resizeMiniRenderer() {
    if (!miniRenderer || !previewCanvas) return;
    const rect = previewCanvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || 320));
    const h = Math.max(100, Math.round(rect.height || 180));
    miniRenderer.setSize(w, h, false);
    miniCamera.aspect = w / h;
    miniCamera.updateProjectionMatrix();
  }

  function rebuildPreviewMesh(id) {
    if (previewMesh) {
      pivotGroup.remove(previewMesh);
      previewMesh.material.dispose();
      previewMesh = null;
    }
    if (previewEdges) {
      pivotGroup.remove(previewEdges);
      previewEdges.geometry.dispose();
      previewEdges.material.dispose();
      previewEdges = null;
    }

    const geom = getBrickGeometry(id, 'high');
    if (!geom) return;
    if (!geom.boundingBox) geom.computeBoundingBox();

    const meta = getBrickMetadata(id) || {};
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    geom.boundingBox.getCenter(center);
    geom.boundingBox.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.05);

    const isTension = meta.family === 'tension';
    const baseColor = resolveColorCss(meta, meta.family);

    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: isTension ? 0.24 : 0.62,
      metalness: isTension ? 0.85 : 0.06,
    });

    previewMesh = new THREE.Mesh(geom, mat);
    previewMesh.position.copy(center).negate();
    pivotGroup.add(previewMesh);

    const edgesGeo = new THREE.EdgesGeometry(geom, 24);
    const edgesMat = new THREE.LineBasicMaterial({
      color: isTension ? 0xfff0c4 : 0x10354b,
      transparent: true,
      opacity: isTension ? 0.45 : 0.28,
    });
    previewEdges = new THREE.LineSegments(edgesGeo, edgesMat);
    previewEdges.position.copy(center).negate();
    pivotGroup.add(previewEdges);

    // Frame camera cleanly around brick
    const dist = maxDim * 2.15;
    miniCamera.position.set(0, maxDim * 0.22, dist);
    miniCamera.lookAt(0, 0, 0);
  }

  if (previewCanvas) {
    previewCanvas.addEventListener('pointerdown', (e) => {
      dragSpinning = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      previewCanvas.setPointerCapture?.(e.pointerId);
    });
    previewCanvas.addEventListener('pointermove', (e) => {
      if (!dragSpinning) return;
      const dx = e.clientX - lastDragX;
      const dy = e.clientY - lastDragY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      rotY += dx * 0.014;
      rotX = THREE.MathUtils.clamp(rotX + dy * 0.012, -1.1, 1.1);
    });
    const endDrag = () => {
      dragSpinning = false;
    };
    previewCanvas.addEventListener('pointerup', endDrag);
    previewCanvas.addEventListener('pointercancel', endDrag);
  }

  function renderTabs() {
    if (!tabsContainer) return;
    tabsContainer.innerHTML = '';
    const keys = ['all', ...FAMILY_ORDER];
    for (const fam of keys) {
      const count = fam === 'all' ? catalog.length : catalog.filter((c) => c.family === fam).length;
      if (fam !== 'all' && count === 0) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pal-tab${activeFamily === fam ? ' active' : ''}`;
      btn.textContent = fam === 'all' ? `All (${count})` : `${FAMILY_LABELS[fam] || fam} (${count})`;
      btn.addEventListener('click', () => {
        activeFamily = fam;
        renderTabs();
        renderList();
      });
      tabsContainer.appendChild(btn);
    }
  }

  function renderDetail() {
    if (!detailContainer) return;
    const meta = getBrickMetadata(selectedId) || catalog.find((c) => c.id === selectedId) || {};
    const geom = getBrickGeometry(selectedId, 'high');
    const bomCount = bomCounts.get(selectedId) || 0;
    const isHighlighted = highlightedId === selectedId;
    const isSwapped = !!meta.isSwapped;
    const dimsStr = formatDimsFromGeometry(geom, meta);
    const refStr = meta.patentRef || meta.reference || meta.source || FAMILY_LABELS[meta.family] || 'SeaBrick Palette';

    detailContainer.innerHTML = `
      <div class="pal-detail-head">
        <div>
          <div class="pal-detail-id">${selectedId}${meta.triangleCount ? ` · ${meta.triangleCount} tris` : ''}</div>
          <h3 class="pal-detail-name">${meta.name || selectedId}</h3>
        </div>
        <div class="pal-bom-pill" title="Count used in Floating Bunkhouse">
          <strong>${bomCount.toLocaleString()}</strong>
          <span>in model</span>
        </div>
      </div>
      <div class="pal-meta-grid">
        <div><span>Dimensions (W×D×H)</span><strong>${dimsStr}</strong></div>
        <div><span>Reference</span><strong>${refStr}</strong></div>
      </div>
      <p class="pal-desc">${meta.description || 'Modular interlocking SeaBrick component.'}</p>
      <div class="pal-actions">
        <button type="button" class="pal-btn ${isHighlighted ? 'active-highlight' : ''}" id="palHighlightBtn">
          ${isHighlighted ? '★ Highlighting in Model' : '☆ Highlight in Model'}
        </button>
        <label class="pal-btn pal-upload-btn" title="Hot-swap with a refined .glb or .stl file">
          ↑ Swap GLB / STL
          <input type="file" id="palSwapInput" accept=".glb,.gltf,.stl" hidden />
        </label>
        ${isSwapped ? '<button type="button" class="pal-btn pal-reset-btn" id="palResetBtn">Reset</button>' : ''}
      </div>
      <div class="pal-swap-status" id="palSwapStatus">${isSwapped ? `Custom mesh active: ${meta.swappedFileName || 'swapped'}` : ''}</div>
    `;

    const hlBtn = detailContainer.querySelector('#palHighlightBtn');
    hlBtn?.addEventListener('click', () => {
      highlightedId = highlightedId === selectedId ? null : selectedId;
      onHighlightChange?.(highlightedId);
      renderDetail();
      renderList();
    });

    const swapInput = detailContainer.querySelector('#palSwapInput');
    const statusEl = detailContainer.querySelector('#palSwapStatus');
    swapInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (statusEl) statusEl.textContent = `Loading ${file.name}…`;
      try {
        await loadBrickFileAndSwap(selectedId, file);
        rebuildPreviewMesh(selectedId);
        renderDetail();
        renderList();
        onSwapNotification?.(`Swapped ${selectedId} with ${file.name}`);
      } catch (err) {
        if (statusEl) statusEl.textContent = `Swap failed: ${err.message || err}`;
      } finally {
        e.target.value = '';
      }
    });

    const resetBtn = detailContainer.querySelector('#palResetBtn');
    resetBtn?.addEventListener('click', () => {
      resetBrickGeometry(selectedId);
      rebuildPreviewMesh(selectedId);
      renderDetail();
      renderList();
      onSwapNotification?.(`Restored procedural geometry for ${selectedId}`);
    });
  }

  function renderList() {
    if (!listContainer) return;
    listContainer.innerHTML = '';

    const items = activeFamily === 'all' ? catalog : catalog.filter((c) => c.family === activeFamily);
    const grouped = new Map();
    for (const item of items) {
      const fam = item.family || 'core';
      if (!grouped.has(fam)) grouped.set(fam, []);
      grouped.get(fam).push(item);
    }

    const familiesToShow = activeFamily === 'all' ? FAMILY_ORDER : [activeFamily];
    for (const fam of familiesToShow) {
      const groupItems = grouped.get(fam);
      if (!groupItems || groupItems.length === 0) continue;

      if (activeFamily === 'all') {
        const header = document.createElement('div');
        header.className = 'pal-group-title';
        header.textContent = FAMILY_LABELS[fam] || fam;
        listContainer.appendChild(header);
      }

      for (const item of groupItems) {
        const count = bomCounts.get(item.id) || 0;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `pal-row${selectedId === item.id ? ' selected' : ''}${highlightedId === item.id ? ' highlighted' : ''}`;
        row.dataset.brickId = item.id;
        row.innerHTML = `
          <span class="pal-dot" style="background:${resolveColorCss(item, fam)}"></span>
          <span class="pal-row-text">
            <strong>${item.name || item.id}</strong>
            <small>${item.id}${item.isSwapped ? ' · custom' : ''}</small>
          </span>
          <span class="pal-row-count${count === 0 ? ' zero' : ''}">${count.toLocaleString()}</span>
        `;
        row.addEventListener('click', () => {
          selectBrick(item.id);
        });
        listContainer.appendChild(row);
      }
    }
  }

  function updateSummary() {
    if (!summaryEl) return;
    const totalBricks = (activeData.bricks || []).length;
    const usedTypes = Array.from(bomCounts.entries()).filter(([, c]) => c > 0).length;
    const staples = bomCounts.get('staple_530') || 0;
    const stapleNote = staples === 0 ? ' · 0 staples' : '';
    summaryEl.textContent = `${totalBricks.toLocaleString()} bricks${stapleNote} · ${cables.length} cables · ${yokes.length} yokes · ${usedTypes}/${catalog.length} types`;
  }

  function setStructureData(nextData) {
    recomputeBom(nextData);
    updateSummary();
    renderDetail();
    renderList();
  }

  function selectBrick(id) {
    if (!id) return;
    selectedId = id;
    rebuildPreviewMesh(selectedId);
    renderDetail();
    renderList();
  }

  function setOpen(open, focusBrickId = null) {
    isOpen = !!open;
    if (drawerEl) {
      drawerEl.classList.toggle('open', isOpen);
      drawerEl.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (isOpen) {
      ensureMiniRenderer();
      requestAnimationFrame(() => {
        resizeMiniRenderer();
        if (focusBrickId) selectBrick(focusBrickId);
        else rebuildPreviewMesh(selectedId);
      });
    } else if (focusBrickId) {
      selectedId = focusBrickId;
    }
  }

  function setHighlightedExternal(id) {
    highlightedId = id || null;
    renderDetail();
    renderList();
  }

  function update(dt) {
    if (!isOpen || !miniRenderer) return;
    if (!dragSpinning) {
      rotY += dt * 0.65;
    }
    pivotGroup.rotation.set(rotX, rotY, 0);
    miniRenderer.render(miniScene, miniCamera);
  }

  const unsubscribe = onPaletteChange((event) => {
    const changedId = event?.id;
    if (changedId === selectedId) {
      rebuildPreviewMesh(selectedId);
      renderDetail();
    }
    if (changedId) renderList();
  });

  window.addEventListener('resize', resizeMiniRenderer);

  updateSummary();
  renderTabs();
  renderDetail();
  renderList();

  return {
    setOpen,
    isOpen: () => isOpen,
    selectBrick,
    setStructureData,
    getSelectedId: () => selectedId,
    setHighlightedExternal,
    getBomCounts: () => Object.fromEntries(bomCounts.entries()),
    update,
    dispose() {
      if (typeof unsubscribe === 'function') unsubscribe();
      window.removeEventListener('resize', resizeMiniRenderer);
      miniRenderer?.dispose();
    },
  };
}
