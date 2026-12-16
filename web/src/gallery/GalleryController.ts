import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ArtworkEntity } from './ArtworkEntity';
import type { ObstacleBox } from './RoomBuilder';
import type { InspectLightMode, RoomConfig } from '../types/gallery';

export interface ControllerCallbacks {
  onSelectArtwork: (art: ArtworkEntity) => void;
  onExitInspect: () => void;
  onHoverChange: (label: string | null, x: number, y: number) => void;
  onClickDoor: (label: string) => void;
  onTourChange?: (active: boolean, stepIndex: number, total: number) => void;
  onDismissOverlays?: () => boolean;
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
  private obstacles: ObstacleBox[];
  private callbacks: ControllerCallbacks;

  private orbit: OrbitControls;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private eyeHeight = 1.56;

  private isDraggingLook = false;
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private hadMultiTouch = false;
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
    speed: number;
    onDone?: () => void;
  } | null = null;

  // Guided Tour state
  private tourOrder: ArtworkEntity[] = [];
  private tourActive = false;
  private tourIndex = 0;
  private tourDwellTime = 0;
  private readonly tourDwellDuration = 6.8;
  private tourBaseDist = 1.2;

  private raycaster = new THREE.Raycaster();
  private savedExplorePos = new THREE.Vector3();
  private savedExploreYaw = 0;
  private savedExplorePitch = 0;
  private isExitingInspect = false;
  private scene: THREE.Scene;

  // Named bound event handlers so dispose() can cleanly detach all window/dom listeners
  private onKeyDown!: (e: KeyboardEvent) => void;
  private onKeyUp!: (e: KeyboardEvent) => void;
  private onWheel!: () => void;
  private onPointerDown!: (e: PointerEvent) => void;
  private onPointerMove!: (e: PointerEvent) => void;
  private onPointerUp!: (e: PointerEvent) => void;
  private onPointerCancel!: (e: PointerEvent) => void;
  private onWindowBlur!: () => void;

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
    obstacles: ObstacleBox[],
    callbacks: ControllerCallbacks
  ) {
    this.scene = scene;
    this.camera = camera;
    this.dom = dom;
    this.room = room;
    this.floorMesh = floorMesh;
    this.artworks = artworks;
    this.interactiveMeshes = interactiveMeshes;
    this.obstacles = obstacles;
    this.callbacks = callbacks;

    // Build clockwise gallery spatial order (West -> North -> East -> South) for smooth Guided Tour
    const wallRank: Record<string, number> = { west: 0, north: 1, east: 2, south: 3 };
    this.tourOrder = [...artworks].sort((a, b) => {
      const ra = wallRank[a.config.wall] ?? 9;
      const rb = wallRank[b.config.wall] ?? 9;
      if (ra !== rb) return ra - rb;
      if (a.config.wall === 'west') return b.config.offsetX - a.config.offsetX; // south -> north
      if (a.config.wall === 'east') return b.config.offsetX - a.config.offsetX; // north -> south (offsetX inverted on east)
      return a.config.offsetX - b.config.offsetX; // left -> right on north
    });

    // OrbitControls only active during Inspect Mode
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.07;
    this.orbit.enablePan = true;
    this.orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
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

  get isTouring(): boolean {
    return this.tourActive;
  }

  getTourOrder(): ArtworkEntity[] {
    return this.tourOrder;
  }

  startTour(fromArtwork?: ArtworkEntity | null) {
    if (this.tourOrder.length === 0) return;
    this.tourActive = true;
    if (fromArtwork) {
      const idx = this.tourOrder.indexOf(fromArtwork);
      this.tourIndex = idx >= 0 ? idx : 0;
    } else {
      this.tourIndex = 0;
    }
    this.tourDwellTime = 0;
    const art = this.tourOrder[this.tourIndex];
    this.focusArtwork(art, { keepTour: true, transitionSpeed: 0.95 });
    this.callbacks.onTourChange?.(true, this.tourIndex, this.tourOrder.length);
  }

  stopTour(silent = false) {
    if (!this.tourActive) return;
    this.tourActive = false;
    this.tourDwellTime = 0;
    if (this.mode === 'inspect' && this.focusedArtwork && !this.camTransition) {
      this.orbit.enabled = true;
      this.orbit.target.copy(this.focusedArtwork.worldCenter);
      this.orbit.update();
    }
    if (!silent) {
      this.callbacks.onTourChange?.(false, this.tourIndex, this.tourOrder.length);
    }
  }

  resetToSpawn(pos: [number, number, number], look: [number, number, number]) {
    this.stopTour();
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

  focusArtwork(art: ArtworkEntity, opts?: { keepTour?: boolean; transitionSpeed?: number }) {
    if (!opts?.keepTour && this.tourActive) {
      this.stopTour();
    }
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
    this.tourBaseDist = dist;
    const endPos = art.worldCenter.clone().addScaledVector(art.worldNormal, dist);
    const endTarget = art.worldCenter.clone();

    const startTarget = new THREE.Vector3(0, 0, -2).applyQuaternion(this.camera.quaternion).add(this.camera.position);

    this.camTransition = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget,
      endTarget,
      progress: 0,
      speed: opts?.transitionSpeed ?? 1.9,
      onDone: () => {
        this.orbit.target.copy(endTarget);
        this.orbit.minDistance = Math.max(0.28, Math.min(...art.config.physicalSize) * 0.42);
        this.orbit.maxDistance = dist * 2.1;
        this.orbit.minPolarAngle = Math.PI * 0.24;
        this.orbit.maxPolarAngle = Math.PI * 0.76;
        this.orbit.enabled = !this.tourActive;
        this.orbit.update();
        this.tourDwellTime = 0;
      }
    };

    this.callbacks.onSelectArtwork(art);
  }

  resetInspectView() {
    if (!this.focusedArtwork) return;
    this.focusArtwork(this.focusedArtwork);
  }

  exitInspect(instant = false) {
    this.stopTour();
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
      speed: 1.9,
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
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Prioritize dismissing open drawers/cards before exiting Inspect Mode
        if (this.callbacks.onDismissOverlays?.()) {
          return;
        }
        if (this.mode === 'inspect') {
          this.exitInspect();
          return;
        }
      }
      if (this.tourActive && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        this.stopTour();
      }
      this.keys.add(e.code);
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onWheel = () => {
      if (this.tourActive) this.stopTour();
    };

    this.onPointerDown = (e: PointerEvent) => {
      // Light-dismiss any open drawer/card when clicking/tapping directly on the 3D canvas
      if (this.callbacks.onDismissOverlays?.()) {
        return;
      }
      if (this.tourActive) {
        // Let user take over seamlessly at the current artwork
        this.stopTour();
      }
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size === 1) {
        this.hadMultiTouch = false;
        this.pointerDownPos.set(e.clientX, e.clientY);
        this.lastPointer.set(e.clientX, e.clientY);
        if (this.mode === 'explore') {
          this.isDraggingLook = true;
        }
      } else if (this.activePointers.size === 2) {
        this.hadMultiTouch = true;
        this.isDraggingLook = false;
        this.walkTarget = null;
        this.floorMarker.visible = false;
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    };

    this.onPointerMove = (e: PointerEvent) => {
      this.mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Mobile 2-finger pinch in Explore Mode: pinch apart = walk forward, pinch together = step back
      if (this.mode === 'explore' && this.activePointers.size === 2 && !this.camTransition) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const deltaPinch = dist - this.lastPinchDist;
        this.lastPinchDist = dist;
        if (Math.abs(deltaPinch) > 0.5) {
          this._forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
          this.camera.position.addScaledVector(this._forward, deltaPinch * 0.011);
          const clamped = this.clampToRoom(this.camera.position.x, this.camera.position.z);
          this.camera.position.set(clamped.x, this.eyeHeight, clamped.z);
        }
        return;
      }

      if (this.mode === 'explore' && this.isDraggingLook) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer.set(e.clientX, e.clientY);
        const lookScale = e.pointerType === 'touch' ? 0.0036 : 0.0028;
        this.yaw += dx * lookScale;
        this.pitch = THREE.MathUtils.clamp(this.pitch + dy * (lookScale * 0.85), -0.55, 0.58);
        this.applyExploreCameraRotation();
      } else if (this.mode === 'explore' && !this.camTransition && e.pointerType !== 'touch') {
        this.hoverClient.set(e.clientX, e.clientY);
        this.hoverDirty = true;
      }
    };

    const releasePointer = (e: PointerEvent, allowClick: boolean) => {
      const wasTracked = this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 1) {
        // Transition cleanly from 2-finger pinch back to 1-finger drag without jump
        const [remaining] = this.activePointers.values();
        this.lastPointer.set(remaining.x, remaining.y);
      } else if (this.activePointers.size === 0) {
        const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        this.isDraggingLook = false;
        if (allowClick && wasTracked && !this.hadMultiTouch && moved < 8 && e.target === this.dom && this.mode === 'explore' && !this.camTransition) {
          this.handleExploreClick(e.clientX, e.clientY);
        }
        this.hadMultiTouch = false;
      }
    };

    this.onPointerUp = (e: PointerEvent) => releasePointer(e, true);
    this.onPointerCancel = (e: PointerEvent) => releasePointer(e, false);

    this.onWindowBlur = () => {
      this.keys.clear();
      this.activePointers.clear();
      this.isDraggingLook = false;
      this.hadMultiTouch = false;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.dom.addEventListener('wheel', this.onWheel, { passive: true });
    this.dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('blur', this.onWindowBlur);
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.dom.removeEventListener('wheel', this.onWheel);
    this.dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('blur', this.onWindowBlur);

    this.orbit.dispose();
    this.floorMarker.geometry.dispose();
    (this.floorMarker.material as THREE.Material).dispose();
    this.lightOrb.geometry.dispose();
    (this.lightOrb.material as THREE.Material).dispose();
    this.scene.remove(this.floorMarker);
    this.scene.remove(this.lightOrb);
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
    let cx = THREE.MathUtils.clamp(x, -this.room.width / 2 + pad, this.room.width / 2 - pad);
    let cz = THREE.MathUtils.clamp(z, -this.room.depth / 2 + pad, this.room.depth / 2 - pad);

    // Smooth push-out around central gallery bench so walking glides cleanly around it
    for (const box of this.obstacles) {
      if (cx > box.minX && cx < box.maxX && cz > box.minZ && cz < box.maxZ) {
        const dLeft = Math.abs(cx - box.minX);
        const dRight = Math.abs(box.maxX - cx);
        const dFront = Math.abs(cz - box.minZ);
        const dBack = Math.abs(box.maxZ - cz);
        const minD = Math.min(dLeft, dRight, dFront, dBack);
        if (minD === dLeft) cx = box.minX;
        else if (minD === dRight) cx = box.maxX;
        else if (minD === dFront) cz = box.minZ;
        else cz = box.maxZ;
      }
    }

    return { x: cx, z: cz };
  }

  update(dt: number, elapsed: number) {
    // 1. Camera transition animation
    if (this.camTransition) {
      this.camTransition.progress = Math.min(1, this.camTransition.progress + dt * this.camTransition.speed);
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

    // 3. Inspect Mode orbit, Guided Tour subtle relief arc & interactive spotlight
    if (this.mode === 'inspect' && this.focusedArtwork) {
      const art = this.focusedArtwork;

      if (this.tourActive) {
        this.tourDwellTime += dt;
        const phase = Math.min(1, this.tourDwellTime / this.tourDwellDuration);
        // Gentle ±13 deg horizontal parallax sweep so thick impasto relief shimmers naturally
        const angle = Math.sin(phase * Math.PI * 2) * 0.22;
        const dist = this.tourBaseDist * (1.0 - 0.05 * Math.sin(phase * Math.PI));
        this.camera.position
          .copy(art.worldCenter)
          .addScaledVector(art.worldNormal, Math.cos(angle) * dist)
          .addScaledVector(art.worldRight, Math.sin(angle) * dist);
        this.camera.position.y = art.worldCenter.y + Math.sin(phase * Math.PI) * 0.035;
        this.camera.lookAt(art.worldCenter);

        if (this.tourDwellTime >= this.tourDwellDuration) {
          this.tourIndex = (this.tourIndex + 1) % this.tourOrder.length;
          this.tourDwellTime = 0;
          const nextArt = this.tourOrder[this.tourIndex];
          this.focusArtwork(nextArt, { keepTour: true, transitionSpeed: 0.88 });
          this.callbacks.onTourChange?.(true, this.tourIndex, this.tourOrder.length);
          return;
        }
      } else {
        this.orbit.update();
      }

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
