import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ArtworkEntity } from './ArtworkEntity';
import type { DoorConfig, GalleryConfig, GalleryMood, WallId } from '../types/gallery';

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileableNoise2D(x: number, y: number, period: number, seed: number): number {
  const gx = x * period;
  const gy = y * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const a = hash2D(ix0, iy0, seed);
  const b = hash2D(ix1, iy0, seed);
  const c = hash2D(ix0, iy1, seed);
  const d = hash2D(ix1, iy1, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function createWallSurfaceMaps(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const bmpCanvas = document.createElement('canvas');
  bmpCanvas.width = size; bmpCanvas.height = size;
  const bmpCtx = bmpCanvas.getContext('2d')!;
  const bmpImg = bmpCtx.createImageData(size, size);

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = size; rghCanvas.height = size;
  const rghCtx = rghCanvas.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  // Multi-scale mineral lime plaster / fine matte cardstock & velvet fiber tooth
  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const broad = tileableNoise2D(nx, ny, 4, 11);
      const mid   = tileableNoise2D(nx, ny, 16, 23);
      const fine  = tileableNoise2D(nx, ny, 64, 37);
      const fiberH = tileableNoise2D(nx, ny * 2.0, 96, 53);
      const micro = hash2D(x, y, 71);

      // Subtle architectural plaster movement + tactile matte paper/velvet fiber grain
      const height = 0.44 * broad + 0.24 * mid + 0.16 * fine + 0.10 * fiberH + 0.06 * micro;
      const idx = (y * size + x) * 4;

      // High-key neutral albedo (tinted cleanly by wallMat.color for both White Cube & Velvet Charcoal)
      const baseLum = Math.round((0.915 + (height - 0.5) * 0.095) * 255);
      colImg.data[idx]     = Math.min(255, baseLum);
      colImg.data[idx + 1] = Math.min(255, baseLum);
      colImg.data[idx + 2] = Math.min(255, baseLum);
      colImg.data[idx + 3] = 255;

      const bmpVal = Math.round(Math.max(0, Math.min(1, 0.25 + height * 0.72)) * 255);
      bmpImg.data[idx]     = bmpVal;
      bmpImg.data[idx + 1] = bmpVal;
      bmpImg.data[idx + 2] = bmpVal;
      bmpImg.data[idx + 3] = 255;

      const rghVal = Math.round((0.88 + (1.0 - height) * 0.11) * 255);
      rghImg.data[idx]     = rghVal;
      rghImg.data[idx + 1] = rghVal;
      rghImg.data[idx + 2] = rghVal;
      rghImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  bmpCtx.putImageData(bmpImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3.5, 1.8);
    tex.anisotropy = maxAniso;
    return tex;
  };

  return {
    map: setup(colCanvas, true),
    bumpMap: setup(bmpCanvas, false),
    roughnessMap: setup(rghCanvas, false)
  };
}

function createDarkSlateFloorMaps(maxAniso: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = size; rghCanvas.height = size;
  const rghCtx = rghCanvas.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  const bmpCanvas = document.createElement('canvas');
  bmpCanvas.width = size; bmpCanvas.height = size;
  const bmpCtx = bmpCanvas.getContext('2d')!;
  const bmpImg = bmpCtx.createImageData(size, size);

  const half = size / 2;
  // Subtle per-slab natural stone tone variation (2x2 large-format museum basalt slabs)
  const slabTone = [0.97, 1.03, 1.01, 0.96];

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    const sy = y < half ? 0 : 1;
    const distY = Math.min(y % half, half - (y % half));
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const sx = x < half ? 0 : 1;
      const distX = Math.min(x % half, half - (x % half));
      const seamDist = Math.min(distX, distY);

      const slabIdx = sy * 2 + sx;
      const tone = slabTone[slabIdx];

      const cloud = tileableNoise2D(nx, ny, 4, 101);
      const vein  = tileableNoise2D(nx * 1.0 + cloud * 0.14, ny * 1.0 + cloud * 0.14, 10, 113);
      const grain = tileableNoise2D(nx, ny, 40, 127);
      const speck = hash2D(x, y, 139);

      const stone = (0.48 * cloud + 0.28 * vein + 0.16 * grain + 0.08 * speck);

      // Recessed architectural grout joint (0..2px core + 3..4px micro bevel)
      const isGrout = seamDist <= 1;
      const isBevel = seamDist === 2 || seamDist === 3;

      let lum = (0.34 + (stone - 0.5) * 0.13) * tone;
      let rough = 0.44 + (1.0 - stone) * 0.24;
      let bump = 0.42 + stone * 0.40;

      if (isGrout) {
        lum *= 0.58;
        rough = 0.92;
        bump = 0.08;
      } else if (isBevel) {
        lum *= 0.88;
        rough = 0.70;
        bump = 0.28;
      }

      const idx = (y * size + x) * 4;
      const r = Math.round(Math.max(0, Math.min(1, lum * 0.98)) * 255);
      const g = Math.round(Math.max(0, Math.min(1, lum * 1.00)) * 255);
      const b = Math.round(Math.max(0, Math.min(1, lum * 1.04)) * 255);
      colImg.data[idx]     = r;
      colImg.data[idx + 1] = g;
      colImg.data[idx + 2] = b;
      colImg.data[idx + 3] = 255;

      const rv = Math.round(Math.max(0, Math.min(1, rough)) * 255);
      rghImg.data[idx]     = rv;
      rghImg.data[idx + 1] = rv;
      rghImg.data[idx + 2] = rv;
      rghImg.data[idx + 3] = 255;

      const bv = Math.round(Math.max(0, Math.min(1, bump)) * 255);
      bmpImg.data[idx]     = bv;
      bmpImg.data[idx + 1] = bv;
      bmpImg.data[idx + 2] = bv;
      bmpImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);
  bmpCtx.putImageData(bmpImg, 0, 0);

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4.5, 4.0);
    tex.anisotropy = maxAniso;
    return tex;
  };

  return {
    map: setup(colCanvas, true),
    roughnessMap: setup(rghCanvas, false),
    bumpMap: setup(bmpCanvas, false)
  };
}

