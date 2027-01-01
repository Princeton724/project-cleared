import { AircraftState, SparkOrigin, WeatherPreset } from '../core/types';

export interface ReplayFrame {
  flightTimeSec: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  headingRad: number;
  pitchRad: number;
  bankRad: number;
  iasKts: number;
  groundSpeedKts: number;
  vsFpm: number;
  aoaDeg: number;
  gForce: number;
  onGround: boolean;
  hasTakenOff: boolean;
  gearPos: number;
  flapDeg: number;
  speedbrakePos: number;
  elevatorDeflection: number;
  aileronDeflection: number;
  rudderDeflection: number;
  n1L: number;
  n1R: number;
  throttleL: number;
  throttleR: number;
  eng1Fire: boolean;
  eng2Fire: boolean;
  extLights: boolean;
  elecMainBusOk: boolean;
  sparkBurstTimer: number;
  sparkOrigin: SparkOrigin;
  arrestingWireCaught: number;
  activeWeather: WeatherPreset;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * 15-Second Ring-Buffer Flight Instant Replay Recorder (30 Hz sampling, smooth interpolation).
 * Captures aircraft trajectory, attitude, control surfaces, thrust, sparks, and touchdown state.
 */
export class InstantReplayRecorder {
  private readonly maxDurationSec = 15.0;
  private readonly sampleIntervalSec = 1 / 30;
  private frames: ReplayFrame[] = [];
  private sampleAccum = 0;

  public active = false;
  public playing = true;
  public playbackSpeed: 0.5 | 1.0 = 0.5;
  public cursorSec = 0;

  public clear(): void {
    this.frames = [];
    this.sampleAccum = 0;
    this.active = false;
    this.playing = true;
    this.cursorSec = 0;
  }

  public get durationSec(): number {
    if (this.frames.length < 2) return 0;
    return Math.max(0.1, this.frames[this.frames.length - 1].flightTimeSec - this.frames[0].flightTimeSec);
  }

  public get hasClip(): boolean {
    return this.frames.length >= 10;
  }

  public record(s: AircraftState, dt: number): void {
    if (this.active) return;
    this.sampleAccum += dt;
    if (this.sampleAccum < this.sampleIntervalSec && this.frames.length > 0) return;
    this.sampleAccum = 0;

    this.frames.push({
      flightTimeSec: s.flightTimeSec,
      x: s.x,
      y: s.y,
      z: s.z,
      vx: s.vx,
      vy: s.vy,
      vz: s.vz,
      headingRad: s.headingRad,
      pitchRad: s.pitchRad,
      bankRad: s.bankRad,
      iasKts: s.iasKts,
      groundSpeedKts: s.groundSpeedKts,
      vsFpm: s.vsFpm,
      aoaDeg: s.aoaDeg,
      gForce: s.gForce,
      onGround: s.onGround,
      hasTakenOff: s.hasTakenOff,
      gearPos: s.gearPos,
      flapDeg: s.flapDeg,
      speedbrakePos: s.speedbrakePos,
      elevatorDeflection: s.elevatorDeflection,
      aileronDeflection: s.aileronDeflection,
      rudderDeflection: s.rudderDeflection,
      n1L: s.engines[0].n1,
      n1R: s.engines[1].n1,
      throttleL: s.controls.throttleL,
      throttleR: s.controls.throttleR,
      eng1Fire: s.engines[0].onFire,
      eng2Fire: s.engines[1].onFire,
      extLights: s.controls.extLights,
      elecMainBusOk: s.elecMainBusOk,
      sparkBurstTimer: s.sparkBurstTimer,
      sparkOrigin: s.sparkOrigin,
      arrestingWireCaught: s.arrestingWireCaught,
      activeWeather: s.activeWeather,
    });

    // Trim frames older than maxDurationSec
    const latestT = s.flightTimeSec;
    while (this.frames.length > 2 && latestT - this.frames[0].flightTimeSec > this.maxDurationSec) {
      this.frames.shift();
    }
  }

  public startReplay(): boolean {
    if (!this.hasClip) return false;
    this.active = true;
    this.playing = true;
    this.cursorSec = 0;
    return true;
  }

