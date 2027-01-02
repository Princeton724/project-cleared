export type MainPwrMode = 'OFF' | 'ON' | 'APU';
export type SpeedbrakeMode = 'RET' | 'ARMED' | 'FULL';
export type AutobrakeMode = 'RTO' | 'OFF' | 'LOW' | 'MED' | 'MAX';
export type NdRangeNm = 5 | 10 | 20 | 40;
export type RunwayStyle = 'AIRPORT' | 'CARRIER' | 'COUNTRY_ROAD' | 'SEA_ISLAND' | 'CLIFF_SLOPE';
export type WeatherPreset = 'CLEAR' | 'RAIN' | 'STORM' | 'HAIL';
export type SparkOrigin = 'TAIL' | 'GEAR' | 'BELLY' | 'WING_L' | 'WING_R';
export type FlightPhase =
  | 'PREFLIGHT'
  | 'LINEUP'
  | 'TAKEOFF'
  | 'CLIMB'
  | 'CRUISE'
  | 'DESCENT'
  | 'APPROACH'
  | 'LANDING'
  | 'ROLLOUT'
  | 'GO_AROUND'
  | 'COMPLETED'
  | 'CRASHED';

export type FailureType =
  | 'PITOT_ICE'
  | 'ENG2_FIRE'
  | 'GEN_LOSS'
  | 'FUEL_LEAK_L'
  | 'HYD_LOSS'
  | 'WINDSHEAR';

export interface RunwayDef {
  id: string;
  name: string;
  /** World X (East, meters) of runway threshold center */
  x: number;
  /** World Z (South, meters) of runway threshold center */
  z: number;
  /** Runway elevation in meters */
  elevationM: number;
  /** Magnetic/True heading in degrees (0=North/-Z, 90=East/+X) */
  headingDeg: number;
  /** Length in meters */
  lengthM: number;
  /** Width in meters */
  widthM: number;
  /** Has ILS glideslope/localizer */
  hasIls: boolean;
  /** Visual & physical runway style */
  style: RunwayStyle;
  /** Optional runway longitudinal slope in degrees (+ uphill, - downhill along heading) */
  slopeDeg?: number;
}

export interface WaypointDef {
  name: string;
  x: number;
  z: number;
  targetAltFt: number;
}

export interface StormCellDef {
  x: number;
  z: number;
  radiusM: number;
  intensity: number; // 0..1
}

export interface ScheduledFailure {
  type: FailureType;
  /** Trigger phase window */
  triggerPhase: 'CLIMB' | 'CRUISE' | 'DESCENT' | 'APPROACH';
  /** Trigger distance from departure in NM (or distance to arrival for approach) */
  triggerDistNm: number;
  /** Precursor duration in seconds before escalating */
  precursorSec: number;
}

export interface MissionConfig {
  id: number;
  code: string;
  title: string;
  difficulty: string;
  subtitle: string;
  description: string;
  coldStart: boolean;
  /** Start directly on runway or hold-short angled slightly */
  startOnHoldShort: boolean;
  timeOfDay: 'DAY' | 'DUSK' | 'NIGHT';
  visibilityM: number;
  cloudCeilingFt: number;
  oatGroundC: number;
  windDirDeg: number;
  windSpeedKts: number;
  windGustKts: number;
  runwayWet: boolean;
  weather: WeatherPreset;
  cruiseAltFt: number;
  departure: RunwayDef;
  arrival: RunwayDef;
  waypoints: WaypointDef[];
  storms: StormCellDef[];
  failures: ScheduledFailure[];
}

