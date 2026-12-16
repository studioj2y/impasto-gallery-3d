import './styles/gallery.css';
import * as THREE from 'three';

import { AssetLoader, type PreparedArtworkExtract } from './core/AssetLoader';
import { GalleryAudioManager } from './core/AudioManager';
import { buildGalleryRoom } from './gallery/RoomBuilder';
import { GalleryController } from './gallery/GalleryController';
import type { ArtworkEntity } from './gallery/ArtworkEntity';
import type { GalleryConfig, GalleryMood, InspectLightMode, LabMaterialParams } from './types/gallery';

const RECOMMENDED_LAB_PARAMS: LabMaterialParams = {
  normalAmp: 0.54,
  enablePom: true,
  pomMm: 4.2,
  enableSatin: true,
  satinStrength: 0.26,
  enableFresnel: true,
  fresnelStrength: 0.14,
  enableMicroShadow: false,
  microShadowStrength: 0.25,
  enableSss: false,
  sssStrength: 0.20
};

let curtainRevealed = false;
function revealEntryCurtain() {
  if (curtainRevealed) return;
  curtainRevealed = true;
  const curtain = document.getElementById('entry-curtain');
  if (!curtain) return;
  const cleanup = () => curtain.remove();
  curtain.addEventListener('transitionend', cleanup, { once: true });
  curtain.classList.add('revealed');
  requestAnimationFrame(() => {
    if (curtain.isConnected && curtain.getAnimations().length === 0) {
      cleanup();
    }
  });
  window.setTimeout(cleanup, 1500);
}

function showToast(msg: string) {
  const el = document.getElementById('toast')!;
  el.textContent = msg;
  el.classList.add('visible');
  window.clearTimeout((el as unknown as { _t?: number })._t);
  (el as unknown as { _t?: number })._t = window.setTimeout(() => el.classList.remove('visible'), 2800);
}

