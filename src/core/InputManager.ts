import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { AdsMode, TouchMode } from '../types/game';

export type QuickItemAction = 'ammo' | 'suture';

export type TouchButtonAction =
  | 'fire'
  | 'ads'
  | 'crouch'
  | 'roll'
  | 'reload'
  | 'interact'
  | 'swap'
  | 'heal'
  | 'plate'
  | 'ammo'
  | 'suture'
  | 'flare'
  | 'emp'
  | 'map'
  | 'pause';

export interface InputState {
  moveX: number; // -1..1 strafe
  moveZ: number; // -1..1 forward (positive = forward)
  sprint: boolean;
  sprintLocked: boolean;
  crouch: boolean;
  ads: boolean;
  fireHeld: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  rollPressed: boolean;
  reloadPressed: boolean;
  interactPressed: boolean;
  swapPressed: boolean;
  selectSlot: -1 | 0 | 1;
  healPressed: boolean;
  platePressed: boolean;
  useQuickItem: QuickItemAction | null;
  flarePressed: boolean;
  empPressed: boolean;
  mapPressed: boolean;
  pausePressed: boolean;
}

const SPRINT_ARC_RAD = (38 * Math.PI) / 180; // ±38° forward cone
const SPRINT_HOLD_ARC_RAD = (48 * Math.PI) / 180; // hysteresis once locked
const SPRINT_ENGAGE_MAG = 0.9;
const SPRINT_HOLD_MAG = 0.62;
const SPRINT_HOLD_MS = 200;

function createEmptyState(): InputState {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    sprintLocked: false,
    crouch: false,
    ads: false,
    fireHeld: false,
    lookDeltaX: 0,
    lookDeltaY: 0,
    rollPressed: false,
    reloadPressed: false,
    interactPressed: false,
    swapPressed: false,
    selectSlot: -1,
    healPressed: false,
    platePressed: false,
    useQuickItem: null,
    flarePressed: false,
    empPressed: false,
    mapPressed: false,
    pausePressed: false,
  };
}

class InputManager {
  private keys = new Set<string>();
  private state: InputState = createEmptyState();

  private canvas: HTMLElement | null = null;
  private active = false;
  private isTouchDevice = false;
  private touchMode: TouchMode = 'auto';
  private sensitivity = 1.0;
  private invertY = false;
  private adsMode: AdsMode = 'toggle';

  // Touch / pointer tracking (works identically for touch and simulated mouse-touch)
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyDx = 0;
  private joyDy = 0;
  private joySprintSinceMs: number | null = null;
  private sprintLocked = false;
  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;
  private adsPointerId: number | null = null;
  private adsLastX = 0;
  private adsLastY = 0;

  // Desktop mouse state (with smooth LMB/RMB drag-look when pointer lock isn't active)
  private mouseFire = false;
  private mouseTapFire = false;
  private mouseAds = false;
  private mouseDragLook = false;
  private mouseLmbDragLook = false;
  private mouseLmbDownNoLock = false;
  private mouseLmbDragDist = 0;
  private mouseRmbDownNoLock = false;
  private mouseRmbDragDist = 0;
  private mouseLastX = 0;
  private mouseLastY = 0;
  private pointerLockPending = false;
  private pointerLockUnavailable = false;
  private pointerLockReqAtMs = 0;

  // Visual callbacks for floating thumbstick
  private onJoyVisual?: (
    active: boolean,
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    sprintLocked?: boolean
  ) => void;
  private onTouchVisibilityChange?: (visible: boolean) => void;

