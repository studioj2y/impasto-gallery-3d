import * as THREE from 'three';
import vertexShader from '../shaders/impasto.vert.glsl?raw';
import fragmentShader from '../shaders/impasto.frag.glsl?raw';
import type { ImpastoMaterialParams, LabMaterialParams } from '../types/gallery';

export function kelvinToColor(k: number): THREE.Color {
  const t = Math.max(0, Math.min(1, (k - 2700) / (5800 - 2700)));
  const warm = new THREE.Color(0xffd2a8);
  const neutral = new THREE.Color(0xfffbf5);
  return warm.lerp(neutral, t);
}

function createPlaceholderTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export class ImpastoMaterial extends THREE.ShaderMaterial {
  constructor(physicalSize: [number, number], params: ImpastoMaterialParams, spotKelvin = 3900) {
    const fallbackWhite = createPlaceholderTexture(230, 230, 235);
    const fallbackNormal = createPlaceholderTexture(128, 128, 255);
    const fallbackData = createPlaceholderTexture(128, 140, 200, 140);

    super({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: {
        uOrigMap: { value: fallbackWhite },
        uAlbedoMap: { value: fallbackWhite },
        uNormalMap: { value: fallbackNormal },
        uDataMap: { value: fallbackData },
        uCanvasSize: { value: new THREE.Vector2(physicalSize[0], physicalSize[1]) },
        uMapsReady: { value: 0.0 },
        uMode: { value: 2.0 },
        uPomMeters: { value: params.pomMm * 0.001 },
        uShadowStrength: { value: params.shadowStrength },
        uSssStrength: { value: params.sssStrength },
        uClearcoat: { value: params.clearcoat },
        uAmbient: { value: 0.46 },
        uGalleryBright: { value: 1.0 },
        uLightPos: { value: new THREE.Vector3(0, 2.8, 1.5) },
        uSpotDir: { value: new THREE.Vector3(0, -0.5, -0.86).normalize() },
        uLightColor: { value: kelvinToColor(spotKelvin) },
        uLightIntensity: { value: 1.35 },
        uApplyOutput: { value: 1.0 },
        uExposure: { value: 1.0 },
        // Mode 2: Modular Realistic Lab parameters (built cleanly on top of Basic PBR)
        uLabNormalAmp: { value: 0.78 },
        uLabPomMeters: { value: 0.0016 },
        uLabSatin: { value: 0.36 },
        uLabFresnel: { value: 0.25 },
        uLabShadow: { value: 0.0 },
        uLabSss: { value: 0.0 }
      }
    });
  }

  setOriginalTexture(tex: THREE.Texture) {
    this.uniforms.uOrigMap.value = tex;
  }

  setPackedMaps(albedo: THREE.Texture, normal: THREE.Texture, data: THREE.Texture) {
    this.uniforms.uAlbedoMap.value = albedo;
    this.uniforms.uNormalMap.value = normal;
    this.uniforms.uDataMap.value = data;
    this.uniforms.uMapsReady.value = 1.0;
  }

  applyParams(params: ImpastoMaterialParams) {
    this.uniforms.uPomMeters.value = params.pomMm * 0.001;
    this.uniforms.uShadowStrength.value = params.shadowStrength;
    this.uniforms.uSssStrength.value = params.sssStrength;
    this.uniforms.uClearcoat.value = params.clearcoat;
  }

  setRenderMode(mode: number) {
    this.uniforms.uMode.value = mode;
  }

  setMood(bright: number, ambient: number, lightIntensity: number) {
    this.uniforms.uGalleryBright.value = bright;
    this.uniforms.uAmbient.value = ambient;
    this.uniforms.uLightIntensity.value = lightIntensity;
  }

  setApplyOutput(enabled: boolean) {
    this.uniforms.uApplyOutput.value = enabled ? 1.0 : 0.0;
  }

  setExposure(exposure: number) {
    this.uniforms.uExposure.value = exposure;
  }

  applyLabParams(lab: LabMaterialParams) {
    this.uniforms.uLabNormalAmp.value = lab.normalAmp;
    this.uniforms.uLabPomMeters.value = lab.enablePom ? lab.pomMm * 0.001 : 0.0;
    this.uniforms.uLabSatin.value = lab.enableSatin ? lab.satinStrength : 0.0;
    this.uniforms.uLabFresnel.value = lab.enableFresnel ? lab.fresnelStrength : 0.0;
    this.uniforms.uLabShadow.value = lab.enableMicroShadow ? lab.microShadowStrength : 0.0;
    this.uniforms.uLabSss.value = lab.enableSss ? lab.sssStrength : 0.0;
  }
}