export interface CockpitControls {
  // Main panel, EFIS & MCP controls
  masterWarnLit: boolean;
  masterCautionLit: boolean;
  apMaster: boolean;
  fdEnabled: boolean;
  lnavArmed: boolean;
  hdgSelected: number; // 0..359
  hdgHold: boolean;
  altSelected: number; // ft
  altHold: boolean;
  vsHold: boolean;
  vsSelectedFpm: number; // -2500 .. +2500 fpm
  spdSelected: number; // kts
  athrOn: boolean;
  appArmed: boolean;
  ndRangeNm: NdRangeNm;
  baroHpa: number; // 980..1045 (1013 = STD)
  autobrakeMode: AutobrakeMode;
  gearLeverDown: boolean;
  yawDamper: boolean;
  fpvEnabled: boolean;
  rollAssistStrength: number; // 0..1 micro-bank auto-level assist
  controlSensitivity: number; // 0.5..1.5 flight control sensitivity

  // Pedestal (6 groups / 7 physical controls)
  throttleL: number; // -0.35 (REV) .. 1.0 (TOGA)
  throttleR: number; // -0.35 (REV) .. 1.0 (TOGA)
  flapDetent: 0 | 1 | 2; // 0°, 15°, 30°
  speedbrakeMode: SpeedbrakeMode;
  pitchTrimDeg: number; // -8 .. +12
  eng1Master: boolean;
  eng2Master: boolean;
  parkingBrake: boolean;

  // Overhead (6 chunky controls)
  mainPwrMode: MainPwrMode;
  extLights: boolean;
  antiIce: boolean;
  fuelXfeed: boolean;
  stbyHyd: boolean;
  fireHandle1Pulled: boolean;
  fireHandle2Pulled: boolean;
}

export interface EngineState {
  n1: number; // 0..104 %
  n2: number; // 0..100 %
  egt: number; // deg C
  oilTemp: number; // deg C
  thrustN: number;
  running: boolean;
  starting: boolean;
  firePrecursor: boolean;
  onFire: boolean;
  extinguished: boolean;
  failed: boolean;
}

export interface FailureInstance {
  type: FailureType;
  stage: 'PENDING' | 'PRECURSOR' | 'ACTIVE' | 'RESOLVED';
  timerSec: number;
  precursorSec: number;
}

export interface EicasMessage {
  level: 'WARN' | 'CAUT' | 'INFO';
  text: string;
}

export interface FlightInput {
  pitch: number; // -1 (nose down) .. +1 (nose up)
  roll: number; // -1 (left) .. +1 (right)
  yaw: number; // -1 (left) .. +1 (right)
  brake: number; // 0..1
  trimDelta: number; // -1..+1 rate
  throttleDelta: number; // -1..+1 rate
  inputSource: 'KEYBOARD' | 'VIRTUAL_YOKE' | 'GAMEPAD';
}

export interface FdmEvent {
  timeSec: number;
  category: 'BONUS' | 'INFO' | 'PENALTY';
  delta: number;
  text: string;
}

export interface FdmReport {
  missionId: number;
  crashed: boolean;
  crashReason: string;
  totalScore: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
  touchdownVsFpm: number;
  touchdownCenterlineM: number;
  touchdownZoneErrM: number;
  maxG: number;
  maxBankDeg: number;
  goAroundCount: number;
  failuresResolved: number;
  failuresTotal: number;
  flightTimeSec: number;
  events: FdmEvent[];
}

export interface AircraftState {
  // World position (meters): +X East, +Y Up, -Z North
  x: number;
  y: number;
  z: number;

  // World velocity (m/s)
  vx: number;
  vy: number;
  vz: number;

  // Orientation (radians)
  headingRad: number; // 0=North(-Z), PI/2=East(+X)
  pitchRad: number; // + Nose Up
  bankRad: number; // + Right Wing Down

  // Body angular rates (rad/s)
  pitchRate: number;
  rollRate: number;
  yawRate: number;

  // Derived flight telemetry
  iasKts: number; // True/Indicated airspeed
  displayedIasKts: number; // What PFD shows (can freeze when pitot iced!)
  tasKts: number;
  groundSpeedKts: number;
  altitudeFt: number;
  aglFt: number;
  vsFpm: number;
  aoaDeg: number;
  slipDeg: number;
  flightPathPitchRad: number;
  flightPathYawRad: number;
  trackDriftDeg: number;
  gForce: number;
  oatC: number;

