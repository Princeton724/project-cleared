import * as THREE from 'three';
import {
  AircraftState,
  EicasMessage,
  FailureInstance,
  FdmReport,
  MissionConfig,
} from '../core/types';
import { FT_TO_M, NM_TO_M } from '../scenarios/missions';
import { getRunwayCoords, getRunwaySurfaceY, isOnAnyRunway } from '../physics/flightModel';

function wrapDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

export function createInitialAircraftState(mission: MissionConfig): AircraftState {
  const dep = mission.departure;
  const hRad = THREE.MathUtils.degToRad(dep.headingDeg);
  const fx = Math.sin(hRad);
  const fz = -Math.cos(hRad);
  const rx = Math.cos(hRad);
  const rz = Math.sin(hRad);

  // Hold-short starts slightly right and angled 32° toward runway threshold
  const alongOffset = dep.style === 'CARRIER' ? 280 : mission.startOnHoldShort ? 45 : 70;
  const crossOffset = mission.startOnHoldShort ? 38 : 0;
  const startHeading = mission.startOnHoldShort ? wrapDeg(dep.headingDeg - 32) : dep.headingDeg;

  const startX = dep.x + fx * alongOffset + rx * crossOffset;
  const startZ = dep.z + fz * alongOffset + rz * crossOffset;
  const startY = getRunwaySurfaceY(dep, alongOffset, 0, mission.weather) + 2.2;
  const hot = !mission.coldStart;

  const failures: FailureInstance[] = mission.failures.map((f) => ({
    type: f.type,
    stage: 'PENDING',
    timerSec: 0,
    precursorSec: f.precursorSec,
  }));

  const s: AircraftState = {
    x: startX,
    y: startY,
    z: startZ,
    vx: 0,
    vy: 0,
    vz: 0,
    headingRad: THREE.MathUtils.degToRad(startHeading),
    pitchRad: THREE.MathUtils.degToRad(dep.slopeDeg ?? 0),
    bankRad: 0,
    pitchRate: 0,
    rollRate: 0,
    yawRate: 0,

    iasKts: 0,
    displayedIasKts: 0,
    tasKts: 0,
    groundSpeedKts: 0,
    altitudeFt: dep.elevationM / FT_TO_M,
    aglFt: 0,
    vsFpm: 0,
    aoaDeg: 0,
    slipDeg: 0,
    flightPathPitchRad: 0,
    flightPathYawRad: THREE.MathUtils.degToRad(startHeading),
    trackDriftDeg: 0,
    gForce: 1.0,
    oatC: mission.oatGroundC,

    gearPos: 1,
    gearJammed: false,
    flapDeg: hot ? 15 : 0,
    flapJammed: false,
    speedbrakePos: 0,
    elevatorDeflection: 0,
    aileronDeflection: 0,
    rudderDeflection: 0,

    onGround: true,
    mainGearCompression: 0.2,
    noseGearCompression: 0.2,
    inGroundEffect: false,
    stallWarning: false,
    stalling: false,
    overspeed: false,
    arrestingWireCaught: 0,
    catapultState: dep.style === 'CARRIER' ? 'ARMED' : 'NONE',
    catapultTimerSec: 0,
    cowsScattered: false,
    tailstrikeActive: false,
    tailstrikeCount: 0,
    gearDamaged: false,
    sparkBurstTimer: 0,
    sparkOrigin: 'TAIL',
    activeWeather: mission.weather,
    lightningFlashIntensity: 0,
    hailIntensity: mission.weather === 'HAIL' ? 1 : 0,
    windshieldIceOpacity: 0,

    engines: [
      {
        n1: hot ? 22 : 0,
        n2: hot ? 62 : 0,
        egt: hot ? 430 : mission.oatGroundC,
        oilTemp: hot ? 80 : mission.oatGroundC,
        thrustN: 0,
        running: hot,
        starting: false,
        firePrecursor: false,
        onFire: false,
        extinguished: false,
        failed: false,
      },
      {
        n1: hot ? 22 : 0,
        n2: hot ? 62 : 0,
        egt: hot ? 430 : mission.oatGroundC,
        oilTemp: hot ? 80 : mission.oatGroundC,
        thrustN: 0,
        running: hot,
        starting: false,
        firePrecursor: false,
        onFire: false,
        extinguished: false,
        failed: false,
      },
    ],

    elecMainBusOk: hot,
    elecSecondaryBusOk: hot,
    genFaultActive: false,
    hydPressurePsi: hot ? 3000 : 0,
    hydFaultActive: false,
    fuelLeftKg: 2400,
    fuelRightKg: 2400,
    fuelLeakLeftActive: false,
    iceAccumulation: 0,
    pitotIced: false,
    pitotFrozenIas: 0,
    inIcingZone: false,
    inStormTurbulence: 0,

    activeWaypointIdx: 0,
    distToDestNm: Math.hypot(mission.arrival.x - startX, mission.arrival.z - startZ) / NM_TO_M,
    bearingToDestDeg: dep.headingDeg,
    locDevDots: 0,
    gsDevDots: 0,
    ilsInRange: false,
    locCaptured: false,
    gsCaptured: false,
    fdPitchDeg: 8,
    fdBankDeg: 0,

    windX: 0,
    windZ: 0,
    windY: 0,
    windSpeedKts: mission.windSpeedKts,
    windDirDeg: mission.windDirDeg,

    controls: {
      masterWarnLit: false,
      masterCautionLit: false,
      apMaster: false,
      fdEnabled: true,
      lnavArmed: false,
      hdgSelected: dep.headingDeg,
      hdgHold: true,
      altSelected: mission.cruiseAltFt,
      altHold: true,
      vsHold: false,
      vsSelectedFpm: 0,
      spdSelected: 220,
      athrOn: false,
      appArmed: false,
      ndRangeNm: 10,
      baroHpa: 1013,
      autobrakeMode: hot ? 'MED' : 'RTO',
      gearLeverDown: true,
      yawDamper: true,
      fpvEnabled: true,
      rollAssistStrength: 0.72,
      controlSensitivity: 1.0,

      throttleL: 0,
      throttleR: 0,
      flapDetent: hot ? 1 : 0,
      speedbrakeMode: 'RET',
      pitchTrimDeg: 0.6, // realistic takeoff trim (~10-12 deg climb)
      eng1Master: hot,
      eng2Master: hot,
      parkingBrake: true,

      mainPwrMode: hot ? 'ON' : 'OFF',
      extLights: hot,
      antiIce: false,
      fuelXfeed: false,
      stbyHyd: false,
      fireHandle1Pulled: false,
      fireHandle2Pulled: false,
    },

    phase: hot ? 'LINEUP' : 'PREFLIGHT',
    flightTimeSec: 0,
    eicasMessages: [],
    failures,

    atcMessage:
      dep.style === 'CARRIER'
        ? `航母弹射官：CVN-77 蒸汽弹射梭已锁定！推满油门至 90%+ (R) 后按 P 松刹（或按 K 弹射）瞬间冲出舰首！`
        : dep.style === 'CLIFF_SLOPE'
          ? `雪山悬崖起飞：前方为 -8° 下坡悬崖！松刹推满油门冲下悬崖立刻拉起！`
          : hot
            ? `地面塔台：RJ-200 跑道 ${dep.id} 已就位，松驻车刹车(P)推油门(R)起飞，离场航向 ${dep.headingDeg}°，爬升至 ${mission.cruiseAltFt} ft。`
            : `地面放行：请切顶板(2)开 MAIN PWR，拨中央台(3)双发启动，放 15° 襟翼与外部灯，完成后滑入跑道 ${dep.id}。`,
    atcPendingAck: false,
    atcAckDeadlineSec: 0,
    intercomMessage: '',
    intercomTimerSec: 0,

    maxG: 1.0,
    minG: 1.0,
    maxBankDeg: 0,
    touchdownRecorded: false,
    touchdownVsFpm: 0,
    touchdownCenterlineM: 0,
    touchdownZoneErrM: 0,
    goAroundCount: 0,
    hasTakenOff: false,
    lastCalloutFt: 3000,
    fdmEvents: [],
    crashed: false,
    crashReason: '',
    completed: false,

    pendingGpws: [],
    apDisconnectAlarmTimer: 0,
    masterWarningSilenced: false,
    masterCautionSilenced: false,
    lastWarningHash: '',
    lastCautionHash: '',
  };
  return s;
}

