import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { TouchMode } from '../types/game';

export interface InputState {
  moveX: number; // -1..1 strafe
  moveZ: number; // -1..1 forward (positive = forward)
  sprint: boolean;
  crouch: boolean;
  ads: boolean;
  fireHeld: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  rollPressed: boolean;
  reloadPressed: boolean;
  interactPressed: boolean;
  swapPressed: boolean;
  healPressed: boolean;
  flarePressed: boolean;
  empPressed: boolean;
  mapPressed: boolean;
  pausePressed: boolean;
}

class InputManager {
  private keys = new Set<string>();
  private state: InputState = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    crouch: false,
    ads: false,
    fireHeld: false,
    lookDeltaX: 0,
    lookDeltaY: 0,
    rollPressed: false,
    reloadPressed: false,
    interactPressed: false,
    swapPressed: false,
    healPressed: false,
    flarePressed: false,
    empPressed: false,
    mapPressed: false,
    pausePressed: false,
  };

  private canvas: HTMLElement | null = null;
  private active = false;
  private isTouchDevice = false;
  private touchMode: TouchMode = 'auto';
  private sensitivity = 1.0;
  private invertY = false;

  // Touch tracking
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyDx = 0;
  private joyDy = 0;
  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;

  // Desktop mouse drag fallback when pointer lock isn't active
  private mouseFire = false;
  private mouseAds = false;
  private mouseDragLook = false;
  private mouseLastX = 0;
  private mouseLastY = 0;

  // Visual callbacks for floating thumbstick
  private onJoyVisual?: (active: boolean, ox: number, oy: number, dx: number, dy: number) => void;
  private onTouchVisibilityChange?: (visible: boolean) => void;

  constructor() {
    this.isTouchDevice =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches);
    this.bindWindowEvents();
  }

  setCallbacks(
    joyCb: (active: boolean, ox: number, oy: number, dx: number, dy: number) => void,
    visCb: (visible: boolean) => void
  ): void {
    this.onJoyVisual = joyCb;
    this.onTouchVisibilityChange = visCb;
    this.notifyTouchVisibility();
  }

  attachCanvas(el: HTMLElement): void {
    this.canvas = el;
    el.addEventListener('pointerdown', (e) => this.handleCanvasPointerDown(e));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) {
      this.keys.clear();
      this.state.fireHeld = false;
      this.state.ads = false;
      this.state.crouch = false;
      this.joyPointerId = null;
      this.lookPointerId = null;
      this.firePointerId = null;
      this.mouseFire = false;
      this.mouseAds = false;
      this.mouseDragLook = false;
      this.onJoyVisual?.(false, 0, 0, 0, 0);
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    }
    this.notifyTouchVisibility();
  }

  configure(touchMode: TouchMode, sensitivity: number, invertY: boolean): void {
    this.touchMode = touchMode;
    this.sensitivity = sensitivity;
    this.invertY = invertY;
    this.notifyTouchVisibility();
  }

  shouldShowTouchControls(): boolean {
    if (!this.active) return false;
    if (this.touchMode === 'always') return true;
    if (this.touchMode === 'hidden') return false;
    return this.isTouchDevice;
  }

  private notifyTouchVisibility(): void {
    this.onTouchVisibilityChange?.(this.shouldShowTouchControls());
  }

  haptic(style: 'light' | 'medium' | 'heavy'): void {
    try {
      const map = {
        light: ImpactStyle.Light,
        medium: ImpactStyle.Medium,
        heavy: ImpactStyle.Heavy,
      };
      Haptics.impact({ style: map[style] }).catch(() => {
        if (navigator.vibrate) navigator.vibrate(style === 'heavy' ? 28 : style === 'medium' ? 14 : 7);
      });
    } catch {
      if (navigator.vibrate) navigator.vibrate(10);
    }
  }

  private bindWindowEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const code = e.code;
      if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Tab'].includes(code)) {
        // Keep game keys smooth without scrolling
      }
      if (!this.keys.has(code)) {
        if (code === 'Space') this.state.rollPressed = true;
        if (code === 'KeyR') this.state.reloadPressed = true;
        if (code === 'KeyF' || code === 'KeyE') this.state.interactPressed = true;
        if (code === 'KeyQ' || code === 'Digit1' || code === 'Digit2') this.state.swapPressed = true;
        if (code === 'KeyH') this.state.healPressed = true;
        if (code === 'KeyG') this.state.flarePressed = true;
        if (code === 'KeyT') this.state.empPressed = true;
        if (code === 'KeyM' || code === 'Tab') {
          e.preventDefault();
          this.state.mapPressed = true;
        }
        if (code === 'KeyC' || code === 'ControlLeft') {
          this.state.crouch = !this.state.crouch;
        }
        if (code === 'Escape') this.state.pausePressed = true;
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      if (e.pointerType === 'touch') {
        if (e.pointerId === this.joyPointerId) {
          this.updateJoystick(e.clientX, e.clientY);
        } else if (e.pointerId === this.lookPointerId) {
          const dx = e.clientX - this.lookLastX;
          const dy = e.clientY - this.lookLastY;
          this.lookLastX = e.clientX;
          this.lookLastY = e.clientY;
          this.addLookDelta(dx * 1.65, dy * 1.35);
        } else if (e.pointerId === this.firePointerId) {
          // Hold-fire and drag to aim smoothly on iPhone!
          const dx = e.clientX - this.fireLastX;
          const dy = e.clientY - this.fireLastY;
          this.fireLastX = e.clientX;
          this.fireLastY = e.clientY;
          this.addLookDelta(dx * 1.4, dy * 1.15);
        }
      } else {
        if (document.pointerLockElement === this.canvas) {
          this.addLookDelta(e.movementX, e.movementY);
        } else if (this.mouseDragLook) {
          const dx = e.clientX - this.mouseLastX;
          const dy = e.clientY - this.mouseLastY;
          this.mouseLastX = e.clientX;
          this.mouseLastY = e.clientY;
          this.addLookDelta(dx * 1.4, dy * 1.15);
        }
      }
    });

    const releasePointer = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (e.pointerId === this.joyPointerId) {
          this.joyPointerId = null;
          this.joyDx = 0;
          this.joyDy = 0;
          this.onJoyVisual?.(false, 0, 0, 0, 0);
        }
        if (e.pointerId === this.lookPointerId) {
          this.lookPointerId = null;
        }
        if (e.pointerId === this.firePointerId) {
          this.firePointerId = null;
          this.state.fireHeld = false;
        }
      } else {
        if (e.button === 0) this.mouseFire = false;
        if (e.button === 2) {
          this.mouseAds = false;
          this.mouseDragLook = false;
        }
      }
    };
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);
  }

  private addLookDelta(dx: number, dy: number): void {
    const scale = 0.0024 * this.sensitivity;
    this.state.lookDeltaX += dx * scale;
    this.state.lookDeltaY += dy * scale * (this.invertY ? -1 : 1);
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    if (!this.active) return;
    if (e.pointerType === 'touch') {
      this.isTouchDevice = true;
      this.notifyTouchVisibility();
      const halfW = window.innerWidth * 0.48;
      if (e.clientX < halfW && this.joyPointerId === null) {
        this.joyPointerId = e.pointerId;
        this.joyOriginX = e.clientX;
        this.joyOriginY = e.clientY;
        this.joyDx = 0;
        this.joyDy = 0;
        this.onJoyVisual?.(true, this.joyOriginX, this.joyOriginY, 0, 0);
      } else if (e.clientX >= halfW && this.lookPointerId === null) {
        this.lookPointerId = e.pointerId;
        this.lookLastX = e.clientX;
        this.lookLastY = e.clientY;
      }
    } else {
      // Desktop mouse
      if (e.button === 0) {
        this.mouseFire = true;
        if (!navigator.webdriver && document.pointerLockElement !== this.canvas && this.canvas) {
          try {
            this.canvas.requestPointerLock?.();
          } catch {
            // PointerLock fallback drag look still works
          }
        }
      } else if (e.button === 2) {
        this.mouseAds = true;
        this.mouseDragLook = true;
        this.mouseLastX = e.clientX;
        this.mouseLastY = e.clientY;
      }
    }
  }

  private updateJoystick(x: number, y: number): void {
    const maxR = 54;
    let dx = x - this.joyOriginX;
    let dy = y - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    this.joyDx = dx / maxR;
    this.joyDy = dy / maxR;
    this.onJoyVisual?.(true, this.joyOriginX, this.joyOriginY, dx, dy);
  }

  // Called by HUD touch buttons
  bindTouchButton(
    el: HTMLElement,
    action:
      | 'fire'
      | 'ads'
      | 'crouch'
      | 'roll'
      | 'reload'
      | 'interact'
      | 'swap'
      | 'heal'
      | 'flare'
      | 'emp'
      | 'map'
      | 'pause'
  ): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.active) return;
      this.haptic('light');
      if (action === 'fire') {
        this.firePointerId = e.pointerId;
        this.fireLastX = e.clientX;
        this.fireLastY = e.clientY;
        this.state.fireHeld = true;
      } else if (action === 'ads') {
        this.state.ads = !this.state.ads;
      } else if (action === 'crouch') {
        this.state.crouch = !this.state.crouch;
      } else if (action === 'roll') {
        this.state.rollPressed = true;
      } else if (action === 'reload') {
        this.state.reloadPressed = true;
      } else if (action === 'interact') {
        this.state.interactPressed = true;
      } else if (action === 'swap') {
        this.state.swapPressed = true;
      } else if (action === 'heal') {
        this.state.healPressed = true;
      } else if (action === 'flare') {
        this.state.flarePressed = true;
      } else if (action === 'emp') {
        this.state.empPressed = true;
      } else if (action === 'map') {
        this.state.mapPressed = true;
      } else if (action === 'pause') {
        this.state.pausePressed = true;
      }
    });

    if (action === 'fire') {
      el.addEventListener('pointerup', (e) => {
        if (e.pointerId === this.firePointerId) {
          this.firePointerId = null;
          this.state.fireHeld = false;
        }
      });
    }
  }

  consumeFrame(): InputState {
    // Combine keyboard + touch joystick
    let kx = 0;
    let kz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kz -= 1;

    const tx = Math.abs(this.joyDx) > 0.12 ? this.joyDx : 0;
    const tz = Math.abs(this.joyDy) > 0.12 ? -this.joyDy : 0;

    let mx = kx !== 0 ? kx : tx;
    let mz = kz !== 0 ? kz : tz;
    const mag = Math.hypot(mx, mz);
    if (mag > 1) {
      mx /= mag;
      mz /= mag;
    }

    const joyMag = Math.hypot(this.joyDx, this.joyDy);
    const sprintKey = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const sprintTouch = this.joyPointerId !== null && joyMag > 0.84;

    const snap: InputState = {
      moveX: mx,
      moveZ: mz,
      sprint: (sprintKey || sprintTouch) && mag > 0.4 && !this.state.crouch && !this.state.ads && !this.mouseAds,
      crouch: this.state.crouch,
      ads: this.state.ads || this.mouseAds,
      fireHeld: this.state.fireHeld || this.mouseFire,
      lookDeltaX: this.state.lookDeltaX,
      lookDeltaY: this.state.lookDeltaY,
      rollPressed: this.state.rollPressed,
      reloadPressed: this.state.reloadPressed,
      interactPressed: this.state.interactPressed,
      swapPressed: this.state.swapPressed,
      healPressed: this.state.healPressed,
      flarePressed: this.state.flarePressed,
      empPressed: this.state.empPressed,
      mapPressed: this.state.mapPressed,
      pausePressed: this.state.pausePressed,
    };

    // Reset one-frame deltas & triggers
    this.state.lookDeltaX = 0;
    this.state.lookDeltaY = 0;
    this.state.rollPressed = false;
    this.state.reloadPressed = false;
    this.state.interactPressed = false;
    this.state.swapPressed = false;
    this.state.healPressed = false;
    this.state.flarePressed = false;
    this.state.empPressed = false;
    this.state.mapPressed = false;
    this.state.pausePressed = false;

    return snap;
  }
}

export const inputManager = new InputManager();
