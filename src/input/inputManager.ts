import { FlightInput } from '../core/types';

export interface InputCallbacks {
  onCameraPreset: (idx: number) => void;
  onToggleExteriorView: () => void;
  onToggleGear: () => void;
  onToggleParkingBrake: () => void;
  onTriggerCatapult: () => void;
  onFlapStep: (dir: 1 | -1) => void;
  onToggleYoke: () => void;
  onToggleQrh: () => void;
  onAtcAck: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onCycleTimeScale: () => void;
  onToggleApproachGuides: () => void;
  onToggleAutopilot: () => void;
  onToggleAntiIce: () => void;
  onToggleWipers: () => void;
  onToggleFpv: () => void;
  onTogglePopoutMfd: () => void;
  onCycleSpeedbrake: () => void;
  onGamepadClick: (ndcX: number, ndcY: number) => void;
  onFreelookDelta: (dx: number, dy: number) => void;
  onResetFreelook: () => void;
}

function applyExpo(val: number, deadzone = 0.06, power = 1.8): number {
  if (Math.abs(val) < deadzone) return 0;
  const norm = (Math.abs(val) - deadzone) / (1 - deadzone);
  return Math.sign(val) * Math.pow(norm, power);
}

export class InputManager {
  private keys = new Set<string>();
  private callbacks: InputCallbacks;

  // Smoothed keyboard control axes with progressive micro-tap ramp & crisp release
  private kbPitch = 0;
  private kbRoll = 0;
  private kbYaw = 0;
  private kbRollHoldSec = 0;
  private kbYawHoldSec = 0;
  private kbPitchHoldSec = 0;
  public sensitivity = 1.0;

  // Mouse Virtual Yoke state
  public virtualYokeActive = false;
  private vyPitch = 0;
  private vyRoll = 0;

  // Right-click freelook
  private rightDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // Gamepad state & edge detectors
  public gamepadConnected = false;
  public gamepadName = '';
  public gamepadCursorMode = false;
  public gamepadCursorX = 0.5; // 0..1 screen norm
  public gamepadCursorY = 0.5;
  private prevGpButtons: boolean[] = [];

