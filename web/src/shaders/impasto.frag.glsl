uniform sampler2D uOrigMap;
uniform sampler2D uAlbedoMap;
uniform sampler2D uNormalMap;
uniform sampler2D uDataMap; // R: Height, G: Roughness, B: CavityAO, A: ClearcoatMask

uniform vec2 uCanvasSize;   // Physical size in meters (W, H)
uniform float uMapsReady;   // 0 while worker extracting, 1 when packed maps ready
uniform float uMode;        // 0 = Flat, 1 = Basic PBR, 2 = Realistic Lab, 3 = Impasto PBR v2
uniform float uPomMeters;
uniform float uShadowStrength;
uniform float uSssStrength;
uniform float uClearcoat;
uniform float uAmbient;
uniform float uGalleryBright; // 1.0 = White Cube Gallery, 0.0 = Dark Night Gallery

// Mode 2 Modular Realistic Lab uniforms
uniform float uLabNormalAmp;
uniform float uLabPomMeters;
uniform float uLabSatin;
uniform float uLabFresnel;
uniform float uLabShadow;
uniform float uLabSss;

uniform vec3 uLightPos;
uniform vec3 uSpotDir;
uniform vec3 uLightColor;
uniform float uLightIntensity;
uniform float uApplyOutput; // 1.0 when rendering directly without EffectComposer OutputPass
uniform float uExposure;

in vec2 vUv;
in vec3 vWorldPos;
in vec3 vT;
in vec3 vB;
in vec3 vN;

out vec4 fragColor;

const float PI = 3.14159265359;