/**
 * Spawns the RJ-200 stabilized on 3.4 NM Final Approach aligned with arrival runway/carrier
 * for instant landing practice or zero-wait retry after a missed landing!
 */
export function createFinalApproachState(mission: MissionConfig): AircraftState {
  const s = createInitialAircraftState(mission);
  const arr = mission.arrival;
  const hRad = THREE.MathUtils.degToRad(arr.headingDeg);
  const fx = Math.sin(hRad);
  const fz = -Math.cos(hRad);
  const aimM = arr.style === 'CARRIER' ? 115 : arr.style === 'CLIFF_SLOPE' ? 140 : 300;
  const distM = 3.4 * NM_TO_M; // ~6.3 km out (~90 seconds to touchdown)
  const gsTan = Math.tan(THREE.MathUtils.degToRad(3.0));
  const slopeBoostM = arr.style === 'CLIFF_SLOPE' ? 20 : 0;

  s.x = arr.x + fx * (aimM - distM);
  s.z = arr.z + fz * (aimM - distM);
  s.y = arr.elevationM + slopeBoostM + distM * gsTan + 18;
  s.catapultState = 'DONE';

  const initSpeedMs = 148 * 0.514444;
  s.vx = fx * initSpeedMs;
  s.vz = fz * initSpeedMs;
  s.vy = -initSpeedMs * Math.sin(THREE.MathUtils.degToRad(3.0));
  s.headingRad = hRad;
  s.pitchRad = THREE.MathUtils.degToRad(2.2);
  s.bankRad = 0;

  s.onGround = false;
  s.hasTakenOff = true;
  s.iasKts = 148;
  s.displayedIasKts = 148;
  s.tasKts = 150;
  s.groundSpeedKts = 148;
  s.altitudeFt = s.y / FT_TO_M;
  s.aglFt = (s.y - arr.elevationM - 2.2) / FT_TO_M;
  s.vsFpm = -760;

  // Fully configured for final approach!
  s.controls.mainPwrMode = 'ON';
  s.controls.eng1Master = true;
  s.controls.eng2Master = true;
  s.controls.parkingBrake = false;
  s.controls.extLights = true;
  s.controls.antiIce = mission.weather === 'HAIL' || mission.oatGroundC <= 5;
  s.controls.gearLeverDown = true;
  s.gearPos = 1;
  s.controls.flapDetent = 1;
  s.flapDeg = 15;
  s.controls.speedbrakeMode = 'ARMED';
  s.controls.throttleL = 0.42;
  s.controls.throttleR = 0.42;
  s.controls.pitchTrimDeg = 1.4;
  s.controls.hdgSelected = arr.headingDeg;
  s.controls.altSelected = Math.round((arr.elevationM + 350) / FT_TO_M);
  s.controls.spdSelected = 136;

  s.elecMainBusOk = true;
  s.elecSecondaryBusOk = true;
  s.hydPressurePsi = 3000;
  for (const eng of s.engines) {
    eng.running = true;
    eng.starting = false;
    eng.n1 = 56;
    eng.n2 = 79;
    eng.egt = 560;
    eng.oilTemp = 92;
  }

  // Mark cruise-only failures resolved so final practice focuses cleanly on approach/landing
  for (let i = 0; i < s.failures.length; i++) {
    if (mission.failures[i].triggerPhase !== 'APPROACH') {
      s.failures[i].stage = 'RESOLVED';
    }
  }

  s.activeWaypointIdx = mission.waypoints.length - 1;
  s.phase = 'APPROACH';
  s.lastCalloutFt = s.aglFt;
  s.atcMessage =
    arr.style === 'CARRIER'
      ? `航母舰岛 LSO：已切入五边 3.4 NM！放满 30° 襟翼(])，顺着绿色引导框压上甲板挂索！`
      : `塔台五边接管：距 ${arr.name} 仅 3.4 NM，请放满 30° 襟翼(])，稳在 132 kt 准备拉平落地！`;

  return s;
}