  // Surface actual positions
  gearPos: number; // 0 up .. 1 down
  gearJammed: boolean;
  flapDeg: number; // 0..30
  flapJammed: boolean;
  speedbrakePos: number; // 0..1
  elevatorDeflection: number; // -1..1
  aileronDeflection: number; // -1..1
  rudderDeflection: number; // -1..1

  // Ground contact & carrier arresting wire
  onGround: boolean;
  mainGearCompression: number;
  noseGearCompression: number;
  inGroundEffect: boolean;
  stallWarning: boolean;
  stalling: boolean;
  overspeed: boolean;
  arrestingWireCaught: number; // 0 = none, 1..4 = wire number caught on carrier!
  catapultState: 'NONE' | 'ARMED' | 'FIRING' | 'DONE';
  catapultTimerSec: number;
  cowsScattered: boolean;
  // Progressive structural scrape/damage VFX state
  tailstrikeActive: boolean;
  tailstrikeCount: number;
  gearDamaged: boolean;
  sparkBurstTimer: number;
  sparkOrigin: SparkOrigin;
  activeWeather: WeatherPreset;
  lightningFlashIntensity: number; // 0..1 screen/cockpit flash
  hailIntensity: number; // 0..1 active hail hammering intensity
  windshieldIceOpacity: number; // 0..1 frost/hail stress on glass

  // Subsystems
  engines: [EngineState, EngineState];
  elecMainBusOk: boolean;
  elecSecondaryBusOk: boolean;
  genFaultActive: boolean;
  hydPressurePsi: number; // normal 3000 psi
  hydFaultActive: boolean;
  fuelLeftKg: number;
  fuelRightKg: number;
  fuelLeakLeftActive: boolean;
  iceAccumulation: number; // 0..1
  pitotIced: boolean;
  pitotFrozenIas: number;
  inIcingZone: boolean;
  inStormTurbulence: number; // 0..1

  // Navigation & ILS
  activeWaypointIdx: number;
  distToDestNm: number;
  bearingToDestDeg: number;
  locDevDots: number; // -2.5 .. +2.5 (positive = runway is to right)
  gsDevDots: number; // -2.5 .. +2.5 (positive = glideslope is above)
  ilsInRange: boolean;
  locCaptured: boolean;
  gsCaptured: boolean;
  fdPitchDeg: number;
  fdBankDeg: number;

  // Wind current vector (m/s world)
  windX: number;
  windZ: number;
  windY: number;
  windSpeedKts: number;
  windDirDeg: number;

  // Cockpit controls
  controls: CockpitControls;

  // Status, messages & FDM tracking
  phase: FlightPhase;
  flightTimeSec: number;
  eicasMessages: EicasMessage[];
  failures: FailureInstance[];

  // ATC & Intercom
  atcMessage: string;
  atcPendingAck: boolean;
  atcAckDeadlineSec: number;
  intercomMessage: string;
  intercomTimerSec: number;

  // Blackbox / FDM accumulators
  maxG: number;
  minG: number;
  maxBankDeg: number;
  touchdownRecorded: boolean;
  touchdownVsFpm: number;
  touchdownCenterlineM: number;
  touchdownZoneErrM: number;
  goAroundCount: number;
  hasTakenOff: boolean;
  lastCalloutFt: number;
  fdmEvents: FdmEvent[];
  crashed: boolean;
  crashReason: string;
  completed: boolean;

  // Sound / GPWS triggers emitted per step
  pendingGpws: string[];
  apDisconnectAlarmTimer: number;
  masterWarningSilenced: boolean;
  masterCautionSilenced: boolean;
  lastWarningHash: string;
  lastCautionHash: string;
}
