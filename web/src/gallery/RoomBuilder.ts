import * as THREE from 'three';
import { ArtworkEntity } from './ArtworkEntity';
import type { DoorConfig, GalleryConfig, GalleryMood, WallId } from '../types/gallery';

function createPlasterWallTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = 224 + ((Math.random() * 12) | 0);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = Math.min(255, v + 2);
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 3);
  return tex;
}

function createDarkSlateFloorTexture(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = size; rghCanvas.height = size;
  const rCtx = rghCanvas.getContext('2d')!;

  // Dark gray mottled slate/microcement inspired by reference photo
  cCtx.fillStyle = '#474a4f';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#8a8a8a';
  rCtx.fillRect(0, 0, size, size);

  // Subtle cloudy stone mottling
  for (let i = 0; i < 240; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rad = 18 + Math.random() * 64;
    const bright = Math.random() > 0.5;
    const g = cCtx.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(0, bright ? 'rgba(92,96,102,0.14)' : 'rgba(42,44,48,0.16)');
    g.addColorStop(1, 'rgba(68,71,76,0)');
    cCtx.fillStyle = g;
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    const rg = rCtx.createRadialGradient(x, y, 2, x, y, rad);
    rg.addColorStop(0, bright ? 'rgba(110,110,110,0.22)' : 'rgba(168,168,168,0.22)');
    rg.addColorStop(1, 'rgba(138,138,138,0)');
    rCtx.fillStyle = rg;
    rCtx.beginPath();
    rCtx.arc(x, y, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Subtle large-format tile grout lines (2x2 per repeat)
  cCtx.strokeStyle = 'rgba(30, 32, 36, 0.34)';
  cCtx.lineWidth = 2;
  cCtx.beginPath();
  cCtx.moveTo(0, size * 0.5); cCtx.lineTo(size, size * 0.5);
  cCtx.moveTo(size * 0.5, 0); cCtx.lineTo(size * 0.5, size);
  cCtx.strokeRect(1, 1, size - 2, size - 2);
  cCtx.stroke();

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 4.5);

  const roughnessMap = new THREE.CanvasTexture(rghCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 4.5);

  return { map, roughnessMap };
}

export interface BuiltGallery {
  roomGroup: THREE.Group;
  floorMesh: THREE.Mesh;
  artworks: ArtworkEntity[];
  interactiveMeshes: THREE.Object3D[];
  applyMood: (mood: GalleryMood) => void;
}

export function buildGalleryRoom(scene: THREE.Scene, config: GalleryConfig): BuiltGallery {
  const { width: W, depth: D, height: H } = config.room;
  const roomGroup = new THREE.Group();
  scene.add(roomGroup);

  const wallTex = createPlasterWallTexture();
  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    color: new THREE.Color('#f0f0f2'),
    roughness: 0.92,
    metalness: 0.0
  });

  const ceilMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e2e3e6'),
    roughness: 0.95,
    metalness: 0.0
  });

  const floorMaps = createDarkSlateFloorTexture();
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorMaps.map,
    roughnessMap: floorMaps.roughnessMap,
    color: new THREE.Color('#b8bcc2'),
    roughness: 0.56,
    metalness: 0.08
  });

  // Floor
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.userData = { type: 'floor' };
  roomGroup.add(floorMesh);

  // Ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  roomGroup.add(ceiling);

  // Four Walls
  const wallSpecs: Array<{ w: number; pos: [number, number, number]; rotY: number }> = [
    { w: W, pos: [0, H / 2, -D / 2], rotY: 0 },            // North
    { w: W, pos: [0, H / 2,  D / 2], rotY: Math.PI },      // South
    { w: D, pos: [-W / 2, H / 2, 0], rotY: Math.PI / 2 },  // West
    { w: D, pos: [ W / 2, H / 2, 0], rotY: -Math.PI / 2 }  // East
  ];
  for (const ws of wallSpecs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(ws.w, H), wallMat);
    m.position.set(...ws.pos);
    m.rotation.y = ws.rotY;
    roomGroup.add(m);
  }

  // Subtle recessed baseboard trim
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xc8cacf, roughness: 0.85 });
  const trimH = 0.06;
  const trimNorth = new THREE.Mesh(new THREE.BoxGeometry(W, trimH, 0.015), trimMat);
  trimNorth.position.set(0, trimH / 2, -D / 2 + 0.0075);
  roomGroup.add(trimNorth);

  // Minimal Architectural Ceiling Lighting Track Rails
  const trackMat = new THREE.MeshStandardMaterial({ color: 0xd4d6da, roughness: 0.5, metalness: 0.3 });
  const trackInset = 1.35;
  const railNorth = new THREE.Mesh(new THREE.BoxGeometry(W - 1.6, 0.035, 0.05), trackMat);
  railNorth.position.set(0, H - 0.025, -D / 2 + trackInset);
  roomGroup.add(railNorth);

  const railWest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, D - 1.6), trackMat);
  railWest.position.set(-W / 2 + trackInset, H - 0.025, 0);
  roomGroup.add(railWest);

  const railEast = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, D - 1.6), trackMat);
  railEast.position.set(W / 2 - trackInset, H - 0.025, 0);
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
  const fixtureMat = new THREE.MeshStandardMaterial({ color: 0xe6e7ea, roughness: 0.45, metalness: 0.2 });

  for (const artCfg of config.artworks) {
    const entity = new ArtworkEntity(artCfg);
    placeOnWall(entity.group, artCfg.wall, artCfg.offsetX, artCfg.centerY);
    roomGroup.add(entity.group);
    entity.syncWorldTransforms(H);

    // Small minimal cylinder track spotlight fixture on ceiling aimed at the artwork
    const fixture = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.14, 14), fixtureMat);
    fixture.position.copy(entity.defaultLightPos);
    fixture.position.y = H - 0.10;
    fixture.lookAt(entity.worldCenter);
    fixture.rotateX(Math.PI / 2);
    roomGroup.add(fixture);

    artworks.push(entity);
    interactiveMeshes.push(entity.canvasMesh);
  }

  // Room Lighting Rig (Soft museum wash lights for walls/floor)
  const hemiLight = new THREE.HemisphereLight(0xf6f7fa, 0x3b3d44, 1.05);
  scene.add(hemiLight);

  const wallWashLights: THREE.PointLight[] = [
    new THREE.PointLight(0xfff7ec, 6.2, 11, 1.4),
    new THREE.PointLight(0xfff7ec, 5.2, 11, 1.4),
    new THREE.PointLight(0xfff7ec, 5.2, 11, 1.4)
  ];
  wallWashLights[0].position.set(0, H - 0.45, -D / 2 + 1.8);      // North main wall wash
  wallWashLights[1].position.set(-W / 2 + 1.8, H - 0.45, -0.4); // West wall wash
  wallWashLights[2].position.set( W / 2 - 1.8, H - 0.45, -0.6); // East wall wash
  wallWashLights.forEach(l => scene.add(l));

  // Mood Switcher (White Cube Reference vs Moody Dark Night Gallery)
  const applyMood = (mood: GalleryMood) => {
    const isWC = mood === 'whitecube';
    scene.background = new THREE.Color(isWC ? 0xd9dbdf : 0x090a0e);
    scene.fog = new THREE.FogExp2(isWC ? 0xd9dbdf : 0x090a0e, isWC ? 0.018 : 0.055);

    wallMat.color.set(isWC ? '#f0f0f2' : '#1b1d24');
    ceilMat.color.set(isWC ? '#e4e5e8' : '#111218');
    floorMat.color.set(isWC ? '#b8bcc2' : '#2a2c34');
    trimMat.color.set(isWC ? '#c8cacf' : '#14151b');
    doorMat.color.set(isWC ? '#dedfe2' : '#1f222a');
    trackMat.color.set(isWC ? '#d4d6da' : '#23262e');

    hemiLight.intensity = isWC ? 1.10 : 0.24;
    hemiLight.color.set(isWC ? 0xf7f8fb : 0xd5e0ff);
    hemiLight.groundColor.set(isWC ? 0x45484f : 0x101118);

    wallWashLights.forEach((l, idx) => {
      l.intensity = isWC ? (idx === 0 ? 6.4 : 5.0) : (idx === 0 ? 3.2 : 2.4);
      l.color.set(isWC ? 0xfff8ef : 0xffdfba);
    });

    artworks.forEach(a => a.setMoodStyle(isWC));
  };

  return { roomGroup, floorMesh, artworks, interactiveMeshes, applyMood };
}
