export function generateDemoPainting(preset: string, width = 800, height = 600): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;

  // Deterministic pseudo-random per preset
  let seed = 0;
  for (let i = 0; i < preset.length; i++) seed = (seed * 31 + preset.charCodeAt(i)) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const palettes: Record<string, string[]> = {
    'demo:pastel-swirl':    ['#4f64ba', '#f8b4d9', '#fff6d6', '#ffd257', '#1c42b8', '#ff3a9e'],
    'demo:mini-violet':     ['#24163b', '#8d5be0', '#ffd8ec', '#fff5cc', '#c77dff', '#ff85b3'],
    'demo:mini-peach':      ['#ffe5ec', '#ffb3c6', '#fff6df', '#c8d8ff', '#ff8fab', '#ffffff'],
    'demo:daisy-vertical':  ['#f7d0e0', '#fff7cc', '#d4f2a7', '#a8e6cf', '#ffffff', '#ffd166'],
    'demo:mini-sakura':     ['#ffdce8', '#fff4f7', '#ffc2d9', '#d8e2ff', '#ff99be', '#ffffff'],
    'demo:sunflower-square':['#d6f0ff', '#fff9d6', '#ffcf24', '#8ce0a8', '#ffffff', '#f4a261'],
    'demo:cobalt-cream':    ['#1b3b9c', '#5b39b8', '#fff8e6', '#ffd6e8', '#4ea8de', '#ffbe0b']
  };

  const pal = palettes[preset] ?? palettes['demo:pastel-swirl'];

  // Soft pastel backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, pal[0]);
  bg.addColorStop(0.42, pal[1]);
  bg.addColorStop(0.76, pal[2]);
  bg.addColorStop(1, pal[4]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Sculptural impasto arcs
  const arcCount = 10;
  for (let i = 0; i < arcCount; i++) {
    const cx = width * (0.2 + rand() * 0.6);
    const cy = height * (0.2 + rand() * 0.6);
    const r = Math.min(width, height) * (0.16 + rand() * 0.36);
    const a0 = rand() * Math.PI * 2;
    const a1 = a0 + 0.9 + rand() * 1.6;
    const lw = Math.min(width, height) * (0.045 + rand() * 0.06);
    const col = pal[Math.floor(rand() * pal.length)];

    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx + 2, cy + 3, r, a0, a1);
    ctx.strokeStyle = 'rgba(65, 45, 85, 0.14)';
    ctx.lineWidth = lw;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx - 1.5, cy - 2, r - lw * 0.22, a0 + 0.04, a1 - 0.04);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = Math.max(2, lw * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  // Creamy puff clouds / floral impasto blobs
  const blobCount = 14;
  for (let i = 0; i < blobCount; i++) {
    const x = width * (0.12 + rand() * 0.76);
    const y = height * (0.12 + rand() * 0.76);
    const rad = Math.min(width, height) * (0.045 + rand() * 0.09);
    const g = ctx.createRadialGradient(x - rad * 0.25, y - rad * 0.25, rad * 0.1, x, y, rad);
    g.addColorStop(0, '#fffef9');
    g.addColorStop(0.6, pal[1]);
    g.addColorStop(1, pal[2]);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = Math.max(2, rad * 0.1);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.stroke();
  }

  // Palette knife micro-strokes
  for (let i = 0; i < 190; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const len = 24 + rand() * 88;
    const ang = (rand() - 0.5) * 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + Math.cos(ang) * len * 0.5,
      y + Math.sin(ang) * len * 0.5 - 8,
      x + Math.cos(ang) * len,
      y + Math.sin(ang) * len
    );
    ctx.strokeStyle = rand() > 0.42 ? 'rgba(255,255,255,0.32)' : 'rgba(80,60,105,0.12)';
    ctx.lineWidth = 1.6 + rand() * 3.8;
    ctx.stroke();
  }

  return c;
}
