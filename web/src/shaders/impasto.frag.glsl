uniform sampler2D uOrigMap;
uniform sampler2D uAlbedoMap;
uniform sampler2D uNormalMap;
uniform sampler2D uDataMap; // R: Height, G: Roughness, B: CavityAO, A: ClearcoatMask

uniform vec2 uCanvasSize;   // Physical size in meters (W, H)
uniform float uMapsReady;   // 0 while worker extracting, 1 when packed maps ready
uniform float uMode;        // 0 = Flat, 1 = Basic PBR, 2 = Advanced Impasto PBR v2
uniform float uPomMeters;
uniform float uShadowStrength;
uniform float uSssStrength;
uniform float uClearcoat;
uniform float uAmbient;
uniform float uGalleryBright; // 1.0 = White Cube Gallery, 0.0 = Dark Night Gallery

uniform vec3 uLightPos;
uniform vec3 uSpotDir;
uniform vec3 uLightColor;
uniform float uLightIntensity;
uniform float uApplyOutput; // 1.0 when rendering directly without EffectComposer OutputPass

in vec2 vUv;
in vec3 vWorldPos;
in vec3 vT;
in vec3 vB;
in vec3 vN;

out vec4 fragColor;

const float PI = 3.14159265359;

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

vec4 finalizeOutput(vec3 linearColor) {
  if (uApplyOutput > 0.5) {
    return vec4(linearToSrgb(acesToneMap(linearColor)), 1.0);
  }
  return vec4(linearColor, 1.0);
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float D_GGX(float NdotH, float a2) {
  float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 0.0001);
}

float V_SmithGGX(float NdotV, float NdotL, float a2) {
  float ggxV = NdotL * sqrt(NdotV * NdotV * (1.0 - a2) + a2);
  float ggxL = NdotV * sqrt(NdotL * NdotL * (1.0 - a2) + a2);
  return 0.5 / max(ggxV + ggxL, 0.0005);
}