function addFdmEvent(
  s: AircraftState,
  category: 'BONUS' | 'INFO' | 'PENALTY',
  delta: number,
  text: string
): void {
  // Avoid duplicating same penalty spam within 15s
  const recent = s.fdmEvents.find((e) => e.text === text && s.flightTimeSec - e.timeSec < 15);
  if (recent) return;
  s.fdmEvents.push({ timeSec: s.flightTimeSec, category, delta, text });
}

function triggerIntercom(s: AircraftState, text: string): void {
  if (s.intercomTimerSec > 1.5) return;
  s.intercomMessage = text;
  s.intercomTimerSec = 5.5;
}

/**
 * Steps electrical, hydraulic, icing, ILS navigation, failure director, GPWS, ATC, and FDM compliance
 */
export function stepAircraftSystems(
  s: AircraftState,
  mission: MissionConfig,
  dt: number
): void {
  if (s.crashed || s.completed) return;
  s.flightTimeSec += dt;
  const ctrl = s.controls;

  if (s.apDisconnectAlarmTimer > 0) {
    s.apDisconnectAlarmTimer = Math.max(0, s.apDisconnectAlarmTimer - dt);
  }
  if (s.intercomTimerSec > 0) {
    s.intercomTimerSec = Math.max(0, s.intercomTimerSec - dt);
  }

  // 1. Electrical System
  const anyEngRunning = s.engines[0].running || s.engines[1].running;
  s.elecMainBusOk = ctrl.mainPwrMode !== 'OFF';
  if (s.genFaultActive) {
    // Only APU OVERRIDE restores secondary bus (ND & EICAS & AP) when GEN fault hits
    s.elecSecondaryBusOk = ctrl.mainPwrMode === 'APU';
  } else {
    s.elecSecondaryBusOk = ctrl.mainPwrMode !== 'OFF';
  }

  // 2. Hydraulic System
  const targetHyd =
    s.hydFaultActive
      ? ctrl.stbyHyd
        ? 2600
        : 650
      : anyEngRunning || ctrl.stbyHyd
        ? 3000
        : ctrl.mainPwrMode !== 'OFF'
          ? 1800
          : 0;
  s.hydPressurePsi += (targetHyd - s.hydPressurePsi) * Math.min(1, dt * 1.6);

  // 3. Fuel Leak & Icing
  if (s.fuelLeakLeftActive && s.fuelLeftKg > 20) {
    s.fuelLeftKg = Math.max(20, s.fuelLeftKg - 16.5 * dt);
  }

  const hailActive = s.activeWeather === 'HAIL';
  s.inIcingZone =
    hailActive || (!s.onGround && s.oatC <= 2 && s.altitudeFt > 2200 && mission.oatGroundC <= 7);
  if (
    (s.inIcingZone || s.failures.some((f) => f.type === 'PITOT_ICE' && f.stage === 'ACTIVE')) &&
    !ctrl.antiIce
  ) {
    const iceRate = hailActive ? 0.055 : 0.032;
    s.iceAccumulation = Math.min(1, s.iceAccumulation + iceRate * dt);
    if (s.iceAccumulation > 0.28) s.pitotIced = true;
    s.windshieldIceOpacity = Math.min(0.85, s.windshieldIceOpacity + (hailActive ? 0.08 : 0.03) * dt);
  } else if (ctrl.antiIce || s.oatC > 4) {
    s.iceAccumulation = Math.max(0, s.iceAccumulation - 0.09 * dt);
    if (s.iceAccumulation < 0.15) s.pitotIced = false;
    s.windshieldIceOpacity = Math.max(0, s.windshieldIceOpacity - 0.16 * dt);
  }

  // 4. Navigation, Waypoints & ILS Glideslope/Localizer
  const arr = mission.arrival;
  const distToDestM = Math.hypot(arr.x - s.x, arr.z - s.z);
  s.distToDestNm = distToDestM / NM_TO_M;
  s.bearingToDestDeg = wrapDeg(THREE.MathUtils.radToDeg(Math.atan2(arr.x - s.x, -(arr.z - s.z))));

  // Advance active waypoint
  if (s.activeWaypointIdx < mission.waypoints.length - 1) {
    const wp = mission.waypoints[s.activeWaypointIdx];
    const dWp = Math.hypot(wp.x - s.x, wp.z - s.z);
    if (dWp < 1400) {
      s.activeWaypointIdx++;
    }
  }

  // Carrier Steam Catapult Intercom reaction
  if (s.catapultState === 'FIRING' && s.catapultTimerSec < 0.25) {
    triggerIntercom(s, '客舱尖叫：“哇啊啊啊！！3.2G 蒸汽弹射把我的咖啡直接贴在后舱壁上啦！！”');
  }

  // Country Road low-pass cow-scattering bonus!
  if (
    arr.style === 'COUNTRY_ROAD' &&
    !s.cowsScattered &&
    !s.onGround &&
    s.distToDestNm < 1.3 &&
    s.aglFt < 260 &&
    (ctrl.throttleL > 0.62 || ctrl.throttleR > 0.62)
  ) {
    s.cowsScattered = true;
    addFdmEvent(s, 'BONUS', +8, '机智低空轰油门驱散土路奶牛群！清场安全加分 +8');
    triggerIntercom(s, '乘务长哈哈大笑：“双发涡扇把路上的奶牛全吓跑回麦田了！跑道清空，可以安全降落！”');
  }

  // Live LSO (Landing Signal Officer) callouts on Carrier short final!
  if (arr.style === 'CARRIER' && s.phase === 'LANDING' && !s.onGround && s.distToDestNm < 1.6) {
    if (Math.abs(s.locDevDots) > 1.1) {
      s.atcMessage = s.locDevDots > 0 ? '航母 LSO 急呼：偏左了！往右修一点对准舰岛左侧甲板！' : '航母 LSO 急呼：太靠右啦！离舰岛远一点往左修！';
    } else if (s.gsDevDots < -1.0) {
      s.atcMessage = '航母 LSO：你太高了！收油门往下压，不然要错过拦阻索！';
    } else if (s.gsDevDots > 1.0) {
      s.atcMessage = '航母 LSO 警告：高度太低！！立刻加油门拉起来，小心撞舰尾！';
    } else {
      s.atcMessage = '航母 LSO：正中下滑道，姿态完美！稳住速度压上甲板挂索！';
    }
  }

  // ILS Localizer & 3-degree Glideslope relative to arrival runway aiming point
  const arrCoords = getRunwayCoords(s.x, s.z, arr);
  const aimPointM = arr.style === 'CARRIER' ? 115 : arr.style === 'CLIFF_SLOPE' ? 140 : 300;
  const distBeforeAimM = aimPointM - arrCoords.alongM;
  s.ilsInRange = arr.hasIls && distBeforeAimM > -200 && distBeforeAimM < 12 * NM_TO_M;

  if (s.ilsInRange) {
    // Full-scale localizer deflection = 3 degrees off centerline
    const locAngleDeg = THREE.MathUtils.radToDeg(Math.atan2(-arrCoords.crossM, Math.max(300, distBeforeAimM)));
    s.locDevDots = THREE.MathUtils.clamp((locAngleDeg / 3.0) * 2.5, -2.5, 2.5);

    // 3.0 degree glideslope height at distBeforeAimM
    const targetGsAltM = arr.elevationM + Math.max(0, distBeforeAimM) * Math.tan(THREE.MathUtils.degToRad(3.0)) + 15;
    const altErrM = targetGsAltM - s.y;
    const gsAngleErrDeg = THREE.MathUtils.radToDeg(Math.atan2(altErrM, Math.max(300, distBeforeAimM)));
    s.gsDevDots = THREE.MathUtils.clamp((gsAngleErrDeg / 0.85) * 2.5, -2.5, 2.5);

    if (ctrl.appArmed) {
      // Sync runway heading when capturing
      if (Math.abs(s.locDevDots) < 1.8) {
        s.locCaptured = true;
        ctrl.hdgSelected = arr.headingDeg;
      }
      if (s.locCaptured && Math.abs(s.gsDevDots) < 1.4) {
        s.gsCaptured = true;
      }
    } else {
      s.locCaptured = false;
      s.gsCaptured = false;
    }
  } else {
    s.locDevDots = 0;
    s.gsDevDots = 0;
    s.locCaptured = false;
    s.gsCaptured = false;
  }

  // 5. Flight Phase State Machine & Go-Around Detection
  const distFromDepNm = Math.hypot(s.x - mission.departure.x, s.z - mission.departure.z) / NM_TO_M;
  const rwyCheck = isOnAnyRunway(s.x, s.z, mission);

  if (s.phase === 'PREFLIGHT') {
    if (s.engines[0].running && s.engines[1].running && ctrl.flapDetent >= 1) {
      s.phase = 'LINEUP';
      s.atcMessage = `塔台放行：RJ-200 准许进跑道 ${mission.departure.id} 起飞，确认开启外部灯(2)与松开驻车刹车(3)！`;
    }
  } else if (s.phase === 'LINEUP') {
    if (s.groundSpeedKts > 25 && (ctrl.throttleL > 0.5 || ctrl.throttleR > 0.5)) {
      s.phase = 'TAKEOFF';
      if (!ctrl.extLights) {
        addFdmEvent(s, 'PENALTY', -6, '起飞未开启外部着陆灯 (EXT LIGHTS)');
      }
      if (ctrl.flapDetent === 0) {
        addFdmEvent(s, 'PENALTY', -10, '起飞构型错误：未放 15° 襟翼！');
        s.pendingGpws.push('CONFIG');
      }
    }
  } else if (s.phase === 'TAKEOFF') {
    if (!s.onGround && s.aglFt > 120) {
      s.phase = 'CLIMB';
      s.atcMessage = `离场管制：雷达识别！请收起落架(G)与襟翼，爬升并保持 ${mission.cruiseAltFt} ft。`;
      s.atcPendingAck = true;
      s.atcAckDeadlineSec = s.flightTimeSec + 25;
    }
  } else if (s.phase === 'CLIMB') {
    if (s.altitudeFt >= mission.cruiseAltFt - 450 || distFromDepNm > 4.2) {
      s.phase = 'CRUISE';
      s.atcMessage = `区域管制：保持 ${mission.cruiseAltFt} ft 巡航，沿 ND 航迹飞向 ${mission.arrival.name}（可开 AP 腾手盯仪表）。`;
      s.atcPendingAck = true;
      s.atcAckDeadlineSec = s.flightTimeSec + 25;
    }
  } else if (s.phase === 'CRUISE') {
    if (s.distToDestNm < 8.5) {
      s.phase = 'DESCENT';
      s.atcMessage = `进近管制：请下高至 2,000 ft 并减速至 190 kts 以下，准备截获跑道 ${arr.id} ILS 盲降！`;
      s.atcPendingAck = true;
      s.atcAckDeadlineSec = s.flightTimeSec + 25;
    }
  } else if (s.phase === 'DESCENT' || s.phase === 'GO_AROUND') {
    if (s.distToDestNm < 5.4 && arrCoords.alongM < 200) {
      s.phase = 'APPROACH';
      s.atcMessage = `塔台着陆许可：跑道 ${arr.id} 准许落地！地面风 ${mission.windDirDeg}°/${Math.round(s.windSpeedKts)} kt，确认放轮三绿灯与 30° 襟翼。`;
      s.atcPendingAck = true;
      s.atcAckDeadlineSec = s.flightTimeSec + 25;
    }
  } else if (s.phase === 'APPROACH') {
    if (s.aglFt < 550 && arrCoords.alongM < 500) {
      s.phase = 'LANDING';
    }
  } else if (s.phase === 'LANDING') {
    // Detect Go-Around: climbing away with high throttle while passing or above runway!
    if (
      !s.onGround &&
      !s.touchdownRecorded &&
      (ctrl.throttleL > 0.85 || ctrl.throttleR > 0.85) &&
      s.vsFpm > 650 &&
      s.aglFt > 280
    ) {
      s.phase = 'GO_AROUND';
      s.goAroundCount++;
      addFdmEvent(s, 'BONUS', +8, '果断执行安全复飞 (Go-Around)，专业机长决策 +8');
      s.atcMessage = `塔台：收到复飞！爬升至 2,500 ft 绕回五边重新建立盲降进近。`;
      triggerIntercom(s, '乘务长：“各位乘客请系好安全带，机长正在复飞重新进近！”');
    } else if (s.touchdownRecorded && s.onGround) {
      s.phase = 'ROLLOUT';
      if (arr.style === 'CARRIER' && s.arrestingWireCaught > 0) {
        s.pendingGpws.push('CABLE_CATCH');
        addFdmEvent(s, 'BONUS', +12, `成功勾住 CVN-77 第 ${s.arrestingWireCaught} 号拦阻索！海军王牌着舰 +12`);
        triggerIntercom(s, `客舱沸腾：“抓到 ${s.arrestingWireCaught} 号拦阻索啦！！安全带差点把我们勒飞，机长太帅了！”`);
      } else if (arr.style === 'COUNTRY_ROAD') {
        triggerIntercom(s, '乘务长探出窗外：“机长你真把喷气客机降在麦田土路上了！旁边奶牛都看傻了！”');
      } else if (arr.style === 'CLIFF_SLOPE') {
        addFdmEvent(s, 'BONUS', +12, '征服海拔 420m 雪山悬崖 8° 陡坡跑道（卢卡拉传奇机长）+12');
        triggerIntercom(s, '客舱爆发雷鸣掌声：“前面就是大雪山绝壁啊！机长这波上坡急刹简直神了！”');
      } else if (arr.style === 'SEA_ISLAND') {
        triggerIntercom(s, '客舱欢呼：“落地旁边就是白沙滩和椰子树！这波海岛直达太丝滑了！”');
      } else if (Math.abs(s.touchdownVsFpm) < 160) {
        triggerIntercom(s, '客舱响起掌声：“太丝滑了！机长这是黄油接地啊！”');
      } else if (Math.abs(s.touchdownVsFpm) > 420) {
        triggerIntercom(s, '乘务长扶着舱壁：“哎哟我的腰！餐车差点飞起来了机长！”');
      }
    }
  } else if (s.phase === 'ROLLOUT') {
    const destC = getRunwayCoords(s.x, s.z, arr);
    // Carrier Bolter! Missed wires and launched back off the bow into the air -> Go-Around!
    if (arr.style === 'CARRIER' && !s.onGround && s.arrestingWireCaught === 0 && destC.alongM > arr.lengthM) {
      s.phase = 'GO_AROUND';
      s.touchdownRecorded = false;
      s.goAroundCount++;
      addFdmEvent(s, 'BONUS', +5, '航母逃逸复飞 (BOLTER)！错过拦阻索果断拉起重来 +5');
      s.atcMessage = '航母舰岛 LSO：BOLTER！BOLTER！错过拦阻索，满油门拉起盘旋重进着舰！';
      triggerIntercom(s, '乘务长尖叫：“没挂住钢索！我们又从航母舰首冲上天啦！！”');
    } else if (s.groundSpeedKts < 8) {
      s.phase = 'COMPLETED';
      s.completed = true;
      if (!rwyCheck.onRunway || destC.alongM > arr.lengthM + 40) {
        addFdmEvent(s, 'PENALTY', -20, '飞机冲出跑道边界刹停！');
      }
    } else if (arr.style !== 'CARRIER' && destC.alongM > arr.lengthM + 180) {
      s.crashed = true;
      s.crashReason = '冲出跑道尽头 (Runway Overrun)！落地后请及时拉起反推(REV)并踩刹车(B)。';
    }
  }

  // ATC Readback deadline check
  if (s.atcPendingAck && s.flightTimeSec > s.atcAckDeadlineSec) {
    s.atcPendingAck = false;
    addFdmEvent(s, 'PENALTY', -4, '未及时复诵塔台指令 (按 C 确认)');
  }

  // 6. Phase-Gated Failure Director with 15s Instrument Precursor
  stepFailureDirector(s, mission, distFromDepNm, dt);

  // 7. GPWS Callouts & Cabin Reactions
  stepGpwsAndCompliance(s, dt);

  // 8. Build EICAS Messages & Master Warning / Caution lights
  rebuildEicas(s);
}