  public stopReplay(): void {
    this.active = false;
  }

  public step(dt: number, outState: AircraftState): void {
    if (!this.active || this.frames.length < 2) return;
    const dur = this.durationSec;
    if (this.playing) {
      this.cursorSec += dt * this.playbackSpeed;
      if (this.cursorSec > dur) {
        this.cursorSec = 0;
      }
    }
    this.applyAt(this.cursorSec, outState);
  }

  public applyAt(offsetSec: number, out: AircraftState): void {
    if (this.frames.length === 0) return;
    const t0 = this.frames[0].flightTimeSec;
    const targetT = t0 + Math.max(0, Math.min(this.durationSec, offsetSec));

    // Binary search for surrounding frames [lo, hi]
    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid].flightTimeSec <= targetT) lo = mid;
      else hi = mid;
    }

    const a = this.frames[lo];
    const b = this.frames[hi];
    const span = Math.max(1e-5, b.flightTimeSec - a.flightTimeSec);
    const k = Math.max(0, Math.min(1, (targetT - a.flightTimeSec) / span));

    out.flightTimeSec = lerp(a.flightTimeSec, b.flightTimeSec, k);
    out.x = lerp(a.x, b.x, k);
    out.y = lerp(a.y, b.y, k);
    out.z = lerp(a.z, b.z, k);
    out.vx = lerp(a.vx, b.vx, k);
    out.vy = lerp(a.vy, b.vy, k);
    out.vz = lerp(a.vz, b.vz, k);
    out.headingRad = lerpAngle(a.headingRad, b.headingRad, k);
    out.pitchRad = lerp(a.pitchRad, b.pitchRad, k);
    out.bankRad = lerp(a.bankRad, b.bankRad, k);
    out.iasKts = lerp(a.iasKts, b.iasKts, k);
    out.groundSpeedKts = lerp(a.groundSpeedKts, b.groundSpeedKts, k);
    out.vsFpm = lerp(a.vsFpm, b.vsFpm, k);
    out.aoaDeg = lerp(a.aoaDeg, b.aoaDeg, k);
    out.gForce = lerp(a.gForce, b.gForce, k);
    out.onGround = k < 0.5 ? a.onGround : b.onGround;
    out.hasTakenOff = k < 0.5 ? a.hasTakenOff : b.hasTakenOff;
    out.gearPos = lerp(a.gearPos, b.gearPos, k);
    out.flapDeg = lerp(a.flapDeg, b.flapDeg, k);
    out.speedbrakePos = lerp(a.speedbrakePos, b.speedbrakePos, k);
    out.elevatorDeflection = lerp(a.elevatorDeflection, b.elevatorDeflection, k);
    out.aileronDeflection = lerp(a.aileronDeflection, b.aileronDeflection, k);
    out.rudderDeflection = lerp(a.rudderDeflection, b.rudderDeflection, k);
    out.engines[0].n1 = lerp(a.n1L, b.n1L, k);
    out.engines[1].n1 = lerp(a.n1R, b.n1R, k);
    out.engines[0].running = out.engines[0].n1 > 10;
    out.engines[1].running = out.engines[1].n1 > 10;
    out.engines[0].onFire = k < 0.5 ? a.eng1Fire : b.eng1Fire;
    out.engines[1].onFire = k < 0.5 ? a.eng2Fire : b.eng2Fire;
    out.controls.throttleL = lerp(a.throttleL, b.throttleL, k);
    out.controls.throttleR = lerp(a.throttleR, b.throttleR, k);
    out.controls.extLights = k < 0.5 ? a.extLights : b.extLights;
    out.elecMainBusOk = k < 0.5 ? a.elecMainBusOk : b.elecMainBusOk;
    out.sparkBurstTimer = lerp(a.sparkBurstTimer, b.sparkBurstTimer, k);
    out.sparkOrigin = k < 0.5 ? a.sparkOrigin : b.sparkOrigin;
    out.arrestingWireCaught = k < 0.5 ? a.arrestingWireCaught : b.arrestingWireCaught;
    out.activeWeather = k < 0.5 ? a.activeWeather : b.activeWeather;
  }
}
