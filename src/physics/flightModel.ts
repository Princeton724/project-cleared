import * as THREE from 'three';
import { AircraftState, FlightInput, MissionConfig, RunwayDef, WeatherPreset } from '../core/types';
import { FT_TO_M, KTS_TO_MS, M_TO_FT, MS_TO_KTS } from '../scenarios/missions';

/**
 * Shared Carrier Ocean Swell motion (used identically by 3D Carrier mesh & Flight Physics!)
 */
export function getCarrierMotion(
  timeSec: number,
  weather: WeatherPreset
): { heaveM: number; pitchRad: number; rollRad: number } {
  const amp = weather === 'HAIL' ? 1.25 : weather === 'STORM' ? 1.1 : weather === 'RAIN' ? 0.65 : 0.35;
  return {
    heaveM: Math.sin(timeSec * 0.65) * 0.72 * amp,
    pitchRad: Math.sin(timeSec * 0.52 + 0.8) * THREE.MathUtils.degToRad(1.15) * amp,
    rollRad: Math.cos(timeSec * 0.41) * THREE.MathUtils.degToRad(0.85) * amp,
  };
}

/**
 * Exact runway surface elevation at alongM, accounting for Carrier Pitching Deck & Lukla Sloped Cliffs!
 */
export function getRunwaySurfaceY(
  rwy: RunwayDef,
  alongM: number,
  timeSec: number,
  weather: WeatherPreset
): number {
  if (rwy.style === 'CARRIER') {
    const mot = getCarrierMotion(timeSec, weather);
    const offsetFromCenter = alongM - rwy.lengthM * 0.5;
    return rwy.elevationM + mot.heaveM + offsetFromCenter * Math.sin(mot.pitchRad);
  }
  const slope = rwy.slopeDeg ?? 0;
  if (Math.abs(slope) > 0.01) {
    return rwy.elevationM + alongM * Math.tan(THREE.MathUtils.degToRad(slope));
  }
  return rwy.elevationM;
}

// RJ-200 Reference Aerodynamic Constants
const MASS_KG = 24000; // ~24 tons regional twin-jet
const WING_AREA_M2 = 58.0;
const WING_SPAN_M = 23.2;
const CHORD_M = 2.6;
const MAX_THRUST_PER_ENG_N = 43000; // ~43 kN per engine (86 kN total, T/W ~0.36 realistic regional jet)
const GRAVITY = 9.80665;
const FLAP_DEGS = [0, 15, 30] as const;