function stepFailureDirector(
  s: AircraftState,
  mission: MissionConfig,
  distFromDepNm: number,
  dt: number
): void {
  const ctrl = s.controls;

  for (let i = 0; i < s.failures.length; i++) {
    const fi = s.failures[i];
    const def = mission.failures[i];

    if (fi.stage === 'PENDING') {
      const phaseMatch =
        def.triggerPhase === s.phase ||
        (def.triggerPhase === 'CRUISE' && (s.phase === 'CLIMB' || s.phase === 'CRUISE') && distFromDepNm >= def.triggerDistNm) ||
        (def.triggerPhase === 'DESCENT' && (s.phase === 'DESCENT' || s.phase === 'APPROACH') && distFromDepNm >= def.triggerDistNm) ||
        (def.triggerPhase === 'APPROACH' && (s.phase === 'APPROACH' || s.phase === 'LANDING') && distFromDepNm >= def.triggerDistNm);

      if (phaseMatch && distFromDepNm >= def.triggerDistNm) {
        fi.stage = 'PRECURSOR';
        fi.timerSec = 0;
        if (fi.type === 'ENG2_FIRE') s.engines[1].firePrecursor = true;
      }
    } else if (fi.stage === 'PRECURSOR') {
      fi.timerSec += dt;
      // Can preemptively prevent pitot ice if anti-ice is already ON!
      if (fi.type === 'PITOT_ICE' && ctrl.antiIce) {
        fi.stage = 'RESOLVED';
        addFdmEvent(s, 'BONUS', +6, '提前开启全机防冰，完美规避空速管结冰！');
        continue;
      }
      if (fi.timerSec >= fi.precursorSec) {
        fi.stage = 'ACTIVE';
        fi.timerSec = 0;
        activateFailure(s, fi);
      }
    } else if (fi.stage === 'ACTIVE') {
      fi.timerSec += dt;
      // Resolution checks
      if (fi.type === 'PITOT_ICE' && ctrl.antiIce && !s.pitotIced) {
        fi.stage = 'RESOLVED';
        addFdmEvent(s, 'BONUS', +6, '成功处置空速管结冰并恢复空速读数');
      } else if (fi.type === 'GEN_LOSS' && ctrl.mainPwrMode === 'APU') {
        s.genFaultActive = false;
        fi.stage = 'RESOLVED';
        addFdmEvent(s, 'BONUS', +6, '及时切换 APU OVERRIDE 恢复全舱供电');
      } else if (fi.type === 'FUEL_LEAK_L' && ctrl.fuelXfeed) {
        fi.stage = 'RESOLVED';
        addFdmEvent(s, 'BONUS', +6, '及时开启燃油交输 (X-FEED) 平衡机翼配重');
      } else if (fi.type === 'HYD_LOSS' && ctrl.stbyHyd) {
        fi.stage = 'RESOLVED';
        addFdmEvent(s, 'BONUS', +6, '成功接通 STBY HYD 恢复液压与起落架落锁');
      } else if (fi.type === 'ENG2_FIRE') {
        if (ctrl.fireHandle2Pulled) {
          fi.stage = 'RESOLVED';
          addFdmEvent(s, 'BONUS', +10, '教科书级拔柄灭火！进入单发安全飞行状态');
          triggerIntercom(s, '乘务长：“右翼冒烟停了！乘客们已安静下来，机长加油！”');
        } else if (fi.timerSec > 45) {
          s.crashed = true;
          s.crashReason = '2号发动机火警超时未灭火，机翼油箱起火解体！';
        }
      } else if (fi.type === 'WINDSHEAR' && fi.timerSec > 16) {
        fi.stage = 'RESOLVED';
      }
    }
  }
}