function applyWallArchitecturalAO(geom: THREE.PlaneGeometry, width: number, height: number) {
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const u = Math.abs(pos.getX(i) / halfW); // 0 center -> 1 room corner
    const v = (pos.getY(i) + halfH) / height; // 0 floor -> 1 ceiling

    const cornerAO = 1.0 - 0.14 * Math.pow(Math.max(0, (u - 0.62) / 0.38), 2.0);
    const floorAO  = 1.0 - 0.13 * Math.pow(Math.max(0, (0.20 - v) / 0.20), 2.0);
    const ceilAO   = 1.0 - 0.11 * Math.pow(Math.max(0, (v - 0.85) / 0.15), 2.0);
    // Subtle museum gallery wall-wash band centered around artwork eye-level
    const wash = 0.94 + 0.08 * Math.exp(-Math.pow((v - 0.55) / 0.34, 2.0));
    const shade = cornerAO * floorAO * ceilAO * wash;

    colors[i * 3]     = shade;
    colors[i * 3 + 1] = shade * 0.996;
    colors[i * 3 + 2] = shade * 0.992;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function applyFloorEdgeAO(geom: THREE.PlaneGeometry, width: number, depth: number) {
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const ux = Math.abs(pos.getX(i) / halfW);
    const uy = Math.abs(pos.getY(i) / halfD);
    const edge = Math.max(ux, uy);
    const shade = 1.0 - 0.16 * Math.pow(Math.max(0, (edge - 0.68) / 0.32), 2.0);

    colors[i * 3]     = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function createWalnutWoodMaps(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d')!;
  const colImg = colCtx.createImageData(size, size);

  const bmpCanvas = document.createElement('canvas');
  bmpCanvas.width = size; bmpCanvas.height = size;
  const bmpCtx = bmpCanvas.getContext('2d')!;
  const bmpImg = bmpCtx.createImageData(size, size);

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = size; rghCanvas.height = size;
  const rghCtx = rghCanvas.getContext('2d')!;
  const rghImg = rghCtx.createImageData(size, size);

  // Seamless warm American walnut fine wood grain along X axis
  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const warp = tileableNoise2D(nx, ny, 3, 211) * 0.25;
      const ring = Math.sin((ny * 14 + warp * 8) * Math.PI * 2) * 0.5 + 0.5;
      const fiber = tileableNoise2D(nx, ny * 6, 16, 223);
      const pore = hash2D(x, y, 229);
      const tone = 0.52 * ring + 0.36 * fiber + 0.12 * pore;

      const idx = (y * size + x) * 4;
      colImg.data[idx]     = Math.round((0.30 + tone * 0.16) * 255);
      colImg.data[idx + 1] = Math.round((0.21 + tone * 0.12) * 255);
      colImg.data[idx + 2] = Math.round((0.15 + tone * 0.08) * 255);
      colImg.data[idx + 3] = 255;

      const bv = Math.round((0.30 + tone * 0.55) * 255);
      bmpImg.data[idx] = bmpImg.data[idx + 1] = bmpImg.data[idx + 2] = bv;
      bmpImg.data[idx + 3] = 255;

      const rv = Math.round((0.46 + (1 - tone) * 0.24) * 255);
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rv;
      rghImg.data[idx + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  bmpCtx.putImageData(bmpImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2.0, 1.0);
    tex.anisotropy = maxAniso;
    return tex;
  };

  return {
    map: setup(colCanvas, true),
    bumpMap: setup(bmpCanvas, false),
    roughnessMap: setup(rghCanvas, false)
  };
}

function createBenchShadowTex(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
  ctx.shadowBlur = 32;
  ctx.fillRect(36, 56, size - 72, size - 112);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltGallery {
  roomGroup: THREE.Group;
  floorMesh: THREE.Mesh;
  artworks: ArtworkEntity[];
  interactiveMeshes: THREE.Object3D[];
  obstacles: ObstacleBox[];
  applyMood: (mood: GalleryMood) => void;
  dispose: () => void;
}

export function buildGalleryRoom(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  config: GalleryConfig
): BuiltGallery {
  const { width: W, depth: D, height: H } = config.room;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const roomGroup = new THREE.Group();
  scene.add(roomGroup);

  // Subtle prefiltered architectural Room IBL (baked once at boot, zero runtime overhead)
  let envTex: THREE.Texture | null = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTex;
    roomEnv.dispose();
    pmrem.dispose();
  } catch (err) {
    console.warn('PMREM environment fallback:', err);
  }

  const wallMaps = createWallSurfaceMaps(maxAniso);
  // MeshPhysicalMaterial with Charlie sheen: mineral lime plaster in White Cube,
  // tactile charcoal velvet / fine black cardstock in Velvet Night mode!
  const wallMat = new THREE.MeshPhysicalMaterial({
    map: wallMaps.map,
    bumpMap: wallMaps.bumpMap,
    bumpScale: 0.004,
    roughnessMap: wallMaps.roughnessMap,
    color: new THREE.Color('#efeee9'),
    roughness: 0.94,
    metalness: 0.0,
    sheen: 0.06,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color('#ffffff'),
    vertexColors: true,
    envMapIntensity: 0.18
  });

  const ceilMat = new THREE.MeshStandardMaterial({
    map: wallMaps.map,
    color: new THREE.Color('#e4e4e2'),
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.14
  });

  const floorMaps = createDarkSlateFloorMaps(maxAniso);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorMaps.map,
    roughnessMap: floorMaps.roughnessMap,
    bumpMap: floorMaps.bumpMap,
    bumpScale: 0.007,
    color: new THREE.Color('#c8cbd0'),
    roughness: 0.62,
    metalness: 0.06,
    vertexColors: true,
    envMapIntensity: 0.42
  });

  // Floor (subdivided for subtle wall-edge contact AO)
  const floorGeom = new THREE.PlaneGeometry(W, D, 12, 12);
  applyFloorEdgeAO(floorGeom, W, D);
  const floorMesh = new THREE.Mesh(floorGeom, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.userData = { type: 'floor' };
  roomGroup.add(floorMesh);

  // Ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  roomGroup.add(ceiling);

  // Four Walls (subdivided for baked architectural corner AO & museum wall-wash gradient)
  const wallSpecs: Array<{ w: number; pos: [number, number, number]; rotY: number }> = [
    { w: W, pos: [0, H / 2, -D / 2], rotY: 0 },            // North
    { w: W, pos: [0, H / 2,  D / 2], rotY: Math.PI },      // South
    { w: D, pos: [-W / 2, H / 2, 0], rotY: Math.PI / 2 },  // West
    { w: D, pos: [ W / 2, H / 2, 0], rotY: -Math.PI / 2 }  // East
  ];
  for (const ws of wallSpecs) {
    const geom = new THREE.PlaneGeometry(ws.w, H, 12, 8);
    applyWallArchitecturalAO(geom, ws.w, H);
    const m = new THREE.Mesh(geom, wallMat);
    m.position.set(...ws.pos);
    m.rotation.y = ws.rotY;
    roomGroup.add(m);
  }

  // Architectural 4-Wall Recessed Baseboard Trim + Shadow Reveal Line
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xc9cacd,
    roughness: 0.78,
    metalness: 0.05,
    envMapIntensity: 0.25
  });
  const revealMat = new THREE.MeshStandardMaterial({
    color: 0x26282e,
    roughness: 0.95,
    metalness: 0.0
  });
  const trimH = 0.062;
  const trimD = 0.014;
  const addBaseboard = (len: number, pos: [number, number, number], rotY: number) => {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(len, trimH, trimD), trimMat);
    board.position.set(0, trimH * 0.5, trimD * 0.5);
    g.add(board);
    // Thin recessed shadow reveal groove directly above baseboard
    const reveal = new THREE.Mesh(new THREE.BoxGeometry(len, 0.008, 0.004), revealMat);
    reveal.position.set(0, trimH + 0.004, 0.002);
    g.add(reveal);
    g.position.set(...pos);
    g.rotation.y = rotY;
    roomGroup.add(g);
  };
  addBaseboard(W, [0, 0, -D / 2], 0);
  addBaseboard(W, [0, 0,  D / 2], Math.PI);
  addBaseboard(D, [-W / 2, 0, 0], Math.PI / 2);
  addBaseboard(D, [ W / 2, 0, 0], -Math.PI / 2);

  // Subtle Brushed-Metal Architectural Ceiling Lighting Track Rails
  const trackMat = new THREE.MeshStandardMaterial({
    color: 0xd0d2d6,
    roughness: 0.38,
    metalness: 0.52,
    envMapIntensity: 0.65
  });
  const trackInset = 1.35;
  const railNorth = new THREE.Mesh(new THREE.BoxGeometry(W - 1.5, 0.032, 0.044), trackMat);
  railNorth.position.set(0, H - 0.022, -D / 2 + trackInset);
  roomGroup.add(railNorth);

  const railWest = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.032, D - 1.5), trackMat);
  railWest.position.set(-W / 2 + trackInset, H - 0.022, 0);
  roomGroup.add(railWest);

  const railEast = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.032, D - 1.5), trackMat);
  railEast.position.set(W / 2 - trackInset, H - 0.022, 0);
  roomGroup.add(railEast);

  // Helper to place objects cleanly onto any wall
  const placeOnWall = (obj: THREE.Object3D, wall: WallId, offsetX: number, centerY: number) => {
    if (wall === 'north') {
      obj.position.set(offsetX, centerY, -D / 2);
      obj.rotation.y = 0;
    } else if (wall === 'south') {
      obj.position.set(-offsetX, centerY, D / 2);
      obj.rotation.y = Math.PI;
    } else if (wall === 'west') {
      obj.position.set(-W / 2, centerY, offsetX);
      obj.rotation.y = Math.PI / 2;
    } else if (wall === 'east') {
      obj.position.set(W / 2, centerY, -offsetX);
      obj.rotation.y = -Math.PI / 2;
    }
  };

  // Phase 2 Reserved Side Door (Clean Flush Architectural Door)
  const interactiveMeshes: THREE.Object3D[] = [];
  const doorMat = new THREE.MeshStandardMaterial({ color: 0xdedfe2, roughness: 0.72, metalness: 0.04 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3b3e45, roughness: 0.55, metalness: 0.25 });
  const slitMat = new THREE.MeshBasicMaterial({ color: 0xfff0d4 });

  for (const dCfg of (config.doors ?? []) as DoorConfig[]) {
    const doorGroup = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(dCfg.width + 0.07, dCfg.height + 0.04, 0.04), frameMat);
    frame.position.z = 0.02;
    doorGroup.add(frame);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(dCfg.width, dCfg.height, 0.045), doorMat);
    panel.position.z = 0.024;
    panel.userData = { type: 'door', doorId: dCfg.id, label: dCfg.label };
    doorGroup.add(panel);
    interactiveMeshes.push(panel);

    // Subtle warm light slit on vertical edge
    const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.014, dCfg.height - 0.1), slitMat);
    slit.position.set(-dCfg.width * 0.5 + 0.02, 0, 0.048);
    doorGroup.add(slit);

    // Minimal stainless handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.05), frameMat);
    handle.position.set(-dCfg.width * 0.38, -0.05, 0.065);
    doorGroup.add(handle);

    placeOnWall(doorGroup, dCfg.wall, dCfg.offsetX, dCfg.height * 0.5);
    roomGroup.add(doorGroup);
  }

  // Mount All Artworks from Config
  const artworks: ArtworkEntity[] = [];
  const fixtureMat = new THREE.MeshStandardMaterial({
    color: 0xe2e3e6,
    roughness: 0.36,
    metalness: 0.45,
    envMapIntensity: 0.65
  });
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff2dc });

  for (const artCfg of config.artworks) {
    const entity = new ArtworkEntity(artCfg, maxAniso);
    placeOnWall(entity.group, artCfg.wall, artCfg.offsetX, artCfg.centerY);
    roomGroup.add(entity.group);
    entity.syncWorldTransforms(H);

    // Refined two-part cylinder track spotlight fixture + warm lens face aimed at the artwork
    const fixtureGroup = new THREE.Group();
    fixtureGroup.position.copy(entity.defaultLightPos);
    fixtureGroup.position.y = H - 0.11;
    fixtureGroup.lookAt(entity.worldCenter);

    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.036, 0.135, 16), fixtureMat);
    hood.rotateX(Math.PI / 2);
    fixtureGroup.add(hood);

    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.028, 14), lensMat);
    lens.position.z = 0.068;
    fixtureGroup.add(lens);

    roomGroup.add(fixtureGroup);

    artworks.push(entity);
    interactiveMeshes.push(entity.canvasMesh);
  }

  // Minimalist Architectural Gallery Bench (Warm Walnut Slab + Dark Stone Plinths)
  // Provides human-scale reference in lower foreground without obstructing main North wall artworks
  const benchGroup = new THREE.Group();
  const benchW = 1.84;
  const benchD = 0.50;
  const benchH = 0.43;
  const benchPosX = 0.0;
  const benchPosZ = 0.78;
  benchGroup.position.set(benchPosX, 0, benchPosZ);

  const walnutMaps = createWalnutWoodMaps(maxAniso);
  const benchTopMat = new THREE.MeshStandardMaterial({
    map: walnutMaps.map,
    bumpMap: walnutMaps.bumpMap,
    bumpScale: 0.003,
    roughnessMap: walnutMaps.roughnessMap,
    color: new THREE.Color('#d8c7b6'),
    roughness: 0.56,
    metalness: 0.02,
    envMapIntensity: 0.42
  });
  const benchLegMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2c2d33'),
    roughness: 0.72,
    metalness: 0.16,
    envMapIntensity: 0.38
  });

  const seatThick = 0.064;
  const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(benchW, seatThick, benchD), benchTopMat);
  seatMesh.position.y = benchH - seatThick * 0.5;
  benchGroup.add(seatMesh);

  // Subtle recessed underside shadow rail
  const underRail = new THREE.Mesh(
    new THREE.BoxGeometry(benchW - 0.18, 0.028, benchD - 0.14),
    benchLegMat
  );
  underRail.position.y = benchH - seatThick - 0.014;
  benchGroup.add(underRail);

  // Two sculptural architectural plinth legs
  const legH = benchH - seatThick;
  const legGeom = new THREE.BoxGeometry(0.11, legH, benchD - 0.09);
  for (const sx of [-0.62, 0.62]) {
    const leg = new THREE.Mesh(legGeom, benchLegMat);
    leg.position.set(sx, legH * 0.5, 0);
    benchGroup.add(leg);
  }

  // Soft rectangular contact shadow on basalt floor
  const benchShadowTex = createBenchShadowTex();
  const benchShadowMat = new THREE.MeshBasicMaterial({
    map: benchShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.62
  });
  const benchShadow = new THREE.Mesh(new THREE.PlaneGeometry(benchW + 0.46, benchD + 0.46), benchShadowMat);
  benchShadow.rotation.x = -Math.PI / 2;
  benchShadow.position.y = 0.004;
  benchGroup.add(benchShadow);

  roomGroup.add(benchGroup);

  const obstacles: ObstacleBox[] = [
    {
      minX: benchPosX - benchW * 0.5 - 0.34,
      maxX: benchPosX + benchW * 0.5 + 0.34,
      minZ: benchPosZ - benchD * 0.5 - 0.34,
      maxZ: benchPosZ + benchD * 0.5 + 0.34
    }
  ];

  // Room Lighting Rig (Balanced museum gallery wash for walls & honed floor)
  const hemiLight = new THREE.HemisphereLight(0xf6f7fa, 0x3b3d44, 1.05);
  scene.add(hemiLight);

  const wallWashLights: THREE.PointLight[] = [
    new THREE.PointLight(0xfff7ec, 6.2, 12, 1.35),
    new THREE.PointLight(0xfff7ec, 5.2, 12, 1.35),
    new THREE.PointLight(0xfff7ec, 5.2, 12, 1.35),
    new THREE.PointLight(0xfff8f0, 2.6, 12, 1.4)
  ];
  wallWashLights[0].position.set(0, H - 0.45, -D / 2 + 1.85);      // North main wall wash
  wallWashLights[1].position.set(-W / 2 + 1.85, H - 0.45, -0.3);   // West wall wash
  wallWashLights[2].position.set( W / 2 - 1.85, H - 0.45, -0.5);   // East wall wash
  wallWashLights[3].position.set(0, H - 0.55, D / 2 - 1.9);        // Soft center/south fill
  wallWashLights.forEach(l => scene.add(l));

  // Mood Switcher (Warm White Cube Plaster vs Tactile Charcoal Velvet / Black-Cardstock Gallery)
  const applyMood = (mood: GalleryMood) => {
    const isWC = mood === 'whitecube';
    scene.background = new THREE.Color(isWC ? 0xdcdcd9 : 0x222127);
    scene.fog = new THREE.FogExp2(isWC ? 0xdcdcd9 : 0x222127, isWC ? 0.014 : 0.020);

    // Wall: White-Cube warm lime plaster vs Charcoal Velvet / Black Cardstock with Charlie sheen
    wallMat.color.set(isWC ? '#efeee9' : '#35343c');
    wallMat.bumpScale = isWC ? 0.004 : 0.0068;
    wallMat.roughness = isWC ? 0.94 : 0.96;
    wallMat.sheen = isWC ? 0.06 : 0.58;
    wallMat.sheenRoughness = isWC ? 0.82 : 0.74;
    wallMat.sheenColor.set(isWC ? '#ffffff' : '#787485');
    wallMat.envMapIntensity = isWC ? 0.18 : 0.24;

    ceilMat.color.set(isWC ? '#e4e4e2' : '#27262d');
    floorMat.color.set(isWC ? '#c8cbd0' : '#646670');
    floorMat.envMapIntensity = isWC ? 0.42 : 0.36;
    trimMat.color.set(isWC ? '#c9cacd' : '#2c2b32');
    doorMat.color.set(isWC ? '#dedfe2' : '#323139');
    trackMat.color.set(isWC ? '#d0d2d6' : '#3d3e46');
    fixtureMat.color.set(isWC ? '#e2e3e6' : '#40424a');
    benchTopMat.color.set(isWC ? '#d8c7b6' : '#c0ad9a');
    benchLegMat.color.set(isWC ? '#2c2d33' : '#25242b');
    benchShadowMat.opacity = isWC ? 0.60 : 0.78;

    hemiLight.intensity = isWC ? 1.06 : 0.58;
    hemiLight.color.set(isWC ? 0xf8f7f4 : 0xebe6df);
    hemiLight.groundColor.set(isWC ? 0x484a52 : 0x34333c);

    wallWashLights.forEach((l, idx) => {
      if (isWC) {
        l.intensity = idx === 0 ? 6.2 : (idx === 3 ? 2.6 : 5.0);
        l.color.set(0xfff8ef);
      } else {
        // Warm grazing museum wash lifts charcoal cardstock/velvet texture without crushing to black
        l.intensity = idx === 0 ? 5.2 : (idx === 3 ? 2.2 : 4.2);
        l.color.set(0xffe7cc);
      }
    });

    artworks.forEach(a => a.setMoodStyle(isWC));
  };

  const dispose = () => {
    artworks.forEach(a => a.dispose());
    const artworkGroups = new Set<THREE.Object3D>(artworks.map(a => a.group));
    const disposedMats = new Set<THREE.Material>();
    roomGroup.traverse((obj) => {
      if (artworkGroups.has(obj)) return;
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
    wallMaps.map.dispose();
    wallMaps.bumpMap.dispose();
    wallMaps.roughnessMap.dispose();
    floorMaps.map.dispose();
    floorMaps.roughnessMap.dispose();
    floorMaps.bumpMap.dispose();
    walnutMaps.map.dispose();
    walnutMaps.bumpMap.dispose();
    walnutMaps.roughnessMap.dispose();
    benchShadowTex.dispose();
    if (envTex) {
      if (scene.environment === envTex) scene.environment = null;
      envTex.dispose();
      envTex = null;
    }
    scene.remove(roomGroup);
    scene.remove(hemiLight);
    wallWashLights.forEach(l => scene.remove(l));
  };

  return { roomGroup, floorMesh, artworks, interactiveMeshes, obstacles, applyMood, dispose };
}
