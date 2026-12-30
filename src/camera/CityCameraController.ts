import * as THREE from 'three';

export interface CameraFollowTarget {
  x: number;
  y: number;
  z: number;
  isIndoors: boolean;
}

/**
 * Smooth damped orbital/pan/zoom/tilt camera controller with keyboard navigation
 * and seamless Follow Mode that drops smoothly into building interiors while
 * triggering automatic cutaway revelation.
 */
export class CityCameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly target = new THREE.Vector3(-4, 0.5, 2);
  public readonly desiredTarget = new THREE.Vector3(-4, 0.5, 2);

  private yaw = -0.68;
  private desiredYaw = -0.68;
  private pitch = 0.62; // radians above horizon
  private desiredPitch = 0.62;
  private distance = 68;
  private desiredDistance = 68;

  private readonly keys = new Set<string>();
  private isDraggingOrbit = false;
  private isDraggingPan = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownPos = { x: 0, y: 0 };
  private clickMovedDist = 0;
  private followModeActive = false;
  private readonly domElement: HTMLElement;

  public constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.bindEvents();
    this.applyTransform();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.clickMovedDist = 0;
    if (e.button === 2 || (e.button === 0 && e.shiftKey)) {
      this.isDraggingOrbit = true;
    } else if (e.button === 1) {
      this.isDraggingPan = true;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.clickMovedDist += Math.hypot(dx, dy);

    if (this.isDraggingOrbit) {
      this.desiredYaw -= dx * 0.006;
      this.desiredPitch = Math.max(0.22, Math.min(1.42, this.desiredPitch + dy * 0.005));
    } else if (this.isDraggingPan) {
      this.panScreen(dx, dy);
    }
  };

  private onPointerUp = (): void => {
    this.isDraggingOrbit = false;
    this.isDraggingPan = false;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = 1 + Math.sign(e.deltaY) * 0.12;
    this.desiredDistance = Math.max(9.5, Math.min(165, this.desiredDistance * factor));
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public wasClick(e: PointerEvent): boolean {
    const d = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    return d < 6 && this.clickMovedDist < 10;
  }

  public panScreen(dx: number, dy: number): void {
    const scale = this.distance * 0.0014;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    this.desiredTarget.x -= (rightX * dx - fwdX * dy) * scale;
    this.desiredTarget.z -= (rightZ * dx - fwdZ * dy) * scale;
    this.clampBounds();
  }

  public focusOn(x: number, y: number, z: number, distance?: number, pitch?: number): void {
    this.desiredTarget.set(x, y, z);
    if (distance !== undefined) {
      this.desiredDistance = Math.max(9.5, Math.min(150, distance));
    }
    if (pitch !== undefined) {
      this.desiredPitch = Math.max(0.24, Math.min(1.42, pitch));
    }
    this.clampBounds();
  }

  public setFollowMode(active: boolean): void {
    this.followModeActive = active;
  }

  public getDistance(): number {
    return this.distance;
  }

  public getIsIndoorsFocus(followTarget: CameraFollowTarget | null): boolean {
    return Boolean(followTarget?.isIndoors && this.distance < 34);
  }

  public update(dt: number, followTarget: CameraFollowTarget | null): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));

    if (followTarget && this.followModeActive) {
      this.desiredTarget.set(followTarget.x, followTarget.y + 1.0, followTarget.z);
      const goalDist = followTarget.isIndoors ? 15.5 : 22.0;
      if (this.desiredDistance > 36) {
        this.desiredDistance = goalDist;
      }
      if (followTarget.isIndoors && this.desiredPitch < 0.72) {
        this.desiredPitch = 0.85;
      }
    } else {
      const panSpeed = Math.max(18, this.distance * 0.82) * safeDt;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);

      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
        this.desiredTarget.x += fwdX * panSpeed;
        this.desiredTarget.z += fwdZ * panSpeed;
      }
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
        this.desiredTarget.x -= fwdX * panSpeed;
        this.desiredTarget.z -= fwdZ * panSpeed;
      }
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
        this.desiredTarget.x -= rightX * panSpeed;
        this.desiredTarget.z -= rightZ * panSpeed;
      }
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
        this.desiredTarget.x += rightX * panSpeed;
        this.desiredTarget.z += rightZ * panSpeed;
      }
      if (this.keys.has('KeyQ')) {
        this.desiredYaw += 1.2 * safeDt;
      }
      if (this.keys.has('KeyE')) {
        this.desiredYaw -= 1.2 * safeDt;
      }
      this.clampBounds();
    }

    const alpha = 1 - Math.exp(-safeDt * 8.5);
    this.target.lerp(this.desiredTarget, alpha);
    this.yaw += (this.desiredYaw - this.yaw) * alpha;
    this.pitch += (this.desiredPitch - this.pitch) * alpha;
    this.distance += (this.desiredDistance - this.distance) * alpha;

    this.applyTransform();
  }

  private applyTransform(): void {
    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * horiz,
      Math.max(1.8, this.target.y + vert),
      this.target.z + Math.cos(this.yaw) * horiz,
    );
    this.camera.lookAt(this.target);
  }

  private clampBounds(): void {
    this.desiredTarget.x = Math.max(-96, Math.min(96, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-96, Math.min(96, this.desiredTarget.z));
    this.desiredTarget.y = Math.max(0, Math.min(18, this.desiredTarget.y));
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }
}
