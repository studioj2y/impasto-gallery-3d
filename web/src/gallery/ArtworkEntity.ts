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
  bumpMap.repeat.set(3, 3);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 3);

  return { bumpMap, roughnessMap };
}

const SHARED_SHADOW_TEX = createSoftDropShadowTex();
const SHARED_LINEN_MAPS = createLinenCanvasTextures();

function createPlaqueTexture(title: string, subtitle: string, size: [number, number]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f6f6f7';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 188);

  ctx.fillStyle = '#1b1d22';
  ctx.font = '600 34px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", -apple-system, sans-serif';
  ctx.fillText(title.slice(0, 26), 28, 66);

  ctx.fillStyle = '#5a606c';
  ctx.font = '400 22px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", -apple-system, sans-serif';
  ctx.fillText(subtitle.slice(0, 36), 28, 108);

  const cmW = Math.round(size[0] * 100);
  const cmH = Math.round(size[1] * 100);
  ctx.fillStyle = '#7c828f';
  ctx.font = '400 20px monospace';
  ctx.fillText(`${cmW} × ${cmH} cm`, 28, 152);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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
  private plaqueEdgeMat: THREE.MeshStandardMaterial;

  constructor(config: ArtworkConfig) {
    this.config = config;
    this.params = { ...config.material };

    const [W, H] = config.physicalSize;
    const depth = config.canvasDepth ?? 0.045;
    const floatGap = 0.007;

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

    // 1b. Recessed shadow-gap hanging cleat so canvas floats subtly off the wall
    const cleatInset = Math.min(0.028, Math.min(W, H) * 0.12);
    const cleat = new THREE.Mesh(
      new THREE.BoxGeometry(W - cleatInset * 2, H - cleatInset * 2, floatGap + 0.002),
      new THREE.MeshStandardMaterial({ color: 0x1a1b1f, roughness: 0.95, metalness: 0.0 })
    );
    cleat.position.z = floatGap * 0.5;
    this.group.add(cleat);

    // 2. Frameless gallery-wrapped linen stretcher bar with woven canvas grain on edges
    const stretcher = new THREE.Mesh(
      new THREE.BoxGeometry(W, H, depth),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(config.edgeColor ?? '#ebe7e0'),
        bumpMap: SHARED_LINEN_MAPS.bumpMap,
        bumpScale: 0.0038,
        roughnessMap: SHARED_LINEN_MAPS.roughnessMap,
        roughness: 0.90,
        metalness: 0.0,
        envMapIntensity: 0.28
      })
    );
    stretcher.position.z = floatGap + depth * 0.5;
    this.group.add(stretcher);

    // 3. 1x1 Impasto PBR Painting Quad mounted cleanly in front of stretcher (zero clipping)
    this.material = new ImpastoMaterial([W, H], this.params, config.spotKelvin ?? 3900);
    this.canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H, 1, 1), this.material);
    this.canvasMesh.position.z = floatGap + depth + 0.0012;
    this.canvasMesh.userData = { artworkId: config.id, type: 'artwork' };
    this.group.add(this.canvasMesh);

    // 4. Tactile 3D Museum Wall Plaque (4mm foamboard with subtle backing shadow)
    const plaqueW = Math.min(0.16, Math.max(0.11, W * 0.16));
    const plaqueH = plaqueW * (192 / 512);
    const plaqueDepth = 0.0045;
    this.plaqueEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xdcdde0,
      roughness: 0.86,
      metalness: 0.0
    });
    const plaqueFrontMat = new THREE.MeshStandardMaterial({
      map: createPlaqueTexture(config.title, config.subtitle, [W, H]),
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.22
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
    plaque.position.set(W * 0.5 - plaqueW * 0.5, -H * 0.5 - 0.068, plaqueDepth * 0.5 + 0.001);
    this.group.add(plaque);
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
    this.dropShadowMat.opacity = isWhiteCube ? 0.64 : 0.82;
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
    // Keep small mini canvases close enough to appreciate brushwork
    return Math.max(0.68, Math.max(distV, distH) * 1.38);
  }
}
