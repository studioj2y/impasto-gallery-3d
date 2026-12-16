import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ArtworkEntity } from './ArtworkEntity';
import type { InspectLightMode, RoomConfig } from '../types/gallery';

export interface ControllerCallbacks {
  onSelectArtwork: (art: ArtworkEntity) => void;
  onExitInspect: () => void;
  onHoverChange: (label: string | null, x: number, y: number) => void;
  onClickDoor: (label: string) => void;
}

export class GalleryController {
  public mode: 'explore' | 'inspect' = 'explore';
  public focusedArtwork: ArtworkEntity | null = null;
  public inspectLightMode: InspectLightMode = 'fixed';

  private camera: THREE.PerspectiveCamera;
  private dom: HTMLElement;
  private room: RoomConfig;
  private artworks: ArtworkEntity[];
  private floorMesh: THREE.Mesh;
  private interactiveMeshes: THREE.Object3D[];
  private callbacks: ControllerCallbacks;

  private orbit: OrbitControls;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private eyeHeight = 1.56;

  private isDraggingLook = false;
  private pointerDownPos = new THREE.Vector2();
  private lastPointer = new THREE.Vector2();
  private mouseNDC = new THREE.Vector2(0, 0);
  private hoverClient = new THREE.Vector2(0, 0);
  private hoverDirty = false;

  private walkTarget: THREE.Vector3 | null = null;
  private floorMarker: THREE.Mesh;
  private lightOrb: THREE.Mesh;