function activateFailure(s: AircraftState, fi: FailureInstance): void {
  if (fi.type === 'PITOT_ICE') {
    s.iceAccumulation = Math.max(s.iceAccumulation, 0.45);
    s.pitotIced = true;
    s.pitotFrozenIas = s.iasKts;
    s.pendingGpws.push('CAUTION');
  } else if (fi.type === 'ENG2_FIRE') {
    s.engines[1].onFire = true;
    s.engines[1].failed = true;
    s.engines[1].running = false;
    s.pendingGpws.push('FIRE');
    triggerIntercom(s, '客舱骚动：“天哪！右侧发动机冒浓烟着火了！！”');
  } else if (fi.type === 'GEN_LOSS') {
    s.genFaultActive = true;
    s.pendingGpws.push('CAUTION');
  } else if (fi.type === 'FUEL_LEAK_L') {
    s.fuelLeakLeftActive = true;
    s.pendingGpws.push('CAUTION');
  } else if (fi.type === 'HYD_LOSS') {
    s.hydFaultActive = true;
    s.gearJammed = true;
    s.pendingGpws.push('CAUTION');
  } else if (fi.type === 'WINDSHEAR') {
    s.pendingGpws.push('WINDSHEAR');
  }
}

function stepGpwsAndCompliance(s: AircraftState, dt: number): void {
  const ctrl = s.controls;

  // Radio altitude GPWS callouts on approach/landing
  if (!s.onGround && (s.phase === 'APPROACH' || s.phase === 'LANDING') && s.vsFpm < -80) {
    const thresholds = [500, 200, 100, 50, 40, 30, 20, 10];
    for (const h of thresholds) {
      if (s.lastCalloutFt > h && s.aglFt <= h) {
        s.pendingGpws.push(`ALT_${h}`);
        if (h === 20 && (ctrl.throttleL > 0.15 || ctrl.throttleR > 0.15)) {
          s.pendingGpws.push('RETARD');
        }
      }
    }
    s.lastCalloutFt = s.aglFt;
  } else if (s.aglFt > 600) {
    s.lastCalloutFt = Math.max(s.lastCalloutFt, s.aglFt);
  }

  // Danger GPWS
  if (!s.onGround && s.hasTakenOff) {
    if (s.aglFt < 450 && s.gearPos < 0.85 && s.vsFpm < -250) {
      if (Math.floor(s.flightTimeSec * 0.5) !== Math.floor((s.flightTimeSec - dt) * 0.5)) {
        s.pendingGpws.push('TOO_LOW_GEAR');
      }
    } else if (s.aglFt < 700 && s.vsFpm < -1900) {
      if (Math.floor(s.flightTimeSec * 0.5) !== Math.floor((s.flightTimeSec - dt) * 0.5)) {
        s.pendingGpws.push('PULL_UP');
      }
    } else if (s.aglFt < 1200 && s.vsFpm < -1450) {
      if (Math.floor(s.flightTimeSec * 0.4) !== Math.floor((s.flightTimeSec - dt) * 0.4)) {
        s.pendingGpws.push('SINK_RATE');
      }
    }
  }

  // Compliance penalties
  if (!s.onGround && s.altitudeFt < 9800 && s.iasKts > 262) {
    addFdmEvent(s, 'PENALTY', -5, '10,000 ft 以下超速超过 250 kts 法规限制');
  }
  if (!s.onGround && s.gearPos > 0.5 && s.iasKts > 212) {
    addFdmEvent(s, 'PENALTY', -6, '起落架超速 (> 200 kts)，请及时收轮 (G)');
  }
  if (s.flapJammed) {
    addFdmEvent(s, 'PENALTY', -8, '超速放襟翼导致襟翼机构卡阻！');
  }

  // Cabin comfort reactions
  if (!s.onGround && (s.gForce > 1.75 || s.gForce < 0.45)) {
    triggerIntercom(s, '乘务长：“机长慢点拉杆！后舱咖啡全洒在天花板上了！”');
    addFdmEvent(s, 'PENALTY', -4, '过载过大引起客舱乘客惊慌');
  } else if (!s.onGround && Math.abs(THREE.MathUtils.radToDeg(s.bankRad)) > 38) {
    triggerIntercom(s, '乘客尖叫：“翅膀都快竖起来了！这是客机不是战斗机啊！”');
  }
}