// Exact Three.js ACESFilmicToneMapping (Stephen Hill fit), prefixed to avoid Three.js preamble collisions
vec3 impastoRRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 impastoAcesToneMap(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color *= uExposure / 0.6;
  color = ACESInputMat * color;
  color = impastoRRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 impastoLinearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

vec4 finalizeOutput(vec3 linearColor) {
  if (uApplyOutput > 0.5) {
    return vec4(impastoLinearToSrgb(impastoAcesToneMap(linearColor)), 1.0);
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

  // Velvet Charcoal / Black-Cardstock Night Gallery (rich matte depth, never dead black)
  vec3 darkFloor = vec3(0.065, 0.068, 0.078);
  vec3 darkWall  = vec3(0.145, 0.142, 0.158);
  vec3 darkCeil  = vec3(0.38, 0.36, 0.33);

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

vec2 parallaxOcclusionMapping(vec2 uv, vec3 V_ts, float pomMeters, float mipLod, float lodWeight) {
  if (pomMeters <= 0.0001 || lodWeight <= 0.01) return uv;

  vec2 edgeDist = min(uv, 1.0 - uv);
  float borderFade = smoothstep(0.0, 0.022, min(edgeDist.x, edgeDist.y));
  float effMeters = pomMeters * borderFade * lodWeight;
  if (effMeters <= 0.0001) return uv;

  float absVz = clamp(abs(V_ts.z), 0.12, 1.0);
  float numLayers = floor(mix(14.0, 7.0, absVz) * mix(0.6, 1.0, lodWeight));
  numLayers = max(6.0, numLayers);
  float layerDepth = 1.0 / numLayers;

  // Clamp physical UV offset so tiny mini canvases never tear or smear at steep angles
  vec2 maxUvPerAxis = min(vec2(effMeters) / uCanvasSize, vec2(0.014));
  vec2 maxOffsetUv = (V_ts.xy / (absVz + 0.45)) * maxUvPerAxis;
  vec2 deltaUv = maxOffsetUv / numLayers;

  float jitter = ign(gl_FragCoord.xy) * 0.35;
  float currLayerDepth = jitter * layerDepth;
  vec2 currUv = uv - deltaUv * jitter;
  float currMapDepth = 1.0 - textureLod(uDataMap, clamp(currUv, 0.0005, 0.9995), mipLod).r;

  for (int i = 0; i < 16; i++) {
    if (float(i) >= numLayers || currLayerDepth >= currMapDepth) break;
    currUv -= deltaUv;
    currLayerDepth += layerDepth;
    currMapDepth = 1.0 - textureLod(uDataMap, clamp(currUv, 0.0005, 0.9995), mipLod).r;
  }

  vec2 prevUv = currUv + deltaUv;
  float prevLayerDepth = max(0.0, currLayerDepth - layerDepth);
  float a = 0.0;
  float b = 1.0;
  for (int j = 0; j < 3; j++) {
    float mid = 0.5 * (a + b);
    vec2 testUv = mix(prevUv, currUv, mid);
    float testLayer = mix(prevLayerDepth, currLayerDepth, mid);
    float testDepth = 1.0 - textureLod(uDataMap, clamp(testUv, 0.0005, 0.9995), mipLod).r;
    if (testLayer < testDepth) {
      a = mid;
    } else {
      b = mid;
    }
  }

  return clamp(mix(prevUv, currUv, 0.5 * (a + b)), 0.0005, 0.9995);
}

float computeSelfShadow(vec2 uv, float startH, vec3 L_ts, float pomMeters, float mipLod, float lodWeight, float shadowStrength) {
  if (L_ts.z <= 0.04 || pomMeters <= 0.0001 || shadowStrength <= 0.001 || lodWeight <= 0.01) return 1.0;

  float remainH = max(0.0, 1.0 - startH);
  if (remainH < 0.04) return 1.0;

  const int STEPS = 6;
  vec2 rayUvScale = min(vec2(remainH * pomMeters * 1.15) / uCanvasSize, vec2(0.011));
  vec2 totalRayUv = (L_ts.xy / (L_ts.z + 0.42)) * rayUvScale;
  float jitter = ign(gl_FragCoord.xy + 19.37) * 0.35;

  float occlusion = 0.0;
  for (int i = 1; i <= STEPS; i++) {
    float frac = (float(i) - jitter) / float(STEPS);
    vec2 sampleUv = uv + totalRayUv * frac;
    if (sampleUv.x <= 0.001 || sampleUv.x >= 0.999 || sampleUv.y <= 0.001 || sampleUv.y >= 0.999) break;

    float rayH = startH + remainH * frac;
    float sampleH = textureLod(uDataMap, sampleUv, mipLod).r;
    float diff = sampleH - rayH;
    if (diff > 0.012) {
      float penumbra = (diff - 0.012) / max(frac, 0.32);
      occlusion = max(occlusion, penumbra * 1.35);
    }
  }

  return clamp(1.0 - clamp(occlusion, 0.0, 1.0) * shadowStrength * lodWeight, 0.42, 1.0);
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

  // Distance LOD: full millimeter POM/shadow detail < 2.2m, fade cleanly by 4.5m for high FPS
  float camDist = length(cameraPosition - vWorldPos);
  float lodWeight = 1.0 - smoothstep(2.2, 4.5, camDist);

  vec2 uvDx = dFdx(vUv);
  vec2 uvDy = dFdy(vUv);
  vec2 texSize = vec2(textureSize(uDataMap, 0));
  float maxDeriv = max(length(uvDx * texSize), length(uvDy * texSize));
  float mipLod = clamp(log2(max(maxDeriv, 1.0)), 0.0, 4.0);

  float spotCos = dot(-L_world, normalize(uSpotDir));
  float spotFalloff = smoothstep(0.24, 0.82, spotCos);
  float atten = (uLightIntensity / (1.0 + 0.20 * dist * dist)) * mix(0.35, 1.0, spotFalloff);

  bool isLabMode = (uMode > 1.5 && uMode < 2.5);
  bool isV2Mode  = (uMode >= 2.5);

  vec2 uv = vUv;
  if (isLabMode && uLabPomMeters > 0.0001) {
    uv = parallaxOcclusionMapping(vUv, V_ts, uLabPomMeters, mipLod, lodWeight);
  } else if (isV2Mode) {
    uv = parallaxOcclusionMapping(vUv, V_ts, uPomMeters, mipLod, lodWeight);
  }

  vec4 data = textureLod(uDataMap, uv, mipLod);
  float heightVal = data.r;
  float baseRough = data.g;
  float cavityAO  = data.b;
  float coatMask  = data.a;

  vec3 albedo = textureGrad(uAlbedoMap, uv, uvDx, uvDy).rgb;

  float normalAmp = isV2Mode
    ? mix(0.80, 1.42, clamp(uPomMeters / 0.008, 0.0, 1.0))
    : (isLabMode ? uLabNormalAmp : 0.65);
  vec3 nSample = textureGrad(uNormalMap, uv, uvDx, uvDy).rgb * 2.0 - 1.0;
  vec3 N_ts = normalize(vec3(nSample.x * normalAmp, nSample.y * normalAmp, max(0.28, nSample.z)));

  // Valve Specular Anti-Aliasing
  vec3 dndu = dFdx(N_ts);
  vec3 dndv = dFdy(N_ts);
  float variance = clamp(dot(dndu, dndu) + dot(dndv, dndv), 0.0, 0.45);
  float kernelRough2 = min(1.8 * variance, 0.14);
  float aaRough = sqrt(clamp(baseRough * baseRough + kernelRough2, 0.05, 1.0));

  vec3 H_ts = normalize(L_ts + V_ts);
  float NdotL = max(dot(N_ts, L_ts), 0.0);
  float NdotV = max(dot(N_ts, V_ts), 0.001);
  float NdotH = max(dot(N_ts, H_ts), 0.0);
  float VdotH = max(dot(V_ts, H_ts), 0.0);

  // Mode 1: Basic PBR baseline
  if (uMode < 1.5) {
    float a2 = aaRough * aaRough;
    float F = F_Schlick(VdotH, 0.04);
    float spec = D_GGX(NdotH, a2) * V_SmithGGX(NdotV, NdotL, a2) * F * NdotL;
    vec3 diff = (albedo / PI) * (1.0 - F) * NdotL;
    vec3 amb = albedo * (0.18 + uAmbient * 0.50);
    vec3 col = amb + (diff * 2.6 + vec3(spec) * 0.85) * uLightColor * atten;
    fragColor = finalizeOutput(col);
    return;
  }

  // Mode 2: Modular Realistic Lab (exact Basic PBR foundation + independently toggleable physical layers)
  if (isLabMode) {
    float a2 = aaRough * aaRough;
    float F = F_Schlick(VdotH, 0.04);
    float spec = D_GGX(NdotH, a2) * V_SmithGGX(NdotV, NdotL, a2) * F * NdotL;
    vec3 diff = (albedo / PI) * (1.0 - F) * NdotL;
    vec3 amb = albedo * (0.18 + uAmbient * 0.50);

    // Optional A: Ultra-light pastel micro-shadow & cavity depth (won't double-darken source photo)
    vec3 shadowTint = vec3(1.0);
    float aoFactor = 1.0;
    if (uLabShadow > 0.001) {
      float shPom = max(uLabPomMeters, 0.0022);
      float sh = computeSelfShadow(uv, heightVal, L_ts, shPom, mipLod, lodWeight, uLabShadow);
      float softSh = mix(0.80, 1.0, sh);
      vec3 pastelBounce = albedo * 0.65 + vec3(0.18);
      shadowTint = mix(pastelBounce, vec3(1.0), softSh);
      aoFactor = mix(1.0 - 0.12 * uLabShadow, 1.0, smoothstep(0.12, 0.78, cavityAO));
    }

    // Optional B: Satin acrylic sheen (roughness 0.34-0.48 instead of glossy wet-paint 0.10)
    float satinSpec = 0.0;
    if (uLabSatin > 0.001) {
      vec3 nSatinSample = textureLod(uNormalMap, uv, max(mipLod, 0.9)).rgb * 2.0 - 1.0;
      vec3 N_satin = normalize(vec3(nSatinSample.x * normalAmp * 0.70, nSatinSample.y * normalAmp * 0.70, max(0.35, nSatinSample.z)));
      float NsDotL = max(dot(N_satin, L_ts), 0.0);
      float NsDotV = max(dot(N_satin, V_ts), 0.001);
      float NsDotH = max(dot(N_satin, H_ts), 0.0);
      float satinRough = mix(0.48, 0.34, coatMask);
      float aaSatinRough = sqrt(clamp(satinRough * satinRough + kernelRough2 * 0.4, 0.06, 1.0));
      float a2Satin = aaSatinRough * aaSatinRough;
      float F_satin = F_Schlick(VdotH, 0.04);
      satinSpec = D_GGX(NsDotH, a2Satin) * V_SmithGGX(NsDotV, NsDotL, a2Satin) * F_satin * NsDotL * uLabSatin * coatMask;
    }

    // Optional C: Grazing-only gallery wall reflection (~0 head-on, subtle airiness at 45-60 deg)
    vec3 grazingEnv = vec3(0.0);
    if (uLabFresnel > 0.001) {
      vec3 N_world = normalize(TBN * N_ts);
      vec3 R_world = reflect(-V_world, N_world);
      float grazing = pow(clamp(1.0 - NdotV, 0.0, 1.0), 3.6);
      vec3 envCol = evalGalleryEnv(R_world, 0.42);
      grazingEnv = envCol * grazing * uLabFresnel * (0.28 + 0.32 * coatMask) * aoFactor;
    }

    // Optional D: Restrained warm ridge SSS
    vec3 sssTerm = vec3(0.0);
    if (uLabSss > 0.001) {
      float lumLinear = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
      float ridgeMask = smoothstep(0.45, 0.90, heightVal) * smoothstep(0.25, 0.88, lumLinear);
      sssTerm = mix(albedo, vec3(1.0, 0.96, 0.92), 0.25) * ridgeMask * uLabSss * 0.14 * NdotL;
    }

    vec3 col = amb * aoFactor
             + grazingEnv
             + ((diff * 2.6 + sssTerm) * shadowTint + vec3(spec * 0.85 + satinSpec * 0.75) * mix(0.75, 1.0, shadowTint.r)) * uLightColor * atten;
    fragColor = finalizeOutput(col);
    return;
  }

  float selfShadow = computeSelfShadow(uv, heightVal, L_ts, uPomMeters, mipLod, lodWeight, uShadowStrength);

  // Clean Pastel Multi-Bounce Self-Shadow (luminous colored crevices, never muddy grey)
  vec3 bounceTint = albedo * (0.40 + 0.42 * albedo) + vec3(0.03, 0.025, 0.04);
  vec3 coloredShadow = mix(bounceTint, vec3(1.0), selfShadow);

  // Subtle Chromatic Wrap Diffuse (keeps crisp sculptural relief contrast) + Creamy Ridge SSS
  vec3 wrapRGB = vec3(0.18, 0.12, 0.08) * uSssStrength;
  vec3 wrapDiff = max(vec3(0.0), (vec3(dot(N_ts, L_ts)) + wrapRGB) / (vec3(1.0) + wrapRGB));

  float lumLinear = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 transDir = normalize(L_ts + N_ts * 0.45);
  float backScatter = pow(clamp(dot(V_ts, -transDir), 0.0, 1.0), 2.2);
  float ridgeMask = smoothstep(0.42, 0.90, heightVal) * smoothstep(0.22, 0.88, lumLinear);
  vec3 sssGlow = mix(albedo, vec3(1.0, 0.96, 0.91), 0.35) * ridgeMask * (0.35 + 0.65 * backScatter) * uSssStrength * 0.28;

  // Base Pigment GGX (crisp directional glint on knife-edge facets)
  float a2Base = aaRough * aaRough;
  float F_base = F_Schlick(VdotH, 0.04);
  float specBase = D_GGX(NdotH, a2Base) * V_SmithGGX(NdotV, NdotL, a2Base) * F_base * NdotL;

  // Sculpted Acrylic Clearcoat Layer (tracks brushstroke topography cleanly without plastic haze)
  vec3 nCoatSample = textureLod(uNormalMap, uv, max(mipLod, 0.85)).rgb * 2.0 - 1.0;
  vec3 N_coat = normalize(vec3(nCoatSample.x * normalAmp * 0.72, nCoatSample.y * normalAmp * 0.72, max(0.32, nCoatSample.z)));
  float NcDotL = max(dot(N_coat, L_ts), 0.0);
  float NcDotV = max(dot(N_coat, V_ts), 0.001);
  float NcDotH = max(dot(N_coat, H_ts), 0.0);

  float coatRough = mix(0.25, 0.10, coatMask);
  float aaCoatRough = sqrt(clamp(coatRough * coatRough + kernelRough2 * 0.45, 0.015, 1.0));
  float a2Coat = aaCoatRough * aaCoatRough;
  float F_coat = F_Schlick(VdotH, 0.045);
  float coatWeight = uClearcoat * coatMask;
  float specCoat = D_GGX(NcDotH, a2Coat) * V_SmithGGX(NcDotV, NcDotL, a2Coat) * F_coat * NcDotL * coatWeight;

  float diffuseEnergy = (1.0 - F_base) * (1.0 - F_coat * coatWeight * 0.55);
  vec3 directDiffuse = (albedo * wrapDiff * diffuseEnergy * 1.12 + sssGlow) * uLightColor * atten * coloredShadow;
  vec3 directSpec = uLightColor * (specBase * 1.15 + specCoat * 1.9) * atten * mix(0.55, 1.0, selfShadow);

  vec3 N_coat_world = normalize(TBN * N_coat);
  vec3 R_world = reflect(-V_world, N_coat_world);
  vec3 envRefl = evalGalleryEnv(R_world, aaCoatRough);
  float F_env = F_Schlick(NcDotV, 0.04);

  float aoTerm = mix(0.84, 1.0, smoothstep(0.10, 0.78, cavityAO));
  vec3 ambientDiffuse = albedo * (0.16 + uAmbient * 0.50) * aoTerm;
  vec3 ambientSpec = envRefl * F_env * (0.09 + coatWeight * 0.22) * (0.35 + uAmbient * 0.55) * aoTerm;

  vec3 finalColor = ambientDiffuse + ambientSpec + directDiffuse + directSpec;
  fragColor = finalizeOutput(finalColor);
}
