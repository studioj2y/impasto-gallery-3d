import * as THREE from 'three';
import { ImpastoMaterial, kelvinToColor } from '../core/ImpastoMaterial';
import type { ArtworkConfig, ImpastoMaterialParams } from '../types/gallery';

function createSoftDropShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 70, 128, 128, 126);
  g.addColorStop(0, 'rgba(0,0,0,0.44)');
  g.addColorStop(0.65, 'rgba(0,0,0,0.18)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const SHARED_SHADOW_TEX = createSoftDropShadowTex();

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

  constructor(config: ArtworkConfig) {
    this.config = config;
    this.params = { ...config.material };

    const [W, H] = config.physicalSize;
    const depth = config.canvasDepth ?? 0.045;

    // 1. Soft wall shadow directly behind stretcher
    this.dropShadowMat = new THREE.MeshBasicMaterial({
      map: SHARED_SHADOW_TEX,
      transparent: true,
      depthWrite: false,
      opacity: 0.72
    });
    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W + 0.14, H + 0.14),
      this.dropShadowMat
    );
    shadowMesh.position.set(0.015, -0.022, 0.002);
    this.group.add(shadowMesh);

    // 2. Frameless gallery-wrapped stretcher bar (flush with wall at z = 0)
    const stretcher = new THREE.Mesh(
      new THREE.BoxGeometry(W, H, depth),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(config.edgeColor ?? '#ebe7e0'),
        roughness: 0.84,
        metalness: 0.02
      })
    );
    stretcher.position.z = depth * 0.5;
    this.group.add(stretcher);

    // 3. 1x1 Impasto PBR Painting Quad mounted cleanly in front of stretcher (zero clipping)
    this.material = new ImpastoMaterial([W, H], this.params, config.spotKelvin ?? 3900);
    this.canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H, 1, 1), this.material);
    this.canvasMesh.position.z = depth + 0.0015;
    this.canvasMesh.userData = { artworkId: config.id, type: 'artwork' };
    this.group.add(this.canvasMesh);

    // 4. Minimal Museum Wall Label (Plaque) below bottom-right corner
    const plaqueW = Math.min(0.16, Math.max(0.11, W * 0.16));
    const plaqueH = plaqueW * (192 / 512);
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(plaqueW, plaqueH),
      new THREE.MeshStandardMaterial({
        map: createPlaqueTexture(config.title, config.subtitle, [W, H]),
        roughness: 0.78,
        metalness: 0.0
      })
    );
    plaque.position.set(W * 0.5 - plaqueW * 0.5, -H * 0.5 - 0.068, 0.004);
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
    this.dropShadowMat.opacity = isWhiteCube ? 0.68 : 0.88;
    this.material.setMood(
      isWhiteCube ? 1.0 : 0.0,
      isWhiteCube ? 0.48 : 0.24,
      isWhiteCube ? 1.25 : 1.55
    );
    this.material.uniforms.uLightColor.value.copy(
      kelvinToColor(isWhiteCube ? (this.config.spotKelvin ?? 4000) : 3500)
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
