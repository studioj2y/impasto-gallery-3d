import * as THREE from 'three';
import { ImpastoMaterial, kelvinToColor } from '../core/ImpastoMaterial';
import type { ArtworkConfig, ImpastoMaterialParams } from '../types/gallery';

function createSoftDropShadowTex(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Layered blurred rectangular museum wall shadow (broad penumbra + crisp contact core)
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 4;
  ctx.shadowOffsetY = 8;
  ctx.fillRect(34, 32, size - 68, size - 68);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.50)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.56)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 3;
  ctx.fillRect(36, 34, size - 72, size - 72);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createLinenCanvasTextures(): { bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 256;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  // Seamless fine woven linen canvas grain (orthogonal warp & weft threads)
  const freq = (Math.PI * 2 * 32) / size;
  for (let y = 0; y < size; y++) {
    const weft = Math.sin(y * freq);
    for (let x = 0; x < size; x++) {
      const warp = Math.sin(x * freq);
      const weave = 0.5 + 0.22 * warp + 0.22 * weft + 0.14 * warp * weft;
      const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const grain = (hash - Math.floor(hash) - 0.5) * 0.14;
      const h = Math.max(0, Math.min(1, weave + grain));

      const idx = (y * size + x) * 4;
      const bv = Math.round(h * 255);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;

      const rv = Math.round((0.84 + (1 - h) * 0.14) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.channel = 1;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.channel = 1;

  return { bumpMap, roughnessMap };
}

function createSpotlightWashTex(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Soft gallery track spotlight cone: softly brighter near upper-center, feathering cleanly down/outward
  ctx.save();
  ctx.translate(size * 0.5, size * 0.40);
  ctx.scale(0.88, 1.08);
  const g = ctx.createRadialGradient(0, 0, 8, 0, 12, size * 0.48);
  g.addColorStop(0.0, 'rgba(255, 246, 230, 0.92)');
  g.addColorStop(0.32, 'rgba(255, 241, 218, 0.52)');
  g.addColorStop(0.68, 'rgba(255, 236, 206, 0.14)');
  g.addColorStop(1.0, 'rgba(255, 232, 198, 0.0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SHARED_SHADOW_TEX = createSoftDropShadowTex();
const SHARED_SPOT_WASH_TEX = createSpotlightWashTex();
const SHARED_LINEN_MAPS = createLinenCanvasTextures();

function applyGalleryExtendUVs(geom: THREE.BoxGeometry, width: number, height: number, depth: number) {
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  const uv = geom.attributes.uv;
  const uv1Data = new Float32Array(pos.count * 2);

  // Sample 0.4% inside outer border so JPEG edge artifacts are avoided while extending true edge pigment straight back
  const edgeInset = 0.004;
  // Physical linen weave density on channel 1 (uv1): ~8 repeats per meter (crisp & never stretched)
  const weaveDensity = 8.0;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm.getX(i);
    const ny = norm.getY(i);

    const uFront = Math.max(edgeInset, Math.min(1.0 - edgeInset, x / width + 0.5));
    const vFront = Math.max(edgeInset, Math.min(1.0 - edgeInset, y / height + 0.5));

    if (nx > 0.5) {
      // Right side (+X): pure straight extension of right edge color back along depth
      uv.setXY(i, 1.0 - edgeInset, vFront);
      uv1Data[i * 2] = (z + depth * 0.5) * weaveDensity;
      uv1Data[i * 2 + 1] = (y + height * 0.5) * weaveDensity;
    } else if (nx < -0.5) {
      // Left side (-X): pure straight extension of left edge color
      uv.setXY(i, edgeInset, vFront);
      uv1Data[i * 2] = (z + depth * 0.5) * weaveDensity;
      uv1Data[i * 2 + 1] = (y + height * 0.5) * weaveDensity;
    } else if (ny > 0.5) {
      // Top side (+Y): pure straight extension of top edge color
      uv.setXY(i, uFront, 1.0 - edgeInset);
      uv1Data[i * 2] = (x + width * 0.5) * weaveDensity;
      uv1Data[i * 2 + 1] = (z + depth * 0.5) * weaveDensity;
    } else if (ny < -0.5) {
      // Bottom side (-Y): pure straight extension of bottom edge color
      uv.setXY(i, uFront, edgeInset);
      uv1Data[i * 2] = (x + width * 0.5) * weaveDensity;
      uv1Data[i * 2 + 1] = (z + depth * 0.5) * weaveDensity;
    } else {
      uv1Data[i * 2] = (x + width * 0.5) * weaveDensity;
      uv1Data[i * 2 + 1] = (y + height * 0.5) * weaveDensity;
    }
  }
  uv.needsUpdate = true;
  geom.setAttribute('uv1', new THREE.BufferAttribute(uv1Data, 2));
}

function createPlaqueTexture(title: string, subtitle: string, size: [number, number], maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 320;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f7f6f3';
  ctx.fillRect(0, 0, 768, 320);
  ctx.strokeStyle = 'rgba(20, 22, 28, 0.11)';
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, 762, 314);

  // Subtle accent rule on left margin
  ctx.fillStyle = 'rgba(27, 29, 34, 0.16)';
  ctx.fillRect(38, 44, 4, 232);

  ctx.fillStyle = '#181a20';
  ctx.font = '600 54px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", -apple-system, sans-serif';
  ctx.fillText(title.slice(0, 22), 62, 112);

  ctx.fillStyle = '#4f5561';
  ctx.font = '400 32px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", -apple-system, sans-serif';
  ctx.fillText(subtitle.slice(0, 32), 62, 180);

  const cmW = Math.round(size[0] * 100);
  const cmH = Math.round(size[1] * 100);
  ctx.fillStyle = '#6c7280';
  ctx.font = '500 30px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${cmW} × ${cmH} cm`, 62, 248);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export class ArtworkEntity {
  public readonly config: ArtworkConfig;
  public readonly group = new THREE.Group();
  public readonly canvasMesh: THREE.Mesh<THREE.PlaneGeometry, ImpastoMaterial>;
  public readonly material: ImpastoMaterial;
  public readonly params: ImpastoMaterialParams;

  // World-space anchor properties populated after wall placement
  public worldCenter = new THREE.Vector3();
  public worldNormal = new THREE.Vector3(0, 0, 1);
  public worldRight = new THREE.Vector3(1, 0, 0);
  public defaultLightPos = new THREE.Vector3();
  public currentLightPos = new THREE.Vector3();

  private dropShadowMat: THREE.MeshBasicMaterial;
  private spotWashMat: THREE.MeshBasicMaterial;
  private stretcherMat: THREE.MeshStandardMaterial;
  private plaqueEdgeMat: THREE.MeshStandardMaterial;
  private plaqueTex: THREE.CanvasTexture;

  constructor(config: ArtworkConfig, maxAniso = 4) {
    this.config = config;
    this.params = { ...config.material };

    const [W, H] = config.physicalSize;
    const depth = config.canvasDepth ?? 0.045;
    const floatGap = 0.005;

    // 0. Focused museum track spotlight wash pool on wall behind & above artwork (zero shadow-map cost)
    this.spotWashMat = new THREE.MeshBasicMaterial({
      map: SHARED_SPOT_WASH_TEX,
      color: kelvinToColor(config.spotKelvin ?? 3900),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.14
    });
    const washW = Math.min(2.6, W * 1.95 + 0.65);
    const washH = Math.min(2.9, H * 1.85 + 0.95);
    const washMesh = new THREE.Mesh(new THREE.PlaneGeometry(washW, washH), this.spotWashMat);
    washMesh.position.set(0, Math.min(0.45, H * 0.16 + 0.12), 0.0008);
    this.group.add(washMesh);

    // 1. Soft rectangular museum drop shadow directly behind stretcher
    this.dropShadowMat = new THREE.MeshBasicMaterial({
      map: SHARED_SHADOW_TEX,
      transparent: true,
      depthWrite: false,
      opacity: 0.72
    });
    const pad = Math.min(0.14, Math.max(0.065, Math.min(W, H) * 0.22));
    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W + pad * 2, H + pad * 2),
      this.dropShadowMat
    );
    shadowMesh.position.set(0.008, -0.012, 0.0015);
    this.group.add(shadowMesh);

    // 1b. Deeply recessed hidden hanging cleat (never exposed around edges)
    const cleatInset = Math.min(0.055, Math.min(W, H) * 0.24);
    const cleat = new THREE.Mesh(
      new THREE.BoxGeometry(W - cleatInset * 2, H - cleatInset * 2, floatGap + 0.002),
      new THREE.MeshStandardMaterial({ color: 0x1a1b1f, roughness: 0.95, metalness: 0.0 })
    );
    cleat.position.z = floatGap * 0.5;
    this.group.add(cleat);

    // 2. Pure Edge-Extended Canvas Stretcher (outer edge colors extend straight back, uv1 keeps crisp linen grain)
    const stretcherGeom = new THREE.BoxGeometry(W, H, depth);
    applyGalleryExtendUVs(stretcherGeom, W, H, depth);
    this.stretcherMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(config.edgeColor ?? '#ebe7e0'),
      bumpMap: SHARED_LINEN_MAPS.bumpMap,
      bumpScale: 0.0022,
      roughnessMap: SHARED_LINEN_MAPS.roughnessMap,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.24
    });
    const stretcher = new THREE.Mesh(stretcherGeom, this.stretcherMat);
    stretcher.position.z = floatGap + depth * 0.5;
    this.group.add(stretcher);

    // 3. 1x1 Impasto PBR Painting Quad mounted flush in front of wrapped stretcher
    this.material = new ImpastoMaterial([W, H], this.params, config.spotKelvin ?? 3900);
    this.canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H, 1, 1), this.material);
    this.canvasMesh.position.z = floatGap + depth + 0.0006;
    this.canvasMesh.userData = { artworkId: config.id, type: 'artwork' };
    this.group.add(this.canvasMesh);

    // 4. Enlarged, Legible 3D Museum Wall Plaque below artwork
    const plaqueW = Math.min(0.32, Math.max(0.22, W * 0.28));
    const plaqueH = plaqueW * (320 / 768);
    const plaqueDepth = 0.005;
    this.plaqueEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xdcdde0,
      roughness: 0.86,
      metalness: 0.0
    });
    this.plaqueTex = createPlaqueTexture(config.title, config.subtitle, [W, H], maxAniso);
    const plaqueFrontMat = new THREE.MeshStandardMaterial({
      map: this.plaqueTex,
      roughness: 0.76,
      metalness: 0.0,
      envMapIntensity: 0.20
    });
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(plaqueW, plaqueH, plaqueDepth),
      [
        this.plaqueEdgeMat,
        this.plaqueEdgeMat,
        this.plaqueEdgeMat,
        this.plaqueEdgeMat,
        plaqueFrontMat,
        this.plaqueEdgeMat
      ]
    );
    const plaqueX = W < 0.45 ? 0 : (W * 0.5 - plaqueW * 0.5);
    const plaqueY = -H * 0.5 - plaqueH * 0.5 - 0.058;
    plaque.position.set(plaqueX, plaqueY, plaqueDepth * 0.5 + 0.001);
    this.group.add(plaque);
  }

  setWrappedEdgeTexture(tex: THREE.Texture) {
    this.stretcherMat.map = tex;
    this.stretcherMat.color.set('#ffffff');
    this.stretcherMat.needsUpdate = true;
  }

  syncWorldTransforms(roomHeight: number) {
    this.group.updateMatrixWorld(true);
    this.canvasMesh.getWorldPosition(this.worldCenter);

    const quat = new THREE.Quaternion();
    this.group.getWorldQuaternion(quat);
    this.worldNormal.set(0, 0, 1).applyQuaternion(quat).normalize();
    this.worldRight.set(1, 0, 0).applyQuaternion(quat).normalize();

    // Ceiling track spotlight position aimed naturally at this painting
    const lightDistOut = 1.45;
    const lightY = Math.min(roomHeight - 0.25, this.worldCenter.y + 1.55);
    this.defaultLightPos
      .copy(this.worldCenter)
      .addScaledVector(this.worldNormal, lightDistOut);
    this.defaultLightPos.y = lightY;

    this.currentLightPos.copy(this.defaultLightPos);
    this.updateLightUniform(this.currentLightPos);
  }

  updateLightUniform(lightPos: THREE.Vector3) {
    this.material.uniforms.uLightPos.value.copy(lightPos);
    const dir = this.worldCenter.clone().sub(lightPos).normalize();
    this.material.uniforms.uSpotDir.value.copy(dir);
  }

  setMoodStyle(isWhiteCube: boolean) {
    this.dropShadowMat.opacity = isWhiteCube ? 0.64 : 0.84;
    this.spotWashMat.opacity = isWhiteCube ? 0.13 : 0.34;
    this.spotWashMat.color.copy(
      kelvinToColor(isWhiteCube ? (this.config.spotKelvin ?? 3950) : 3450)
    );
    this.plaqueEdgeMat.color.set(isWhiteCube ? '#dcdde0' : '#4a4a52');
    this.material.setMood(
      isWhiteCube ? 1.0 : 0.0,
      isWhiteCube ? 0.48 : 0.32,
      isWhiteCube ? 1.25 : 1.48
    );
    this.material.uniforms.uLightColor.value.copy(
      kelvinToColor(isWhiteCube ? (this.config.spotKelvin ?? 4000) : 3650)
    );
  }

  getInspectDistance(fovDeg: number, aspect: number): number {
    const [W, H] = this.config.physicalSize;
    const vFov = THREE.MathUtils.degToRad(fovDeg);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const distV = (H * 0.5) / Math.tan(vFov / 2);
    const distH = (W * 0.5) / Math.tan(hFov / 2);
    // Keep artwork comfortably framed with breathing room above minimal bottom caption bar
    return Math.max(0.72, Math.max(distV, distH) * 1.44);
  }

  dispose() {
    // Release per-artwork GPU resources while preserving cross-artwork shared singletons
    this.material.dispose();
    this.plaqueTex.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m !== this.material) {
            m.dispose();
          }
        }
      }
    });
  }
}