float F_Schlick(float cosTheta, float F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Analytic Gallery IBL blending White-Cube gallery & Dark Night exhibition
vec3 evalGalleryEnv(vec3 R_world, float rough) {
  float y = R_world.y;

  // Dark Night Gallery
  vec3 darkFloor = vec3(0.03, 0.032, 0.045);
  vec3 darkWall  = vec3(0.075, 0.08, 0.098);
  vec3 darkCeil  = vec3(0.32, 0.30, 0.28);

  // White Cube Gallery (Dark slate floor + Soft off-white walls + Overhead track)
  vec3 wcFloor = vec3(0.11, 0.115, 0.125);
  vec3 wcWall  = vec3(0.56, 0.56, 0.57);
  vec3 wcCeil  = vec3(0.78, 0.77, 0.75);

  vec3 floorCol = mix(darkFloor, wcFloor, uGalleryBright);
  vec3 wallCol  = mix(darkWall,  wcWall,  uGalleryBright);
  vec3 ceilCol  = mix(darkCeil,  wcCeil,  uGalleryBright);

  vec3 env = mix(floorCol, wallCol, smoothstep(-0.35, 0.15, y));
  float trackBand = smoothstep(mix(0.45, 0.05, rough), 0.95, y);
  env = mix(env, ceilCol, trackBand * mix(0.85, 0.35, rough));
  return env;
}

vec2 parallaxOcclusionMapping(vec2 uv, vec3 V_ts, float pomMeters, vec2 uvDx, vec2 uvDy, float lodWeight) {
  if (pomMeters <= 0.0001 || lodWeight <= 0.01) return uv;

  vec2 edgeDist = min(uv, 1.0 - uv);
  float borderFade = smoothstep(0.0, 0.018, min(edgeDist.x, edgeDist.y));
  float effMeters = pomMeters * borderFade * lodWeight;
  if (effMeters <= 0.0001) return uv;

  float absVz = clamp(abs(V_ts.z), 0.05, 1.0);
  float numLayers = floor(mix(34.0, 10.0, absVz) * mix(0.45, 1.0, lodWeight));
  numLayers = max(8.0, numLayers);
  float layerDepth = 1.0 / numLayers;

  vec2 maxOffsetUv = (V_ts.xy / (absVz + 0.42)) * (effMeters / uCanvasSize);
  vec2 deltaUv = maxOffsetUv / numLayers;

  float jitter = ign(gl_FragCoord.xy) * 0.5;
  float currLayerDepth = jitter * layerDepth;
  vec2 currUv = uv - deltaUv * jitter;
  float currMapDepth = 1.0 - textureGrad(uDataMap, clamp(currUv, 0.0005, 0.9995), uvDx, uvDy).r;

  for (int i = 0; i < 38; i++) {
    if (float(i) >= numLayers || currLayerDepth >= currMapDepth) break;
    currUv -= deltaUv;
    currLayerDepth += layerDepth;
    currMapDepth = 1.0 - textureGrad(uDataMap, clamp(currUv, 0.0005, 0.9995), uvDx, uvDy).r;
  }

  vec2 prevUv = currUv + deltaUv;
  float prevLayerDepth = max(0.0, currLayerDepth - layerDepth);
  float a = 0.0;
  float b = 1.0;
  for (int j = 0; j < 5; j++) {
    float mid = 0.5 * (a + b);
    vec2 testUv = mix(prevUv, currUv, mid);
    float testLayer = mix(prevLayerDepth, currLayerDepth, mid);
    float testDepth = 1.0 - textureGrad(uDataMap, clamp(testUv, 0.0005, 0.9995), uvDx, uvDy).r;
    if (testLayer < testDepth) {
      a = mid;
    } else {
      b = mid;
    }
  }

  return clamp(mix(prevUv, currUv, 0.5 * (a + b)), 0.0005, 0.9995);
}

float computeSelfShadow(vec2 uv, float startH, vec3 L_ts, float pomMeters, vec2 uvDx, vec2 uvDy, float lodWeight) {
  if (L_ts.z <= 0.03 || pomMeters <= 0.0001 || uShadowStrength <= 0.001 || lodWeight <= 0.01) return 1.0;

  float remainH = max(0.0, 1.0 - startH);
  if (remainH < 0.025) return 1.0;

  const int STEPS = 10;
  vec2 totalRayUv = (L_ts.xy / (L_ts.z + 0.36)) * (remainH * pomMeters * 1.25 / uCanvasSize);
  float jitter = ign(gl_FragCoord.xy + 19.37);

  float occlusion = 0.0;
  for (int i = 1; i <= STEPS; i++) {
    float frac = (float(i) - 0.5 * jitter) / float(STEPS);
    vec2 sampleUv = uv + totalRayUv * frac;
    if (sampleUv.x <= 0.001 || sampleUv.x >= 0.999 || sampleUv.y <= 0.001 || sampleUv.y >= 0.999) break;

    float rayH = startH + remainH * frac;
    float sampleH = textureGrad(uDataMap, sampleUv, uvDx, uvDy).r;
    float diff = sampleH - rayH;
    if (diff > 0.003) {
      float penumbra = diff / max(frac, 0.25);
      occlusion = max(occlusion, penumbra * 1.42);
    }
  }

  return clamp(1.0 - clamp(occlusion, 0.0, 1.0) * uShadowStrength * lodWeight, 0.16, 1.0);
}

void main() {
  // Fast flat fallback while worker is extracting or in Mode 0
  if (uMode < 0.5 || uMapsReady < 0.5) {
    vec3 orig = texture(uOrigMap, vUv).rgb;
    float fallbackShade = mix(0.85, 1.0, uGalleryBright);
    fragColor = finalizeOutput(orig * (uMode < 0.5 ? 1.0 : fallbackShade));
    return;
  }

  vec3 T = normalize(vT);
  vec3 B = normalize(vB);
  vec3 Ng = normalize(vN);
  mat3 TBN = mat3(T, B, Ng);

  vec3 V_world = normalize(cameraPosition - vWorldPos);
  vec3 Lvec = uLightPos - vWorldPos;
  float dist = length(Lvec);
  vec3 L_world = Lvec / max(0.001, dist);

  vec3 V_ts = normalize(vec3(dot(V_world, T), dot(V_world, B), dot(V_world, Ng)));
  vec3 L_ts = normalize(vec3(dot(L_world, T), dot(L_world, B), dot(L_world, Ng)));

  // Distance LOD: full detail < 3.4m, fade out cleanly by 6.8m
  float camDist = length(cameraPosition - vWorldPos);
  float lodWeight = 1.0 - smoothstep(3.4, 6.8, camDist);

  vec2 uvDx = dFdx(vUv);
  vec2 uvDy = dFdy(vUv);

  float spotCos = dot(-L_world, normalize(uSpotDir));
  float spotFalloff = smoothstep(0.24, 0.82, spotCos);
  float atten = (uLightIntensity / (1.0 + 0.20 * dist * dist)) * mix(0.32, 1.0, spotFalloff);

  vec2 uv = vUv;
  if (uMode > 1.5) {
    uv = parallaxOcclusionMapping(vUv, V_ts, uPomMeters, uvDx, uvDy, lodWeight);
  }

  vec4 data = textureGrad(uDataMap, uv, uvDx, uvDy);
  float heightVal = data.r;
  float baseRough = data.g;
  float cavityAO  = data.b;
  float coatMask  = data.a;

  vec3 albedo = textureGrad(uAlbedoMap, uv, uvDx, uvDy).rgb;

  float normalAmp = (uMode > 1.5) ? mix(0.65, 1.38, clamp(uPomMeters / 0.022, 0.0, 1.0)) : 0.85;
  vec3 nSample = textureGrad(uNormalMap, uv, uvDx, uvDy).rgb * 2.0 - 1.0;
  vec3 N_ts = normalize(vec3(nSample.x * normalAmp, nSample.y * normalAmp, max(0.25, nSample.z)));

  // Valve Specular Anti-Aliasing
  vec3 dndu = dFdx(N_ts);
  vec3 dndv = dFdy(N_ts);
  float variance = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 0.5);
  float kernelRough2 = min(2.0 * variance, 0.16);
  float aaRough = sqrt(clamp(baseRough * baseRough + kernelRough2, 0.06, 1.0));

  vec3 H_ts = normalize(L_ts + V_ts);
  float NdotL = max(dot(N_ts, L_ts), 0.0);
  float NdotV = max(dot(N_ts, V_ts), 0.001);
  float NdotH = max(dot(N_ts, H_ts), 0.0);
  float VdotH = max(dot(V_ts, H_ts), 0.0);

  if (uMode < 1.5) {
    float a2 = aaRough * aaRough;
    float F = F_Schlick(VdotH, 0.04);
    float spec = D_GGX(NdotH, a2) * V_SmithGGX(NdotV, NdotL, a2) * F * NdotL;
    vec3 diff = (albedo / PI) * (1.0 - F) * NdotL;
    vec3 amb = albedo * (0.18 + uAmbient * 0.52);
    vec3 col = amb + (diff * 2.8 + vec3(spec) * 1.2) * uLightColor * atten;
    fragColor = finalizeOutput(col);
    return;
  }

  float selfShadow = computeSelfShadow(uv, heightVal, L_ts, uPomMeters, uvDx, uvDy, lodWeight);

  // Colored Multi-Bounce Self-Shadow
  vec3 bounceTint = pow(max(albedo, vec3(0.015)), vec3(1.42)) * 0.56 + vec3(0.04, 0.035, 0.06);
  vec3 coloredShadow = mix(bounceTint, vec3(1.0), selfShadow);

  // Chromatic Wrap Diffuse + Grazing Ridge SSS
  vec3 wrapRGB = vec3(0.42, 0.32, 0.24) * uSssStrength;
  vec3 wrapDiff = max(vec3(0.0), (vec3(dot(N_ts, L_ts)) + wrapRGB) / (vec3(1.0) + wrapRGB));

  float lumLinear = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 transDir = normalize(L_ts + N_ts * 0.45);
  float backScatter = pow(clamp(dot(V_ts, -transDir), 0.0, 1.0), 2.5);
  float ridgeMask = smoothstep(0.45, 0.92, heightVal) * smoothstep(0.28, 0.90, lumLinear);
  vec3 sssGlow = mix(albedo, vec3(1.0, 0.95, 0.90), 0.32) * ridgeMask * (0.28 + 0.72 * backScatter) * uSssStrength * 0.22;

  // Base Pigment GGX
  float a2Base = aaRough * aaRough;
  float F_base = F_Schlick(VdotH, 0.04);
  float specBase = D_GGX(NdotH, a2Base) * V_SmithGGX(NdotV, NdotL, a2Base) * F_base * NdotL;

  // Smooth Mipmap Clearcoat Layer
  vec3 nCoatSample = textureLod(uNormalMap, uv, 1.8).rgb * 2.0 - 1.0;
  vec3 N_coat = normalize(vec3(nCoatSample.x * normalAmp * 0.52, nCoatSample.y * normalAmp * 0.52, max(0.35, nCoatSample.z)));
  float NcDotL = max(dot(N_coat, L_ts), 0.0);
  float NcDotV = max(dot(N_coat, V_ts), 0.001);
  float NcDotH = max(dot(N_coat, H_ts), 0.0);

  float coatRough = mix(0.24, 0.11, coatMask);
  float aaCoatRough = sqrt(clamp(coatRough * coatRough + kernelRough2 * 0.5, 0.015, 1.0));
  float a2Coat = aaCoatRough * aaCoatRough;
  float F_coat = F_Schlick(VdotH, 0.045);
  float coatWeight = uClearcoat * coatMask;
  float specCoat = D_GGX(NcDotH, a2Coat) * V_SmithGGX(NcDotV, NcDotL, a2Coat) * F_coat * NcDotL * coatWeight;

  float diffuseEnergy = (1.0 - F_base) * (1.0 - F_coat * coatWeight * 0.72);
  vec3 directDiffuse = (albedo * wrapDiff * diffuseEnergy + sssGlow) * uLightColor * atten * 0.96 * coloredShadow;
  vec3 directSpec = uLightColor * (specBase * 1.25 + specCoat * 2.0) * atten * selfShadow;

  vec3 N_coat_world = normalize(TBN * N_coat);
  vec3 R_world = reflect(-V_world, N_coat_world);
  vec3 envRefl = evalGalleryEnv(R_world, aaCoatRough);
  float F_env = F_Schlick(NcDotV, 0.045);

  float aoTerm = mix(0.72, 1.0, smoothstep(0.10, 0.78, cavityAO));
  vec3 ambientDiffuse = albedo * (0.14 + uAmbient * 0.48) * aoTerm;
  vec3 ambientSpec = envRefl * F_env * (0.28 + coatWeight * 0.65) * (0.42 + uAmbient * 0.85) * aoTerm;

  vec3 finalColor = ambientDiffuse + ambientSpec + directDiffuse + directSpec;
  fragColor = finalizeOutput(finalColor);
}