  private camTransition: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    progress: number;
    onDone?: () => void;
  } | null = null;

  private raycaster = new THREE.Raycaster();
  private savedExplorePos = new THREE.Vector3();
  private savedExploreYaw = 0;
  private savedExplorePitch = 0;
  private isExitingInspect = false;

  // Reusable scratch vectors to avoid per-frame GC allocations
  private _forward = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _delta = new THREE.Vector3();
  private _toTarget = new THREE.Vector3();
  private _targetLight = new THREE.Vector3();
  private _look = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
    room: RoomConfig,
    spawnPos: [number, number, number],
    spawnLook: [number, number, number],
    floorMesh: THREE.Mesh,
    artworks: ArtworkEntity[],
    interactiveMeshes: THREE.Object3D[],
    callbacks: ControllerCallbacks
  ) {
    this.camera = camera;
    this.dom = dom;
    this.room = room;
    this.floorMesh = floorMesh;
    this.artworks = artworks;
    this.interactiveMeshes = interactiveMeshes;
    this.callbacks = callbacks;

    // OrbitControls only active during Inspect Mode
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.07;
    this.orbit.enablePan = true;
    this.orbit.enabled = false;

    // Floor click ripple indicator
    this.floorMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.10, 0.145, 32),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.72, side: THREE.DoubleSide })
    );
    this.floorMarker.rotation.x = -Math.PI / 2;
    this.floorMarker.position.y = 0.008;
    this.floorMarker.visible = false;
    scene.add(this.floorMarker);

    // Subtle grazing light orb shown only in Inspect Mode
    this.lightOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0xffe4b5, transparent: true, opacity: 0.75 })
    );
    this.lightOrb.visible = false;
    scene.add(this.lightOrb);

    this.resetToSpawn(spawnPos, spawnLook);
    this.bindEvents();
  }

  resetToSpawn(pos: [number, number, number], look: [number, number, number]) {
    this.exitInspect(true);
    this.camTransition = null;
    this.isExitingInspect = false;
    this.camera.position.set(...pos);
    const dir = new THREE.Vector3(...look).sub(this.camera.position).normalize();
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -0.8, 0.8));
    this.walkTarget = null;
    this.floorMarker.visible = false;
    this.applyExploreCameraRotation();
  }

  private applyExploreCameraRotation() {
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  focusArtwork(art: ArtworkEntity) {
    if (this.mode === 'explore') {
      this.savedExplorePos.copy(this.camera.position);
      this.savedExploreYaw = this.yaw;
      this.savedExplorePitch = this.pitch;
    } else if (this.focusedArtwork && this.focusedArtwork !== art) {
      // Restore previous artwork spotlight to default gallery ceiling position
      this.focusedArtwork.updateLightUniform(this.focusedArtwork.defaultLightPos);
    }

    this.isExitingInspect = false;
    this.mode = 'inspect';
    this.focusedArtwork = art;
    this.walkTarget = null;
    this.floorMarker.visible = false;
    this.orbit.enabled = false;
    this.callbacks.onHoverChange(null, 0, 0);

    const dist = art.getInspectDistance(this.camera.fov, this.camera.aspect);
    const endPos = art.worldCenter.clone().addScaledVector(art.worldNormal, dist);
    const endTarget = art.worldCenter.clone();

    const startTarget = new THREE.Vector3(0, 0, -2).applyQuaternion(this.camera.quaternion).add(this.camera.position);

    this.camTransition = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget,
      endTarget,
      progress: 0,
      onDone: () => {
        this.orbit.target.copy(endTarget);
        this.orbit.minDistance = Math.max(0.28, Math.min(...art.config.physicalSize) * 0.42);
        this.orbit.maxDistance = dist * 2.1;
        this.orbit.minPolarAngle = Math.PI * 0.24;
        this.orbit.maxPolarAngle = Math.PI * 0.76;
        this.orbit.enabled = true;
        this.orbit.update();
      }
    };

    this.callbacks.onSelectArtwork(art);
  }

  resetInspectView() {
    if (!this.focusedArtwork) return;
    this.focusArtwork(this.focusedArtwork);
  }

  exitInspect(instant = false) {
    if (this.mode !== 'inspect') {
      if (instant) {
        this.camTransition = null;
        this.isExitingInspect = false;
      }
      return;
    }
    if (!instant && this.isExitingInspect) return;
    if (this.focusedArtwork) {
      this.focusedArtwork.updateLightUniform(this.focusedArtwork.defaultLightPos);
    }
    this.focusedArtwork = null;
    this.orbit.enabled = false;
    this.lightOrb.visible = false;

    const restoreLookTarget = new THREE.Vector3(0, 0, -2)
      .applyEuler(new THREE.Euler(this.savedExplorePitch, this.savedExploreYaw, 0, 'YXZ'))
      .add(this.savedExplorePos);

    if (instant) {
      this.camTransition = null;
      this.isExitingInspect = false;
      this.mode = 'explore';
      this.camera.position.copy(this.savedExplorePos);
      this.yaw = this.savedExploreYaw;
      this.pitch = this.savedExplorePitch;
      this.applyExploreCameraRotation();
      this.callbacks.onExitInspect();
      return;
    }

    this.isExitingInspect = true;
    const startTarget = new THREE.Vector3(0, 0, -2)
      .applyQuaternion(this.camera.quaternion)
      .add(this.camera.position);

    this.camTransition = {
      startPos: this.camera.position.clone(),
      endPos: this.savedExplorePos.clone(),
      startTarget,
      endTarget: restoreLookTarget,
      progress: 0,
      onDone: () => {
        this.isExitingInspect = false;
        this.mode = 'explore';
        this.yaw = this.savedExploreYaw;
        this.pitch = this.savedExplorePitch;
        this.applyExploreCameraRotation();
      }
    };

    this.callbacks.onExitInspect();
  }

  private bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.mode === 'inspect') {
        this.exitInspect();
        return;
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos.set(e.clientX, e.clientY);
      this.lastPointer.set(e.clientX, e.clientY);
      if (this.mode === 'explore') {
        this.isDraggingLook = true;
      }
    });

    window.addEventListener('pointermove', (e) => {
      this.mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

      if (this.mode === 'explore' && this.isDraggingLook) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer.set(e.clientX, e.clientY);
        this.yaw += dx * 0.0028;
        this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0024, -0.55, 0.58);
        this.applyExploreCameraRotation();
      } else if (this.mode === 'explore' && !this.camTransition) {
        this.hoverClient.set(e.clientX, e.clientY);
        this.hoverDirty = true;
      }
    });

    window.addEventListener('pointerup', (e) => {
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.isDraggingLook = false;

      if (moved < 6 && e.target === this.dom && this.mode === 'explore' && !this.camTransition) {
        this.handleExploreClick(e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointercancel', () => {
      this.isDraggingLook = false;
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isDraggingLook = false;
    });
  }

  private updateHover(clientX: number, clientY: number) {
    this.raycaster.setFromCamera(this.mouseNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveMeshes, false);
    if (hits.length > 0) {
      const u = hits[0].object.userData;
      this.dom.style.cursor = 'pointer';
      if (u.type === 'artwork') {
        const art = this.artworks.find(a => a.config.id === u.artworkId);
        if (art) {
          this.callbacks.onHoverChange(`点击赏析 · ${art.config.title}`, clientX, clientY);
          return;
        }
      } else if (u.type === 'door') {
        this.callbacks.onHoverChange(u.label, clientX, clientY);
        return;
      }
    }
    this.dom.style.cursor = this.isDraggingLook ? 'grabbing' : 'grab';
    this.callbacks.onHoverChange(null, 0, 0);
  }

  private handleExploreClick(clientX: number, clientY: number) {
    const ndc = new THREE.Vector2(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    const artHits = this.raycaster.intersectObjects(this.interactiveMeshes, false);
    if (artHits.length > 0) {
      const u = artHits[0].object.userData;
      if (u.type === 'artwork') {
        const art = this.artworks.find(a => a.config.id === u.artworkId);
        if (art) this.focusArtwork(art);
        return;
      }
      if (u.type === 'door') {
        this.callbacks.onClickDoor(u.label);
        return;
      }
    }

    const floorHits = this.raycaster.intersectObject(this.floorMesh, false);
    if (floorHits.length > 0) {
      const pt = floorHits[0].point;
      const clamped = this.clampToRoom(pt.x, pt.z);
      this.walkTarget = new THREE.Vector3(clamped.x, this.eyeHeight, clamped.z);
      this.floorMarker.position.set(clamped.x, 0.008, clamped.z);
      this.floorMarker.visible = true;
    }
  }

  private clampToRoom(x: number, z: number): { x: number; z: number } {
    const pad = 0.72;
    return {
      x: THREE.MathUtils.clamp(x, -this.room.width / 2 + pad, this.room.width / 2 - pad),
      z: THREE.MathUtils.clamp(z, -this.room.depth / 2 + pad, this.room.depth / 2 - pad)
    };
  }

  update(dt: number, elapsed: number) {
    // 1. Camera transition animation
    if (this.camTransition) {
      this.camTransition.progress = Math.min(1, this.camTransition.progress + dt * 1.9);
      const t = 1 - Math.pow(1 - this.camTransition.progress, 3);
      this.camera.position.lerpVectors(this.camTransition.startPos, this.camTransition.endPos, t);
      this._look.lerpVectors(this.camTransition.startTarget, this.camTransition.endTarget, t);
      this.camera.lookAt(this._look);
      if (this.camTransition.progress >= 1) {
        const done = this.camTransition.onDone;
        this.camTransition = null;
        if (done) done();
      }
      return;
    }

    // 2. Explore Mode movement & rAF-throttled hover raycast
    if (this.mode === 'explore') {
      if (this.hoverDirty) {
        this.hoverDirty = false;
        this.updateHover(this.hoverClient.x, this.hoverClient.y);
      }

      const moveSpeed = 2.9 * dt;
      this._forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this._delta.set(0, 0, 0);

      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this._delta.add(this._forward);
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this._delta.sub(this._forward);
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this._delta.add(this._right);
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this._delta.sub(this._right);

      if (this._delta.lengthSq() > 0.0001) {
        this._delta.normalize().multiplyScalar(moveSpeed);
        this.camera.position.add(this._delta);
        this.walkTarget = null;
        this.floorMarker.visible = false;
      } else if (this.walkTarget) {
        this._toTarget.copy(this.walkTarget).sub(this.camera.position);
        const dist = this._toTarget.length();
        if (dist < 0.06) {
          this.walkTarget = null;
          this.floorMarker.visible = false;
        } else {
          this.camera.position.add(this._toTarget.normalize().multiplyScalar(Math.min(dist, 3.2 * dt)));
        }
      }

      const clamped = this.clampToRoom(this.camera.position.x, this.camera.position.z);
      this.camera.position.set(clamped.x, this.eyeHeight, clamped.z);
      return;
    }

    // 3. Inspect Mode orbit & interactive grazing spotlight
    if (this.mode === 'inspect' && this.focusedArtwork) {
      this.orbit.update();
      const art = this.focusedArtwork;
      const targetLight = this._targetLight;

      if (this.inspectLightMode === 'fixed') {
        targetLight.copy(art.defaultLightPos);
        this.lightOrb.visible = false;
      } else {
        const maxSpan = Math.max(0.65, Math.max(...art.config.physicalSize) * 0.72);
        const lx = this.inspectLightMode === 'mouse'
          ? this.mouseNDC.x * maxSpan
          : Math.sin(elapsed * 0.75) * maxSpan;
        const ly = this.inspectLightMode === 'mouse'
          ? this.mouseNDC.y * maxSpan * 0.65 + 0.15
          : Math.sin(elapsed * 1.5) * maxSpan * 0.35 + 0.25;
        const lz = Math.max(0.55, maxSpan * 0.95);

        targetLight
          .copy(art.worldCenter)
          .addScaledVector(art.worldRight, lx)
          .addScaledVector(art.worldNormal, lz);
        targetLight.y += ly;
        this.lightOrb.visible = true;
      }

      const smoothAlpha = 1 - Math.exp(-6.5 * dt);
      art.currentLightPos.lerp(targetLight, smoothAlpha);
      art.updateLightUniform(art.currentLightPos);
      this.lightOrb.position.copy(art.currentLightPos);
    }
  }
}
