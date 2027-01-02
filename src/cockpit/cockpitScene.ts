import * as THREE from 'three';
import { AircraftState, MissionConfig } from '../core/types';
import { AvionicsDisplays } from '../avionics/avionicsDisplays';
import { createBrushedMetalTexture, createCockpitGrainTexture } from '../graphics/proceduralMaterials';
import { WindshieldRainSystem } from '../graphics/windshieldRain';

export interface InteractiveControl {
  id: string;
  mesh: THREE.Object3D;
  title: string;
  hint: string;
  getStateText: (s: AircraftState) => string;
  onClick?: (s: AircraftState) => void;
  onWheel?: (s: AircraftState, deltaSign: number) => void;
  onDragY?: (s: AircraftState, dyPixels: number) => void;
}

export interface CameraPreset {
  name: string;
  pos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
}

export type ExteriorCamMode = 'CHASE' | 'WING' | 'FLYBY';

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    name: '主仪表',
    pos: new THREE.Vector3(-0.24, 0.56, 0.55),
    lookAt: new THREE.Vector3(-0.12, 0.30, -0.82),
    fov: 64,
  },
  {
    name: '顶板(6)',
    pos: new THREE.Vector3(-0.12, 0.50, 0.24),
    lookAt: new THREE.Vector3(0.0, 1.18, -0.26),
    fov: 58,
  },
  {
    name: '油门台',
    pos: new THREE.Vector3(-0.14, 0.56, 0.46),
    lookAt: new THREE.Vector3(0.0, -0.04, -0.28),
    fov: 56,
  },
  {
    name: '窗外目视',
    pos: new THREE.Vector3(-0.34, 0.67, 0.16),
    lookAt: new THREE.Vector3(-0.30, 0.52, -3.0),
    fov: 68,
  },
];