  private canvas: HTMLCanvasElement;
  private vyOverlay: HTMLElement;
  private vyDot: HTMLElement;
  private gpCursorEl: HTMLElement;

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.vyOverlay = document.getElementById('virtual-yoke-overlay')!;
    this.vyDot = document.getElementById('vy-dot')!;
    this.gpCursorEl = document.getElementById('gamepad-cursor')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.callbacks.onTogglePause();
        return;
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        this.callbacks.onToggleQrh();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        this.toggleVirtualYoke();
        return;
      }
      if (e.repeat) return;

      this.keys.add(e.code);

      if (e.code === 'Digit1') this.callbacks.onCameraPreset(0);
      else if (e.code === 'Digit2') this.callbacks.onCameraPreset(1);
      else if (e.code === 'Digit3') this.callbacks.onCameraPreset(2);
      else if (e.code === 'Digit4') this.callbacks.onCameraPreset(3);
      else if (e.code === 'Digit5') this.callbacks.onCameraPreset(4);
      else if (e.code === 'KeyG') this.callbacks.onToggleGear();
      else if (e.code === 'KeyP') this.callbacks.onToggleParkingBrake();
      else if (e.code === 'KeyK') this.callbacks.onTriggerCatapult();
      else if (e.code === 'BracketRight') this.callbacks.onFlapStep(1);
      else if (e.code === 'BracketLeft') this.callbacks.onFlapStep(-1);
      else if (e.code === 'KeyH') this.callbacks.onToggleYoke();
      else if (e.code === 'KeyC') this.callbacks.onAtcAck();
      else if (e.code === 'KeyM') this.callbacks.onToggleMute();
      else if (e.code === 'KeyV') this.callbacks.onResetFreelook();
      else if (e.code === 'KeyT') this.callbacks.onCycleTimeScale();
      else if (e.code === 'KeyU') this.callbacks.onToggleApproachGuides();
      else if (e.code === 'KeyO') this.callbacks.onToggleAutopilot();
      else if (e.code === 'KeyI') this.callbacks.onToggleAntiIce();
      else if (e.code === 'KeyL') this.callbacks.onToggleWipers();
      else if (e.code === 'KeyY') this.callbacks.onToggleFpv();
      else if (e.code === 'KeyN') this.callbacks.onTogglePopoutMfd();
      else if (e.code === 'Slash') this.callbacks.onCycleSpeedbrake();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.rightDragging = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        this.rightDragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.rightDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (this.rightDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.callbacks.onFreelookDelta(dx, dy);
      }

      if (this.virtualYokeActive) {
        const cx = window.innerWidth * 0.5;
        const cy = window.innerHeight * 0.5;
        const halfBox = 120;
        const rawX = Math.max(-1, Math.min(1, (e.clientX - cx) / halfBox));
        // Pulling mouse DOWN pulls yoke BACK (nose UP = positive pitch)
        const rawY = Math.max(-1, Math.min(1, (e.clientY - cy) / halfBox));
        this.vyRoll = applyExpo(rawX, 0.04, 1.5);
        this.vyPitch = applyExpo(rawY, 0.04, 1.5);

        this.vyDot.style.left = `${50 + rawX * 48}%`;
        this.vyDot.style.top = `${50 + rawY * 48}%`;
      }
    });

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadConnected = true;
      this.gamepadName = e.gamepad.id;
    });

    window.addEventListener('gamepaddisconnected', () => {
      this.gamepadConnected = false;
      this.gamepadName = '';
      this.gamepadCursorMode = false;
      this.gpCursorEl.classList.add('hidden');
    });
  }

  public toggleVirtualYoke(force?: boolean): void {
    this.virtualYokeActive = force !== undefined ? force : !this.virtualYokeActive;
    if (this.virtualYokeActive) {
      this.vyOverlay.classList.remove('hidden');
    } else {
      this.vyOverlay.classList.add('hidden');
      // Keep vyPitch/vyRoll decaying smoothly in poll() instead of abrupt nose snap!
    }
  }

  public poll(dt: number): FlightInput {
    // 1. Poll Gamepad / USB Flight Stick
    let gpPitch = 0;
    let gpRoll = 0;
    let gpYaw = 0;
    let gpBrake = 0;
    let gpTrim = 0;
    let gpThrottle = 0;
    let usingGamepad = false;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads.find((p) => p && p.connected) || null;
    if (gp) {
      this.gamepadConnected = true;
      this.gamepadName = gp.id;

      // Left stick or main joystick X/Y
      gpRoll = applyExpo(gp.axes[0] ?? 0, 0.06, 1.8);
      // Pulling stick down (positive axis 1) -> nose up (positive pitch)
      gpPitch = applyExpo(gp.axes[1] ?? 0, 0.06, 1.8);

      // Rudder via LT (btn 6) / RT (btn 7) or Z-twist axis on flight sticks
      const lt = gp.buttons[6]?.value ?? 0;
      const rt = gp.buttons[7]?.value ?? 0;
      if (lt > 0.65 && rt > 0.65) {
        gpBrake = 1.0;
        gpYaw = 0;
      } else {
        gpYaw = applyExpo(rt - lt, 0.05, 1.5);
      }

      // Trim LB (4) / RB (5)
      if (gp.buttons[4]?.pressed) gpTrim -= 1;
      if (gp.buttons[5]?.pressed) gpTrim += 1;

      // Throttle Y (3) up / A (0) down (unless cursor mode)
      if (!this.gamepadCursorMode) {
        if (gp.buttons[3]?.pressed) gpThrottle += 1;
        if (gp.buttons[0]?.pressed) gpThrottle -= 1;
      }

      // Edge-triggered buttons
      const pressedNow = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
      const justPressed = (idx: number) => pressedNow(idx) && !this.prevGpButtons[idx];

      // D-pad Camera presets: Up=1(Overhead), Down=2(Pedestal), Left=0(Main), Right=3(Outside)
      if (justPressed(12)) this.callbacks.onCameraPreset(1);
      if (justPressed(13)) this.callbacks.onCameraPreset(2);
      if (justPressed(14)) this.callbacks.onCameraPreset(0);
      if (justPressed(15)) this.callbacks.onCameraPreset(3);

      // X (2) / B (1): Flaps
      if (justPressed(2)) this.callbacks.onFlapStep(-1);
      if (justPressed(1)) this.callbacks.onFlapStep(1);

      // Back/Select (8): Gear toggle, Start (9): Pause, L3 (10): Toggle Exterior 3D View!
      if (justPressed(8)) this.callbacks.onToggleGear();
      if (justPressed(9)) this.callbacks.onTogglePause();
      if (justPressed(10)) this.callbacks.onToggleExteriorView();

      // R3 (11): Pure-gamepad cockpit pointer mode
      if (justPressed(11)) {
        this.gamepadCursorMode = !this.gamepadCursorMode;
        this.gpCursorEl.classList.toggle('hidden', !this.gamepadCursorMode);
      }

      if (this.gamepadCursorMode) {
        const rx = applyExpo(gp.axes[2] ?? 0, 0.12, 1.3);
        const ry = applyExpo(gp.axes[3] ?? 0, 0.12, 1.3);
        this.gamepadCursorX = Math.max(0.05, Math.min(0.95, this.gamepadCursorX + rx * 0.7 * dt));
        this.gamepadCursorY = Math.max(0.05, Math.min(0.95, this.gamepadCursorY + ry * 0.7 * dt));
        this.gpCursorEl.style.left = `${this.gamepadCursorX * 100}%`;
        this.gpCursorEl.style.top = `${this.gamepadCursorY * 100}%`;
        if (justPressed(0)) {
          const ndcX = this.gamepadCursorX * 2 - 1;
          const ndcY = -(this.gamepadCursorY * 2 - 1);
          this.callbacks.onGamepadClick(ndcX, ndcY);
        }
      } else {
        // Right stick freelook when not in cursor mode
        const rx = applyExpo(gp.axes[2] ?? 0, 0.15, 1.5);
        const ry = applyExpo(gp.axes[3] ?? 0, 0.15, 1.5);
        if (Math.abs(rx) > 0.01 || Math.abs(ry) > 0.01) {
          this.callbacks.onFreelookDelta(rx * 220 * dt, ry * 180 * dt);
        }
      }

      this.prevGpButtons = gp.buttons.map((b) => b.pressed);

      if (
        Math.abs(gpPitch) > 0.01 ||
        Math.abs(gpRoll) > 0.01 ||
        Math.abs(gpYaw) > 0.01 ||
        Math.abs(gpThrottle) > 0.01 ||
        Math.abs(gpTrim) > 0.01 ||
        gpBrake > 0.01
      ) {
        usingGamepad = true;
      }
    }

    // 2. Precision Keyboard Control Law:
    // Short tap (<0.2s) gives surgical micro-alignment deflection (0.28..0.45); holding ramps smoothly to full authority;
    // releasing snaps back crisply (rate 12.5) to eliminate sluggish coasting & PIO runway oscillation!
    const rawKbPitchDir =
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
    const rawKbRollDir =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const rawKbYawDir = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);

    this.kbPitchHoldSec = rawKbPitchDir !== 0 ? Math.min(0.6, this.kbPitchHoldSec + dt) : 0;
    this.kbRollHoldSec = rawKbRollDir !== 0 ? Math.min(0.6, this.kbRollHoldSec + dt) : 0;
    this.kbYawHoldSec = rawKbYawDir !== 0 ? Math.min(0.6, this.kbYawHoldSec + dt) : 0;

    const pitchScale = 0.34 + 0.44 * Math.min(1, this.kbPitchHoldSec / 0.40);
    const rollScale = 0.28 + 0.56 * Math.min(1, this.kbRollHoldSec / 0.42);
    const yawScale = 0.30 + 0.58 * Math.min(1, this.kbYawHoldSec / 0.38);

    const targetKbPitch = rawKbPitchDir * pitchScale;
    const targetKbRoll = rawKbRollDir * rollScale;
    const targetKbYaw = rawKbYawDir * yawScale;

    const pitchRate = rawKbPitchDir !== 0 ? 7.5 : 12.0;
    const rollRate = rawKbRollDir !== 0 ? 7.2 : 13.0;
    const yawRate = rawKbYawDir !== 0 ? 7.5 : 12.5;
    this.kbPitch += (targetKbPitch - this.kbPitch) * Math.min(1, pitchRate * dt);
    this.kbRoll += (targetKbRoll - this.kbRoll) * Math.min(1, rollRate * dt);
    this.kbYaw += (targetKbYaw - this.kbYaw) * Math.min(1, yawRate * dt);
    if (rawKbPitchDir === 0 && Math.abs(this.kbPitch) < 0.004) this.kbPitch = 0;
    if (rawKbRollDir === 0 && Math.abs(this.kbRoll) < 0.004) this.kbRoll = 0;
    if (rawKbYawDir === 0 && Math.abs(this.kbYaw) < 0.004) this.kbYaw = 0;

    const kbThrottle = (this.keys.has('KeyR') || this.keys.has('Equal') ? 1 : 0) -
      (this.keys.has('KeyF') || this.keys.has('Minus') ? 1 : 0);
    const kbTrim = (this.keys.has('KeyX') ? 1 : 0) - (this.keys.has('KeyZ') ? 1 : 0);
    const kbBrake = this.keys.has('KeyB') ? 1 : 0;

    // Smoothly decay residual virtual yoke deflection when released (prevents sudden nose drop!)
    if (!this.virtualYokeActive && (Math.abs(this.vyPitch) > 0.002 || Math.abs(this.vyRoll) > 0.002)) {
      const decay = Math.max(0, 1 - dt * 2.8);
      this.vyPitch *= decay;
      this.vyRoll *= decay;
    }

    // 3. Blend sources cleanly & apply user-calibrated flight control sensitivity
    let pitch = this.kbPitch + (!this.virtualYokeActive ? this.vyPitch : 0);
    let roll = this.kbRoll + (!this.virtualYokeActive ? this.vyRoll : 0);
    let inputSource: FlightInput['inputSource'] = 'KEYBOARD';

    if (this.virtualYokeActive) {
      pitch = Math.max(-1, Math.min(1, this.vyPitch + this.kbPitch * 0.5));
      roll = Math.max(-1, Math.min(1, this.vyRoll + this.kbRoll * 0.5));
      inputSource = 'VIRTUAL_YOKE';
    }
    if (usingGamepad || this.gamepadConnected) {
      if (Math.abs(gpPitch) > 0.01 || Math.abs(gpRoll) > 0.01 || !this.virtualYokeActive) {
        pitch = Math.max(-1, Math.min(1, gpPitch + this.kbPitch));
        roll = Math.max(-1, Math.min(1, gpRoll + this.kbRoll));
      }
      if (this.gamepadConnected) inputSource = 'GAMEPAD';
    }

    const sens = Math.max(0.45, Math.min(1.6, this.sensitivity));
    return {
      pitch: Math.max(-1, Math.min(1, pitch * sens)),
      roll: Math.max(-1, Math.min(1, roll * sens)),
      yaw: Math.max(-1, Math.min(1, (gpYaw + this.kbYaw) * sens)),
      brake: Math.max(gpBrake, kbBrake),
      trimDelta: Math.max(-1, Math.min(1, gpTrim + kbTrim)),
      throttleDelta: Math.max(-1, Math.min(1, gpThrottle + kbThrottle)),
      inputSource,
    };
  }
}
