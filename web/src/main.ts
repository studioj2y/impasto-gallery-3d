import './styles/gallery.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { AssetLoader } from './core/AssetLoader';
import { buildGalleryRoom } from './gallery/RoomBuilder';
import { GalleryController } from './gallery/GalleryController';
import type { ArtworkEntity } from './gallery/ArtworkEntity';
import type { GalleryConfig, GalleryMood, InspectLightMode } from './types/gallery';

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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);

  // HalfFloat + 4x MSAA Post-Processing (Restrained Clearcoat Bloom)
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  try {
    const rt = new THREE.WebGLRenderTarget(
      window.innerWidth * renderer.getPixelRatio(),
      window.innerHeight * renderer.getPixelRatio(),
      {
        type: THREE.HalfFloatType,
        samples: renderer.capabilities.isWebGL2 ? 4 : 0
      }
    );
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.14, // Subtle bloom in White Cube
      0.48,
      0.92
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  } catch (err) {
    console.warn('Post-processing fallback:', err);
    composer = null;
  }

  const gallery = buildGalleryRoom(scene, config);
  if (!composer) {
    gallery.artworks.forEach(a => a.material.setApplyOutput(true));
  }
  let currentMood: GalleryMood = config.defaultMood ?? 'whitecube';
  let currentRenderMode = 2;

  const applyMoodAll = (mood: GalleryMood) => {
    currentMood = mood;
    gallery.applyMood(mood);
    document.querySelectorAll<HTMLButtonElement>('#mood-switch .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.mood === mood);
    });
    if (bloomPass) {
      bloomPass.strength = currentRenderMode === 0 ? 0.0 : (mood === 'whitecube' ? 0.14 : 0.24);
      bloomPass.threshold = mood === 'whitecube' ? 0.94 : 0.86;
    }
    renderer.toneMappingExposure = mood === 'whitecube' ? 1.02 : 1.0;
  };
  applyMoodAll(currentMood);

  // UI Elements
  const inspectPanel = document.getElementById('inspect-panel')!;
  const exploreHint = document.getElementById('explore-hint')!;
  const hoverLabel = document.getElementById('hover-label')!;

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

    sliderPom.value = String(art.params.pomMm);
    sliderShadow.value = String(art.params.shadowStrength);
    sliderSss.value = String(art.params.sssStrength);
    sliderCoat.value = String(art.params.clearcoat);

    valPom.textContent = `${art.params.pomMm.toFixed(1)}mm`;
    valShadow.textContent = art.params.shadowStrength.toFixed(2);
    valSss.textContent = art.params.sssStrength.toFixed(2);
    valCoat.textContent = art.params.clearcoat.toFixed(2);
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
    {
      onSelectArtwork: (art) => {
        activeArtwork = art;
        syncSlidersFromArtwork(art);
        inspectPanel.classList.remove('hidden');
        exploreHint.classList.add('hidden');
      },
      onExitInspect: () => {
        activeArtwork = null;
        inspectPanel.classList.add('hidden');
        exploreHint.classList.remove('hidden');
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
      }
    }
  );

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

  // Render Mode Switch (0 / 1 / 2)
  document.querySelectorAll<HTMLButtonElement>('#render-mode-switch .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      currentRenderMode = parseInt(btn.dataset.mode!, 10);
      document.querySelectorAll('#render-mode-switch .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      gallery.artworks.forEach(a => a.material.setRenderMode(currentRenderMode));
      applyMoodAll(currentMood);
    });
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
      document.querySelectorAll('#inspect-light-switch .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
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

  // Resize handler
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  });

  // Progressive Worker Extraction (one by one so gallery is interactive immediately)
  const loader = new AssetLoader(renderer);
  let doneCount = 0;
  let failedCount = 0;
  const totalCount = gallery.artworks.length;

  (async () => {
    try {
      for (const art of gallery.artworks) {
        try {
          const maps = await loader.loadArtworkTextures(art.config, (origTex) => {
            art.material.setOriginalTexture(origTex);
          });
          art.material.setPackedMaps(maps.albedo, maps.normal, maps.data);
        } catch (err) {
          failedCount++;
          console.error(`展品 ${art.config.id} 贴图加载失败:`, err);
        } finally {
          doneCount++;
          if (doneCount < totalCount) {
            subEl.textContent = `厚涂贴图提取中 (${doneCount}/${totalCount}) · 展厅已可自由漫游`;
          } else if (failedCount > 0) {
            subEl.textContent = `已就绪 ${totalCount - failedCount}/${totalCount} 幅展品（${failedCount} 幅加载失败）`;
          } else {
            subEl.textContent = `共 ${totalCount} 幅厚涂展品就绪 · 点击任意画作近距离赏析`;
          }
        }
      }
    } finally {
      loader.dispose();
    }
  })();

  // Render Loop
  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.getElapsedTime();
    controller.update(dt, elapsed);

    if (composer) composer.render();
    else renderer.render(scene, camera);
  }
  animate();
}

boot().catch((err) => {
  console.error(err);
  const subEl = document.getElementById('gallery-sub');
  if (subEl) subEl.textContent = '展厅配置加载失败，请检查控制台日志';
});