function makeLabelTexture(
  text: string,
  bg = '#1b2432',
  fg = '#e2e8f0',
  w = 256,
  h = 96,
  fontSize = 28
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);
  ctx.fillStyle = fg;
  ctx.font = `bold ${fontSize}px Consolas, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    const y = h / 2 + (idx - (lines.length - 1) / 2) * (fontSize * 1.15);
    ctx.fillText(line, w / 2, y);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a crisp procedural aviation Circuit Breaker (CB) wall panel texture
 */
function makeCircuitBreakerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b222e';
  ctx.fillRect(0, 0, 256, 512);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 504);

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 14px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('CIRCUIT BREAKERS · P6/P18', 128, 28);

  const rows = 14;
  const cols = 7;
  for (let r = 0; r < rows; r++) {
    const y = 54 + r * 31;
    // White bus separator rule every 4 rows
    if (r % 4 === 0) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(16, y - 14);
      ctx.lineTo(240, y - 14);
      ctx.stroke();
    }
    for (let col = 0; col < cols; col++) {
      const x = 28 + col * 33;
      const hash = (r * 13 + col * 7) % 11;
      // Collar ring
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(x, y, 8.5, 0, Math.PI * 2);
      ctx.fill();
      // Breaker cap (mostly black, occasional white/amber/green essential bus collar!)
      ctx.fillStyle = hash === 0 ? '#f59e0b' : hash === 3 ? '#38bdf8' : hash === 7 ? '#e2e8f0' : '#334155';
      ctx.beginPath();
      ctx.arc(x, y, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a velvety linear/radial ambient occlusion contact shadow texture for cockpit recesses
 */
function makeContactAoTexture(radial = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  if (radial) {
    const g = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.80)');
    g.addColorStop(0.38, 'rgba(0, 0, 0, 0.38)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export class CockpitScene {
  public root = new THREE.Group();
  public interactives: InteractiveControl[] = [];
  public yokeHidden = false;

  // Animated 3D references
  private yokeGroup = new THREE.Group();
  private yokeWheel = new THREE.Group();
  private throttleLPivot = new THREE.Group();
  private throttleRPivot = new THREE.Group();
  private flapPivot = new THREE.Group();
  private speedbrakePivot = new THREE.Group();
  private trimWheelMesh!: THREE.Mesh;
  private gearPivot = new THREE.Group();
  private gearLedMats: THREE.MeshBasicMaterial[] = [];
  private parkBrakeMesh!: THREE.Mesh;
  private eng1SwitchPivot = new THREE.Group();
  private eng2SwitchPivot = new THREE.Group();

  // Indicator materials (EFIS + MCP + Autobrake)
  private masterWarnMat!: THREE.MeshBasicMaterial;
  private masterCautMat!: THREE.MeshBasicMaterial;
  private apLedMat!: THREE.MeshBasicMaterial;
  private fdLedMat!: THREE.MeshBasicMaterial;
  private fpvLedMat!: THREE.MeshBasicMaterial;
  private ydLedMat!: THREE.MeshBasicMaterial;
  private lnavLedMat!: THREE.MeshBasicMaterial;
  private hdgLedMat!: THREE.MeshBasicMaterial;
  private altLedMat!: THREE.MeshBasicMaterial;
  private vsLedMat!: THREE.MeshBasicMaterial;
  private spdLedMat!: THREE.MeshBasicMaterial;
  private appLedMat!: THREE.MeshBasicMaterial;
  private autobrakeKnobPivot = new THREE.Group();
  private autobrakeLedMat!: THREE.MeshBasicMaterial;
  private ndRangeKnobPivot = new THREE.Group();

  // Overhead animated switches & lights
  private ohPwrLever = new THREE.Group();
  private ohPwrLed!: THREE.MeshBasicMaterial;
  private ohLightsLed!: THREE.MeshBasicMaterial;
  private ohAntiIceLed!: THREE.MeshBasicMaterial;
  private ohXfeedLed!: THREE.MeshBasicMaterial;
  private ohHydLed!: THREE.MeshBasicMaterial;
  private fireHandle1 = new THREE.Group();
  private fireHandle2 = new THREE.Group();
  private fire1Mat!: THREE.MeshBasicMaterial;
  private fire2Mat!: THREE.MeshBasicMaterial;
  private domeLight!: THREE.PointLight;
  private floodLight!: THREE.PointLight;

  // Windshield Rain Shader + 3D Animated Wipers + 3D Hover Highlight
  public windshieldRain = new WindshieldRainSystem();
  private wiperPivotL = new THREE.Group();
  private wiperPivotR = new THREE.Group();
  private wiperLedMat!: THREE.MeshBasicMaterial;
  private hoveredId: string | null = null;
  private prevHoveredMeshes: Array<{ mat: THREE.MeshStandardMaterial; origEmissive: number }> = [];

  // Camera state (0..3 inside cockpit, 4 = exterior 3D multi-cam)
  public activePresetIdx = 0;
  public exteriorCamMode: ExteriorCamMode = 'CHASE';
  public wingViewSide: -1 | 1 = -1; // -1 = left window (14A), 1 = right window (14F)
  private curCamPos = CAMERA_PRESETS[0].pos.clone();
  private curCamLook = CAMERA_PRESETS[0].lookAt.clone();
  private curFov = CAMERA_PRESETS[0].fov;
  public freelookYaw = 0;
  public freelookPitch = 0;
  public exteriorOrbitYaw = 0; // radians around aircraft tail (or wing window pan)
  public exteriorOrbitPitch = 0.24; // slight look-down angle
  public exteriorDistance = 28; // meters behind aircraft (CHASE)
  private wingFov = 58;
  private flybyZoomBias = 0; // user scroll zoom offset in FLYBY
  private smoothChasePos = new THREE.Vector3();
  private chaseInitialized = false;
  private flybyCamPos = new THREE.Vector3();
  private flybyInitialized = false;
  private flybySideSign: -1 | 1 = 1;

  private onControlActuated: () => void;
  private onTogglePopoutMfd: () => void;

  constructor(
    scene: THREE.Scene,
    private avionics: AvionicsDisplays,
    onControlActuated: () => void,
    onTogglePopoutMfd: () => void = () => {}
  ) {
    this.onControlActuated = onControlActuated;
    this.onTogglePopoutMfd = onTogglePopoutMfd;
    scene.add(this.root);
    this.buildCockpitGeometry();
  }

  private addInteractive(ctrl: InteractiveControl): void {
    ctrl.mesh.userData.interactiveId = ctrl.id;
    ctrl.mesh.traverse((obj) => {
      obj.userData.interactiveId = ctrl.id;
    });
    this.interactives.push(ctrl);
  }

  private buildCockpitGeometry(): void {
    const grainTex = createCockpitGrainTexture();
    const brushedTex = createBrushedMetalTexture();

    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x252d39,
      bumpMap: grainTex,
      bumpScale: 0.004,
      roughness: 0.72,
      metalness: 0.32,
      envMapIntensity: 0.9,
    });
    const panelGray = new THREE.MeshStandardMaterial({
      color: 0x354254,
      bumpMap: grainTex,
      bumpScale: 0.0035,
      roughness: 0.62,
      metalness: 0.28,
      envMapIntensity: 1.0,
    });
    const glareDark = new THREE.MeshStandardMaterial({
      color: 0x151921,
      bumpMap: grainTex,
      bumpScale: 0.005,
      roughness: 0.88,
      metalness: 0.12,
    });
    const trimBlack = new THREE.MeshStandardMaterial({
      color: 0x12161e,
      roughness: 0.58,
      metalness: 0.38,
    });
    const brushedMetal = new THREE.MeshStandardMaterial({
      map: brushedTex,
      color: 0xdbe4ee,
      roughness: 0.26,
      metalness: 0.85,
      envMapIntensity: 1.4,
    });

    // Cockpit interior illumination (Cool dome + Warm Amber aviation instrument flood!)
    this.domeLight = new THREE.PointLight(0xdceeff, 1.3, 4.5);
    this.domeLight.position.set(0, 0.90, 0.18);
    this.root.add(this.domeLight);

    this.floodLight = new THREE.PointLight(0xffb45c, 0.55, 3.2);
    this.floodLight.position.set(-0.22, 0.42, -0.32);
    this.root.add(this.floodLight);

    // --- 1. Watertight 360° Cockpit Shell: Floor, Side Consoles, Rear Bulkhead, Armored Door, CB Panels & Seats ---
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.06, 2.35), trimBlack);
    floor.position.set(0, -0.45, 0.06);
    floor.receiveShadow = true;
    this.root.add(floor);

    // Lower side console ledges (sealed from front panel z=-0.95 to rear bulkhead z=+1.18!)
    const leftLowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.90, 2.25), darkMetal);
    leftLowerWall.position.set(-1.02, -0.02, 0.12);
    const rightLowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.90, 2.25), darkMetal);
    rightLowerWall.position.set(1.02, -0.02, 0.12);

    // Side window armrests & upper side rails
    const leftSill = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.055, 2.05), glareDark);
    leftSill.position.set(-0.98, 0.42, 0.12);
    const rightSill = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.055, 2.05), glareDark);
    rightSill.position.set(0.98, 0.42, 0.12);

    const leftUpperRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 1.95), glareDark);
    leftUpperRail.position.set(-0.98, 1.19, 0.22);
    const rightUpperRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 1.95), glareDark);
    rightUpperRail.position.set(0.98, 1.19, 0.22);

    // Thick rear side window pillars seamlessly joining the rear bulkhead
    const leftRearPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.62), darkMetal);
    leftRearPost.position.set(-1.00, 0.80, 0.88);
    const rightRearPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.62), darkMetal);
    rightRearPost.position.set(1.00, 0.80, 0.88);

    // Full-length sealed ceiling liner (no sky cracks above overhead or behind!)
    const ceilingLiner = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.08, 1.95), glareDark);
    ceilingLiner.position.set(0, 1.25, 0.24);

    // Watertight Rear Cockpit Bulkhead Wall (eliminates ALL rear-view clipping/void!)
    const rearBulkhead = new THREE.Mesh(new THREE.BoxGeometry(2.18, 1.80, 0.10), darkMetal);
    rearBulkhead.position.set(0, 0.42, 1.16);
    rearBulkhead.receiveShadow = true;

    // Armored Cockpit Security Door (centered on rear bulkhead)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.74, 1.60, 0.045), trimBlack);
    doorFrame.position.set(0, 0.36, 1.10);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.54, 0.03), panelGray);
    doorLeaf.position.set(0, 0.36, 1.09);
    const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.055), brushedMetal);
    doorHandle.position.set(0.24, 0.28, 1.06);
    const doorPeep = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 12), trimBlack);
    doorPeep.rotation.x = Math.PI / 2;
    doorPeep.position.set(0, 0.78, 1.07);
    const doorPlacard = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.085),
      new THREE.MeshBasicMaterial({ map: makeLabelTexture('FLIGHT DECK\nCREW ONLY', '#1e293b', '#facc15', 256, 72, 22) })
    );
    doorPlacard.rotation.y = Math.PI;
    doorPlacard.position.set(0, 0.64, 1.072);

    // Dual Side Aviation Circuit Breaker (CB) Panels flanking the rear door
    const cbMat = new THREE.MeshStandardMaterial({
      map: makeCircuitBreakerTexture(),
      roughness: 0.68,
      metalness: 0.22,
    });
    const leftCbPanel = new THREE.Mesh(new THREE.BoxGeometry(0.54, 1.12, 0.04), cbMat);
    leftCbPanel.position.set(-0.68, 0.50, 1.095);
    const rightCbPanel = new THREE.Mesh(new THREE.BoxGeometry(0.54, 1.12, 0.04), cbMat);
    rightCbPanel.position.set(0.68, 0.50, 1.095);

    // Red Aviation Halon Fire Extinguisher clipped to rear-right bulkhead corner
    const extMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.35, metalness: 0.45 });
    const fireExt = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.36, 12), extMat);
    fireExt.position.set(0.84, -0.14, 1.02);
    const fireExtCap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 0.08, 10), trimBlack);
    fireExtCap.position.set(0.84, 0.06, 1.02);

    // Subtle Rear Overhead Dome Fill Light so looking backward reveals crisp cockpit details
    const rearFillLight = new THREE.PointLight(0xb8d4f2, 0.55, 2.8);
    rearFillLight.position.set(0, 1.08, 0.78);

    this.root.add(
      leftLowerWall,
      rightLowerWall,
      leftSill,
      rightSill,
      leftUpperRail,
      rightUpperRail,
      leftRearPost,
      rightRearPost,
      ceilingLiner,
      rearBulkhead,
      doorFrame,
      doorLeaf,
      doorHandle,
      doorPeep,
      doorPlacard,
      leftCbPanel,
      rightCbPanel,
      fireExt,
      fireExtCap,
      rearFillLight
    );

    // Subtle tinted side window glass (fits tightly between front pillar and rear post!)
    const sideGlassMat = new THREE.MeshStandardMaterial({
      color: 0x9ec8e8,
      transparent: true,
      opacity: 0.045,
      roughness: 0.06,
      metalness: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const leftSideGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 0.72), sideGlassMat);
    leftSideGlass.rotation.y = Math.PI / 2;
    leftSideGlass.position.set(-0.98, 0.80, -0.04);
    const rightSideGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 0.72), sideGlassMat);
    rightSideGlass.rotation.y = -Math.PI / 2;
    rightSideGlass.position.set(0.98, 0.80, -0.04);
    this.root.add(leftSideGlass, rightSideGlass);

    // Ergonomic Aviation Seats (First Officer + Captain Seat Back behind pilot camera z=+0.82 so zero near-clip!)
    const seatFabricMat = new THREE.MeshStandardMaterial({ color: 0x1e242e, roughness: 0.92, metalness: 0.04 });
    const buildPilotSeat = (sx: number, sz: number) => {
      const seat = new THREE.Group();
      seat.position.set(sx, 0, sz);
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.44), seatFabricMat);
      cushion.position.set(0, -0.22, -0.14);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.62, 0.09), seatFabricMat);
      back.position.set(0, 0.14, 0.04);
      back.rotation.x = -0.14;
      const bolsterL = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.56, 0.12), trimBlack);
      bolsterL.position.set(-0.22, 0.13, 0.02);
      bolsterL.rotation.x = -0.14;
      const bolsterR = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.56, 0.12), trimBlack);
      bolsterR.position.set(0.22, 0.13, 0.02);
      bolsterR.rotation.x = -0.14;
      const headrest = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.12, 6, 12), glareDark);
      headrest.rotation.z = Math.PI / 2;
      headrest.position.set(0, 0.52, 0.08);
      seat.add(cushion, back, bolsterL, bolsterR, headrest);
      this.root.add(seat);
    };
    buildPilotSeat(0.46, 0.66); // First Officer seat
    buildPilotSeat(-0.34, 0.80); // Captain seat behind pilot camera (z=0.55 -> zero clipping!)

    // Armored windshield pillars & curved top arch
    const centerPillar = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.90, 0.088), glareDark);
    centerPillar.position.set(0, 0.82, -0.82);
    centerPillar.rotation.x = 0.36;
    centerPillar.castShadow = true;
    const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.90, 0.09), glareDark);
    leftPillar.position.set(-0.96, 0.82, -0.68);
    leftPillar.rotation.x = 0.36;
    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.90, 0.09), glareDark);
    rightPillar.position.set(0.96, 0.82, -0.68);
    rightPillar.rotation.x = 0.36;
    const topWindshieldBar = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.08, 0.11), glareDark);
    topWindshieldBar.position.set(0, 1.18, -0.64);
    this.root.add(centerPillar, leftPillar, rightPillar, topWindshieldBar);

    // Front Windshield Glass driven by Procedural GLSL Raindrop & Wiper Clearing Shader!
    const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.90, 0.80), this.windshieldRain.material);
    frontGlass.position.set(0, 0.82, -0.80);
    frontGlass.rotation.x = 0.36;
    frontGlass.renderOrder = 5;
    this.root.add(frontGlass);

    // Pair of 3D Metallic Windshield Wiper Arms synced to the Rain Shader!
    const wiperFrame = new THREE.Group();
    wiperFrame.position.set(0, 0.82, -0.818);
    wiperFrame.rotation.x = 0.36;
    const buildWiperArm = (pivot: THREE.Group, xPos: number, dir: -1 | 1) => {
      pivot.position.set(xPos, -0.36, 0);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.025, 10), trimBlack);
      hub.rotation.x = Math.PI / 2;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.011, 0.012), trimBlack);
      arm.position.set(dir * 0.28, 0.02, 0);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.008, 0.016), brushedMetal);
      blade.position.set(dir * 0.38, 0.015, 0.004);
      pivot.add(hub, arm, blade);
      wiperFrame.add(pivot);
    };
    buildWiperArm(this.wiperPivotL, -0.08, -1);
    buildWiperArm(this.wiperPivotR, 0.08, 1);
    this.root.add(wiperFrame);

    // Clickable Wiper Toggle Switch neatly integrated on far-right glareshield (shortcut L)
    const wiperSwGroup = new THREE.Group();
    wiperSwGroup.position.set(0.68, 0.415, -0.595);
    const wiperBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.072, 0.048, 0.024),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('WIPER\n(L)', '#1e293b', '#f8fafc', 128, 84, 24) })
    );
    this.wiperLedMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const wiperLed = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.009, 0.028), this.wiperLedMat);
    wiperLed.position.set(0, -0.017, 0.002);
    wiperSwGroup.add(wiperBody, wiperLed);
    this.root.add(wiperSwGroup);
    this.addInteractive({
      id: 'wiper_switch',
      mesh: wiperSwGroup,
      title: '风挡雨刷开关 WIPER (快捷键 L)',
      hint: '左键点击：开启 / 关闭前风挡电动雨刷',
      getStateText: () => (this.windshieldRain.wipersOn ? '🔵 雨刷已开启 (AUTO/ON)' : '已关闭 (OFF)'),
      onClick: () => {
        this.windshieldRain.toggleWipers();
        this.onControlActuated();
      },
    });

    // Quick MFD Pop-Out Zoom Button right beside wiper switch (shortcut N)
    const mfdPopGroup = new THREE.Group();
    mfdPopGroup.position.set(0.78, 0.415, -0.595);
    const mfdPopBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.082, 0.048, 0.024),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('MFD\nZOOM', '#0f2942', '#7dd3fc', 128, 84, 24) })
    );
    mfdPopGroup.add(mfdPopBody);
    this.root.add(mfdPopGroup);
    this.addInteractive({
      id: 'mfd_popout_btn',
      mesh: mfdPopGroup,
      title: '高清仪表弹出放大 (快捷键 N)',
      hint: '左键点击：在屏幕角落弹出/收起 1:1 高清 PFD/ND 对照窗',
      getStateText: () => '一键开启 / 关闭 2D 高清仪表对照浮窗',
      onClick: () => {
        this.onTogglePopoutMfd();
        this.onControlActuated();
      },
    });

    // Metallic rudder pedals in captain footwell
    for (const px of [-0.56, -0.34]) {
      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.15, 0.02), brushedMetal);
      pedal.position.set(px, -0.32, -0.66);
      pedal.rotation.x = -0.25;
      this.root.add(pedal);
    }

    // Forward aerodynamic nose hood visible past bottom edge of windshield
    const noseHood = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.14, 0.75), glareDark);
    noseHood.position.set(0, 0.35, -1.28);
    noseHood.rotation.x = 0.14;
    this.root.add(noseHood);

    // --- 2. Main Instrument Panel with Rounded Beveled Leatherette Glareshield Coaming ---
    const mainPanel = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.58, 0.12), panelGray);
    mainPanel.position.set(0, 0.14, -0.84);
    mainPanel.rotation.x = -0.18;
    mainPanel.receiveShadow = true;
    this.root.add(mainPanel);

    // Sculpted Curved Beveled Glareshield (replaces sharp box!)
    const glareShape = new THREE.Shape();
    glareShape.moveTo(-0.98, -0.045);
    glareShape.lineTo(0.98, -0.045);
    glareShape.quadraticCurveTo(1.01, 0.045, 0.88, 0.055);
    glareShape.quadraticCurveTo(0, 0.085, -0.88, 0.055);
    glareShape.quadraticCurveTo(-1.01, 0.045, -0.98, -0.045);
    const glareGeo = new THREE.ExtrudeGeometry(glareShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.015,
      bevelSegments: 4,
    });
    glareGeo.translate(0, 0, -0.18);
    const glareShield = new THREE.Mesh(glareGeo, glareDark);
    glareShield.position.set(0, 0.445, -0.78);
    glareShield.castShadow = true;
    glareShield.receiveShadow = true;
    this.root.add(glareShield);

    const linearAoTex = makeContactAoTexture(false);
    const radialAoTex = makeContactAoTexture(true);
    const aoLinearMat = new THREE.MeshBasicMaterial({
      map: linearAoTex,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    const aoRadialMat = new THREE.MeshBasicMaterial({
      map: radialAoTex,
      transparent: true,
      depthWrite: false,
      fog: false,
    });

    // Soft downward shadow cast by glare-shield overhang onto the main instrument face
    const glareAo = new THREE.Mesh(new THREE.PlaneGeometry(1.94, 0.16), aoLinearMat);
    glareAo.position.set(0, 0.365, -0.773);
    glareAo.rotation.x = -0.18;
    this.root.add(glareAo);

    // Expanded High-Resolution Airliner Avionics Layout:
    // Left PFD (0.41x0.40) | Center-Left ND+VSD (0.41x0.40) | Center ISFD + Autobrake | Right EICAS (0.37x0.40)
    const addScreen = (tex: THREE.CanvasTexture, x: number, y: number, w: number, h: number, interactiveId?: string, title?: string) => {
      const screenAo = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.09, h + 0.09), aoRadialMat);
      screenAo.position.set(x, y, -0.777);
      screenAo.rotation.x = -0.18;
      const outerFrame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.038, h + 0.038, 0.028), trimBlack);
      outerFrame.position.set(x, y, -0.774);
      outerFrame.rotation.x = -0.18;
      outerFrame.castShadow = true;
      const innerRim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.014, h + 0.014, 0.031), darkMetal);
      innerRim.position.set(x, y, -0.772);
      innerRim.rotation.x = -0.18;
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, fog: false })
      );
      screen.position.set(x, y, -0.754);
      screen.rotation.x = -0.18;
      this.root.add(screenAo, outerFrame, innerRim, screen);

      if (interactiveId && title) {
        this.addInteractive({
          id: interactiveId,
          mesh: screen,
          title,
          hint: '左键点击：弹出 / 收起 2D 高清放大对照浮窗 (快捷键 N)',
          getStateText: () => '1024px 高清航电屏（点击放大对照）',
          onClick: () => {
            this.onTogglePopoutMfd();
            this.onControlActuated();
          },
        });
      }
    };
    addScreen(this.avionics.pfdTexture, -0.60, 0.155, 0.41, 0.40, 'du_pfd', 'PFD 主飞行显示仪');
    addScreen(this.avionics.ndTexture, -0.15, 0.155, 0.41, 0.40, 'du_nd', 'ND 导航雷达 & VSD 垂直下滑剖面');
    addScreen(this.avionics.isfdTexture, 0.165, 0.275, 0.155, 0.155);
    addScreen(this.avionics.eicasTexture, 0.465, 0.155, 0.37, 0.40, 'du_eicas', 'EICAS 发动机与系统告警屏');

    // Floor contact AO shadow beneath center pedestal & rudder footwell
    const pedFloorAo = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.05), aoRadialMat);
    pedFloorAo.rotation.x = -Math.PI / 2;
    pedFloorAo.position.set(0, -0.415, -0.34);
    this.root.add(pedFloorAo);

    // --- 3. Main Panel & MCP Controls (7 Interactive Items) ---
    this.buildMcpAndGear();

    // --- 4. Animated Captain Yoke (Clickable to Hide/Show) ---
    this.buildYoke();

    // --- 5. Center Pedestal (6 Groups / 7 Physical Controls + Throttle Gate Plate) ---
    this.buildPedestal(darkMetal, panelGray, trimBlack, brushedMetal);

    // --- 6. Overhead Panel (6 Chunky High-Contrast Controls) ---
    this.buildOverhead(darkMetal);

    // Ensure cockpit interior never washes out in exterior dense fog & receives dynamic sunlight shadows
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && 'fog' in m) (m as { fog: boolean }).fog = false;
        }
      }
    });
  }

  public setTimeOfDay(tod: MissionConfig['timeOfDay']): void {
    if (tod === 'NIGHT') {
      this.domeLight.intensity = 0.55;
      this.floodLight.intensity = 1.65;
    } else if (tod === 'DUSK') {
      this.domeLight.intensity = 0.9;
      this.floodLight.intensity = 1.15;
    } else {
      this.domeLight.intensity = 1.45;
      this.floodLight.intensity = 0.45;
    }
  }

  private buildMcpAndGear(): void {
    // Full-Width Recessed Dual-Zone Glareshield Control Fascia (EFIS Left + Glowing 7-Segment MCP Center-Right!)
    const fasciaMat = new THREE.MeshStandardMaterial({ color: 0x161d28, roughness: 0.65, metalness: 0.35 });
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.125, 0.024), fasciaMat);
    fascia.position.set(0.0, 0.435, -0.618);
    this.root.add(fascia);

    // Embedded Live 7-Segment LED Readout Strip along Top of MCP (BARO | IAS | HDG | ALT | V/S)
    const ledStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.86, 0.044),
      new THREE.MeshBasicMaterial({ map: this.avionics.mcpLedTexture, fog: false })
    );
    ledStrip.position.set(0.08, 0.468, -0.602);
    this.root.add(ledStrip);

    // 1. Master Warning & Caution pushbuttons on far-left glareshield
    const mwGroup = new THREE.Group();
    mwGroup.position.set(-0.79, 0.43, -0.602);
    this.masterWarnMat = new THREE.MeshBasicMaterial({ color: 0x451212 });
    const warnBtn = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.036, 0.024), this.masterWarnMat);
    warnBtn.position.set(-0.032, 0, 0);
    this.masterCautMat = new THREE.MeshBasicMaterial({ color: 0x45320e });
    const cautBtn = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.036, 0.024), this.masterCautMat);
    cautBtn.position.set(0.032, 0, 0);
    const mwLabel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.028),
      new THREE.MeshBasicMaterial({ map: makeLabelTexture('WARN  CAUT', '#111827', '#f8fafc', 220, 48, 24) })
    );
    mwLabel.position.set(0, 0.035, 0.008);
    mwGroup.add(warnBtn, cautBtn, mwLabel);
    this.root.add(mwGroup);

    this.addInteractive({
      id: 'master_warn',
      mesh: mwGroup,
      title: 'MASTER WARN / CAUT 主警告确认',
      hint: '左键点击：消除当前闪烁告警音',
      getStateText: (s) =>
        s.controls.masterWarnLit ? '🔴 红色主警告激活' : s.controls.masterCautionLit ? '🟡 琥珀色注意激活' : '正常待机',
      onClick: (s) => {
        s.masterWarningSilenced = true;
        s.masterCautionSilenced = true;
        s.apDisconnectAlarmTimer = 0;
        this.onControlActuated();
      },
    });

    // Helper for compact backlit EFIS/MCP pushbuttons along lower fascia row
    const makeMcpButton = (
      x: number,
      y: number,
      w: number,
      label: string,
      ledRef: (mat: THREE.MeshBasicMaterial) => void
    ): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, -0.60);
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.044, 0.022),
        new THREE.MeshStandardMaterial({ map: makeLabelTexture(label, '#1e293b', '#f8fafc', 128, 76, 26) })
      );
      const ledMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
      ledRef(ledMat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, 0.009, 0.026), ledMat);
      led.position.set(0, -0.016, 0.002);
      g.add(body, led);
      this.root.add(g);
      return g;
    };

    // Helper for knurled metallic rotary encoder knobs
    const makeMcpKnob = (
      x: number,
      y: number,
      label: string,
      ledRef?: (mat: THREE.MeshBasicMaterial) => void,
      pivotRef?: THREE.Group
    ): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, -0.60);
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(0.088, 0.058, 0.016),
        new THREE.MeshStandardMaterial({ map: makeLabelTexture(label, '#0f172a', '#7dd3fc', 128, 84, 24) })
      );
      const knobGroup = pivotRef ?? new THREE.Group();
      knobGroup.position.set(0, -0.004, 0.020);
      const knob = new THREE.Mesh(
        new THREE.CylinderGeometry(0.018, 0.020, 0.032, 16),
        new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.55, roughness: 0.35 })
      );
      knob.rotation.x = Math.PI / 2;
      const pointer = new THREE.Mesh(
        new THREE.BoxGeometry(0.004, 0.015, 0.006),
        new THREE.MeshBasicMaterial({ color: 0xf8fafc })
      );
      pointer.position.set(0, 0.008, 0.016);
      knobGroup.add(knob, pointer);
      g.add(plate, knobGroup);
      if (ledRef) {
        const ledMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
        ledRef(ledMat);
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.050, 0.008, 0.020), ledMat);
        led.position.set(0, -0.024, 0.004);
        g.add(led);
      }
      this.root.add(g);
      return g;
    };

    // --- LEFT EFIS ZONE (x = -0.67 .. -0.39) ---
    const fdBtn = makeMcpButton(-0.67, 0.456, 0.062, 'FD', (m) => (this.fdLedMat = m));
    this.addInteractive({
      id: 'efis_fd',
      mesh: fdBtn,
      title: 'EFIS · FD 飞行指引开关',
      hint: '左键点击：在 PFD 姿态球开关洋红色飞行指引十字',
      getStateText: (s) => (s.controls.fdEnabled ? '🟢 FD 指引开启' : '关闭 (OFF)'),
      onClick: (s) => {
        s.controls.fdEnabled = !s.controls.fdEnabled;
        this.onControlActuated();
      },
    });

    const fpvBtn = makeMcpButton(-0.60, 0.456, 0.062, 'FPV', (m) => (this.fpvLedMat = m));
    this.addInteractive({
      id: 'efis_fpv',
      mesh: fpvBtn,
      title: 'EFIS · FPV 航迹小鸟标 (快捷键 Y)',
      hint: '左键点击：开启 / 关闭风挡与 PFD 绿色飞行航迹矢量标',
      getStateText: (s) => (s.controls.fpvEnabled ? '🟢 FPV 航迹标开启' : '关闭 (OFF)'),
      onClick: (s) => {
        s.controls.fpvEnabled = !s.controls.fpvEnabled;
        this.onControlActuated();
      },
    });

    const ydBtn = makeMcpButton(-0.635, 0.402, 0.095, 'YD DAMP', (m) => (this.ydLedMat = m));
    this.addInteractive({
      id: 'efis_yd',
      mesh: ydBtn,
      title: 'EFIS · YD 偏航阻尼器',
      hint: '左键点击：开启 / 关闭偏航阻尼，消除空中蛇形摆头',
      getStateText: (s) => (s.controls.yawDamper ? '🟢 偏航阻尼已接通 (YD ON)' : '断开 (手动偏航)'),
      onClick: (s) => {
        s.controls.yawDamper = !s.controls.yawDamper;
        this.onControlActuated();
      },
    });

    const baroKnob = makeMcpKnob(-0.50, 0.425, 'BARO');
    this.addInteractive({
      id: 'efis_baro',
      mesh: baroKnob,
      title: 'EFIS · BARO 气压基准旋钮',
      hint: '滚轮/拖拽调 QNH (±1 hPa) | 左键一键归零 STD 1013',
      getStateText: (s) => (s.controls.baroHpa === 1013 ? '🔵 STD 1013 hPa' : `QNH ${s.controls.baroHpa} hPa`),
      onClick: (s) => {
        s.controls.baroHpa = 1013;
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        s.controls.baroHpa = THREE.MathUtils.clamp(s.controls.baroHpa + dir, 980, 1045);
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.baroHpa = THREE.MathUtils.clamp(Math.round(s.controls.baroHpa - dy * 0.15), 980, 1045);
      },
    });

    const ndRngKnob = makeMcpKnob(-0.405, 0.425, 'RNG', undefined, this.ndRangeKnobPivot);
    const rngSteps: Array<5 | 10 | 20 | 40> = [5, 10, 20, 40];
    this.addInteractive({
      id: 'efis_nd_range',
      mesh: ndRngKnob,
      title: 'EFIS · ND 雷达量程旋钮',
      hint: '左键/滚轮切换雷达显示范围：5 / 10 / 20 / 40 NM（五边建议 5 NM）',
      getStateText: (s) => `🔵 当前雷达量程：${s.controls.ndRangeNm} NM`,
      onClick: (s) => {
        const idx = rngSteps.indexOf(s.controls.ndRangeNm);
        s.controls.ndRangeNm = rngSteps[(idx + 1) % rngSteps.length];
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        const idx = THREE.MathUtils.clamp(rngSteps.indexOf(s.controls.ndRangeNm) + dir, 0, rngSteps.length - 1);
        s.controls.ndRangeNm = rngSteps[idx];
        this.onControlActuated();
      },
    });

    // --- CENTER-RIGHT MCP AUTOFLIGHT ZONE (below 7-Segment LED Strip, y = 0.405) ---
    const spdKnob = makeMcpKnob(-0.25, 0.405, 'SPD', (m) => (this.spdLedMat = m));
    this.addInteractive({
      id: 'mcp_spd',
      mesh: spdKnob,
      title: 'MCP · SPD 自动油门与速度旋钮',
      hint: '滚轮/上下拖：调目标空速 (±5 kt) | 左键：开关 A/THR 自动油门',
      getStateText: (s) => `${Math.round(s.controls.spdSelected)} kt (${s.controls.athrOn ? '🟢 A/THR ON' : '手动油门'})`,
      onClick: (s) => {
        if (!s.onGround && !s.pitotIced) {
          s.controls.athrOn = !s.controls.athrOn;
          this.onControlActuated();
        }
      },
      onWheel: (s, dir) => {
        s.controls.spdSelected = THREE.MathUtils.clamp(s.controls.spdSelected + dir * 5, 125, 260);
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.spdSelected = THREE.MathUtils.clamp(s.controls.spdSelected - dy * 0.4, 125, 260);
      },
    });

    const lnavBtn = makeMcpButton(-0.145, 0.405, 0.072, 'LNAV', (m) => (this.lnavLedMat = m));
    this.addInteractive({
      id: 'mcp_lnav',
      mesh: lnavBtn,
      title: 'MCP · LNAV 航路自动导航',
      hint: '左键点击：自动沿洋红航路点飞向目标机场五边',
      getStateText: (s) => (s.controls.lnavArmed ? '🟢 LNAV 自动航路跟踪中' : '关闭 (HDG/手动)'),
      onClick: (s) => {
        s.controls.lnavArmed = !s.controls.lnavArmed;
        if (s.controls.lnavArmed) {
          s.controls.hdgHold = false;
          s.controls.appArmed = false;
        }
        this.onControlActuated();
      },
    });

    const hdgKnob = makeMcpKnob(-0.04, 0.405, 'HDG', (m) => (this.hdgLedMat = m));
    this.addInteractive({
      id: 'mcp_hdg',
      mesh: hdgKnob,
      title: 'MCP · HDG 航向选择旋钮',
      hint: '滚轮/上下拖：调航向 (±5°) | 左键：开关航向保持',
      getStateText: (s) => `${String(Math.round(s.controls.hdgSelected)).padStart(3, '0')}° (${s.controls.hdgHold ? '🟢 保持中' : '关闭'})`,
      onClick: (s) => {
        s.controls.hdgHold = !s.controls.hdgHold;
        if (s.controls.hdgHold) {
          s.controls.lnavArmed = false;
          s.controls.appArmed = false;
        }
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        s.controls.hdgSelected = (s.controls.hdgSelected + dir * 5 + 360) % 360;
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.hdgSelected = (s.controls.hdgSelected - dy * 0.4 + 360) % 360;
      },
    });

    const altKnob = makeMcpKnob(0.085, 0.405, 'ALT', (m) => (this.altLedMat = m));
    this.addInteractive({
      id: 'mcp_alt',
      mesh: altKnob,
      title: 'MCP · ALT 目标高度旋钮',
      hint: '滚轮/上下拖：调高度 (±500 ft) | 左键：开关高度保持',
      getStateText: (s) => `${Math.round(s.controls.altSelected)} ft (${s.controls.altHold ? '🟢 保持中' : '关闭'})`,
      onClick: (s) => {
        s.controls.altHold = !s.controls.altHold;
        if (s.controls.altHold) s.controls.vsHold = false;
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        s.controls.altSelected = THREE.MathUtils.clamp(s.controls.altSelected + dir * 500, 500, 12000);
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.altSelected = THREE.MathUtils.clamp(s.controls.altSelected - dy * 15, 500, 12000);
      },
    });

    const vsKnob = makeMcpKnob(0.21, 0.405, 'V/S', (m) => (this.vsLedMat = m));
    this.addInteractive({
      id: 'mcp_vs',
      mesh: vsKnob,
      title: 'MCP · V/S 垂直速度控制旋钮',
      hint: '滚轮/上下拖：调爬升/下降率 (±100 fpm) | 左键：接通 V/S 模式',
      getStateText: (s) =>
        `${s.controls.vsSelectedFpm >= 0 ? '+' : ''}${Math.round(s.controls.vsSelectedFpm)} fpm (${s.controls.vsHold ? '🟢 V/S 保持中' : '待机'})`,
      onClick: (s) => {
        s.controls.vsHold = !s.controls.vsHold;
        if (s.controls.vsHold) {
          s.controls.altHold = false;
          if (Math.abs(s.controls.vsSelectedFpm) < 50) {
            s.controls.vsSelectedFpm = Math.round(s.vsFpm / 100) * 100;
          }
        }
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        s.controls.vsHold = true;
        s.controls.altHold = false;
        s.controls.vsSelectedFpm = THREE.MathUtils.clamp(s.controls.vsSelectedFpm + dir * 100, -2500, 2500);
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.vsHold = true;
        s.controls.altHold = false;
        s.controls.vsSelectedFpm = THREE.MathUtils.clamp(Math.round((s.controls.vsSelectedFpm - dy * 12) / 50) * 50, -2500, 2500);
      },
    });

    const appBtn = makeMcpButton(0.35, 0.405, 0.080, 'APP ILS', (m) => (this.appLedMat = m));
    this.addInteractive({
      id: 'mcp_app',
      mesh: appBtn,
      title: 'MCP · APP 盲降进近预位',
      hint: '左键点击：预位/截获 ILS 航向道与 3° 下滑道',
      getStateText: (s) =>
        s.locCaptured && s.gsCaptured
          ? '🟢 LOC + G/S 已双截获'
          : s.controls.appArmed
            ? '🔵 ILS 已预位等待截获'
            : '未预位',
      onClick: (s) => {
        s.controls.appArmed = !s.controls.appArmed;
        this.onControlActuated();
      },
    });

    const apBtn = makeMcpButton(0.465, 0.405, 0.082, 'AP CMD', (m) => (this.apLedMat = m));
    this.addInteractive({
      id: 'mcp_ap',
      mesh: apBtn,
      title: 'MCP · AP 自动驾驶总开关 (快捷键 O)',
      hint: '左键点击：接通 / 断开自动驾驶',
      getStateText: (s) => (s.controls.apMaster ? '🟢 已接通 (AP ON)' : '断开 (手动飞控)'),
      onClick: (s) => {
        if (!s.onGround && s.elecMainBusOk && !s.pitotIced) {
          s.controls.apMaster = !s.controls.apMaster;
          if (!s.controls.apMaster) s.apDisconnectAlarmTimer = 1.2;
          this.onControlActuated();
        }
      },
    });

    // --- CENTER PANEL: 5-Position AUTOBRAKE Rotary Selector below ISFD (x = +0.165, y = 0.055) ---
    const abGroup = new THREE.Group();
    abGroup.position.set(0.165, 0.055, -0.75);
    abGroup.rotation.x = -0.18;
    const abPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.155, 0.145, 0.02),
      new THREE.MeshStandardMaterial({
        map: makeLabelTexture('AUTO BRAKE\nRTO OFF 1 2 MAX', '#151c27', '#e2e8f0', 220, 180, 22),
      })
    );
    this.autobrakeLedMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const abLed = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.012, 0.024), this.autobrakeLedMat);
    abLed.position.set(0, 0.052, 0.005);

    this.autobrakeKnobPivot.position.set(0, -0.015, 0.022);
    const abKnob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.027, 0.032, 16),
      new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6, roughness: 0.35 })
    );
    abKnob.rotation.x = Math.PI / 2;
    const abPtr = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.022, 0.008), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
    abPtr.position.set(0, 0.010, 0.016);
    this.autobrakeKnobPivot.add(abKnob, abPtr);
    abGroup.add(abPlate, abLed, this.autobrakeKnobPivot);
    this.root.add(abGroup);

    const abOrder: Array<'RTO' | 'OFF' | 'LOW' | 'MED' | 'MAX'> = ['RTO', 'OFF', 'LOW', 'MED', 'MAX'];
    this.addInteractive({
      id: 'autobrake_knob',
      mesh: abGroup,
      title: 'AUTOBRAKE 五档自动刹车旋钮',
      hint: '左键/滚轮切换：RTO(中断起飞) / OFF / LOW / MED / MAX（落地收油门自动建压刹停）',
      getStateText: (s) => `🔵 当前档位：${s.controls.autobrakeMode}`,
      onClick: (s) => {
        const i = abOrder.indexOf(s.controls.autobrakeMode);
        s.controls.autobrakeMode = abOrder[(i + 1) % abOrder.length];
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        const i = THREE.MathUtils.clamp(abOrder.indexOf(s.controls.autobrakeMode) + dir, 0, abOrder.length - 1);
        s.controls.autobrakeMode = abOrder[i];
        this.onControlActuated();
      },
    });

    // --- FAR-RIGHT PANEL: Landing Gear Lever + 3 Green/Red Lights (x = +0.76, y = 0.18) ---
    const gearGroup = new THREE.Group();
    gearGroup.position.set(0.76, 0.18, -0.75);
    gearGroup.rotation.x = -0.18;

    const gearPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.28, 0.02),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('LDG GEAR\nUP / DN', '#1b2432', '#f8fafc', 160, 240, 24) })
    );
    gearGroup.add(gearPlate);

    this.gearLedMats = [];
    const ledPositions = [
      [0, 0.095],
      [-0.04, 0.065],
      [0.04, 0.065],
    ];
    for (const [lx, ly] of ledPositions) {
      const m = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      this.gearLedMats.push(m);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.018, 0.026), m);
      led.position.set(lx, ly, 0.005);
      gearGroup.add(led);
    }

    this.gearPivot.position.set(0, -0.03, 0.02);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.11, 8),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7 })
    );
    stem.rotation.x = Math.PI / 2;
    stem.position.z = 0.05;
    const wheelKnob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 0.022, 16),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
    );
    wheelKnob.rotation.z = Math.PI / 2;
    wheelKnob.position.z = 0.105;
    this.gearPivot.add(stem, wheelKnob);
    gearGroup.add(this.gearPivot);
    this.root.add(gearGroup);

    this.addInteractive({
      id: 'gear_lever',
      mesh: gearGroup,
      title: 'GEAR 起落架手柄 (快捷键 G)',
      hint: '左键点击：放下 / 收起起落架（限速 200 kt）',
      getStateText: (s) =>
        s.gearJammed
          ? '🔴 液压卡阻！请切顶板(2)开 STBY HYD'
          : s.gearPos > 0.95
            ? '🟢 三绿灯锁死 (DOWN)'
            : s.gearPos < 0.05
              ? '已收起 (UP)'
              : '🟠 收放过渡中...',
      onClick: (s) => {
        if (!s.onGround) {
          s.controls.gearLeverDown = !s.controls.gearLeverDown;
          this.onControlActuated();
        }
      },
    });
  }

  private buildYoke(): void {
    const yokeMat = new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      roughness: 0.55,
      metalness: 0.25,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x12161e,
      roughness: 0.85,
      metalness: 0.08,
    });
    const silverTrim = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.28,
      metalness: 0.82,
    });

    this.yokeGroup.position.set(-0.46, -0.05, -0.44);

    // Contoured steel control column + rubber dust boot
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.56, 16), yokeMat);
    col.position.set(0, -0.18, 0);
    col.castShadow = true;
    const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.058, 0.10, 16), gripMat);
    boot.position.set(0, -0.37, 0);
    this.yokeGroup.add(col, boot);

    // Ergonomic Curved Butterfly Yoke Horns (CatmullRomCurve3 -> smooth TubeGeometry!)
    this.yokeWheel.position.set(0, 0.09, 0.02);
    const yokeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.155, 0.145, 0.015),
      new THREE.Vector3(-0.175, 0.065, 0.005),
      new THREE.Vector3(-0.145, -0.012, 0.0),
      new THREE.Vector3(-0.06, -0.025, 0.0),
      new THREE.Vector3(0.0, -0.012, 0.005),
      new THREE.Vector3(0.06, -0.025, 0.0),
      new THREE.Vector3(0.145, -0.012, 0.0),
      new THREE.Vector3(0.175, 0.065, 0.005),
      new THREE.Vector3(0.155, 0.145, 0.015),
    ]);
    const tubeGeo = new THREE.TubeGeometry(yokeCurve, 36, 0.020, 12, false);
    const butterflyMesh = new THREE.Mesh(tubeGeo, gripMat);
    butterflyMesh.castShadow = true;

    // Rounded horn end caps & left thumb pitch-trim rocker switch
    for (const side of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.021, 12, 10), silverTrim);
      cap.position.set(side * 0.155, 0.145, 0.015);
      this.yokeWheel.add(cap);
    }
    const trimRocker = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.028, 0.016), silverTrim);
    trimRocker.position.set(-0.168, 0.11, 0.025);

    // Beveled Center Hub & Metallic RJ-200 Emblem Plate
    const hubBacking = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.056, 0.044, 20), yokeMat);
    hubBacking.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(
      new THREE.BoxGeometry(0.088, 0.054, 0.012),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('RJ-200', '#0b1018', '#7dd3fc', 160, 96, 30) })
    );
    hub.position.z = 0.024;
    this.yokeWheel.add(butterflyMesh, trimRocker, hubBacking, hub);
    this.yokeGroup.add(this.yokeWheel);
    this.root.add(this.yokeGroup);

    this.addInteractive({
      id: 'yoke_toggle',
      mesh: hub,
      title: '蝴蝶型中央驾驶盘 (快捷键 H)',
      hint: '左键点击：隐藏/显示驾驶盘以免遮挡下方仪表',
      getStateText: () => (this.yokeHidden ? '已隐藏' : '正常显示'),
      onClick: () => {
        this.toggleYokeVisibility();
        this.onControlActuated();
      },
    });
  }

  public toggleYokeVisibility(): void {
    this.yokeHidden = !this.yokeHidden;
    this.yokeGroup.visible = !this.yokeHidden;
  }

  private buildPedestal(
    darkMetal: THREE.Material,
    panelGray: THREE.Material,
    trimBlack: THREE.Material,
    brushedMetal: THREE.Material
  ): void {
    const pedGroup = new THREE.Group();
    pedGroup.position.set(0, -0.22, -0.34);

    // Base console block
    const pedBox = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.68), darkMetal);
    pedBox.receiveShadow = true;
    pedGroup.add(pedBox);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.02, 0.66), panelGray);
    topPlate.position.y = 0.185;
    topPlate.receiveShadow = true;
    pedGroup.add(topPlate);

    // Physical slotted throttle gate track + TOGA / IDLE / REV backlit markings
    const gateDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.24),
      new THREE.MeshBasicMaterial({
        map: makeLabelTexture('TOGA\n\nIDLE\nREV', '#0b1019', '#94a3b8', 160, 220, 24),
      })
    );
    gateDecal.rotation.x = -Math.PI / 2;
    gateDecal.position.set(0, 0.197, -0.06);
    pedGroup.add(gateDecal);

    for (const sx of [-0.048, 0.048, -0.165, 0.165]) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.008, 0.22), trimBlack);
      slot.position.set(sx, 0.198, -0.05);
      pedGroup.add(slot);
    }

    // 8. Dual Throttle Levers (L & R, brushed shafts + rubberized handles)
    const makeThrottle = (xOffset: number, label: string, pivot: THREE.Group) => {
      pivot.position.set(xOffset, 0.19, -0.06);
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.19, 0.024), brushedMetal);
      shaft.position.y = 0.095;
      shaft.castShadow = true;
      const grip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.075, 12),
        new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.5 })
      );
      grip.rotation.z = Math.PI / 2;
      grip.position.set(0, 0.19, 0);
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.03, 0.036),
        new THREE.MeshStandardMaterial({ map: makeLabelTexture(label, '#0f172a', '#fde68a', 96, 64, 28) })
      );
      cap.position.set(0, 0.21, 0);
      pivot.add(shaft, grip, cap);
      pedGroup.add(pivot);
    };

    makeThrottle(-0.048, 'THR 1', this.throttleLPivot);
    makeThrottle(0.048, 'THR 2', this.throttleRPivot);

    const adjustThr = (s: AircraftState, which: 'L' | 'R' | 'BOTH', delta: number) => {
      const minT = s.onGround ? -0.35 : 0;
      if (which === 'L' || which === 'BOTH') {
        s.controls.throttleL = THREE.MathUtils.clamp(s.controls.throttleL + delta, minT, 1);
      }
      if (which === 'R' || which === 'BOTH') {
        s.controls.throttleR = THREE.MathUtils.clamp(s.controls.throttleR + delta, minT, 1);
      }
      s.controls.athrOn = false;
    };

    this.addInteractive({
      id: 'throttle_l',
      mesh: this.throttleLPivot,
      title: '8. 左发油门/反推杆 (R/F 同步调)',
      hint: '上下拖动/滚轮：调节油门（落地慢车后拉进 REV 反推）',
      getStateText: (s) =>
        s.controls.throttleL < -0.02
          ? `🟠 反推 REV ${Math.round((Math.abs(s.controls.throttleL) / 0.35) * 100)}%`
          : `${Math.round(s.controls.throttleL * 100)}% (N1 ${Math.round(s.engines[0].n1)}%)`,
      onDragY: (s, dy) => adjustThr(s, 'BOTH', -dy * 0.006),
      onWheel: (s, dir) => {
        adjustThr(s, 'BOTH', dir * 0.08);
        this.onControlActuated();
      },
    });

    this.addInteractive({
      id: 'throttle_r',
      mesh: this.throttleRPivot,
      title: '8. 右发油门/反推杆 (支持单发独立拖)',
      hint: '上下拖动：独立调右发油门 | 滚轮：同步调双发',
      getStateText: (s) =>
        s.controls.throttleR < -0.02
          ? `🟠 反推 REV ${Math.round((Math.abs(s.controls.throttleR) / 0.35) * 100)}%`
          : `${Math.round(s.controls.throttleR * 100)}% (N1 ${Math.round(s.engines[1].n1)}%)`,
      onDragY: (s, dy) => adjustThr(s, 'R', -dy * 0.006),
      onWheel: (s, dir) => {
        adjustThr(s, 'BOTH', dir * 0.08);
        this.onControlActuated();
      },
    });

    // 9. Flaps 3-Detent Lever (0 / 15 / 30) on right of throttles
    this.flapPivot.position.set(0.165, 0.19, -0.04);
    const flapShaft = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.14, 0.018), trimBlack);
    flapShaft.position.y = 0.07;
    const flapKnob = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.024, 0.042),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('FLAP', '#f8fafc', '#0f172a', 96, 64, 28) })
    );
    flapKnob.position.y = 0.145;
    this.flapPivot.add(flapShaft, flapKnob);
    pedGroup.add(this.flapPivot);

    this.addInteractive({
      id: 'flaps_lever',
      mesh: this.flapPivot,
      title: '9. FLAPS 三档襟翼手柄 (快捷键 [ / ])',
      hint: '左键循环 / 滚轮切换：0° (巡航) ↔ 15° (起飞) ↔ 30° (着陆)',
      getStateText: (s) => `${[0, 15, 30][s.controls.flapDetent]}° 档 (实际 ${Math.round(s.flapDeg)}°)`,
      onClick: (s) => {
        s.controls.flapDetent = ((s.controls.flapDetent + 1) % 3) as 0 | 1 | 2;
        this.onControlActuated();
      },
      onWheel: (s, dir) => {
        const next = THREE.MathUtils.clamp(s.controls.flapDetent + (dir > 0 ? -1 : 1), 0, 2);
        s.controls.flapDetent = next as 0 | 1 | 2;
        this.onControlActuated();
      },
    });

    // 10. Speedbrake Lever on left of throttles
    this.speedbrakePivot.position.set(-0.165, 0.19, -0.04);
    const sbShaft = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.14, 0.018), trimBlack);
    sbShaft.position.y = 0.07;
    const sbKnob = new THREE.Mesh(
      new THREE.BoxGeometry(0.052, 0.026, 0.036),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('SPDBK', '#334155', '#fde68a', 96, 64, 24) })
    );
    sbKnob.position.y = 0.145;
    this.speedbrakePivot.add(sbShaft, sbKnob);
    pedGroup.add(this.speedbrakePivot);

    this.addInteractive({
      id: 'speedbrake_lever',
      mesh: this.speedbrakePivot,
      title: '10. SPEEDBRAKE 减速板手柄',
      hint: '左键循环：RET (收起) → ARMED (接地预位) → FULL (空中全开)',
      getStateText: (s) => `当前模式: ${s.controls.speedbrakeMode}`,
      onClick: (s) => {
        const order: Array<'RET' | 'ARMED' | 'FULL'> = ['RET', 'ARMED', 'FULL'];
        const next = order[(order.indexOf(s.controls.speedbrakeMode) + 1) % 3];
        s.controls.speedbrakeMode = next;
        this.onControlActuated();
      },
    });

    // 11. Pitch Trim Striped Wheel on left flank of pedestal
    const trimTex = makeLabelTexture('TRIM\n===', '#0f172a', '#ffffff', 128, 128, 28);
    this.trimWheelMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.036, 18),
      new THREE.MeshStandardMaterial({ map: trimTex })
    );
    this.trimWheelMesh.rotation.z = Math.PI / 2;
    this.trimWheelMesh.position.set(-0.29, 0.15, -0.05);
    pedGroup.add(this.trimWheelMesh);

    this.addInteractive({
      id: 'pitch_trim',
      mesh: this.trimWheelMesh,
      title: '11. PITCH TRIM 俯仰配平轮 (快捷键 Z / X)',
      hint: '滚轮 / 上下拖动：微调俯仰配平卸除拉杆力',
      getStateText: (s) => `${s.controls.pitchTrimDeg >= 0 ? '+' : ''}${s.controls.pitchTrimDeg.toFixed(1)}°`,
      onWheel: (s, dir) => {
        s.controls.pitchTrimDeg = THREE.MathUtils.clamp(s.controls.pitchTrimDeg + dir * 0.5, -8, 12);
        this.onControlActuated();
      },
      onDragY: (s, dy) => {
        s.controls.pitchTrimDeg = THREE.MathUtils.clamp(s.controls.pitchTrimDeg + dy * 0.04, -8, 12);
      },
    });

    // 12. ENG 1 & ENG 2 MASTER Guarded Switches (Front-rear of pedestal)
    const buildEngSwitch = (x: number, label: string, pivot: THREE.Group, engIdx: 0 | 1) => {
      const holder = new THREE.Group();
      holder.position.set(x, 0.20, 0.14);
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.014, 0.12),
        new THREE.MeshStandardMaterial({ map: makeLabelTexture(label, '#111827', '#86efac', 128, 128, 24) })
      );
      holder.add(plate);

      pivot.position.set(0, 0.01, 0);
      const sw = new THREE.Mesh(
        new THREE.BoxGeometry(0.028, 0.07, 0.022),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.5 })
      );
      sw.position.y = 0.035;
      pivot.add(sw);
      holder.add(pivot);
      pedGroup.add(holder);

      this.addInteractive({
        id: `eng${engIdx + 1}_master`,
        mesh: holder,
        title: `12. ENG ${engIdx + 1} MASTER 发动机主电门`,
        hint: '左键点击：RUN (自动点火起转) / OFF (关车)',
        getStateText: (s) => {
          const on = engIdx === 0 ? s.controls.eng1Master : s.controls.eng2Master;
          const eng = s.engines[engIdx];
          return on ? (eng.running ? '🟢 RUN (运行中)' : '🔵 START (起转点火中...)') : 'OFF (已关车)';
        },
        onClick: (s) => {
          if (engIdx === 0) s.controls.eng1Master = !s.controls.eng1Master;
          else s.controls.eng2Master = !s.controls.eng2Master;
          this.onControlActuated();
        },
      });
    };

    buildEngSwitch(-0.08, 'ENG 1\nRUN/OFF', this.eng1SwitchPivot, 0);
    buildEngSwitch(0.08, 'ENG 2\nRUN/OFF', this.eng2SwitchPivot, 1);

    // 13. Parking Brake Lever
    this.parkBrakeMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.05, 0.07),
      new THREE.MeshStandardMaterial({ map: makeLabelTexture('PARK BRK', '#7f1d1d', '#fef08a', 160, 72, 26) })
    );
    this.parkBrakeMesh.position.set(-0.15, 0.22, 0.26);
    pedGroup.add(this.parkBrakeMesh);

    this.addInteractive({
      id: 'parking_brake',
      mesh: this.parkBrakeMesh,
      title: '13. PARKING BRAKE 驻车刹车',
      hint: '左键点击：松开滑跑 / 锁死驻车',
      getStateText: (s) => (s.controls.parkingBrake ? '🔴 已锁死 (SET)' : '🟢 已松开 (OFF)'),
      onClick: (s) => {
        s.controls.parkingBrake = !s.controls.parkingBrake;
        this.onControlActuated();
      },
    });

    this.root.add(pedGroup);
  }

  private buildOverhead(darkMetal: THREE.Material): void {
    const ohGroup = new THREE.Group();
    ohGroup.position.set(0, 1.16, -0.30);
    // Tilt underside (-Y) backward (+Z) toward pilot's eyes in View 2!
    ohGroup.rotation.x = -0.58;

    const ohPanel = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.05, 0.62), darkMetal);
    ohGroup.add(ohPanel);

    const makeChunkyToggle = (
      x: number,
      z: number,
      label: string,
      ledSetter: (m: THREE.MeshBasicMaterial) => void
    ): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, -0.032, z);
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.028, 0.14),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
      );
      // Explicit bottom-facing label plane facing pilot eyes
      const lbl = new THREE.Mesh(
        new THREE.PlaneGeometry(0.23, 0.105),
        new THREE.MeshBasicMaterial({ map: makeLabelTexture(label, '#182232', '#f8fafc', 256, 116, 26) })
      );
      lbl.rotation.x = Math.PI / 2;
      lbl.position.set(0, -0.0155, -0.012);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
      ledSetter(ledMat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.034, 0.024), ledMat);
      led.position.set(0, -0.008, 0.052);
      g.add(box, lbl, led);
      ohGroup.add(g);
      return g;
    };

    // 14. MAIN PWR / APU (3-state: OFF / ON / APU)
    const pwrBtn = makeChunkyToggle(-0.34, 0.12, 'MAIN PWR\nOFF/ON/APU', (m) => (this.ohPwrLed = m));
    this.ohPwrLever.position.set(0, -0.02, -0.02);
    const pwrStick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.06, 8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.4 })
    );
    pwrStick.position.y = -0.03;
    this.ohPwrLever.add(pwrStick);
    pwrBtn.add(this.ohPwrLever);

    this.addInteractive({
      id: 'oh_main_pwr',
      mesh: pwrBtn,
      title: '14. MAIN PWR / APU 总电源与备用电门',
      hint: '左键点击循环：OFF → ON (常规供电) → APU (发电故障备用供电)',
      getStateText: (s) => `当前档位: ${s.controls.mainPwrMode}`,
      onClick: (s) => {
        const order: Array<'OFF' | 'ON' | 'APU'> = ['OFF', 'ON', 'APU'];
        s.controls.mainPwrMode = order[(order.indexOf(s.controls.mainPwrMode) + 1) % 3];
        this.onControlActuated();
      },
    });

    // 15. EXT LIGHTS
    const ltsBtn = makeChunkyToggle(0.0, 0.12, 'EXT LIGHTS\nLAND/STRB', (m) => (this.ohLightsLed = m));
    this.addInteractive({
      id: 'oh_ext_lights',
      mesh: ltsBtn,
      title: '15. EXT LIGHTS 起降外部灯总开关',
      hint: '左键点击：开启/关闭着陆灯与频闪灯（起降必开）',
      getStateText: (s) => (s.controls.extLights ? '🟢 已开启 (ON)' : '关闭 (OFF)'),
      onClick: (s) => {
        s.controls.extLights = !s.controls.extLights;
        this.onControlActuated();
      },
    });

    // 16. ANTI-ICE
    const iceBtn = makeChunkyToggle(0.34, 0.12, 'ANTI-ICE\nPITOT+WING', (m) => (this.ohAntiIceLed = m));
    this.addInteractive({
      id: 'oh_anti_ice',
      mesh: iceBtn,
      title: '16. ANTI-ICE 全机防冰电门',
      hint: '左键点击：加热空速管与机翼前缘（略降 4% 最大推力）',
      getStateText: (s) => (s.controls.antiIce ? '🔵 全机防冰开启 (ON)' : '关闭 (OFF)'),
      onClick: (s) => {
        s.controls.antiIce = !s.controls.antiIce;
        this.onControlActuated();
      },
    });

    // 17. FUEL X-FEED
    const xfeedBtn = makeChunkyToggle(-0.34, -0.06, 'FUEL X-FEED\nBALANCE', (m) => (this.ohXfeedLed = m));
    this.addInteractive({
      id: 'oh_fuel_xfeed',
      mesh: xfeedBtn,
      title: '17. FUEL X-FEED 燃油交输阀',
      hint: '左键点击：连通左右机翼油箱平衡漏油或单发偏重',
      getStateText: (s) => (s.controls.fuelXfeed ? '🟢 交输连通 (OPEN)' : '关闭 (CLOSED)'),
      onClick: (s) => {
        s.controls.fuelXfeed = !s.controls.fuelXfeed;
        this.onControlActuated();
      },
    });

    // 18. STBY HYD
    const hydBtn = makeChunkyToggle(0.0, -0.06, 'STBY HYD\nEMER GEAR', (m) => (this.ohHydLed = m));
    this.addInteractive({
      id: 'oh_stby_hyd',
      mesh: hydBtn,
      title: '18. STBY HYD 备用电动液压与应急放轮',
      hint: '左键点击：主液压低压或放轮卡红灯时强制建压解锁',
      getStateText: (s) => (s.controls.stbyHyd ? '🟢 备用液压运行中 (ON)' : '待机 (AUTO)'),
      onClick: (s) => {
        s.controls.stbyHyd = !s.controls.stbyHyd;
        this.onControlActuated();
      },
    });

    // 19. FIRE 1 & FIRE 2 Big Red T-Handles!
    const makeFireHandle = (
      x: number,
      label: string,
      group: THREE.Group,
      matSetter: (m: THREE.MeshBasicMaterial) => void,
      engIdx: 0 | 1
    ) => {
      const mount = new THREE.Group();
      mount.position.set(x, -0.036, -0.22);
      const back = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.024, 0.11),
        new THREE.MeshStandardMaterial({ color: 0x111827 })
      );
      mount.add(back);

      const fMat = new THREE.MeshBasicMaterial({ color: 0x7f1d1d });
      matSetter(fMat);
      const tBar = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.052, 0.065), fMat);
      const lbl = new THREE.Mesh(
        new THREE.PlaneGeometry(0.19, 0.045),
        new THREE.MeshBasicMaterial({ map: makeLabelTexture(label, '#991b1b', '#ffffff', 220, 64, 28) })
      );
      lbl.rotation.x = Math.PI / 2;
      lbl.position.y = -0.028;
      group.add(tBar, lbl);
      group.position.set(0, -0.026, 0);
      mount.add(group);
      ohGroup.add(mount);

      this.addInteractive({
        id: `oh_fire_${engIdx + 1}`,
        mesh: mount,
        title: `19. FIRE ${engIdx + 1} 发动机一体式灭火拉柄`,
        hint: '左键拔出：一次性切断该发油路/电路并喷射灭火剂！',
        getStateText: (s) => {
          const pulled = engIdx === 0 ? s.controls.fireHandle1Pulled : s.controls.fireHandle2Pulled;
          if (pulled) return '⚪ 已拔出并灭火 (DISCHARGED)';
          return s.engines[engIdx].onFire ? '🔴 火警报警！立刻点击拔出灭火！' : '正常待机 (未拔出)';
        },
        onClick: (s) => {
          if (engIdx === 0) s.controls.fireHandle1Pulled = true;
          else s.controls.fireHandle2Pulled = true;
          this.onControlActuated();
        },
      });
    };

    makeFireHandle(-0.20, 'FIRE 1 PULL', this.fireHandle1, (m) => (this.fire1Mat = m), 0);
    makeFireHandle(0.20, 'FIRE 2 PULL', this.fireHandle2, (m) => (this.fire2Mat = m), 1);

    this.root.add(ohGroup);
  }

  public get isExteriorView(): boolean {
    return this.activePresetIdx === 4;
  }

  public setCameraPreset(idx: number): void {
    this.activePresetIdx = THREE.MathUtils.clamp(idx, 0, 4);
    this.freelookYaw = 0;
    this.freelookPitch = 0;
    if (this.activePresetIdx === 4) {
      this.chaseInitialized = false;
      this.flybyInitialized = false;
    }
  }

  public setExteriorCamMode(mode: ExteriorCamMode, toggleWingSideIfSame = false): void {
    if (toggleWingSideIfSame && mode === 'WING' && this.exteriorCamMode === 'WING') {
      this.wingViewSide = this.wingViewSide === -1 ? 1 : -1;
    }
    this.exteriorCamMode = mode;
    this.chaseInitialized = false;
    this.flybyInitialized = false;
    if (mode === 'WING') {
      this.exteriorOrbitYaw = 0;
      this.exteriorOrbitPitch = 0;
    } else if (mode === 'CHASE') {
      this.exteriorOrbitPitch = THREE.MathUtils.clamp(this.exteriorOrbitPitch, -0.15, 1.15);
    }
  }

  public cycleExteriorCamMode(): ExteriorCamMode {
    const order: ExteriorCamMode[] = ['CHASE', 'WING', 'FLYBY'];
    const next = order[(order.indexOf(this.exteriorCamMode) + 1) % order.length];
    this.setExteriorCamMode(next, false);
    return next;
  }

  public addFreelook(dx: number, dy: number): void {
    if (this.isExteriorView) {
      if (this.exteriorCamMode === 'WING') {
        this.exteriorOrbitYaw = THREE.MathUtils.clamp(this.exteriorOrbitYaw - dx * 0.0045, -0.65, 0.65);
        this.exteriorOrbitPitch = THREE.MathUtils.clamp(this.exteriorOrbitPitch - dy * 0.0038, -0.45, 0.45);
      } else {
        this.exteriorOrbitYaw -= dx * 0.0065;
        this.exteriorOrbitPitch = THREE.MathUtils.clamp(this.exteriorOrbitPitch + dy * 0.005, -0.15, 1.15);
      }
      return;
    }
    this.freelookYaw = THREE.MathUtils.clamp(this.freelookYaw - dx * 0.0045, -2.18, 2.18);
    this.freelookPitch = THREE.MathUtils.clamp(this.freelookPitch - dy * 0.0038, -0.75, 0.88);
  }

  public zoomExterior(deltaSign: number): void {
    if (!this.isExteriorView) return;
    if (this.exteriorCamMode === 'CHASE') {
      this.exteriorDistance = THREE.MathUtils.clamp(this.exteriorDistance - deltaSign * 3.0, 15, 70);
    } else if (this.exteriorCamMode === 'WING') {
      this.wingFov = THREE.MathUtils.clamp(this.wingFov - deltaSign * 3.5, 36, 74);
    } else if (this.exteriorCamMode === 'FLYBY') {
      this.flybyZoomBias = THREE.MathUtils.clamp(this.flybyZoomBias - deltaSign * 3.5, -18, 20);
    }
  }

  public resetFreelook(): void {
    this.freelookYaw = 0;
    this.freelookPitch = 0;
    this.exteriorOrbitYaw = 0;
    this.exteriorOrbitPitch = this.exteriorCamMode === 'WING' ? 0 : 0.24;
    this.exteriorDistance = 28;
    this.wingFov = 58;
    this.flybyZoomBias = 0;
  }

  public setHoveredControl(id: string | null): void {
    if (id === this.hoveredId) return;
    // Restore previous emissive
    for (const item of this.prevHoveredMeshes) {
      item.mat.emissive.setHex(item.origEmissive);
    }
    this.prevHoveredMeshes = [];
    this.hoveredId = id;
    if (!id) return;

    const ctrl = this.interactives.find((c) => c.id === id);
    if (!ctrl) return;
    ctrl.mesh.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        this.prevHoveredMeshes.push({ mat: obj.material, origEmissive: obj.material.emissive.getHex() });
        obj.material.emissive.setHex(0x1e4a6e);
      }
    });
  }

  public update(s: AircraftState, mission: MissionConfig, camera: THREE.PerspectiveCamera, dt: number): void {
    // Update Procedural Windshield Rain Shader & Synchronized 3D Wiper Blades
    this.windshieldRain.update(s, dt);
    this.wiperPivotL.rotation.z = -this.windshieldRain.wiperAngleL;
    this.wiperPivotR.rotation.z = this.windshieldRain.wiperAngleR;
    if (this.wiperLedMat) {
      this.wiperLedMat.color.setHex(this.windshieldRain.wipersOn && s.elecMainBusOk ? 0x38bdf8 : 0x1e293b);
    }

    // 1. Sync Cockpit Root Transform to Aircraft World Position & Attitude
    this.root.visible = !this.isExteriorView;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(s.pitchRad, -s.headingRad, -s.bankRad);

    // 2. Exterior 3D Multi-Camera Modes (CHASE / WING / FLYBY) vs Interior Cockpit Camera (Views 1..4)
    if (this.isExteriorView) {
      if (this.exteriorCamMode === 'WING') {
        // Passenger Cabin Wing View (Seat 14A / 14F) — fixed in aircraft frame looking out across wing & engine!
        const targetFov = this.wingFov;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
          camera.updateProjectionMatrix();
        }
        const side = this.wingViewSide;
        this.root.updateMatrixWorld();

        const localCam = new THREE.Vector3(side * 1.54, 1.32, -3.1);
        const baseLookDir = new THREE.Vector3(side * 9.8, 0.45, 5.6).normalize();
        const localUp = new THREE.Vector3(0, 1, 0);
        const localRight = new THREE.Vector3().crossVectors(baseLookDir, localUp).normalize();
        const qYaw = new THREE.Quaternion().setFromAxisAngle(localUp, this.exteriorOrbitYaw);
        const qPitch = new THREE.Quaternion().setFromAxisAngle(localRight, this.exteriorOrbitPitch);
        baseLookDir.applyQuaternion(qPitch).applyQuaternion(qYaw);
        const localLook = localCam.clone().add(baseLookDir.multiplyScalar(12));

        const worldCam = localCam.applyMatrix4(this.root.matrixWorld);
        const worldLook = localLook.applyMatrix4(this.root.matrixWorld);
        camera.position.copy(worldCam);
        camera.up.set(0, 1, 0).applyQuaternion(this.root.quaternion);
        camera.lookAt(worldLook);
        return;
      }

      if (this.exteriorCamMode === 'FLYBY') {
        // Tower / Carrier LSO / Dynamic Cruise Telephoto Flyby Cam
        const dep = mission.departure;
        const arr = mission.arrival;
        const distDep = Math.hypot(s.x - dep.x, s.z - dep.z);
        const distArr = Math.hypot(s.x - arr.x, s.z - arr.z);

        const computeRunwayPerch = (rwy: MissionConfig['arrival'], isDep: boolean): THREE.Vector3 => {
          const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
          const fwdX = Math.sin(hRad);
          const fwdZ = -Math.cos(hRad);
          const rightX = Math.cos(hRad);
          const rightZ = Math.sin(hRad);
          if (rwy.style === 'CARRIER') {
            // Perched right on the Carrier Island Bridge / LSO Spot!
            const along = isDep ? 175 : 155;
            const cross = 34;
            return new THREE.Vector3(
              rwy.x + fwdX * along + rightX * cross,
              rwy.elevationM + 20,
              rwy.z + fwdZ * along + rightZ * cross
            );
          }
          const along = isDep ? Math.min(380, rwy.lengthM * 0.35) : Math.min(280, rwy.lengthM * 0.25);
          const cross = -78;
          return new THREE.Vector3(
            rwy.x + fwdX * along + rightX * cross,
            rwy.elevationM + 26,
            rwy.z + fwdZ * along + rightZ * cross
          );
        };

        if (distArr < 5600 && (s.hasTakenOff || distArr < distDep)) {
          this.flybyCamPos.copy(computeRunwayPerch(arr, false));
          this.flybyInitialized = true;
        } else if (distDep < 2400 && !s.hasTakenOff) {
          this.flybyCamPos.copy(computeRunwayPerch(dep, true));
          this.flybyInitialized = true;
        } else if (distDep < 2200 && distDep < distArr) {
          this.flybyCamPos.copy(computeRunwayPerch(dep, true));
          this.flybyInitialized = true;
        } else {
          // Cruise dynamic flyby camera: leaps ahead of aircraft each time it passes!
          const fwdX = Math.sin(s.headingRad);
          const fwdZ = -Math.cos(s.headingRad);
          const rightX = Math.cos(s.headingRad);
          const rightZ = Math.sin(s.headingRad);
          const relX = this.flybyCamPos.x - s.x;
          const relZ = this.flybyCamPos.z - s.z;
          const aheadDot = relX * fwdX + relZ * fwdZ;
          const camDist = Math.hypot(relX, this.flybyCamPos.y - s.y, relZ);

          if (!this.flybyInitialized || aheadDot < -210 || camDist > 620) {
            this.flybySideSign = this.flybySideSign === 1 ? -1 : 1;
            const leadM = Math.max(190, Math.min(320, s.groundSpeedKts * 1.9));
            this.flybyCamPos.set(
              s.x + fwdX * leadM + rightX * (44 * this.flybySideSign),
              Math.max(12, s.y + 12),
              s.z + fwdZ * leadM + rightZ * (44 * this.flybySideSign)
            );
            this.flybyInitialized = true;
          }
        }

        const camToPlaneDist = this.flybyCamPos.distanceTo(new THREE.Vector3(s.x, s.y, s.z));
        // Adaptive telephoto zoom: tightens gracefully when plane is distant, opens as it roars past
        const autoFov = THREE.MathUtils.clamp(54 - (camToPlaneDist - 85) * 0.045, 24, 56);
        const targetFov = THREE.MathUtils.clamp(autoFov + this.flybyZoomBias, 18, 68);
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
          camera.updateProjectionMatrix();
        }

        camera.position.copy(this.flybyCamPos);
        camera.up.set(0, 1, 0);
        camera.lookAt(s.x, s.y + 0.8, s.z);
        return;
      }

      // Default Exterior Mode: 'CHASE' (360° Orbit Chase Cam)
      const targetFov = 58;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
        camera.updateProjectionMatrix();
      }

      // Compute world position orbiting behind aircraft heading (+Z in aircraft yaw frame)
      const camYaw = -s.headingRad + this.exteriorOrbitYaw;
      const horizDist = Math.cos(this.exteriorOrbitPitch) * this.exteriorDistance;
      const vertOffset = Math.sin(this.exteriorOrbitPitch) * this.exteriorDistance + 2.2;
      const desiredPos = new THREE.Vector3(
        s.x + Math.sin(camYaw) * horizDist,
        Math.max(1.8, s.y + vertOffset),
        s.z + Math.cos(camYaw) * horizDist
      );

      if (!this.chaseInitialized) {
        this.smoothChasePos.copy(desiredPos);
        this.chaseInitialized = true;
      } else {
        this.smoothChasePos.lerp(desiredPos, Math.min(1, dt * 10));
      }

      camera.position.copy(this.smoothChasePos);
      camera.up.set(0, 1, 0);
      camera.lookAt(s.x, s.y + 1.0, s.z);
      return;
    }

    // Interior Camera Smooth Interpolation + Subtle Shake
    const preset = CAMERA_PRESETS[this.activePresetIdx];
    const lerpK = Math.min(1, dt * 11);
    this.curCamPos.lerp(preset.pos, lerpK);
    this.curCamLook.lerp(preset.lookAt, lerpK);
    this.curFov += (preset.fov - this.curFov) * lerpK;

    if (Math.abs(camera.fov - this.curFov) > 0.05) {
      camera.fov = this.curFov;
      camera.updateProjectionMatrix();
    }

    // Physical tactile camera vibration: ZERO aerodynamic/hail shaking when parked stationary on ground!
    let shake = 0;
    if (!s.onGround) {
      const airScale = THREE.MathUtils.clamp(s.iasKts / 110, 0, 1);
      if (s.stallWarning || s.stalling) shake += 0.0095;
      if (s.inStormTurbulence > 0.1) shake += s.inStormTurbulence * 0.0075 * airScale;
      if (s.hailIntensity > 0.1) shake += 0.0014 * airScale;
    } else if (s.groundSpeedKts > 15) {
      shake += Math.min(0.0045, ((s.groundSpeedKts - 15) / 120) * 0.0045);
      if (s.controls.throttleL < -0.05 || s.arrestingWireCaught > 0) shake += 0.0045;
    }
    const sx = shake > 0 ? Math.sin(s.flightTimeSec * 47) * shake : 0;
    const sy = shake > 0 ? Math.cos(s.flightTimeSec * 53) * shake : 0;

    // Apply camera local offset transformed into world space
    const worldCamPos = this.curCamPos.clone().add(new THREE.Vector3(sx, sy, 0));
    const localDir = this.curCamLook.clone().sub(this.curCamPos).normalize();
    // Apply freelook yaw/pitch in cockpit local frame
    const flQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.freelookPitch, this.freelookYaw, 0, 'YXZ'));
    localDir.applyQuaternion(flQuat);
    const worldLookPos = this.curCamPos.clone().add(localDir);

    this.root.updateMatrixWorld();
    worldCamPos.applyMatrix4(this.root.matrixWorld);
    worldLookPos.applyMatrix4(this.root.matrixWorld);

    camera.position.copy(worldCamPos);
    camera.up.set(0, 1, 0).applyQuaternion(this.root.quaternion);
    camera.lookAt(worldLookPos);

    // 3. Animate All 3D Controls & Glowing Annunciators
    const ctrl = s.controls;

    // Yoke deflection
    this.yokeGroup.position.z = -0.44 + s.elevatorDeflection * 0.10;
    this.yokeWheel.rotation.z = -s.aileronDeflection * 1.15;

    // Dual Throttles (-0.35 REV -> back tilt +0.45 rad; 1.0 TOGA -> forward tilt -0.75 rad)
    this.throttleLPivot.rotation.x = 0.25 - ctrl.throttleL * 0.95;
    this.throttleRPivot.rotation.x = 0.25 - ctrl.throttleR * 0.95;

    // Flaps, Speedbrake, Trim wheel, Gear lever, Parking brake, ENG masters
    this.flapPivot.rotation.x = -0.35 + ctrl.flapDetent * 0.42;
    this.speedbrakePivot.rotation.x =
      ctrl.speedbrakeMode === 'RET' ? -0.4 : ctrl.speedbrakeMode === 'ARMED' ? 0.05 : 0.55;
    this.trimWheelMesh.rotation.x = ctrl.pitchTrimDeg * 0.7;
    this.gearPivot.rotation.x = ctrl.gearLeverDown ? 0.45 : -0.45;
    this.parkBrakeMesh.position.y = ctrl.parkingBrake ? 0.24 : 0.20;
    this.eng1SwitchPivot.rotation.x = ctrl.eng1Master ? -0.45 : 0.45;
    this.eng2SwitchPivot.rotation.x = ctrl.eng2Master ? -0.45 : 0.45;

    // Gear 3-Green / Red-Transit LEDs
    const gearColor = s.gearJammed
      ? 0xef4444
      : s.gearPos > 0.96
        ? 0x22c55e
        : s.gearPos < 0.04
          ? 0x1e293b
          : 0xf59e0b;
    for (const m of this.gearLedMats) m.color.setHex(gearColor);

    // Master Warning / Caution flashing
    const blink = Math.floor(s.flightTimeSec * 4) % 2 === 0;
    this.masterWarnMat.color.setHex(ctrl.masterWarnLit && blink ? 0xff1e27 : 0x451212);
    this.masterCautMat.color.setHex(ctrl.masterCautionLit && blink ? 0xf59e0b : 0x45320e);

    // EFIS, MCP & Autobrake LEDs + Rotary Pointer Positions
    const pwr = s.elecMainBusOk;
    this.apLedMat.color.setHex(pwr && ctrl.apMaster ? 0x22c55e : 0x1e293b);
    this.fdLedMat.color.setHex(pwr && ctrl.fdEnabled ? 0x22c55e : 0x1e293b);
    this.fpvLedMat.color.setHex(pwr && ctrl.fpvEnabled ? 0x34d399 : 0x1e293b);
    this.ydLedMat.color.setHex(pwr && ctrl.yawDamper ? 0x22c55e : 0x1e293b);
    this.lnavLedMat.color.setHex(pwr && ctrl.lnavArmed ? 0x22c55e : 0x1e293b);
    this.hdgLedMat.color.setHex(pwr && ctrl.hdgHold ? 0x22c55e : 0x1e293b);
    this.altLedMat.color.setHex(pwr && ctrl.altHold ? 0x22c55e : 0x1e293b);
    this.vsLedMat.color.setHex(pwr && ctrl.vsHold ? 0x34d399 : 0x1e293b);
    this.spdLedMat.color.setHex(pwr && ctrl.athrOn ? 0x22c55e : 0x1e293b);
    this.appLedMat.color.setHex(
      pwr && (s.locCaptured || s.gsCaptured) ? 0x22c55e : pwr && ctrl.appArmed ? 0x38bdf8 : 0x1e293b
    );

    const abAngles: Record<typeof ctrl.autobrakeMode, number> = {
      RTO: 1.0,
      OFF: 0.5,
      LOW: 0.0,
      MED: -0.5,
      MAX: -1.0,
    };
    this.autobrakeKnobPivot.rotation.z = abAngles[ctrl.autobrakeMode];
    this.autobrakeLedMat.color.setHex(
      !pwr || ctrl.autobrakeMode === 'OFF' ? 0x1e293b : ctrl.autobrakeMode === 'RTO' ? 0xf59e0b : 0x38bdf8
    );

    const rngAngles: Record<typeof ctrl.ndRangeNm, number> = {
      5: 0.9,
      10: 0.3,
      20: -0.3,
      40: -0.9,
    };
    this.ndRangeKnobPivot.rotation.z = rngAngles[ctrl.ndRangeNm];

    // Overhead LEDs & Fire Handles
    this.ohPwrLever.rotation.x =
      ctrl.mainPwrMode === 'OFF' ? 0.5 : ctrl.mainPwrMode === 'ON' ? 0 : -0.5;
    this.ohPwrLed.color.setHex(
      ctrl.mainPwrMode === 'APU' ? 0x38bdf8 : ctrl.mainPwrMode === 'ON' ? 0x22c55e : 0x1e293b
    );
    this.ohLightsLed.color.setHex(ctrl.extLights ? 0x22c55e : 0x1e293b);
    this.ohAntiIceLed.color.setHex(ctrl.antiIce ? 0x38bdf8 : 0x1e293b);
    this.ohXfeedLed.color.setHex(ctrl.fuelXfeed ? 0x22c55e : 0x1e293b);
    this.ohHydLed.color.setHex(ctrl.stbyHyd ? 0x22c55e : s.hydFaultActive && blink ? 0xf59e0b : 0x1e293b);

    // Fire handles physically pull down/outward when pulled!
    this.fireHandle1.position.y = ctrl.fireHandle1Pulled ? -0.10 : -0.026;
    this.fireHandle2.position.y = ctrl.fireHandle2Pulled ? -0.10 : -0.026;
    this.fire1Mat.color.setHex(
      s.engines[0].onFire && blink ? 0xff1e27 : ctrl.fireHandle1Pulled ? 0x64748b : 0x7f1d1d
    );
    this.fire2Mat.color.setHex(
      s.engines[1].onFire && blink ? 0xff1e27 : ctrl.fireHandle2Pulled ? 0x64748b : 0x7f1d1d
    );
  }
}