const _q = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _vWorld = new THREE.Vector3();
const _vAir = new THREE.Vector3();
const _force = new THREE.Vector3();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function shortestAngleDeg(fromDeg: number, toDeg: number): number {
  let diff = ((toDeg - fromDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function airDensity(altM: number): number {
  return 1.225 * Math.pow(Math.max(0.2, 1 - 0.0000225577 * Math.max(0, altM)), 4.256);
}

/**
 * Computes lateral/longitudinal offset relative to a runway.
 * alongM: distance past threshold along runway heading
 * crossM: positive to the RIGHT of runway centerline
 */
export function getRunwayCoords(
  x: number,
  z: number,
  rwy: { x: number; z: number; headingDeg: number }
): { alongM: number; crossM: number } {
  const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
  const fx = Math.sin(hRad);
  const fz = -Math.cos(hRad);
  const rx = Math.cos(hRad);
  const rz = Math.sin(hRad);
  const dx = x - rwy.x;
  const dz = z - rwy.z;
  return {
    alongM: dx * fx + dz * fz,
    crossM: dx * rx + dz * rz,
  };
}

export function isOnAnyRunway(
  x: number,
  z: number,
  mission: MissionConfig
): { onRunway: boolean; rwy: MissionConfig['departure'] | null; alongM: number; crossM: number } {
  for (const rwy of [mission.departure, mission.arrival]) {
    const { alongM, crossM } = getRunwayCoords(x, z, rwy);
    const padAlong = rwy.style === 'CARRIER' ? 8 : rwy.style === 'CLIFF_SLOPE' ? 12 : 110;
    const widthFactor = rwy.style === 'CARRIER' ? 0.56 : 0.62;
    if (alongM >= -padAlong && alongM <= rwy.lengthM + padAlong && Math.abs(crossM) <= rwy.widthM * widthFactor) {
      return { onRunway: true, rwy, alongM, crossM };
    }
  }
  const dest = getRunwayCoords(x, z, mission.arrival);
  return { onRunway: false, rwy: null, alongM: dest.alongM, crossM: dest.crossM };
}

/**
 * 120 Hz fixed-timestep flight dynamics solver
 */
export function stepFlightPhysics(
  s: AircraftState,
  input: FlightInput,
  mission: MissionConfig,
  dt: number
): void {
  if (s.crashed || s.completed) return;

  const ctrl = s.controls;

  // 1. Update Wind & Dynamic Weather Turbulence field
  const gustWave =
    Math.sin(s.flightTimeSec * 0.7) * 0.6 + Math.sin(s.flightTimeSec * 1.9 + 1.2) * 0.4;
  const windShearActive = s.failures.some((f) => f.type === 'WINDSHEAR' && f.stage === 'ACTIVE');
  const wxGustBoost =
    s.activeWeather === 'STORM' ? 9 : s.activeWeather === 'HAIL' ? 11 : s.activeWeather === 'RAIN' ? 3 : 0;
  const effWindKts = Math.max(
    0,
    mission.windSpeedKts + (mission.windGustKts + wxGustBoost * 0.45) * gustWave + wxGustBoost * 0.35 + (windShearActive ? 14 : 0)
  );
  // Wind direction is FROM which wind blows; air moves toward windDir + 180
  const windToRad = THREE.MathUtils.degToRad(mission.windDirDeg + 180);
  const windMs = effWindKts * KTS_TO_MS;
  s.windSpeedKts = effWindKts;
  s.windDirDeg = mission.windDirDeg;
  s.windX = Math.sin(windToRad) * windMs;
  s.windZ = -Math.cos(windToRad) * windMs;
  const wxDraft =
    s.activeWeather === 'STORM'
      ? Math.sin(s.flightTimeSec * 3.1) * 2.2
      : s.activeWeather === 'HAIL'
        ? -1.4 + Math.sin(s.flightTimeSec * 4.3) * 2.6
        : 0;
  s.windY = (windShearActive ? -5.8 - 2.2 * Math.sin(s.flightTimeSec * 2.5) : 0) + wxDraft;

  // Storm cell & active storm/hail turbulence (only affects airborne flight, NOT parked 24-ton jet!)
  let stormTurb = 0;
  if (!s.onGround) {
    stormTurb = s.activeWeather === 'HAIL' ? 0.32 : s.activeWeather === 'STORM' ? 0.25 : 0;
    for (const cell of mission.storms) {
      const d = Math.hypot(s.x - cell.x, s.z - cell.z);
      if (d < cell.radiusM) {
        const factor = (1 - d / cell.radiusM) * cell.intensity;
        stormTurb = Math.max(stormTurb, factor);
      }
    }
    if (stormTurb > 0.05) {
      s.windY += Math.sin(s.flightTimeSec * 5.2) * stormTurb * 3.8;
    }
  } else {
    s.windY = 0;
  }
  s.inStormTurbulence = stormTurb;

  // 2. Actuator motion: Flaps, Gear, Speedbrake, Trim
  const targetFlapDeg = FLAP_DEGS[ctrl.flapDetent];
  if (!s.flapJammed && s.hydPressurePsi > 1200) {
    const flapRate = 6.0; // deg/s
    const diff = targetFlapDeg - s.flapDeg;
    s.flapDeg += clamp(diff, -flapRate * dt, flapRate * dt);
  }
  // Overspeed flap jam check (Vfe: 15° -> 205 kts, 30° -> 165 kts)
  if (!s.flapJammed && !s.onGround) {
    if (s.flapDeg > 20 && s.iasKts > 175) {
      s.flapJammed = true;
    } else if (s.flapDeg > 5 && s.iasKts > 218) {
      s.flapJammed = true;
    }
  }

  const targetGear = ctrl.gearLeverDown ? 1 : 0;
  const gearCanMove = (!s.gearJammed && s.hydPressurePsi > 1400) || (ctrl.stbyHyd && ctrl.gearLeverDown);
  if (gearCanMove) {
    if (ctrl.stbyHyd && s.gearJammed) {
      s.gearJammed = false; // STBY HYD clears hydraulic gear jam!
    }
    const gearRate = 0.28; // ~3.5s full transit
    const diff = targetGear - s.gearPos;
    s.gearPos += clamp(diff, -gearRate * dt, gearRate * dt);
  }

  let targetSb = 0;
  if (ctrl.speedbrakeMode === 'FULL') targetSb = 1;
  else if (ctrl.speedbrakeMode === 'ARMED' && s.onGround && ctrl.throttleL < 0.15) targetSb = 1;
  s.speedbrakePos += clamp(targetSb - s.speedbrakePos, -2.5 * dt, 2.5 * dt);

  // Manual trim adjustment from input
  if (Math.abs(input.trimDelta) > 0.01 && !ctrl.apMaster) {
    ctrl.pitchTrimDeg = clamp(ctrl.pitchTrimDeg + input.trimDelta * 3.8 * dt, -8, 12);
  }

  // Throttle adjustment from continuous keyboard/gamepad input
  if (Math.abs(input.throttleDelta) > 0.01) {
    const minThr = s.onGround ? -0.35 : 0.0;
    const step = input.throttleDelta * 0.55 * dt;
    if (!s.engines[0].failed && !ctrl.fireHandle1Pulled) {
      ctrl.throttleL = clamp(ctrl.throttleL + step, minThr, 1.0);
    }
    if (!s.engines[1].failed && !ctrl.fireHandle2Pulled) {
      ctrl.throttleR = clamp(ctrl.throttleR + step, minThr, 1.0);
    }
  }
  // Prevent airborne reverse thrust
  if (!s.onGround) {
    if (ctrl.throttleL < 0) ctrl.throttleL = 0;
    if (ctrl.throttleR < 0) ctrl.throttleR = 0;
  }

  // 3. Engine N1/N2/Thrust spool-up lag (tau = 1.8s)
  const rho = airDensity(s.y);
  const densityRatio = rho / 1.225;
  const antiIcePenalty = ctrl.antiIce ? 0.96 : 1.0;

  for (let i = 0; i < 2; i++) {
    const eng = s.engines[i];
    const master = i === 0 ? ctrl.eng1Master : ctrl.eng2Master;
    const firePulled = i === 0 ? ctrl.fireHandle1Pulled : ctrl.fireHandle2Pulled;
    const thrCmd = i === 0 ? ctrl.throttleL : ctrl.throttleR;
    const fuelAvailable = i === 0
      ? s.fuelLeftKg > 5 || (ctrl.fuelXfeed && s.fuelRightKg > 5)
      : s.fuelRightKg > 5 || (ctrl.fuelXfeed && s.fuelLeftKg > 5);

    if (firePulled) {
      eng.onFire = false;
      eng.firePrecursor = false;
      eng.extinguished = true;
      eng.failed = true;
      eng.running = false;
      eng.starting = false;
      if (i === 0) ctrl.throttleL = 0;
      else ctrl.throttleR = 0;
    }

    const canRun = master && !eng.failed && !firePulled && fuelAvailable && ctrl.mainPwrMode !== 'OFF';
    let targetN1 = 0;
    let targetN2 = 0;
    if (canRun) {
      if (!eng.running) {
        eng.starting = true;
        targetN2 = 62;
        targetN1 = 22;
        if (eng.n1 > 19.5) {
          eng.running = true;
          eng.starting = false;
        }
      } else {
        const absThr = thrCmd >= 0 ? thrCmd : Math.abs(thrCmd) * 1.9; // reverse spools up to ~80% N1
        targetN1 = (22 + absThr * 78) * antiIcePenalty;
        targetN2 = 62 + absThr * 36;
      }
    } else {
      eng.running = false;
      eng.starting = false;
      targetN1 = 0;
      targetN2 = 0;
    }

    // Authentic turbofan spool lag (slower at low RPM, faster at high RPM)
    const tau = eng.starting ? 4.2 : targetN1 > eng.n1 ? 1.85 : 1.45;
    eng.n1 += ((targetN1 - eng.n1) / tau) * dt;
    eng.n2 += ((targetN2 - eng.n2) / (tau * 0.9)) * dt;

    // EGT & Oil Temp
    const targetEgt = eng.onFire
      ? 980
      : eng.firePrecursor
        ? 790
        : eng.running || eng.starting
          ? 360 + eng.n1 * 3.8
          : Math.max(s.oatC, 20);
    eng.egt += (targetEgt - eng.egt) * Math.min(1, dt * 0.8);

    const targetOil = eng.onFire
      ? 165
      : eng.firePrecursor
        ? 138
        : eng.running
          ? 72 + eng.n1 * 0.35
          : Math.max(s.oatC, 20);
    eng.oilTemp += (targetOil - eng.oilTemp) * Math.min(1, dt * 0.6);

    // Thrust output
    if (eng.running) {
      const n1Frac = clamp((eng.n1 - 20) / 80, 0, 1.05);
      const thrustCurve = Math.pow(n1Frac, 1.55);
      if (thrCmd < -0.02 && s.onGround) {
        // Reverse thrust ~45% of max forward thrust
        eng.thrustN = -MAX_THRUST_PER_ENG_N * 0.45 * clamp(Math.abs(thrCmd) / 0.35, 0, 1) * densityRatio;
      } else {
        // Idle residual thrust + full curve
        eng.thrustN = MAX_THRUST_PER_ENG_N * (0.04 + 0.96 * thrustCurve) * Math.pow(densityRatio, 0.7);
      }
    } else {
      eng.thrustN = 0;
    }

    // Fuel burn
    if (eng.running) {
      const burnKgSec = 0.14 + (eng.n1 / 100) * 0.42;
      if (ctrl.fuelXfeed) {
        if (s.fuelLeftKg > s.fuelRightKg) s.fuelLeftKg = Math.max(0, s.fuelLeftKg - burnKgSec * dt);
        else s.fuelRightKg = Math.max(0, s.fuelRightKg - burnKgSec * dt);
      } else if (i === 0) {
        s.fuelLeftKg = Math.max(0, s.fuelLeftKg - burnKgSec * dt);
      } else {
        s.fuelRightKg = Math.max(0, s.fuelRightKg - burnKgSec * dt);
      }
    }
  }

  // Crossfeed balances tanks slowly
  if (ctrl.fuelXfeed) {
    const diff = s.fuelLeftKg - s.fuelRightKg;
    const transfer = clamp(diff * 0.12, -8, 8) * dt;
    s.fuelLeftKg -= transfer;
    s.fuelRightKg += transfer;
  }

  // 4. Orientation basis vectors
  _euler.set(s.pitchRad, -s.headingRad, -s.bankRad, 'YXZ');
  _q.setFromEuler(_euler);
  _fwd.set(0, 0, -1).applyQuaternion(_q);
  _right.set(1, 0, 0).applyQuaternion(_q);
  _up.set(0, 1, 0).applyQuaternion(_q);

  // Relative air velocity
  _vWorld.set(s.vx, s.vy, s.vz);
  _vAir.set(s.vx - s.windX, s.vy - s.windY, s.vz - s.windZ);

  const vForward = _vAir.dot(_fwd);
  const vRight = _vAir.dot(_right);
  const vUp = _vAir.dot(_up);
  const tasMs = _vAir.length();
  const iasMs = tasMs * Math.sqrt(densityRatio);

  s.tasKts = tasMs * MS_TO_KTS;
  s.iasKts = iasMs * MS_TO_KTS;
  s.groundSpeedKts = Math.hypot(s.vx, s.vz) * MS_TO_KTS;
  s.altitudeFt = s.y * M_TO_FT;
  s.aglFt = Math.max(0, (s.y - 2.2) * M_TO_FT);
  s.vsFpm = s.vy * M_TO_FT * 60;
  s.oatC = mission.oatGroundC - (s.altitudeFt / 1000) * 2.0;

  // Displayed IAS (affected by pitot icing)
  if (s.pitotIced) {
    // Frozen or erratic with altitude change
    s.displayedIasKts = s.pitotFrozenIas + Math.sin(s.flightTimeSec * 1.4) * 3.5;
  } else {
    s.displayedIasKts = s.iasKts;
    s.pitotFrozenIas = s.iasKts;
  }

  // Angle of Attack, Sideslip & True 3D Flight Path Vector (for FPV Birdie!)
  const aoaRad = tasMs > 5 ? Math.atan2(-vUp, Math.max(1, vForward)) : 0;
  const slipRad = tasMs > 5 ? Math.atan2(vRight, Math.max(1, vForward)) : 0;
  s.aoaDeg = THREE.MathUtils.radToDeg(aoaRad);
  s.slipDeg = THREE.MathUtils.radToDeg(slipRad);

  const groundSpeedMs = Math.hypot(s.vx, s.vz);
  if (groundSpeedMs > 10) {
    s.flightPathPitchRad = Math.atan2(s.vy, groundSpeedMs);
    const trackDeg = wrapDeg(THREE.MathUtils.radToDeg(Math.atan2(s.vx, -s.vz)));
    s.flightPathYawRad = THREE.MathUtils.degToRad(trackDeg);
    s.trackDriftDeg = shortestAngleDeg(THREE.MathUtils.radToDeg(s.headingRad), trackDeg);
  } else {
    s.flightPathPitchRad = s.pitchRad;
    s.flightPathYawRad = s.headingRad;
    s.trackDriftDeg = 0;
  }

  // 5. Autopilot & Flight Director Controller (PID)
  updateAutopilotAndControls(s, input, mission, dt);

  // 6. Aerodynamic Forces (Lift, Drag, Sideforce, Ground Effect, Stall)
  const qDyn = 0.5 * rho * tasMs * tasMs;
  const flapFrac = s.flapDeg / 30;
  const stallAoaDeg = (15.5 + flapFrac * 2.8) - s.iceAccumulation * 5.0;

  s.stallWarning = !s.onGround && s.iasKts > 40 && s.aoaDeg > stallAoaDeg - 2.4;
  s.stalling = !s.onGround && s.iasKts > 40 && s.aoaDeg > stallAoaDeg;
  s.overspeed = s.iasKts > 280;

  // CL curve with smooth stall drop
  const cl0 = 0.24 + flapFrac * 0.68;
  const clAlpha = 5.15; // per rad
  let cl = cl0 + clAlpha * aoaRad;
  if (s.aoaDeg > stallAoaDeg) {
    const over = (s.aoaDeg - stallAoaDeg) / 8.0;
    cl *= clamp(1 - over * 0.58, 0.35, 1.0);
  }
  cl *= 1 - s.iceAccumulation * 0.24;
  cl = clamp(cl, -0.9, 2.35);

  // Ground Effect (below 1x wingspan AGL)
  const aglM = Math.max(0, s.y - 2.2);
  const geFactor = aglM < WING_SPAN_M ? Math.pow(1 - aglM / WING_SPAN_M, 1.6) : 0;
  s.inGroundEffect = !s.onGround && geFactor > 0.08;
  cl *= 1 + geFactor * 0.14;

  // Drag curve
  const cd0 = 0.022 + flapFrac * 0.048 + s.gearPos * 0.026 + s.speedbrakePos * 0.055 + s.iceAccumulation * 0.022;
  const inducedK = (1 / (Math.PI * 8.2 * 0.82)) * (1 - geFactor * 0.35);
  const cd = cd0 + inducedK * cl * cl + (s.stalling ? 0.09 : 0);

  const liftN = qDyn * WING_AREA_M2 * cl;
  const dragN = qDyn * WING_AREA_M2 * cd;
  const sideForceN = -qDyn * WING_AREA_M2 * 0.85 * slipRad;

  // Sum aerodynamic + thrust + gravity forces in world frame
  _force.set(0, -MASS_KG * GRAVITY, 0);

  if (tasMs > 0.5) {
    const vAirDir = _vAir.clone().divideScalar(tasMs);
    // Drag opposes relative airflow
    _force.addScaledVector(vAirDir, -dragN);
    // Lift strictly perpendicular to airflow in aircraft symmetry plane (no spurious AoA drag spike)
    const liftDir = _up.clone().addScaledVector(vAirDir, -_up.dot(vAirDir));
    if (liftDir.lengthSq() > 1e-6) {
      liftDir.normalize();
      _force.addScaledVector(liftDir, liftN);
    } else {
      _force.addScaledVector(_up, liftN);
    }
    _force.addScaledVector(_right, sideForceN);
  }

  const totalThrustN = s.engines[0].thrustN + s.engines[1].thrustN;
  _force.addScaledVector(_fwd, totalThrustN);

  // 7. Rotational Moments (Pitch, Roll, Yaw)
  const hydAuthority = s.hydPressurePsi > 1200 ? 1.0 : 0.48; // Low hydraulics = heavy sluggish controls!
  const controlEff = clamp((qDyn / 3200), 0.08, 1.35) * hydAuthority;
  const trimRad = THREE.MathUtils.degToRad(ctrl.pitchTrimDeg);

  // Pitch moment: elevator + trim + static stability + damping (calibrated so full S rotates cleanly without instant deep stall)
  const pitchTargetTorque =
    (s.elevatorDeflection * 0.56 + trimRad * 1.45 - (aoaRad - 0.055) * 1.15 - flapFrac * 0.05) * controlEff;
  const pitchDamping = -s.pitchRate * (2.6 + controlEff * 2.8);
  let pitchAccel = pitchTargetTorque * 2.0 + pitchDamping;

  // Stall nose-drop & symmetric mild buffeting (no permanent one-sided spin kick)
  let stallRollKick = 0;
  if (s.stalling) {
    pitchAccel -= 0.55;
    stallRollKick = Math.sin(s.flightTimeSec * 8.5) * 0.25;
  }

  // Roll moment: precision anti-PIO roll damping + smooth micro-bank auto-leveling within ±15 deg
  const fuelImbalance = clamp((s.fuelRightKg - s.fuelLeftKg) / 1600, -1, 1);
  const stickCentered = Math.abs(s.aileronDeflection) < 0.04 && !ctrl.apMaster;
  const absBankDeg = Math.abs(THREE.MathUtils.radToDeg(s.bankRad));
  // Smooth wings-level assist in micro-alignment zone (<15 deg), fading cleanly to 0 for steep intentional turns
  const microBankWeight = 1 - clamp((absBankDeg - 10) / 6, 0, 1);
  const rollAssistGain = clamp(ctrl.rollAssistStrength, 0, 1);
  const levelStability = stickCentered
    ? -s.bankRad * (0.22 + rollAssistGain * 1.48 * microBankWeight)
    : 0;

  const rollTorque =
    (s.aileronDeflection * 0.96 - slipRad * 0.16 + fuelImbalance * 0.22 + levelStability) * controlEff +
    stallRollKick +
    (!s.onGround && stormTurb > 0.1 ? Math.sin(s.flightTimeSec * 4.6) * stormTurb * 0.28 : 0);
  // Crisp roll-rate stopping damping when stick is released (eliminates coasting overshoot!)
  const rollDampMul = stickCentered ? 1.65 : 1.0;
  const rollDamping = -s.rollRate * (3.6 + controlEff * 3.1) * rollDampMul;
  const rollAccel = rollTorque * 1.85 + rollDamping;

  // Yaw moment: calibrated weathervane stability + real Yaw Damper (YD) for smooth linear de-crab alignment
  const asymThrustFrac = (s.engines[0].thrustN - s.engines[1].thrustN) / MAX_THRUST_PER_ENG_N;
  const ydActive = ctrl.yawDamper && s.elecMainBusOk;
  const yawTorque =
    (s.rudderDeflection * 0.92 + slipRad * 1.15 + asymThrustFrac * 0.48) * Math.max(0.25, controlEff);
  const yawDamping = -s.yawRate * ((ydActive ? 5.8 : 3.2) + controlEff * 2.8);
  const yawAccel = yawTorque * 1.38 + yawDamping;

  // 8. Ground / 3-Point Gear Physics (Pitching Carrier Deck + Catapult + Sloped Lukla Cliff + Cows!)
  s.sparkBurstTimer = Math.max(0, s.sparkBurstTimer - dt);
  const prevTailstrike = s.tailstrikeActive;
  s.tailstrikeActive = false;

  const gearHeightM = 2.2;
  const wheelBottomY = s.y - gearHeightM;
  const rwyCheck = isOnAnyRunway(s.x, s.z, mission);
  const onCarrierFootprint = rwyCheck.onRunway && rwyCheck.rwy?.style === 'CARRIER';
  const onCliffFootprint = rwyCheck.onRunway && rwyCheck.rwy?.style === 'CLIFF_SLOPE';
  const surfaceY = rwyCheck.rwy
    ? getRunwaySurfaceY(rwyCheck.rwy, rwyCheck.alongM, s.flightTimeSec, s.activeWeather)
    : mission.arrival.style === 'CARRIER'
      ? -3.0
      : 0;
  const groundY = surfaceY;

  // Lukla Cliff end mountain rock wall collision (when landing uphill into the mountain!)
  if (onCliffFootprint && rwyCheck.rwy && (rwyCheck.rwy.slopeDeg ?? 0) > 0 && rwyCheck.alongM > rwyCheck.rwy.lengthM - 6) {
    if (s.groundSpeedKts > 16) {
      s.sparkBurstTimer = 1.8;
      s.sparkOrigin = 'BELLY';
      s.pendingGpws.push('SCRAPE');
      s.crashed = true;
      s.crashReason = '冲过雪山陡坡尽头，撞上绝壁山墙！(Lukla Wall Impact)';
      return;
    }
  }

  // Carrier stern ramp strike check
  if (onCarrierFootprint && rwyCheck.rwy && wheelBottomY < surfaceY - 3.4) {
    s.sparkBurstTimer = 1.8;
    s.sparkOrigin = 'BELLY';
    s.pendingGpws.push('SCRAPE');
    s.crashed = true;
    s.crashReason = '高度过低，撞上航母舰尾装甲！(Ramp Strike)';
    return;
  }

  // Open ocean water splash crash when off carrier deck
  if (!rwyCheck.onRunway && (mission.arrival.style === 'CARRIER' || mission.departure.style === 'CARRIER') && wheelBottomY <= -2.0) {
    s.crashed = true;
    s.crashReason = '偏离航母甲板坠入大海！(Ocean Splash Down)';
    return;
  }

  // Steam Catapult Launch Assist (3.2G boost along carrier bow!)
  if (s.catapultState === 'ARMED' && !ctrl.parkingBrake && (ctrl.throttleL > 0.85 || ctrl.throttleR > 0.85)) {
    s.catapultState = 'FIRING';
    s.catapultTimerSec = 0;
    s.pendingGpws.push('CATAPULT');
  }
  if (s.catapultState === 'FIRING') {
    s.catapultTimerSec += dt;
    // 3.15 G forward steam shuttle thrust until 148 kts or 2.6s!
    _force.addScaledVector(_fwd, MASS_KG * GRAVITY * 3.15);
    if (s.iasKts >= 148 || s.catapultTimerSec > 2.6 || !s.onGround) {
      s.catapultState = 'DONE';
    }
  }

  const wasOnGround = s.onGround;
  if (wheelBottomY <= groundY + 0.08) {
    // Check gear-up belly crash!
    if (s.gearPos < 0.75 && s.hasTakenOff && s.groundSpeedKts > 30) {
      s.sparkBurstTimer = 2.0;
      s.sparkOrigin = 'BELLY';
      s.pendingGpws.push('SCRAPE');
      s.crashed = true;
      s.crashReason = '起落架未放下锁死，机腹擦地迸发火花坠毁！(TOO LOW GEAR)';
      return;
    }

    const compression = Math.max(0, groundY - wheelBottomY);
    s.onGround = true;
    s.mainGearCompression = clamp(compression / 0.55, 0, 1);
    s.noseGearCompression = clamp((compression - Math.sin(s.pitchRad) * 2.2) / 0.55, 0, 1);

    // Record touchdown on first contact after being airborne
    if (!wasOnGround && s.hasTakenOff) {
      const tdVsFpm = Math.abs(s.vsFpm);
      const absBankDeg = Math.abs(THREE.MathUtils.radToDeg(s.bankRad));
      const crashVsLimit = onCarrierFootprint ? 1080 : onCliffFootprint ? 1040 : 960;
      if (tdVsFpm > crashVsLimit) {
        s.sparkBurstTimer = 2.0;
        s.sparkOrigin = 'GEAR';
        s.pendingGpws.push('SCRAPE');
        s.crashed = true;
        s.crashReason = `接地垂直速度过大 (${Math.round(tdVsFpm)} fpm)，主起落架结构折损！`;
        return;
      }
      if (absBankDeg > 16) {
        s.sparkBurstTimer = 2.0;
        s.sparkOrigin = s.bankRad > 0 ? 'WING_R' : 'WING_L';
        s.pendingGpws.push('SCRAPE');
        s.crashed = true;
        s.crashReason = `接地坡度过大 (${Math.round(absBankDeg)}°)，机翼猛烈擦地坠毁！`;
        return;
      }

      // Survivable Progressive Damage: Heavy Landing Gear Stress Sparks (620..crashVsLimit fpm)
      if (tdVsFpm > 620) {
        s.gearDamaged = true;
        s.sparkBurstTimer = Math.max(s.sparkBurstTimer, 0.95);
        s.sparkOrigin = 'GEAR';
        s.pendingGpws.push('SCRAPE');
        s.intercomMessage = '客舱惊叫：“哇啊好重一砸！轮胎和减震支柱都冒火星了！”';
        s.intercomTimerSec = 5.0;
        if (!s.fdmEvents.some((e) => e.text.includes('重落地起落架受损'))) {
          s.fdmEvents.push({
            timeSec: s.flightTimeSec,
            category: 'PENALTY',
            delta: -12,
            text: `重落地 (${Math.round(tdVsFpm)} fpm) 导致起落架受损迸发火花！(幸存)`,
          });
        }
      }

      // Survivable Progressive Damage: Wingtip Scrape Sparks (9.5..16 deg bank)
      if (absBankDeg > 9.5) {
        s.sparkBurstTimer = Math.max(s.sparkBurstTimer, 0.85);
        s.sparkOrigin = s.bankRad > 0 ? 'WING_R' : 'WING_L';
        s.pendingGpws.push('SCRAPE');
        if (!s.fdmEvents.some((e) => e.text.includes('翼尖擦地'))) {
          s.fdmEvents.push({
            timeSec: s.flightTimeSec,
            category: 'PENALTY',
            delta: -10,
            text: `大坡度接地 (${Math.round(absBankDeg)}°) 翼尖擦地迸发火花！(幸存)`,
          });
        }
      }

      if (!s.touchdownRecorded) {
        s.touchdownRecorded = true;
        s.touchdownVsFpm = s.vsFpm;
        const destCoord = getRunwayCoords(s.x, s.z, mission.arrival);
        s.touchdownCenterlineM = destCoord.crossM;
        const aimM = mission.arrival.style === 'CARRIER' ? 115 : mission.arrival.style === 'CLIFF_SLOPE' ? 140 : 300;
        s.touchdownZoneErrM = destCoord.alongM - aimM;
      }

      if (tdVsFpm > 520 && s.vy < -2.6 && !onCarrierFootprint && !onCliffFootprint) {
        s.vy = Math.abs(s.vy) * 0.36;
      }
    }

    // Carrier Arresting Wire Hook Catch (Wires #1..#4 at alongM = 25m .. 225m)!
    if (
      onCarrierFootprint &&
      s.hasTakenOff &&
      s.arrestingWireCaught === 0 &&
      s.gearPos > 0.85 &&
      s.groundSpeedKts < 175 &&
      rwyCheck.alongM >= 25 &&
      rwyCheck.alongM <= 225
    ) {
      const wire =
        rwyCheck.alongM < 75 ? 1 : rwyCheck.alongM < 120 ? 2 : rwyCheck.alongM < 165 ? 3 : 4;
      s.arrestingWireCaught = wire;
      ctrl.throttleL = Math.min(ctrl.throttleL, 0);
      ctrl.throttleR = Math.min(ctrl.throttleR, 0);
    }

    // Spring-damper normal force
    const kSpring = MASS_KG * GRAVITY * 5.2;
    const cDamper = MASS_KG * 4.4;
    const normalForce = Math.max(0, kSpring * compression - cDamper * s.vy);
    _force.y += normalForce;

    // Sloped runway gravity component along runway heading (+slope = uphill braking, -slope = downhill acceleration!)
    const slopeDeg = rwyCheck.rwy?.slopeDeg ?? 0;
    if (Math.abs(slopeDeg) > 0.1 && rwyCheck.rwy) {
      const hRad = THREE.MathUtils.degToRad(rwyCheck.rwy.headingDeg);
      const rfx = Math.sin(hRad);
      const rfz = -Math.cos(hRad);
      const slopeForce = -MASS_KG * GRAVITY * Math.sin(THREE.MathUtils.degToRad(slopeDeg));
      _force.x += rfx * slopeForce;
      _force.z += rfz * slopeForce;
    }

    // Ground attitude alignment (matches runway slope when resting!)
    s.bankRad *= Math.max(0, 1 - 10 * dt);
    s.rollRate *= Math.max(0, 1 - 14 * dt);

    const baseSlopeRad = THREE.MathUtils.degToRad(slopeDeg);
    const minPitch = baseSlopeRad - THREE.MathUtils.degToRad(0.8);
    const maxPitch = baseSlopeRad + THREE.MathUtils.degToRad(12.2);
    if (s.iasKts < 80) {
      s.pitchRad += (baseSlopeRad - s.pitchRad) * Math.min(1, 8 * dt);
      s.pitchRate *= Math.max(0, 1 - 10 * dt);
    } else {
      s.pitchRate += pitchAccel * dt;
      s.pitchRad = clamp(s.pitchRad + s.pitchRate * dt, minPitch, maxPitch);
      if (s.pitchRad <= minPitch + 0.001 && s.pitchRate < 0) s.pitchRate = 0;
    }

    // Tailstrike progressive damage detection (over-rotation > 10.6 deg above runway slope while rolling!)
    const pitchOverSlopeDeg = THREE.MathUtils.radToDeg(s.pitchRad) - slopeDeg;
    if (s.groundSpeedKts > 45 && pitchOverSlopeDeg > 10.6) {
      s.tailstrikeActive = true;
      s.sparkBurstTimer = Math.max(s.sparkBurstTimer, 0.25);
      s.sparkOrigin = 'TAIL';
      if (!prevTailstrike) {
        s.tailstrikeCount += 1;
        s.pendingGpws.push('SCRAPE');
        s.intercomMessage = '乘务长惊呼：“机尾刮跑道了！拉杆太猛啦机长！！”';
        s.intercomTimerSec = 4.5;
        if (!s.fdmEvents.some((e) => e.text.includes('机尾擦地') && s.flightTimeSec - e.timeSec < 4)) {
          s.fdmEvents.push({
            timeSec: s.flightTimeSec,
            category: 'PENALTY',
            delta: -10,
            text: '大仰角起降机尾擦地迸发火花！(Tailstrike)',
          });
        }
      }
    }

    // Damaged landing gear keeps emitting subtle metallic strut sparks while rolling fast
    if (s.gearDamaged && s.groundSpeedKts > 22) {
      s.sparkBurstTimer = Math.max(s.sparkBurstTimer, 0.14);
      s.sparkOrigin = 'GEAR';
    }

    // Lateral tire grip (lower on wet runway or dusty dirt country road)
    const vGroundFwd = s.vx * _fwd.x + s.vz * _fwd.z;
    const vGroundRight = s.vx * _right.x + s.vz * _right.z;
    const isDirt = rwyCheck.rwy?.style === 'COUNTRY_ROAD';
    const gripFactor = isDirt ? 0.68 : mission.runwayWet || s.activeWeather !== 'CLEAR' ? 0.62 : 1.0;
    const latFriction = -vGroundRight * MASS_KG * 4.8 * gripFactor;
    _force.x += _right.x * latFriction;
    _force.z += _right.z * latFriction;

    // Rolling resistance + Manual Brakes + 5-Position Autobrake (RTO/LOW/MED/MAX) + Carrier Cable!
    let brakeCmd = input.brake;
    if (ctrl.parkingBrake) {
      brakeCmd = 1.0;
    } else if (
      ctrl.autobrakeMode === 'RTO' &&
      !s.hasTakenOff &&
      s.groundSpeedKts > 55 &&
      ctrl.throttleL <= 0.05 &&
      ctrl.throttleR <= 0.05
    ) {
      // Rejected Takeoff (RTO) automatic maximum braking!
      brakeCmd = Math.max(brakeCmd, 0.95);
    } else if (s.touchdownRecorded && ctrl.throttleL <= 0.08 && ctrl.throttleR <= 0.08 && s.hydPressurePsi > 1200) {
      const abForce =
        ctrl.autobrakeMode === 'MAX'
          ? 0.88
          : ctrl.autobrakeMode === 'MED'
            ? 0.56
            : ctrl.autobrakeMode === 'LOW'
              ? 0.30
              : 0;
      brakeCmd = Math.max(brakeCmd, abForce);
    }
    const offRunwayDrag = rwyCheck.onRunway ? (isDirt ? 0.055 : 0.018) : 0.14;
    const wetPen = mission.runwayWet || s.activeWeather !== 'CLEAR';
    const brakeCoeff =
      (offRunwayDrag + brakeCmd * (wetPen ? 0.25 : 0.40)) *
      (s.hydPressurePsi > 1000 || ctrl.parkingBrake ? 1 : 0.35);

    const cableForce = s.arrestingWireCaught > 0 ? MASS_KG * GRAVITY * 2.25 : 0;
    const frictionForce = Math.min(
      Math.abs(vGroundFwd) * MASS_KG * 9,
      MASS_KG * GRAVITY * brakeCoeff + cableForce
    );
    if (Math.abs(vGroundFwd) > 0.05) {
      const sign = Math.sign(vGroundFwd);
      _force.x -= _fwd.x * sign * frictionForce;
      _force.z -= _fwd.z * sign * frictionForce;
    } else if ((brakeCmd > 0.2 || s.arrestingWireCaught > 0) && Math.abs(totalThrustN) < MASS_KG * GRAVITY * 0.25) {
      s.vx = 0;
      s.vz = 0;
    }

    // Dynamic obstacle collision on Country Road (Cows crossing at alongM=680m & Tractor at alongM=1020m unless scattered!)
    if (isDirt && s.hasTakenOff && !s.cowsScattered && s.groundSpeedKts > 22) {
      const cowCross = Math.sin(s.flightTimeSec * 0.55) * 9.5;
      const tractorCross = Math.cos(s.flightTimeSec * 0.38) * 10.0;
      if (Math.abs(rwyCheck.alongM - 680) < 11 && Math.abs(rwyCheck.crossM - cowCross) < 9.5) {
        s.crashed = true;
        s.crashReason = '撞飞了横穿土路的黑白奶牛！农场赔偿账单已寄往航司（提示：落地前可低空轰油门驱牛或用 Q/E 绕开！）';
        return;
      }
      if (Math.abs(rwyCheck.alongM - 1020) < 12 && Math.abs(rwyCheck.crossM - tractorCross) < 9.5) {
        s.crashed = true;
        s.crashReason = '刮擦了路上的红色拖拉机！乡间小道着陆请注意用 Q/E 方向舵避让农机！';
        return;
      }
    }

    // Nosewheel steering + rudder steering on ground (attenuated gently at high roll speed for dead-straight tracking)
    const steerRate =
      s.groundSpeedKts < 45
        ? s.rudderDeflection * 0.42 * clamp(s.groundSpeedKts / 8, 0, 1)
        : s.rudderDeflection * 0.125;
    const asymGroundYaw = asymThrustFrac * 0.09 * clamp(s.groundSpeedKts / 30, 0, 1);
    s.headingRad = THREE.MathUtils.degToRad(wrapDeg(THREE.MathUtils.radToDeg(s.headingRad + (steerRate + asymGroundYaw) * dt)));
    s.yawRate = steerRate;

    // Prevent sinking underground
    if (s.y < groundY + gearHeightM - 0.35) {
      s.y = groundY + gearHeightM - 0.35;
      if (s.vy < 0) s.vy = 0;
    }
  } else {
    s.onGround = false;
    s.mainGearCompression = 0;
    s.noseGearCompression = 0;
    if (s.aglFt > 35) s.hasTakenOff = true;

    // Integrate airborne rotational rates
    s.pitchRate = clamp(s.pitchRate + pitchAccel * dt, -0.65, 0.65);
    s.rollRate = clamp(s.rollRate + rollAccel * dt, -0.88, 0.88);
    s.yawRate = clamp(s.yawRate + yawAccel * dt, -0.45, 0.45);

    s.pitchRad = clamp(s.pitchRad + s.pitchRate * dt, -Math.PI * 0.38, Math.PI * 0.38);
    s.bankRad = clamp(s.bankRad + s.rollRate * dt, -Math.PI * 0.44, Math.PI * 0.44);

    // Smooth coordinated turn rate blended with crisp de-crab aerodynamic yaw
    const turnRateRad =
      tasMs > 28 ? (GRAVITY * Math.tan(clamp(s.bankRad, -0.95, 0.95))) / tasMs : 0;
    s.headingRad = THREE.MathUtils.degToRad(
      wrapDeg(THREE.MathUtils.radToDeg(s.headingRad + (turnRateRad * 0.90 + s.yawRate * 0.72) * dt))
    );
  }

  // 9. Linear integration & G-force calculation
  const ax = _force.x / MASS_KG;
  const ay = _force.y / MASS_KG;
  const az = _force.z / MASS_KG;

  s.vx += ax * dt;
  s.vy += ay * dt;
  s.vz += az * dt;

  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;

  // Proper G-force (felt load factor along aircraft up axis)
  const feltAx = ax;
  const feltAy = ay + GRAVITY;
  const feltAz = az;
  const gVal = (feltAx * _up.x + feltAy * _up.y + feltAz * _up.z) / GRAVITY;
  s.gForce += (gVal - s.gForce) * Math.min(1, dt * 12);

  if (s.hasTakenOff && !s.onGround) {
    s.maxG = Math.max(s.maxG, s.gForce);
    s.minG = Math.min(s.minG, s.gForce);
    s.maxBankDeg = Math.max(s.maxBankDeg, Math.abs(THREE.MathUtils.radToDeg(s.bankRad)));
  }

  // Hard ground impact crash safety check (e.g. diving steeply)
  if (s.y < groundY + 1.0 && !s.onGround) {
    s.crashed = true;
    s.crashReason = '撞地坠毁 (CFIT)！请留意下滑道与 GPWS 警告。';
  }
}

function updateAutopilotAndControls(
  s: AircraftState,
  input: FlightInput,
  mission: MissionConfig,
  dt: number
): void {
  const ctrl = s.controls;

  // Disconnect AP if manual override is strong, stalling, pitot iced, or on ground
  if (ctrl.apMaster) {
    const strongManual = Math.abs(input.pitch) > 0.45 || Math.abs(input.roll) > 0.45;
    if (strongManual || s.stalling || s.pitotIced || s.onGround || !s.elecMainBusOk) {
      ctrl.apMaster = false;
      ctrl.appArmed = false;
      s.locCaptured = false;
      s.gsCaptured = false;
      s.apDisconnectAlarmTimer = 2.6;
    }
  }

  // Compute Flight Director target bank & pitch
  const curHdgDeg = wrapDeg(THREE.MathUtils.radToDeg(s.headingRad));
  let targetBankDeg = 0;
  let targetPitchDeg = 2.5;

  if (ctrl.appArmed && s.ilsInRange && s.locCaptured) {
    // Track actual arrival runway ILS localizer course
    const rwyHdg = mission.arrival.headingDeg;
    const interceptCourse = clamp(s.locDevDots * 16, -28, 28);
    const desiredHdg = wrapDeg(rwyHdg + interceptCourse);
    const err = shortestAngleDeg(curHdgDeg, desiredHdg);
    targetBankDeg = clamp(err * 1.4, -25, 25);
  } else if (ctrl.lnavArmed && mission.waypoints.length > 0) {
    // LNAV: follow active waypoint automatically along the flight plan!
    const wp = mission.waypoints[Math.min(s.activeWaypointIdx, mission.waypoints.length - 1)];
    const brg = wrapDeg(THREE.MathUtils.radToDeg(Math.atan2(wp.x - s.x, -(wp.z - s.z))));
    const err = shortestAngleDeg(curHdgDeg, brg);
    targetBankDeg = clamp(err * 1.35, -25, 25);
  } else if (ctrl.hdgHold) {
    const err = shortestAngleDeg(curHdgDeg, ctrl.hdgSelected);
    targetBankDeg = clamp(err * 1.35, -25, 25);
  }

  if (ctrl.appArmed && s.gsCaptured) {
    // Track 3-degree glideslope (~ -700 fpm at 135 kts)
    const targetVsFpm = -s.groundSpeedKts * 5.2 + s.gsDevDots * 420;
    const vsErr = targetVsFpm - s.vsFpm;
    targetPitchDeg = clamp(1.2 + vsErr * 0.0045, -7, 8);
  } else if (ctrl.vsHold) {
    // V/S Vertical Speed mode (automatically captures selected ALT when approaching it!)
    const altErrFt = ctrl.altSelected - s.altitudeFt;
    if (Math.abs(altErrFt) < 120 && Math.sign(ctrl.vsSelectedFpm) === Math.sign(altErrFt)) {
      ctrl.vsHold = false;
      ctrl.altHold = true;
    }
    const vsErr = ctrl.vsSelectedFpm - s.vsFpm;
    targetPitchDeg = clamp(2.0 + vsErr * 0.0045, -9, 13);
  } else if (ctrl.altHold) {
    const altErrFt = ctrl.altSelected - s.altitudeFt;
    const targetVsFpm = clamp(altErrFt * 2.4, -1800, 2200);
    const vsErr = targetVsFpm - s.vsFpm;
    targetPitchDeg = clamp(2.0 + vsErr * 0.0045, -8, 13);
  }

  s.fdBankDeg = targetBankDeg;
  s.fdPitchDeg = targetPitchDeg;

  // Apply AP or manual controls
  if (ctrl.apMaster) {
    const bankErrRad = THREE.MathUtils.degToRad(targetBankDeg) - s.bankRad;
    const pitchErrRad = THREE.MathUtils.degToRad(targetPitchDeg) - s.pitchRad;
    s.aileronDeflection = clamp(bankErrRad * 2.4 - s.rollRate * 0.8, -0.75, 0.75);
    const elevCmd = clamp(pitchErrRad * 2.8 - s.pitchRate * 1.1, -0.65, 0.65);
    s.elevatorDeflection = elevCmd;
    // AP auto-trims slowly to unload elevator
    ctrl.pitchTrimDeg = clamp(ctrl.pitchTrimDeg + elevCmd * 1.8 * dt, -8, 12);
    s.rudderDeflection = clamp(-s.slipDeg * 0.04, -0.4, 0.4);
  } else {
    s.elevatorDeflection = input.pitch;
    s.aileronDeflection = input.roll;
    s.rudderDeflection = input.yaw;
  }

  // Autothrottle (A/THR)
  if (ctrl.athrOn && !s.onGround && s.elecMainBusOk) {
    if (s.pitotIced) {
      // Pitot icing fools A/THR!
      ctrl.athrOn = false;
    } else {
      const spdErr = ctrl.spdSelected - s.displayedIasKts;
      const thrRate = clamp(spdErr * 0.025, -0.35, 0.35) * dt;
      if (s.engines[0].running && !ctrl.fireHandle1Pulled) {
        ctrl.throttleL = clamp(ctrl.throttleL + thrRate, 0.05, 0.96);
      }
      if (s.engines[1].running && !ctrl.fireHandle2Pulled) {
        ctrl.throttleR = clamp(ctrl.throttleR + thrRate, 0.05, 0.96);
      }
    }
  }
}