function rebuildEicas(s: AircraftState): void {
  const msgs: EicasMessage[] = [];
  const ctrl = s.controls;

  if (s.engines[0].onFire) msgs.push({ level: 'WARN', text: 'ENG 1 FIRE — PULL FIRE 1' });
  if (s.engines[1].onFire) msgs.push({ level: 'WARN', text: 'ENG 2 FIRE — PULL FIRE 2' });
  if (s.stalling || s.stallWarning) msgs.push({ level: 'WARN', text: 'STALL — PUSH NOSE / ADD PWR' });
  if (s.overspeed) msgs.push({ level: 'WARN', text: 'OVERSPEED — REDUCE THRUST' });
  if (s.failures.some((f) => f.type === 'WINDSHEAR' && f.stage === 'ACTIVE')) {
    msgs.push({ level: 'WARN', text: 'WINDSHEAR — TOGA / GO AROUND' });
  }
  if (!s.onGround && s.aglFt < 500 && s.gearPos < 0.9 && s.vsFpm < -200) {
    msgs.push({ level: 'WARN', text: 'TOO LOW GEAR — GEAR DOWN' });
  }

  if (s.engines[1].firePrecursor && !s.engines[1].onFire) {
    msgs.push({ level: 'CAUT', text: 'ENG 2 OIL TEMP HIGH (先兆)' });
  }
  if (s.gearDamaged) {
    msgs.push({ level: 'CAUT', text: 'LDG GEAR STRUCT DAMAGE' });
  }
  if (s.tailstrikeCount > 0) {
    msgs.push({ level: 'CAUT', text: 'AFT FUSELAGE TAILSTRIKE' });
  }
  if (s.pitotIced) {
    msgs.push({ level: 'CAUT', text: 'PITOT/ICE — ON ANTI-ICE(2)' });
  } else if (s.inIcingZone && !ctrl.antiIce) {
    msgs.push({ level: 'CAUT', text: 'ICING DETECTED — ANTI-ICE(2)' });
  }
  if (s.genFaultActive) {
    msgs.push({ level: 'CAUT', text: 'GEN FAULT — SET APU PWR(2)' });
  }
  if (s.fuelLeakLeftActive && !ctrl.fuelXfeed) {
    msgs.push({ level: 'CAUT', text: 'FUEL IMBAL — OPEN X-FEED(2)' });
  }
  if (s.hydFaultActive && !ctrl.stbyHyd) {
    msgs.push({ level: 'CAUT', text: 'HYD LOW/GEAR JAM — STBY HYD(2)' });
  }
  if (s.flapJammed) {
    msgs.push({ level: 'CAUT', text: 'FLAP JAM — HIGH VREF LAND' });
  }
  if (s.onGround && ctrl.parkingBrake) {
    msgs.push({
      level: ctrl.throttleL > 0.3 || ctrl.throttleR > 0.3 ? 'CAUT' : 'INFO',
      text: ctrl.throttleL > 0.3 || ctrl.throttleR > 0.3 ? 'RELEASE PARK BRK (P)' : 'PARKING BRAKE SET (P)',
    });
  }
  if (ctrl.antiIce) msgs.push({ level: 'INFO', text: 'ANTI-ICE ON' });
  if (ctrl.fuelXfeed) msgs.push({ level: 'INFO', text: 'FUEL X-FEED OPEN' });
  if (ctrl.stbyHyd) msgs.push({ level: 'INFO', text: 'STBY HYD ON' });

  s.eicasMessages = msgs;

  const warnHash = msgs
    .filter((m) => m.level === 'WARN')
    .map((m) => m.text)
    .join('|');
  const cautHash = msgs
    .filter((m) => m.level === 'CAUT')
    .map((m) => m.text)
    .join('|');

  if (warnHash !== s.lastWarningHash) {
    s.lastWarningHash = warnHash;
    s.masterWarningSilenced = false;
  }
  if (cautHash !== s.lastCautionHash) {
    s.lastCautionHash = cautHash;
    s.masterCautionSilenced = false;
  }

  ctrl.masterWarnLit = warnHash.length > 0 && !s.masterWarningSilenced;
  ctrl.masterCautionLit = cautHash.length > 0 && !s.masterCautionSilenced;
}

