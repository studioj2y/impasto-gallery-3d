import type { ExtractWorkerRequest, ExtractWorkerResponse } from '../types/gallery';

function fastBoxBlur(input: Float32Array, w: number, h: number, radius: number, tmp: Float32Array): Float32Array {
  if (radius <= 0) return new Float32Array(input);
  const out = new Float32Array(w * h);
  const denom = radius * 2 + 1;

  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -radius; x <= radius; x++) {
      sum += input[row + Math.max(0, Math.min(w - 1, x))];
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / denom;
      const left = Math.max(0, Math.min(w - 1, x - radius));
      const right = Math.max(0, Math.min(w - 1, x + radius + 1));
      sum += input[row + right] - input[row + left];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) {
      sum += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / denom;
      const top = Math.max(0, Math.min(h - 1, y - radius));
      const bot = Math.max(0, Math.min(h - 1, y + radius + 1));
      sum += tmp[bot * w + x] - tmp[top * w + x];
    }
  }
  return out;
}

function computePercentiles(arr: Float32Array, lowPct: number, highPct: number): [number, number] {
  const step = Math.max(1, Math.floor(arr.length / 32768));
  const sample: number[] = [];
  for (let i = 0; i < arr.length; i += step) sample.push(arr[i]);
  sample.sort((a, b) => a - b);
  const lo = sample[Math.floor((sample.length - 1) * lowPct)];
  const hi = sample[Math.floor((sample.length - 1) * highPct)];
  return [lo, Math.max(lo + 0.001, hi)];
}

self.onmessage = (e: MessageEvent<ExtractWorkerRequest>) => {
  const { id, width: w, height: h, pixels, highFreqWeight: hfW, delightStrength: dl, canvasGrain: grainAmp } = e.data;
  const len = w * h;

  const lum = new Float32Array(len);
  const sat = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const r = pixels[i * 4] / 255;
    const g = pixels[i * 4 + 1] / 255;
    const b = pixels[i * 4 + 2] / 255;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sat[i] = maxC > 0.001 ? (maxC - minC) / maxC : 0;
  }

  const scratch = new Float32Array(len);

  // Mild 1px pre-denoise suppresses 8x8 JPEG mosquito noise on flat pastel areas
  const lumClean = fastBoxBlur(lum, w, h, 1, scratch);
  const blurFine = fastBoxBlur(lumClean, w, h, 2, scratch);
  const blurMid  = fastBoxBlur(lumClean, w, h, 9, scratch);
  const blurWide = fastBoxBlur(lumClean, w, h, 24, scratch);

  // 1. Hue-Preserving Soft-Shoulder De-lighted Albedo
  const albedo = new Uint8Array(len * 4);
  for (let i = 0; i < len; i++) {
    let r = pixels[i * 4] / 255;
    let g = pixels[i * 4 + 1] / 255;
    let b = pixels[i * 4 + 2] / 255;

    if (dl > 0.001) {
      const localSpike = Math.max(0, lum[i] - blurMid[i] - 0.055);
      const glareFactor = 1.0 - localSpike * 0.62 * dl;
      const wideGain = 1.0 + (0.54 - blurWide[i]) * 0.20 * dl;
      let scale = Math.max(0.74, Math.min(1.20, glareFactor * wideGain));

      const maxC = Math.max(r, g, b);
      if (maxC * scale > 0.985) {
        const targetMax = 1.0 - 0.015 * Math.exp(-(maxC * scale - 0.985) * 4.0);
        scale = targetMax / Math.max(0.001, maxC);
      }
      r *= scale; g *= scale; b *= scale;
    }

    albedo[i * 4]     = Math.round(Math.max(0, Math.min(1, r)) * 255);
    albedo[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    albedo[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    albedo[i * 4 + 3] = 255;
  }

  // 2. Frequency-Separated Height (Anti-Dark-Collapse + JPEG Soft-Thresholding)
  const heightRaw = new Float32Array(len);
  const edgeField = new Float32Array(len);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const ridgeFine = lumClean[idx] - blurFine[idx];
      const ridgeMid  = blurFine[idx] - blurMid[idx];

      const xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1);
      const yt = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);
      const gx = lumClean[y * w + xr] - lumClean[y * w + xl];
      const gy = lumClean[yb * w + x] - lumClean[yt * w + x];
      const edgeMag = Math.sqrt(gx * gx + gy * gy);
      // Soft deadzone eliminates low-amplitude JPEG 8x8 block boundaries
      const cleanEdge = Math.max(0, edgeMag - 0.012);
      edgeField[idx] = cleanEdge;

      const weave = (Math.sin(x * 0.95) * Math.sin(y * 0.95)) * 0.028 * grainAmp;
      const localRelief = ridgeFine * 1.85 + ridgeMid * 1.65 + cleanEdge * 0.68;
      const globalLum = (lumClean[idx] - 0.5) * 0.70;
      heightRaw[idx] = 0.5 + localRelief * hfW + globalLum * (1.0 - hfW) + weave;
    }
  }

  const [pLo, pHi] = computePercentiles(heightRaw, 0.02, 0.98);
  const pRange = pHi - pLo;
  const heightNorm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    heightNorm[i] = Math.max(0, Math.min(1, (heightRaw[i] - pLo) / pRange));
  }

  // Single gentle smooth preserves crisp palette-knife ridges instead of over-softening them
  const heightSmooth = fastBoxBlur(heightNorm, w, h, 1, scratch);
  const heightBroad  = fastBoxBlur(heightSmooth, w, h, 7, scratch);

  // 3. Scharr Normal + Packed RGBA DataMap
  const normal = new Uint8Array(len * 4);
  const data = new Uint8Array(len * 4);
  const normalStrength = 3.2;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const hVal = heightSmooth[idx];

      const xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1);
      const yt = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);

      const tl = heightSmooth[yt * w + xl];
      const t  = heightSmooth[yt * w + x];
      const tr = heightSmooth[yt * w + xr];
      const l  = heightSmooth[y  * w + xl];
      const r  = heightSmooth[y  * w + xr];
      const bl = heightSmooth[yb * w + xl];
      const b  = heightSmooth[yb * w + x];
      const br = heightSmooth[yb * w + xr];

      const dX = (3 * tr + 10 * r + 3 * br) - (3 * tl + 10 * l + 3 * bl);
      const dY = (3 * bl + 10 * b + 3 * br) - (3 * tl + 10 * t + 3 * tr);

      let nx = -(dX / 16.0) * normalStrength;
      let ny =  (dY / 16.0) * normalStrength;
      let nz =  1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen; ny *= invLen; nz *= invLen;

      normal[idx * 4]     = Math.round((nx * 0.5 + 0.5) * 255);
      normal[idx * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[idx * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[idx * 4 + 3] = 255;

      const rough = Math.max(0.26, Math.min(0.90, 0.82 - hVal * 0.44 + edgeField[idx] * 0.16));
      const cavity = Math.max(0.05, Math.min(1.0, 0.58 + (hVal - heightBroad[idx]) * 2.4));
      const coatMask = Math.max(0.15, Math.min(1.0, 0.28 + hVal * 0.52 + sat[idx] * 0.20));

      data[idx * 4]     = Math.round(hVal * 255);
      data[idx * 4 + 1] = Math.round(rough * 255);
      data[idx * 4 + 2] = Math.round(cavity * 255);
      data[idx * 4 + 3] = Math.round(coatMask * 255);
    }
  }

  const response: ExtractWorkerResponse = { id, width: w, height: h, albedo, normal, data };
  self.postMessage(response, [albedo.buffer, normal.buffer, data.buffer]);
};