async function boot() {
  const res = await fetch('./artworks/gallery.json');
  if (!res.ok) throw new Error(`HTTP ${res.status} loading gallery.json`);
  const config = (await res.json()) as GalleryConfig;

  const titleEl = document.getElementById('gallery-title')!;
  const subEl = document.getElementById('gallery-sub')!;
  titleEl.textContent = config.title;
  subEl.textContent = `共 ${config.artworks.length} 幅展品 · 正在后台提取厚涂浮雕贴图...`;

  const container = document.getElementById('canvas-container')!;
  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.04, 45);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // Cap pixel ratio at 1.5 for smooth 60fps on 2x/Retina and integrated GPUs
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);

  const gallery = buildGalleryRoom(scene, renderer, config);
  let currentMood: GalleryMood = config.defaultMood ?? 'whitecube';
  let currentRenderMode = 2; // Default: Mode 2 (Modular Realistic Lab)
  let labParams: LabMaterialParams = { ...RECOMMENDED_LAB_PARAMS };

  const applyLabAll = () => {
    gallery.artworks.forEach(a => a.material.applyLabParams(labParams));
  };
  applyLabAll();

  const applyMoodAll = (mood: GalleryMood) => {
    currentMood = mood;
    gallery.applyMood(mood);
    document.querySelectorAll<HTMLButtonElement>('#mood-switch .seg-btn').forEach(b => {
      const isActive = b.dataset.mood === mood;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-pressed', String(isActive));
    });
    const exposure = mood === 'whitecube' ? 1.02 : 1.0;
    renderer.toneMappingExposure = exposure;
    gallery.artworks.forEach(a => a.material.setExposure(exposure));
  };
  applyMoodAll(currentMood);

  // UI Elements
  const inspectBar = document.getElementById('inspect-bar')!;
  const exploreHint = document.getElementById('explore-hint')!;
  const hoverLabel = document.getElementById('hover-label')!;
  const tuningDrawer = document.getElementById('tuning-drawer')!;
  const btnToggleTuning = document.getElementById('btn-toggle-tuning')!;
  const btnCloseTuning = document.getElementById('btn-close-tuning')!;

  const catalogDrawer = document.getElementById('catalog-drawer')!;
  const catalogList = document.getElementById('catalog-list')!;
  const btnCatalog = document.getElementById('btn-catalog')!;
  const btnCloseCatalog = document.getElementById('btn-close-catalog')!;

  const btnTour = document.getElementById('btn-tour')!;
  const tourBadge = document.getElementById('tour-badge')!;
  const btnBgm = document.getElementById('btn-bgm')!;

  const noteCard = document.getElementById('note-card')!;
  const noteTitle = document.getElementById('note-title')!;
  const noteMeta = document.getElementById('note-meta')!;
  const noteBody = document.getElementById('note-body')!;
  const btnToggleNote = document.getElementById('btn-toggle-note')!;
  const btnCloseNote = document.getElementById('btn-close-note')!;

  const setTuningOpen = (open: boolean, returnFocus = false) => {
    const wasOpen = !tuningDrawer.classList.contains('hidden');
    tuningDrawer.classList.toggle('hidden', !open);
    btnToggleTuning.classList.toggle('active', open);
    btnToggleTuning.setAttribute('aria-expanded', String(open));
    if (!open && wasOpen && returnFocus) btnToggleTuning.focus();
  };
  btnToggleTuning.addEventListener('click', () => {
    const nextOpen = tuningDrawer.classList.contains('hidden');
    if (nextOpen) {
      setCatalogOpen(false);
      setNoteOpen(false);
    }
    setTuningOpen(nextOpen);
  });
  btnCloseTuning.addEventListener('click', () => setTuningOpen(false, true));

  const setCatalogOpen = (open: boolean, returnFocus = false) => {
    const wasOpen = !catalogDrawer.classList.contains('hidden');
    catalogDrawer.classList.toggle('hidden', !open);
    btnCatalog.classList.toggle('active', open);
    btnCatalog.setAttribute('aria-expanded', String(open));
    if (!open && wasOpen && returnFocus) btnCatalog.focus();
  };
  btnCatalog.addEventListener('click', () => {
    const nextOpen = catalogDrawer.classList.contains('hidden');
    if (nextOpen) {
      setTuningOpen(false);
      setNoteOpen(false);
    }
    setCatalogOpen(nextOpen);
  });
  btnCloseCatalog.addEventListener('click', () => setCatalogOpen(false, true));

  const setNoteOpen = (open: boolean, returnFocus = false) => {
    const wasOpen = !noteCard.classList.contains('hidden');
    noteCard.classList.toggle('hidden', !open);
    btnToggleNote.classList.toggle('active', open);
    btnToggleNote.setAttribute('aria-expanded', String(open));
    if (!open && wasOpen && returnFocus) btnToggleNote.focus();
  };
  btnToggleNote.addEventListener('click', () => {
    const nextOpen = noteCard.classList.contains('hidden');
    if (nextOpen) {
      setTuningOpen(false);
      setCatalogOpen(false);
    }
    setNoteOpen(nextOpen);
  });
  btnCloseNote.addEventListener('click', () => setNoteOpen(false, true));

  // Dismiss any open overlay (used by light-dismiss on canvas click & prioritized ESC)
  const dismissOpenOverlays = (returnFocus = false): boolean => {
    let dismissed = false;
    if (!tuningDrawer.classList.contains('hidden')) {
      setTuningOpen(false, returnFocus);
      dismissed = true;
    }
    if (!catalogDrawer.classList.contains('hidden')) {
      setCatalogOpen(false, returnFocus);
      dismissed = true;
    }
    if (!noteCard.classList.contains('hidden')) {
      setNoteOpen(false, returnFocus);
      dismissed = true;
    }
    return dismissed;
  };

  // Ambient Gallery BGM (Quiet Canvas) — enabled by default with autoplay-policy fallback
  const audioManager = new GalleryAudioManager('./audio/quiet-canvas.mp3', (playing) => {
    btnBgm.classList.toggle('active', playing);
    btnBgm.setAttribute('aria-pressed', String(playing));
    const lbl = btnBgm.querySelector('.bgm-label');
    if (lbl) lbl.textContent = playing ? '静听中' : '音乐';
  });
  btnBgm.addEventListener('click', async () => {
    const ok = await audioManager.toggle();
    if (ok) showToast('正在播放展厅氛围音乐 · Quiet Canvas');
  });
  void audioManager.startDefault();

  const inspectTitle = document.getElementById('inspect-title')!;
  const inspectMeta = document.getElementById('inspect-meta')!;
  const sliderPom = document.getElementById('slider-pom') as HTMLInputElement;
  const sliderShadow = document.getElementById('slider-shadow') as HTMLInputElement;
  const sliderSss = document.getElementById('slider-sss') as HTMLInputElement;
  const sliderCoat = document.getElementById('slider-coat') as HTMLInputElement;

  const valPom = document.getElementById('val-pom')!;
  const valShadow = document.getElementById('val-shadow')!;
  const valSss = document.getElementById('val-sss')!;
  const valCoat = document.getElementById('val-coat')!;
  const valLightMode = document.getElementById('val-light-mode')!;

  let activeArtwork: ArtworkEntity | null = null;

  const syncSlidersFromArtwork = (art: ArtworkEntity) => {
    inspectTitle.textContent = art.config.title;
    const cmW = Math.round(art.config.physicalSize[0] * 100);
    const cmH = Math.round(art.config.physicalSize[1] * 100);
    inspectMeta.textContent = `${cmW} × ${cmH} cm · ${art.config.subtitle}`;

    noteTitle.textContent = art.config.title;
    const yearStr = art.config.year ? `${art.config.year} · ` : '';
    noteMeta.textContent = `${yearStr}${cmW} × ${cmH} cm · ${art.config.subtitle}`;
    noteBody.textContent = art.config.note ?? '丙烯厚涂布面作品，可在赏析视角中拖拽 45° 侧看颜料刀锋起伏。';

    sliderPom.value = String(art.params.pomMm);
    sliderShadow.value = String(art.params.shadowStrength);
    sliderSss.value = String(art.params.sssStrength);
    sliderCoat.value = String(art.params.clearcoat);

    valPom.textContent = `${art.params.pomMm.toFixed(1)}mm`;
    valShadow.textContent = art.params.shadowStrength.toFixed(2);
    valSss.textContent = art.params.sssStrength.toFixed(2);
    valCoat.textContent = art.params.clearcoat.toFixed(2);
  };

  const catalogButtons = new Map<string, HTMLButtonElement>();
  const syncCatalogActive = (artId: string | null) => {
    catalogButtons.forEach((btn, id) => {
      btn.classList.toggle('active', id === artId);
    });
  };

  const controller = new GalleryController(
    scene,
    camera,
    renderer.domElement,
    config.room,
    config.spawn.position,
    config.spawn.lookAt,
    gallery.floorMesh,
    gallery.artworks,
    gallery.interactiveMeshes,
    gallery.obstacles,
    {
      onSelectArtwork: (art) => {
        activeArtwork = art;
        syncSlidersFromArtwork(art);
        syncCatalogActive(art.config.id);
        setCatalogOpen(false);
        inspectBar.classList.remove('hidden');
        exploreHint.classList.add('hidden');
      },
      onExitInspect: () => {
        activeArtwork = null;
        syncCatalogActive(null);
        inspectBar.classList.add('hidden');
        exploreHint.classList.remove('hidden');
        setNoteOpen(false);
        setTuningOpen(false);
      },
      onHoverChange: (label, x, y) => {
        if (!label) {
          hoverLabel.classList.add('hidden');
          return;
        }
        hoverLabel.textContent = label;
        hoverLabel.style.left = `${x}px`;
        hoverLabel.style.top = `${y}px`;
        hoverLabel.classList.remove('hidden');
      },
      onClickDoor: (label) => {
        showToast(`${label} · 第二阶段将在此开放自定义策展模式`);
      },
      onTourChange: (active, stepIndex, total) => {
        btnTour.classList.toggle('active', active);
        btnTour.setAttribute('aria-pressed', String(active));
        btnTour.textContent = active ? '停止巡展' : '自动巡展';
        tourBadge.classList.toggle('hidden', !active);
        if (active) {
          tourBadge.textContent = `巡展 ${stepIndex + 1}/${total}`;
        }
      },
      onDismissOverlays: () => dismissOpenOverlays(true)
    }
  );

  // Build Exhibition Catalog Drawer in spatial gallery tour order
  const wallLabels: Record<string, string> = { north: '北墙主展区', west: '西墙展区', east: '东墙展区', south: '南墙展区' };
  for (const art of controller.getTourOrder()) {
    const btn = document.createElement('button');
    btn.className = 'catalog-item';
    const cmW = Math.round(art.config.physicalSize[0] * 100);
    const cmH = Math.round(art.config.physicalSize[1] * 100);

    const thumb = document.createElement('img');
    thumb.className = 'catalog-thumb';
    thumb.alt = art.config.title;
    thumb.loading = 'lazy';
    if (art.config.source && !art.config.source.startsWith('demo:')) {
      thumb.src = art.config.source;
    }

    const info = document.createElement('div');
    info.className = 'catalog-info';
    const tEl = document.createElement('div');
    tEl.className = 'catalog-title';
    tEl.textContent = art.config.title;
    const sEl = document.createElement('div');
    sEl.className = 'catalog-sub';
    sEl.textContent = `${wallLabels[art.config.wall] ?? art.config.wall} · ${cmW} × ${cmH} cm`;
    info.appendChild(tEl);
    info.appendChild(sEl);

    btn.appendChild(thumb);
    btn.appendChild(info);
    btn.addEventListener('click', () => {
      setCatalogOpen(false);
      controller.focusArtwork(art);
    });
    catalogList.appendChild(btn);
    catalogButtons.set(art.config.id, btn);
  }

  btnTour.addEventListener('click', () => {
    if (controller.isTouring) {
      controller.stopTour();
      showToast('已暂停自动巡展，可自由漫游或拖拽赏析');
    } else {
      setCatalogOpen(false);
      controller.startTour(activeArtwork);
      showToast('开始自动巡展 · 拖拽或滚轮可随时接管视角');
    }
  });

  // Mood Switch
  document.querySelectorAll<HTMLButtonElement>('#mood-switch .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mood as GalleryMood;
      applyMoodAll(m);
    });
  });

  document.getElementById('btn-overview')!.addEventListener('click', () => {
    controller.resetToSpawn(config.spawn.position, config.spawn.lookAt);
  });

  document.getElementById('btn-exit-inspect')!.addEventListener('click', () => controller.exitInspect());
  document.getElementById('btn-reset-view')!.addEventListener('click', () => controller.resetInspectView());

  const stepArtwork = (dir: number) => {
    if (!activeArtwork) return;
    const idx = gallery.artworks.indexOf(activeArtwork);
    const next = (idx + dir + gallery.artworks.length) % gallery.artworks.length;
    controller.focusArtwork(gallery.artworks[next]);
  };
  document.getElementById('btn-prev-art')!.addEventListener('click', () => stepArtwork(-1));
  document.getElementById('btn-next-art')!.addEventListener('click', () => stepArtwork(1));

  // Render Mode Switch (0 = Flat / 1 = Basic PBR / 2 = Realistic Lab / 3 = Impasto v2)
  const labControlsEl = document.getElementById('lab-controls')!;
  const v2ControlsEl = document.getElementById('v2-controls')!;

  const syncControlPanelsForMode = (mode: number) => {
    labControlsEl.classList.toggle('hidden', mode !== 2);
    v2ControlsEl.classList.toggle('hidden', mode !== 3);
  };
  syncControlPanelsForMode(currentRenderMode);

  document.querySelectorAll<HTMLButtonElement>('#render-mode-switch .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      currentRenderMode = parseInt(btn.dataset.mode!, 10);
      document.querySelectorAll<HTMLButtonElement>('#render-mode-switch .seg-btn').forEach(b => {
        const isActive = b === btn;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-pressed', String(isActive));
      });
      gallery.artworks.forEach(a => a.material.setRenderMode(currentRenderMode));
      syncControlPanelsForMode(currentRenderMode);
      applyMoodAll(currentMood);
    });
  });

  // Mode 2 Modular Realistic Lab Controls
  const sliderLabNormal = document.getElementById('slider-lab-normal') as HTMLInputElement;
  const valLabNormal = document.getElementById('val-lab-normal')!;

  const chkLabPom = document.getElementById('chk-lab-pom') as HTMLInputElement;
  const sliderLabPom = document.getElementById('slider-lab-pom') as HTMLInputElement;
  const valLabPom = document.getElementById('val-lab-pom')!;

  const chkLabSatin = document.getElementById('chk-lab-satin') as HTMLInputElement;
  const sliderLabSatin = document.getElementById('slider-lab-satin') as HTMLInputElement;
  const valLabSatin = document.getElementById('val-lab-satin')!;

  const chkLabFresnel = document.getElementById('chk-lab-fresnel') as HTMLInputElement;
  const sliderLabFresnel = document.getElementById('slider-lab-fresnel') as HTMLInputElement;
  const valLabFresnel = document.getElementById('val-lab-fresnel')!;

  const chkLabShadow = document.getElementById('chk-lab-shadow') as HTMLInputElement;
  const sliderLabShadow = document.getElementById('slider-lab-shadow') as HTMLInputElement;
  const valLabShadow = document.getElementById('val-lab-shadow')!;

  const chkLabSss = document.getElementById('chk-lab-sss') as HTMLInputElement;
  const sliderLabSss = document.getElementById('slider-lab-sss') as HTMLInputElement;
  const valLabSss = document.getElementById('val-lab-sss')!;

  const syncLabUI = () => {
    sliderLabNormal.value = String(labParams.normalAmp);
    const normalTxt = labParams.normalAmp.toFixed(2);
    valLabNormal.textContent = normalTxt;
    sliderLabNormal.setAttribute('aria-valuetext', normalTxt);

    chkLabPom.checked = labParams.enablePom;
    sliderLabPom.value = String(labParams.pomMm);
    const pomTxt = labParams.enablePom ? `${labParams.pomMm.toFixed(1)}mm` : `关 (${labParams.pomMm.toFixed(1)}mm)`;
    valLabPom.textContent = pomTxt;
    sliderLabPom.setAttribute('aria-valuetext', pomTxt);
    chkLabPom.closest('.module-row')?.classList.toggle('disabled', !labParams.enablePom);

    chkLabSatin.checked = labParams.enableSatin;
    sliderLabSatin.value = String(labParams.satinStrength);
    const satinTxt = labParams.enableSatin ? labParams.satinStrength.toFixed(2) : `关 (${labParams.satinStrength.toFixed(2)})`;
    valLabSatin.textContent = satinTxt;
    sliderLabSatin.setAttribute('aria-valuetext', satinTxt);
    chkLabSatin.closest('.module-row')?.classList.toggle('disabled', !labParams.enableSatin);

    chkLabFresnel.checked = labParams.enableFresnel;
    sliderLabFresnel.value = String(labParams.fresnelStrength);
    const fresnelTxt = labParams.enableFresnel ? labParams.fresnelStrength.toFixed(2) : `关 (${labParams.fresnelStrength.toFixed(2)})`;
    valLabFresnel.textContent = fresnelTxt;
    sliderLabFresnel.setAttribute('aria-valuetext', fresnelTxt);
    chkLabFresnel.closest('.module-row')?.classList.toggle('disabled', !labParams.enableFresnel);

    chkLabShadow.checked = labParams.enableMicroShadow;
    sliderLabShadow.value = String(labParams.microShadowStrength);
    const shadowTxt = labParams.enableMicroShadow ? labParams.microShadowStrength.toFixed(2) : `关 (${labParams.microShadowStrength.toFixed(2)})`;
    valLabShadow.textContent = shadowTxt;
    sliderLabShadow.setAttribute('aria-valuetext', shadowTxt);
    chkLabShadow.closest('.module-row')?.classList.toggle('disabled', !labParams.enableMicroShadow);

    chkLabSss.checked = labParams.enableSss;
    sliderLabSss.value = String(labParams.sssStrength);
    const sssTxt = labParams.enableSss ? labParams.sssStrength.toFixed(2) : `关 (${labParams.sssStrength.toFixed(2)})`;
    valLabSss.textContent = sssTxt;
    sliderLabSss.setAttribute('aria-valuetext', sssTxt);
    chkLabSss.closest('.module-row')?.classList.toggle('disabled', !labParams.enableSss);
  };
  syncLabUI();

  const updateLab = () => {
    syncLabUI();
    applyLabAll();
  };

  sliderLabNormal.addEventListener('input', () => {
    labParams.normalAmp = parseFloat(sliderLabNormal.value);
    updateLab();
  });
  chkLabPom.addEventListener('change', () => {
    labParams.enablePom = chkLabPom.checked;
    updateLab();
  });
  sliderLabPom.addEventListener('input', () => {
    labParams.pomMm = parseFloat(sliderLabPom.value);
    if (!labParams.enablePom) labParams.enablePom = true;
    updateLab();
  });
  chkLabSatin.addEventListener('change', () => {
    labParams.enableSatin = chkLabSatin.checked;
    updateLab();
  });
  sliderLabSatin.addEventListener('input', () => {
    labParams.satinStrength = parseFloat(sliderLabSatin.value);
    if (!labParams.enableSatin) labParams.enableSatin = true;
    updateLab();
  });
  chkLabFresnel.addEventListener('change', () => {
    labParams.enableFresnel = chkLabFresnel.checked;
    updateLab();
  });
  sliderLabFresnel.addEventListener('input', () => {
    labParams.fresnelStrength = parseFloat(sliderLabFresnel.value);
    if (!labParams.enableFresnel) labParams.enableFresnel = true;
    updateLab();
  });
  chkLabShadow.addEventListener('change', () => {
    labParams.enableMicroShadow = chkLabShadow.checked;
    updateLab();
  });
  sliderLabShadow.addEventListener('input', () => {
    labParams.microShadowStrength = parseFloat(sliderLabShadow.value);
    if (!labParams.enableMicroShadow) labParams.enableMicroShadow = true;
    updateLab();
  });
  chkLabSss.addEventListener('change', () => {
    labParams.enableSss = chkLabSss.checked;
    updateLab();
  });
  sliderLabSss.addEventListener('input', () => {
    labParams.sssStrength = parseFloat(sliderLabSss.value);
    if (!labParams.enableSss) labParams.enableSss = true;
    updateLab();
  });

  document.getElementById('btn-lab-reset')!.addEventListener('click', () => {
    labParams = { ...RECOMMENDED_LAB_PARAMS };
    updateLab();
    showToast('已恢复默认写实参数');
  });

  document.getElementById('btn-lab-copy')!.addEventListener('click', async () => {
    const json = JSON.stringify(labParams, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast('当前实验配方 JSON 已复制到剪贴板');
    } catch {
      console.info('Lab Recipe JSON:\n', json);
      showToast('已将实验配方输出到浏览器控制台');
    }
  });

  // Inspect Spotlight Mode
  const lightModeLabels: Record<InspectLightMode, string> = {
    mouse: '鼠标跟随',
    auto: '自动缓扫',
    fixed: '展厅定光'
  };
  document.querySelectorAll<HTMLButtonElement>('#inspect-light-switch .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const lm = btn.dataset.lmode as InspectLightMode;
      controller.inspectLightMode = lm;
      valLightMode.textContent = lightModeLabels[lm];
      document.querySelectorAll<HTMLButtonElement>('#inspect-light-switch .seg-btn').forEach(b => {
        const isActive = b === btn;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-pressed', String(isActive));
      });
    });
  });

  // Material Sliders
  sliderPom.addEventListener('input', () => {
    if (!activeArtwork) return;
    activeArtwork.params.pomMm = parseFloat(sliderPom.value);
    valPom.textContent = `${activeArtwork.params.pomMm.toFixed(1)}mm`;
    activeArtwork.material.applyParams(activeArtwork.params);
  });
  sliderShadow.addEventListener('input', () => {
    if (!activeArtwork) return;
    activeArtwork.params.shadowStrength = parseFloat(sliderShadow.value);
    valShadow.textContent = activeArtwork.params.shadowStrength.toFixed(2);
    activeArtwork.material.applyParams(activeArtwork.params);
  });
  sliderSss.addEventListener('input', () => {
    if (!activeArtwork) return;
    activeArtwork.params.sssStrength = parseFloat(sliderSss.value);
    valSss.textContent = activeArtwork.params.sssStrength.toFixed(2);
    activeArtwork.material.applyParams(activeArtwork.params);
  });
  sliderCoat.addEventListener('input', () => {
    if (!activeArtwork) return;
    activeArtwork.params.clearcoat = parseFloat(sliderCoat.value);
    valCoat.textContent = activeArtwork.params.clearcoat.toFixed(2);
    activeArtwork.material.applyParams(activeArtwork.params);
  });

  // Resize handler & page teardown cleanup
  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', onResize);

  let rafId = 0;
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', onResize);
    controller.dispose();
    gallery.dispose();
    audioManager.dispose();
    loader.dispose();
    renderer.dispose();
  }, { once: true });

  // Two-stage loading:
  // Stage 1: Load ALL artwork previews in parallel so every wall displays immediately on entry
  // Stage 2: Extract packed impasto PBR maps sequentially in Worker (prioritizing North main wall)
  const loader = new AssetLoader(renderer);
  const totalCount = gallery.artworks.length;
  const northTotal = gallery.artworks.filter(a => a.config.wall === 'north').length;
  let northLoaded = 0;
  let previewCount = 0;
  let doneCount = 0;
  let failedCount = 0;

  let revealScheduled = false;
  const triggerEntryReveal = () => {
    if (revealScheduled) return;
    revealScheduled = true;
    window.clearTimeout(revealFallbackTimer);
    // Wait two painted frames so loaded textures render on canvas before lifting the white veil
    requestAnimationFrame(() => {
      requestAnimationFrame(() => revealEntryCurtain());
    });
  };
  const revealFallbackTimer = window.setTimeout(triggerEntryReveal, 1300);

  const updateStatus = () => {
    if (doneCount < totalCount) {
      subEl.textContent =
        previewCount < totalCount
          ? `加载画作预览中 (${previewCount}/${totalCount})...`
          : `全部 ${totalCount} 幅预览就绪 · 后台生成厚涂浮雕 (${doneCount}/${totalCount})`;
    } else if (failedCount > 0) {
      subEl.textContent = `已就绪 ${totalCount - failedCount}/${totalCount} 幅展品（${failedCount} 幅加载失败）`;
    } else {
      subEl.textContent = `共 ${totalCount} 幅厚涂展品就绪 · 点击任意画作近距离赏析`;
    }
  };

  (async () => {
    try {
      const extractQueue: Array<{ art: ArtworkEntity; prepared: PreparedArtworkExtract }> = [];

      await Promise.all(
        gallery.artworks.map(async (art) => {
          try {
            const preview = await loader.loadPreview(art.config);
            art.material.setOriginalTexture(preview.origTex);
            art.setWrappedEdgeTexture(preview.origTex);
            previewCount++;
            if (preview.offlineMaps) {
              art.material.setPackedMaps(preview.offlineMaps.albedo, preview.offlineMaps.normal, preview.offlineMaps.data);
              art.setWrappedEdgeTexture(preview.offlineMaps.albedo);
              doneCount++;
            } else if (preview.prepared) {
              extractQueue.push({ art, prepared: preview.prepared });
            }
          } catch (err) {
            previewCount++;
            doneCount++;
            failedCount++;
            console.error(`展品 ${art.config.id} 预览加载失败:`, err);
          } finally {
            if (art.config.wall === 'north') {
              northLoaded++;
              if (northLoaded >= northTotal) triggerEntryReveal();
            }
            updateStatus();
          }
        })
      );
      triggerEntryReveal();

      // Prioritize North wall (directly in front of spawn) for relief upgrade first
      extractQueue.sort((a, b) => {
        const score = (w: string) => (w === 'north' ? 0 : w === 'west' ? 1 : 2);
        return score(a.art.config.wall) - score(b.art.config.wall);
      });

      const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

      for (const item of extractQueue) {
        try {
          const maps = await loader.extractPrepared(item.prepared);
          item.art.material.setPackedMaps(maps.albedo, maps.normal, maps.data);
          item.art.setWrappedEdgeTexture(maps.albedo);
        } catch (err) {
          failedCount++;
          console.error(`展品 ${item.art.config.id} 厚涂贴图提取失败:`, err);
        } finally {
          doneCount++;
          updateStatus();
          await nextFrame();
        }
      }
    } finally {
      loader.dispose();
    }
  })();

  // Render Loop
  const clock = new THREE.Clock();
  function animate() {
    rafId = requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.getElapsedTime();
    controller.update(dt, elapsed);
    renderer.render(scene, camera);
  }
  animate();
}

boot().catch((err) => {
  console.error(err);
  revealEntryCurtain();
  const subEl = document.getElementById('gallery-sub');
  if (subEl) subEl.textContent = '展厅配置加载失败，请检查控制台日志';
});