export function buildFdmReport(s: AircraftState, mission: MissionConfig): FdmReport {
  let score = 100;
  const events = [...s.fdmEvents];

  if (s.crashed) {
    return {
      missionId: mission.id,
      crashed: true,
      crashReason: s.crashReason,
      totalScore: 0,
      grade: 'F',
      touchdownVsFpm: Math.round(s.touchdownVsFpm),
      touchdownCenterlineM: Math.round(s.touchdownCenterlineM * 10) / 10,
      touchdownZoneErrM: Math.round(s.touchdownZoneErrM),
      maxG: Math.round(s.maxG * 100) / 100,
      maxBankDeg: Math.round(s.maxBankDeg),
      goAroundCount: s.goAroundCount,
      failuresResolved: s.failures.filter((f) => f.stage === 'RESOLVED').length,
      failuresTotal: s.failures.length,
      flightTimeSec: Math.round(s.flightTimeSec),
      events,
    };
  }

  // Landing quality (40 pts budget via deductions/bonuses)
  const absVs = Math.abs(s.touchdownVsFpm);
  if (absVs <= 150) {
    events.push({ timeSec: s.flightTimeSec, category: 'BONUS', delta: 5, text: `完美黄油接地 (${Math.round(s.touchdownVsFpm)} fpm) +5` });
  } else if (absVs <= 300) {
    events.push({ timeSec: s.flightTimeSec, category: 'INFO', delta: 0, text: `标准平稳接地 (${Math.round(s.touchdownVsFpm)} fpm)` });
  } else if (absVs <= 500) {
    events.push({ timeSec: s.flightTimeSec, category: 'PENALTY', delta: -12, text: `接地偏重 (${Math.round(s.touchdownVsFpm)} fpm) -12` });
  } else {
    events.push({ timeSec: s.flightTimeSec, category: 'PENALTY', delta: -24, text: `重着陆冲击 (${Math.round(s.touchdownVsFpm)} fpm) -24` });
  }

  const absCenter = Math.abs(s.touchdownCenterlineM);
  if (absCenter > 8) {
    events.push({ timeSec: s.flightTimeSec, category: 'PENALTY', delta: -10, text: `偏离跑道中线 ${absCenter.toFixed(1)}m -10` });
  } else if (absCenter > 3.5) {
    events.push({ timeSec: s.flightTimeSec, category: 'PENALTY', delta: -4, text: `略偏跑道中线 ${absCenter.toFixed(1)}m -4` });
  }

  const absZone = Math.abs(s.touchdownZoneErrM);
  if (absZone > 450) {
    events.push({ timeSec: s.flightTimeSec, category: 'PENALTY', delta: -10, text: `接地区偏差较大 (${Math.round(s.touchdownZoneErrM)}m) -10` });
  }

  for (const e of events) {
    score += e.delta;
  }
  score = Math.max(0, Math.min(100, Math.round(score)));

  let grade: FdmReport['grade'] = 'C';
  if (score >= 92) grade = 'S';
  else if (score >= 82) grade = 'A';
  else if (score >= 70) grade = 'B';
  else if (score >= 55) grade = 'C';
  else grade = 'D';

  return {
    missionId: mission.id,
    crashed: false,
    crashReason: '',
    totalScore: score,
    grade,
    touchdownVsFpm: Math.round(s.touchdownVsFpm),
    touchdownCenterlineM: Math.round(s.touchdownCenterlineM * 10) / 10,
    touchdownZoneErrM: Math.round(s.touchdownZoneErrM),
    maxG: Math.round(s.maxG * 100) / 100,
    maxBankDeg: Math.round(s.maxBankDeg),
    goAroundCount: s.goAroundCount,
    failuresResolved: s.failures.filter((f) => f.stage === 'RESOLVED').length,
    failuresTotal: s.failures.length,
    flightTimeSec: Math.round(s.flightTimeSec),
    events,
  };
}