  constructor() {
    this.isTouchDevice =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches);
    this.bindWindowEvents();
  }

  setCallbacks(
    joyCb: (active: boolean, ox: number, oy: number, dx: number, dy: number, sprintLocked?: boolean) => void,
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

  exitPointerLock(): void {
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore browser pointer lock exit errors
      }
    }
  }

  private clearAllInputState(keepCrouch = false): void {
    const prevCrouch = this.state.crouch;
    this.keys.clear();
    this.joyPointerId = null;
    this.joyDx = 0;
    this.joyDy = 0;
    this.joySprintSinceMs = null;
    this.sprintLocked = false;
    this.lookPointerId = null;
    this.firePointerId = null;
    this.adsPointerId = null;
    this.mouseFire = false;
    this.mouseTapFire = false;
    this.mouseAds = false;
    this.mouseDragLook = false;
    this.mouseLmbDragLook = false;
    this.mouseLmbDownNoLock = false;
    this.mouseLmbDragDist = 0;
    this.mouseRmbDownNoLock = false;
    this.mouseRmbDragDist = 0;
    this.pointerLockPending = false;

    this.state = createEmptyState();
    if (keepCrouch) this.state.crouch = prevCrouch;
    this.onJoyVisual?.(false, 0, 0, 0, 0, false);
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) {
      this.clearAllInputState(false);
      this.exitPointerLock();
    }
    this.notifyTouchVisibility();
  }

  isActive(): boolean {
    return this.active;
  }

  isTouch(): boolean {
    return this.isTouchDevice;
  }

  setCrouch(on: boolean): void {
    this.state.crouch = on;
    if (on) {
      this.sprintLocked = false;
      this.joySprintSinceMs = null;
    }
  }

  setAds(on: boolean): void {
    this.state.ads = on;
    if (!on) this.mouseAds = false;
    if (on) {
      this.sprintLocked = false;
      this.joySprintSinceMs = null;
    }
  }

  configure(touchMode: TouchMode, sensitivity: number, invertY: boolean, adsMode: AdsMode = 'toggle'): void {
    this.touchMode = touchMode;
    this.sensitivity = sensitivity;
    this.invertY = invertY;
    this.adsMode = adsMode;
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

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private bindWindowEvents(): void {
    window.addEventListener('blur', () => {
      this.clearAllInputState(false);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.clearAllInputState(false);
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLockPending = false;
      if (document.pointerLockElement === this.canvas) {
        this.pointerLockUnavailable = false;
        this.mouseLmbDownNoLock = false;
        this.mouseLmbDragLook = false;
      }
    });

    document.addEventListener('pointerlockerror', () => {
      this.pointerLockPending = false;
      this.pointerLockUnavailable = true;
    });

    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (this.isEditableTarget(e.target)) return;

      const code = e.code;
      if (code === 'Space' || code === 'Tab' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
        e.preventDefault();
      }

      if (!this.keys.has(code)) {
        if (code === 'Space') this.state.rollPressed = true;
        if (code === 'KeyR') this.state.reloadPressed = true;
        if (code === 'KeyF' || code === 'KeyE') this.state.interactPressed = true;
        if (code === 'KeyQ') this.state.swapPressed = true;
        if (code === 'Digit1') this.state.selectSlot = 0;
        if (code === 'Digit2') this.state.selectSlot = 1;
        if (code === 'KeyH' || code === 'Digit4') this.state.healPressed = true;
        if (code === 'KeyV' || code === 'Digit5') this.state.platePressed = true;
        if (code === 'Digit6') this.state.useQuickItem = 'ammo';
        if (code === 'Digit7') this.state.useQuickItem = 'suture';
        if (code === 'KeyG') this.state.flarePressed = true;
        if (code === 'KeyT') this.state.empPressed = true;
        if (code === 'KeyM' || code === 'Tab') {
          this.state.mapPressed = true;
        }
        if (code === 'KeyC' || code === 'ControlLeft') {
          this.setCrouch(!this.state.crouch);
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

      // Active pointer-bound touch / simulated-touch controls first (works for both mouse & touch)
      if (e.pointerId === this.joyPointerId) {
        this.updateJoystick(e.clientX, e.clientY);
        return;
      }
      if (e.pointerId === this.lookPointerId) {
        const dx = e.clientX - this.lookLastX;
        const dy = e.clientY - this.lookLastY;
        this.lookLastX = e.clientX;
        this.lookLastY = e.clientY;
        this.addLookDelta(dx * 1.65, dy * 1.35);
        return;
      }
      if (e.pointerId === this.firePointerId) {
        // Hold-fire and drag to aim smoothly on iPhone or touch overlay
        const dx = e.clientX - this.fireLastX;
        const dy = e.clientY - this.fireLastY;
        this.fireLastX = e.clientX;
        this.fireLastY = e.clientY;
        this.addLookDelta(dx * 1.4, dy * 1.15);
        return;
      }
      if (e.pointerId === this.adsPointerId) {
        // Hold-ADS and drag to fine-aim smoothly
        const dx = e.clientX - this.adsLastX;
        const dy = e.clientY - this.adsLastY;
        this.adsLastX = e.clientX;
        this.adsLastY = e.clientY;
        this.addLookDelta(dx * 1.15, dy * 0.95);
        return;
      }

      // Desktop pointer lock & non-pointer-lock LMB/RMB drag-look
      if (e.pointerType !== 'touch') {
        if (document.pointerLockElement === this.canvas) {
          this.addLookDelta(e.movementX, e.movementY);
        } else if (this.mouseDragLook || this.mouseLmbDragLook) {
          const dx = e.clientX - this.mouseLastX;
          const dy = e.clientY - this.mouseLastY;
          this.mouseLastX = e.clientX;
          this.mouseLastY = e.clientY;
          const stepDist = Math.hypot(dx, dy);
          if (this.mouseRmbDownNoLock) {
            this.mouseRmbDragDist += stepDist;
          }
          if (this.mouseLmbDownNoLock) {
            this.mouseLmbDragDist += stepDist;
            // Apply camera drag once past tap-jitter threshold (4px), or immediately if RMB drag is active
            if (this.mouseDragLook || this.mouseLmbDragDist >= 4) {
              this.addLookDelta(dx * 1.4, dy * 1.15);
            }
          } else {
            this.addLookDelta(dx * 1.4, dy * 1.15);
          }
        }
      }
    });

    const releasePointer = (e: PointerEvent) => {
      // Unconditionally release tracked pointer IDs for BOTH mouse and touch (fixes P1-5 stuck FIRE!)
      if (e.pointerId === this.joyPointerId) {
        this.joyPointerId = null;
        this.joyDx = 0;
        this.joyDy = 0;
        this.joySprintSinceMs = null;
        this.sprintLocked = false;
        this.onJoyVisual?.(false, 0, 0, 0, 0, false);
      }
      if (e.pointerId === this.lookPointerId) {
        this.lookPointerId = null;
      }
      if (e.pointerId === this.firePointerId) {
        this.firePointerId = null;
        this.state.fireHeld = false;
      }
      if (e.pointerId === this.adsPointerId) {
        this.adsPointerId = null;
        if (this.adsMode === 'hold') {
          this.state.ads = false;
        }
      }

      if (e.pointerType !== 'touch') {
        if (e.button === 0) {
          if (this.mouseLmbDownNoLock) {
            const lockStillPending =
              this.pointerLockPending && performance.now() - this.pointerLockReqAtMs < 150;
            // When on desktop (!isTouch) and Pointer Lock is unavailable/denied, a crisp non-drag LMB tap (< 4px) fires a shot
            if (
              e.type === 'pointerup' &&
              this.active &&
              !this.isTouchDevice &&
              document.pointerLockElement !== this.canvas &&
              !lockStillPending &&
              this.mouseLmbDragDist < 4
            ) {
              this.mouseTapFire = true;
            }
            this.mouseLmbDownNoLock = false;
            this.mouseLmbDragDist = 0;
          }
          this.mouseFire = false;
          this.mouseLmbDragLook = false;
        }
        if (e.button === 2) {
          if (this.mouseRmbDownNoLock) {
            // In non-pointerlock toggle mode, tap RMB toggles ADS while dragging RMB only rotates camera
            if (e.type === 'pointerup' && this.adsMode === 'toggle' && this.mouseRmbDragDist <= 6) {
              this.setAds(!this.state.ads);
            }
            this.mouseRmbDownNoLock = false;
            this.mouseRmbDragDist = 0;
          }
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
    // Never eat UI modal clicks or inactive canvas clicks
    if (!this.active || e.target !== this.canvas) return;

    if (e.pointerType === 'touch') {
      this.isTouchDevice = true;
      this.notifyTouchVisibility();
      const halfW = window.innerWidth * 0.45;
      if (e.clientX < halfW && this.joyPointerId === null) {
        this.joyPointerId = e.pointerId;
        this.joyOriginX = e.clientX;
        this.joyOriginY = e.clientY;
        this.joyDx = 0;
        this.joyDy = 0;
        this.joySprintSinceMs = null;
        this.sprintLocked = false;
        this.onJoyVisual?.(true, this.joyOriginX, this.joyOriginY, 0, 0, false);
      } else if (e.clientX >= halfW && this.lookPointerId === null) {
        this.lookPointerId = e.pointerId;
        this.lookLastX = e.clientX;
        this.lookLastY = e.clientY;
      }
      return;
    }

    // Desktop mouse handling (fixes P0-8 + non-pointerlock LMB tap-fire fallback)
    const locked = document.pointerLockElement === this.canvas;
    if (e.button === 0) {
      if (locked) {
        this.mouseFire = true;
      } else {
        // Not pointer-locked: enable LMB drag-look and track crisp non-drag tap (< 4px)
        this.mouseLmbDragLook = true;
        this.mouseLmbDownNoLock = true;
        this.mouseLmbDragDist = 0;
        this.mouseLastX = e.clientX;
        this.mouseLastY = e.clientY;

        const canTryLock =
          !navigator.webdriver &&
          !this.pointerLockUnavailable &&
          Boolean(this.canvas && typeof this.canvas.requestPointerLock === 'function');

        if (canTryLock && this.canvas) {
          this.pointerLockPending = true;
          this.pointerLockReqAtMs = performance.now();
          try {
            const maybePromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (maybePromise && typeof maybePromise.then === 'function') {
              maybePromise
                .then(() => {
                  this.pointerLockPending = false;
                })
                .catch(() => {
                  this.pointerLockPending = false;
                  this.pointerLockUnavailable = true;
                });
            }
          } catch {
            this.pointerLockPending = false;
            this.pointerLockUnavailable = true;
          }
        } else {
          this.pointerLockPending = false;
          if (!this.canvas || typeof this.canvas.requestPointerLock !== 'function') {
            this.pointerLockUnavailable = true;
          }
        }
      }
    } else if (e.button === 2) {
      if (locked) {
        if (this.adsMode === 'hold') {
          this.mouseAds = true;
        } else {
          this.setAds(!this.state.ads);
        }
      } else {
        this.mouseDragLook = true;
        this.mouseRmbDownNoLock = true;
        this.mouseRmbDragDist = 0;
        this.mouseLastX = e.clientX;
        this.mouseLastY = e.clientY;
        if (this.adsMode === 'hold') {
          this.mouseAds = true;
        }
      }
    }
  }

  private evaluateTouchSprintLock(nowMs: number): boolean {
    if (this.joyPointerId === null || this.state.crouch || this.state.ads || this.mouseAds) {
      this.joySprintSinceMs = null;
      this.sprintLocked = false;
      return false;
    }

    const joyMag = Math.hypot(this.joyDx, this.joyDy);
    const forwardY = -this.joyDy; // positive when pushing stick upward (forward)
    const forwardAngle = Math.atan2(Math.abs(this.joyDx), Math.max(0.0001, forwardY));

    if (this.sprintLocked) {
      if (joyMag > SPRINT_HOLD_MAG && forwardY > 0 && forwardAngle <= SPRINT_HOLD_ARC_RAD) {
        return true;
      }
      this.sprintLocked = false;
      this.joySprintSinceMs = null;
      return false;
    }

    if (joyMag > SPRINT_ENGAGE_MAG && forwardY > 0 && forwardAngle <= SPRINT_ARC_RAD) {
      if (this.joySprintSinceMs === null) {
        this.joySprintSinceMs = nowMs;
      } else if (nowMs - this.joySprintSinceMs >= SPRINT_HOLD_MS) {
        this.sprintLocked = true;
        return true;
      }
    } else {
      this.joySprintSinceMs = null;
    }

    return false;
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
    const locked = this.evaluateTouchSprintLock(performance.now());
    this.onJoyVisual?.(true, this.joyOriginX, this.joyOriginY, dx, dy, locked);
  }

  // Called by HUD touch buttons
  bindTouchButton(el: HTMLElement, action: TouchButtonAction): void {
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
        this.adsPointerId = e.pointerId;
        this.adsLastX = e.clientX;
        this.adsLastY = e.clientY;
        if (this.adsMode === 'hold') {
          this.setAds(true);
        } else {
          this.setAds(!this.state.ads);
        }
      } else if (action === 'crouch') {
        this.setCrouch(!this.state.crouch);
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
      } else if (action === 'plate') {
        this.state.platePressed = true;
      } else if (action === 'ammo') {
        this.state.useQuickItem = 'ammo';
      } else if (action === 'suture') {
        this.state.useQuickItem = 'suture';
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
    } else if (action === 'ads') {
      el.addEventListener('pointerup', (e) => {
        if (e.pointerId === this.adsPointerId) {
          this.adsPointerId = null;
          if (this.adsMode === 'hold') {
            this.state.ads = false;
          }
        }
      });
    }
  }

  consumeFrame(): InputState {
    if (!this.active) {
      return createEmptyState();
    }

    // Combine keyboard + active touch joystick (P0-4: only read joyDx/joyDy while joyPointerId !== null)
    let kx = 0;
    let kz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kz -= 1;

    const hasJoy = this.joyPointerId !== null;
    const tx = hasJoy && Math.abs(this.joyDx) > 0.12 ? this.joyDx : 0;
    const tz = hasJoy && Math.abs(this.joyDy) > 0.12 ? -this.joyDy : 0;

    let mx = kx !== 0 ? kx : tx;
    let mz = kz !== 0 ? kz : tz;
    const mag = Math.hypot(mx, mz);
    if (mag > 1) {
      mx /= mag;
      mz /= mag;
    }

    const prevSprintLocked = this.sprintLocked;
    const sprintTouch = this.evaluateTouchSprintLock(performance.now());
    if (hasJoy && prevSprintLocked !== sprintTouch) {
      this.onJoyVisual?.(true, this.joyOriginX, this.joyOriginY, this.joyDx * 54, this.joyDy * 54, sprintTouch);
    }

    const sprintKey = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const adsActive = this.state.ads || this.mouseAds;

    const snap: InputState = {
      moveX: mx,
      moveZ: mz,
      sprint: (sprintKey || sprintTouch) && mag > 0.4 && !this.state.crouch && !adsActive,
      sprintLocked: sprintTouch,
      crouch: this.state.crouch,
      ads: adsActive,
      fireHeld: this.state.fireHeld || this.mouseFire || this.mouseTapFire,
      lookDeltaX: this.state.lookDeltaX,
      lookDeltaY: this.state.lookDeltaY,
      rollPressed: this.state.rollPressed,
      reloadPressed: this.state.reloadPressed,
      interactPressed: this.state.interactPressed,
      swapPressed: this.state.swapPressed,
      selectSlot: this.state.selectSlot,
      healPressed: this.state.healPressed,
      platePressed: this.state.platePressed,
      useQuickItem: this.state.useQuickItem,
      flarePressed: this.state.flarePressed,
      empPressed: this.state.empPressed,
      mapPressed: this.state.mapPressed,
      pausePressed: this.state.pausePressed,
    };

    // Reset one-frame deltas & edge triggers
    this.mouseTapFire = false;
    this.state.lookDeltaX = 0;
    this.state.lookDeltaY = 0;
    this.state.rollPressed = false;
    this.state.reloadPressed = false;
    this.state.interactPressed = false;
    this.state.swapPressed = false;
    this.state.selectSlot = -1;
    this.state.healPressed = false;
    this.state.platePressed = false;
    this.state.useQuickItem = null;
    this.state.flarePressed = false;
    this.state.empPressed = false;
    this.state.mapPressed = false;
    this.state.pausePressed = false;

    return snap;
  }
}

export const inputManager = new InputManager();
