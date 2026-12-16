import * as THREE from 'three';
import { generateDemoPainting } from './DemoPaintings';
import type { ArtworkConfig, ExtractWorkerRequest, ExtractWorkerResponse } from '../types/gallery';

export interface LoadedPackedMaps {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  data: THREE.Texture;
}

export interface PreparedArtworkExtract {
  id: string;
  width: number;
  height: number;
  ctx: CanvasRenderingContext2D;
}

export interface ArtworkPreviewResult {
  origTex: THREE.Texture;
  prepared?: PreparedArtworkExtract;
  offlineMaps?: LoadedPackedMaps;
}

export class AssetLoader {
  private worker: Worker;
  private pending = new Map<string, { resolve: (res: ExtractWorkerResponse) => void; reject: (err: Error) => void }>();
  private maxAniso: number;
  private textureLoader = new THREE.TextureLoader();

  constructor(renderer: THREE.WebGLRenderer) {
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.worker = new Worker(
      new URL('../workers/impastoExtractor.worker.ts', import.meta.url),
      { type: 'module' }
    );
    this.worker.onmessage = (e: MessageEvent<ExtractWorkerResponse>) => {
      const entry = this.pending.get(e.data.id);
      if (entry) {
        this.pending.delete(e.data.id);
        entry.resolve(e.data);
      }
    };
    const rejectAll = (reason: string) => {
      const err = new Error(reason);
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };
    this.worker.onerror = (e: ErrorEvent) => {
      rejectAll(`厚涂贴图提取 Worker 运行失败: ${e.message || 'unknown error'}`);
    };
    this.worker.onmessageerror = () => {
      rejectAll('厚涂贴图提取 Worker 消息反序列化失败');
    };
  }

  private configureTexture(tex: THREE.Texture, isColor: boolean, useAniso = true): THREE.Texture {
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = useAniso ? this.maxAniso : 1;
    tex.needsUpdate = true;
    return tex;
  }

  async loadPreview(cfg: ArtworkConfig): Promise<ArtworkPreviewResult> {
    // Mode B: Direct offline high-precision 3-map load (M2 pipeline ready)
    if (cfg.mode === 'offline' && cfg.maps) {
      const [albedo, normal, data] = await Promise.all([
        this.textureLoader.loadAsync(cfg.maps.albedo),
        this.textureLoader.loadAsync(cfg.maps.normal),
        this.textureLoader.loadAsync(cfg.maps.data)
      ]);
      this.configureTexture(albedo, true, true);
      this.configureTexture(normal, false, true);
      this.configureTexture(data, false, false);
      return { origTex: albedo, offlineMaps: { albedo, normal, data } };
    }

    // Mode A: Fast parallel image load -> immediate wall preview before Worker extraction
    const source = await this.loadSourceElement(cfg);
    const maxPhys = Math.max(...cfg.physicalSize);
    const maxDim = maxPhys >= 0.9 ? 1024 : (maxPhys >= 0.45 ? 768 : 512);

    const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(128, Math.round(srcW * scale));
    const h = Math.max(128, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(source, 0, 0, w, h);

    const origTex = this.configureTexture(new THREE.CanvasTexture(canvas), true, true);
    return {
      origTex,
      prepared: { id: cfg.id, width: w, height: h, ctx }
    };
  }

  async extractPrepared(prepared: PreparedArtworkExtract): Promise<LoadedPackedMaps> {
    const { id, width: w, height: h, ctx } = prepared;
    const imgData = ctx.getImageData(0, 0, w, h);
    const reqId = `${id}-${performance.now()}`;

    const res = await new Promise<ExtractWorkerResponse>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      const payload: ExtractWorkerRequest = {
        id: reqId,
        width: w,
        height: h,
        pixels: imgData.data,
        highFreqWeight: 0.86,
        delightStrength: 0.14,
        canvasGrain: 0.14
      };
      try {
        this.worker.postMessage(payload, [imgData.data.buffer]);
      } catch (err) {
        this.pending.delete(reqId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    const albedo = new THREE.DataTexture(res.albedo as BufferSource, res.width, res.height, THREE.RGBAFormat);
    const normal = new THREE.DataTexture(res.normal as BufferSource, res.width, res.height, THREE.RGBAFormat);
    const data   = new THREE.DataTexture(res.data as BufferSource,   res.width, res.height, THREE.RGBAFormat);

    // Crucial: ImageData is top-down while PlaneGeometry UVs are bottom-up
    albedo.flipY = true;
    normal.flipY = true;
    data.flipY = true;

    this.configureTexture(albedo, true, true);
    this.configureTexture(normal, false, true);
    // Keep data map anisotropy=1 so POM/self-shadow raymarching avoids 8x hardware tap multiplication
    this.configureTexture(data, false, false);

    return { albedo, normal, data };
  }

  private async loadSourceElement(cfg: ArtworkConfig): Promise<HTMLImageElement | HTMLCanvasElement> {
    const src = cfg.source ?? 'demo:pastel-swirl';
    if (src.startsWith('demo:')) {
      const [pw, ph] = cfg.physicalSize;
      const ratio = ph / pw;
      const w = ratio <= 1 ? 840 : Math.round(840 / ratio);
      const h = ratio <= 1 ? Math.round(840 * ratio) : 840;
      return generateDemoPainting(src, w, h);
    }

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`无法加载画作图片: ${src}`));
      img.src = src;
    });
  }

  dispose() {
    this.worker.terminate();
  }
}
