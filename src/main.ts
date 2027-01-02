import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AircraftState, MissionConfig, WeatherPreset } from './core/types';
import { MISSIONS } from './scenarios/missions';
import { createInitialAircraftState, createFinalApproachState, stepAircraftSystems, buildFdmReport } from './systems/aircraftSystems';
import { stepFlightPhysics } from './physics/flightModel';
import { AvionicsDisplays } from './avionics/avionicsDisplays';
import { SkyAndAtmosphere } from './graphics/skyAndAtmosphere';
import { CinematicGradePass } from './graphics/postGrading';
import { WeatherSystem } from './graphics/weatherSystem';
import { ApproachGuides } from './graphics/approachGuides';
import { WorldScene } from './cockpit/worldScene';
import { CockpitScene, InteractiveControl } from './cockpit/cockpitScene';
import { AircraftExterior } from './cockpit/aircraftExterior';
import { InputManager } from './input/inputManager';
import { SoundEngine } from './audio/soundEngine';
import { GameMode, HudController } from './ui/hudController';
import { InstantReplayRecorder } from './replay/instantReplay';

class FlightGameApp {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private gradePass: CinematicGradePass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private sky: SkyAndAtmosphere;
  private weather: WeatherSystem;
  private guides: ApproachGuides;
  private avionics: AvionicsDisplays;
  private world: WorldScene;
  private cockpit: CockpitScene;
  private exterior: AircraftExterior;
  private sound: SoundEngine;
  private input: InputManager;
  private hud: HudController;

  private raycaster = new THREE.Raycaster();
  private mouseNdc = new THREE.Vector2();
  private tooltipEl = document.getElementById('cockpit-tooltip')!;
  private hoveredCtrl: InteractiveControl | null = null;
  private draggingCtrl: InteractiveControl | null = null;
  private dragStartY = 0;
  private dragMoved = false;

  private currentMission: MissionConfig = MISSIONS[0];
  private currentMode: GameMode = 'FUN';
  private state: AircraftState;
  private replay = new InstantReplayRecorder();
  private replayState: AircraftState;
  private crashShowcaseTimer = 0;
  private inFlight = false;
  private paused = false;
  private timeScale: 1 | 2 | 4 = 1;
  private debriefShown = false;

  private lastFrameTime = performance.now();
  private physicsAccumulator = 0;
  private readonly FIXED_DT = 1 / 120;

  constructor() {
    this.canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.08, 140000);

    // Post-processing: Render -> Selective HDR Bloom -> ACES Output -> Filmic Color Grading & Dithering
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.30, // tasteful subtle optical bloom
      0.38, // tight crisp glow halo
      1.35  // strict HDR threshold: only sun, runway/PAPI/strobe lights & fire bloom; fuselage & PFD stay crisp!
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.gradePass = new CinematicGradePass();
    this.composer.addPass(this.gradePass);

    this.sound = new SoundEngine();
    this.sky = new SkyAndAtmosphere(this.scene, this.renderer);
    this.weather = new WeatherSystem(this.scene, {
      onThunder: (distFactor) => this.sound.playThunder(distFactor),
      onHailImpact: () => this.sound.playHailImpact(),
      onLightningStrikeNear: () => {
        if (!this.inFlight) return;
        this.state.intercomMessage = '乘客惊呼：“闪电就在窗外劈下来了！！太吓人啦！！”';
        this.state.intercomTimerSec = 4.2;
      },
    });
    this.guides = new ApproachGuides(this.scene);
    this.avionics = new AvionicsDisplays(this.renderer.capabilities.getMaxAnisotropy());
    this.world = new WorldScene(this.scene, this.sky);
    this.cockpit = new CockpitScene(
      this.scene,
      this.avionics,
      () => this.sound.playClick(),
      () => this.togglePopoutMfd()
    );
    this.exterior = new AircraftExterior(this.scene);

    this.state = createInitialAircraftState(this.currentMission);
    this.replayState = createInitialAircraftState(this.currentMission);
    this.world.loadMission(this.currentMission);
    this.guides.loadMission(this.currentMission);
    this.cockpit.setTimeOfDay(this.currentMission.timeOfDay);
    this.exterior.setTimeOfDay(this.currentMission.timeOfDay);
    this.gradePass.setTimeOfDay(this.currentMission.timeOfDay);

    this.hud = new HudController({
      onSelectMission: (m, startOnFinal, mode) => this.startMission(m, startOnFinal, mode),
      onCameraPreset: (idx) => this.selectCamera(idx),
      onSelectExteriorCamMode: (mode) => {
        if (!this.inFlight || this.paused) return;
        this.cockpit.setExteriorCamMode(mode, true);
        this.hud.setExteriorCamModeState(this.cockpit.exteriorCamMode, this.cockpit.wingViewSide);
        this.sound.playClick(1150, 0.02);
      },
      onToggleYoke: () => this.toggleYoke(),
      onAtcAck: () => this.acknowledgeAtc(),
      onToggleMute: () => this.toggleMute(),
      onCycleWeather: () => this.cycleWeather(),
      onCycleTimeScale: () => this.cycleTimeScale(),
      onToggleGuides: () => this.toggleGuides(),
      onResumePause: () => this.togglePause(false),
      onRetryFinal: () => this.startMission(this.currentMission, true, this.currentMode),
      onRetry: () => this.startMission(this.currentMission, false, this.currentMode),
      onNextMission: () => {
        const next = MISSIONS.find((m) => m.id === this.currentMission.id + 1);
        if (next) this.startMission(next, false, this.currentMode);
      },
      onReturnMenu: () => this.returnToMenu(),
      onStartReplay: () => this.enterReplay(),
      onReplayTogglePlay: () => {
        this.replay.playing = !this.replay.playing;
        this.sound.playClick(950, 0.02);
      },
      onReplayToggleSpeed: () => {
        this.replay.playbackSpeed = this.replay.playbackSpeed === 0.5 ? 1.0 : 0.5;
        this.sound.playClick(1050, 0.02);
      },
      onReplayScrub: (sec) => {
        this.replay.playing = false;
        this.replay.cursorSec = sec;
        this.replay.applyAt(sec, this.replayState);
      },
      onReplayCameraMode: (mode) => {
        this.cockpit.setExteriorCamMode(mode, true);
        this.sound.playClick(1150, 0.02);
      },
      onExitReplay: () => this.exitReplay(),
      onSetSensitivity: (val) => {
        this.state.controls.controlSensitivity = val;
        this.input.sensitivity = val;
      },
      onSetRollAssist: (val) => {
        this.state.controls.rollAssistStrength = val;
      },
      onToggleFpv: () => this.toggleFpv(),
      onToggleYawDamper: () => {
        this.state.controls.yawDamper = !this.state.controls.yawDamper;
        this.syncTuningUi();
        this.sound.playClick(880, 0.025);
      },
      onTogglePopoutMfd: () => this.togglePopoutMfd(),
    });

    this.input = new InputManager(this.canvas, {
      onCameraPreset: (idx) => {
        if (this.inFlight && !this.paused) this.selectCamera(idx);
      },
      onToggleExteriorView: () => {
        if (this.inFlight && !this.paused) {
          this.selectCamera(this.cockpit.isExteriorView ? 0 : 4);
        }
      },
      onToggleGear: () => {
        if (this.inFlight && !this.paused && !this.state.onGround) {
          this.state.controls.gearLeverDown = !this.state.controls.gearLeverDown;
          this.sound.playClick(520, 0.05);
        }
      },
      onToggleParkingBrake: () => {
        if (this.inFlight && !this.paused) {
          this.state.controls.parkingBrake = !this.state.controls.parkingBrake;
          this.sound.playClick(460, 0.05);
        }
      },
      onTriggerCatapult: () => {
        if (this.inFlight && this.state.catapultState === 'ARMED') {
          this.state.controls.throttleL = 1.0;
          this.state.controls.throttleR = 1.0;
          this.state.controls.parkingBrake = false;
          this.sound.playClick(920, 0.05);
        }
      },
      onFlapStep: (dir) => {
        if (!this.inFlight || this.paused) return;
        const next = THREE.MathUtils.clamp(this.state.controls.flapDetent + dir, 0, 2) as 0 | 1 | 2;
        if (next !== this.state.controls.flapDetent) {
          this.state.controls.flapDetent = next;
          this.sound.playClick(640, 0.04);
        }
      },
      onToggleYoke: () => {
        if (this.inFlight && !this.paused) this.toggleYoke();
      },
      onToggleQrh: () => {
        if (this.inFlight && !this.paused) this.hud.toggleQrh();
      },
      onAtcAck: () => {
        if (this.inFlight && !this.paused) this.acknowledgeAtc();
      },
      onToggleMute: () => this.toggleMute(),
      onTogglePause: () => {
        if (this.replay.active) {
          this.exitReplay();
          return;
        }
        if (this.inFlight && !this.debriefShown) this.togglePause();
      },
      onCycleTimeScale: () => {
        if (this.inFlight && !this.paused) this.cycleTimeScale();
      },
      onToggleApproachGuides: () => {
        if (this.inFlight && !this.paused) this.toggleGuides();
      },
      onToggleAutopilot: () => {
        if (this.inFlight && !this.paused && !this.state.onGround && this.state.elecMainBusOk && !this.state.pitotIced) {
          this.state.controls.apMaster = !this.state.controls.apMaster;
          if (!this.state.controls.apMaster) this.state.apDisconnectAlarmTimer = 1.0;
          this.sound.playClick(980, 0.03);
        }
      },
      onToggleAntiIce: () => {
        if (this.inFlight && !this.paused) {
          this.state.controls.antiIce = !this.state.controls.antiIce;
          this.sound.playClick(860, 0.03);
        }
      },
      onToggleWipers: () => {
        if (this.inFlight && !this.paused) {
          this.cockpit.windshieldRain.toggleWipers();
          this.sound.playClick(780, 0.03);
        }
      },
      onToggleFpv: () => {
        if (this.inFlight && !this.paused) this.toggleFpv();
      },
      onTogglePopoutMfd: () => {
        if (this.inFlight && !this.paused) this.togglePopoutMfd();
      },
      onCycleSpeedbrake: () => {
        if (this.inFlight && !this.paused) {
          const order: Array<'RET' | 'ARMED' | 'FULL'> = ['RET', 'ARMED', 'FULL'];
          this.state.controls.speedbrakeMode =
            order[(order.indexOf(this.state.controls.speedbrakeMode) + 1) % 3];
          this.sound.playClick(620, 0.04);
        }
      },
      onGamepadClick: (ndcX, ndcY) => this.triggerRaycastClickAt(ndcX, ndcY),
      onFreelookDelta: (dx, dy) => {
        if ((this.inFlight && !this.paused) || this.replay.active) this.cockpit.addFreelook(dx, dy);
      },
      onResetFreelook: () => {
        if ((this.inFlight && !this.paused && this.cockpit.isExteriorView) || this.replay.active) {
          const nextMode = this.cockpit.cycleExteriorCamMode();
          this.hud.setExteriorCamModeState(nextMode, this.cockpit.wingViewSide);
          this.sound.playClick(1150, 0.02);
        } else {
          this.cockpit.resetFreelook();
        }
      },
    });

    this.bindCockpitPointerEvents();
    window.addEventListener('resize', () => this.onResize());

    // Render idle cockpit backdrop behind Mission Menu
    this.hud.showMenu();
    requestAnimationFrame((t) => this.loop(t));
  }

  private startMission(mission: MissionConfig, startOnFinal = false, mode: GameMode = this.currentMode): void {
    this.sound.unlock();
    this.currentMission = mission;
    this.currentMode = mode;
    this.state = startOnFinal ? createFinalApproachState(mission) : createInitialAircraftState(mission);
    // Fun mode gives smoother micro-bank auto-level assist (72%); Hardcore gives lighter tactile assist (30%)
    this.state.controls.rollAssistStrength = mode === 'FUN' ? 0.72 : 0.30;
    this.state.controls.controlSensitivity = this.input.sensitivity;
    this.syncTuningUi();
    this.replay.clear();
    this.crashShowcaseTimer = 0;
    this.world.loadMission(mission);
    this.guides.loadMission(mission);
    // Fun mode enables 3D Approach Gates by default; Hardcore mode defaults to pure instruments!
    const defaultGuides = mode === 'FUN';
    this.guides.setEnabled(defaultGuides);
    this.hud.setGuidesState(defaultGuides);
    this.cockpit.setTimeOfDay(mission.timeOfDay);
    this.exterior.setTimeOfDay(mission.timeOfDay);
    this.gradePass.setTimeOfDay(mission.timeOfDay);
    this.selectCamera(0);
    this.input.toggleVirtualYoke(false);
    this.inFlight = true;
    this.paused = false;
    this.setTimeScale(1);
    this.debriefShown = false;
    this.hud.showInFlight();
    this.sound.playBeep(880, 0.08, 'sine', 0.15);
  }

  private returnToMenu(): void {
    this.replay.stopReplay();
    this.inFlight = false;
    this.paused = false;
    this.crashShowcaseTimer = 0;
    this.setTimeScale(1);
    this.input.toggleVirtualYoke(false);
    this.tooltipEl.classList.add('hidden');
    this.hud.showMenu();
  }

  private enterReplay(): void {
    if (!this.replay.startReplay()) return;
    // Clone base state structure for safe replay scrubbing
    this.replayState = JSON.parse(JSON.stringify(this.state)) as AircraftState;
    this.replay.applyAt(0, this.replayState);
    this.cockpit.setCameraPreset(4);
    this.cockpit.setExteriorCamMode('FLYBY', false);
    this.hud.setReplayModeUi(true);
    this.sound.playClick(1100, 0.03);
  }

  private exitReplay(): void {
    this.replay.stopReplay();
    this.hud.setReplayModeUi(false);
    this.sound.playClick(900, 0.03);
  }

  private toggleFpv(): void {
    this.state.controls.fpvEnabled = !this.state.controls.fpvEnabled;
    this.syncTuningUi();
    this.sound.playClick(980, 0.025);
  }

  private togglePopoutMfd(): void {
    this.hud.togglePopoutMfd();
    this.sound.playClick(1080, 0.02);
  }

  private syncTuningUi(): void {
    const c = this.state.controls;
    this.hud.syncTuningUi(c.controlSensitivity, c.rollAssistStrength, c.fpvEnabled, c.yawDamper);
  }

  private togglePause(force?: boolean): void {
    this.paused = force !== undefined ? force : !this.paused;
    if (this.paused) this.syncTuningUi();
    this.hud.setPaused(this.paused);
    if (this.paused) this.input.toggleVirtualYoke(false);
  }

  private setTimeScale(scale: 1 | 2 | 4): void {
    this.timeScale = scale;
    this.hud.setTimeScaleState(scale);
  }

  private cycleTimeScale(): void {
    // Only allow fast-forward while airborne & safely away from ground/emergencies
    const hasCrisis = this.state.failures.some((f) => f.stage === 'PRECURSOR' || f.stage === 'ACTIVE');
    if (this.state.onGround || this.state.aglFt < 1000 || this.state.distToDestNm < 5.2 || hasCrisis) {
      this.setTimeScale(1);
      this.sound.playBeep(360, 0.1, 'triangle', 0.18);
      return;
    }
    const next: 1 | 2 | 4 = this.timeScale === 1 ? 2 : this.timeScale === 2 ? 4 : 1;
    this.setTimeScale(next);
    this.sound.playClick(1100, 0.03);
  }

  private toggleGuides(): void {
    this.guides.setEnabled(!this.guides.enabled);
    this.hud.setGuidesState(this.guides.enabled);
    this.sound.playClick(950, 0.03);
  }

  private selectCamera(idx: number): void {
    this.cockpit.setCameraPreset(idx);
    this.hud.setActiveCameraBtn(idx);
    if (idx === 4) {
      this.hud.setExteriorCamModeState(this.cockpit.exteriorCamMode, this.cockpit.wingViewSide);
    }
    this.sound.playClick(1200, 0.015);
  }

  private toggleYoke(): void {
    this.cockpit.toggleYokeVisibility();
    this.hud.setYokeBtnState(this.cockpit.yokeHidden);
  }

  private toggleMute(): void {
    this.sound.unlock();
    this.sound.setMuted(!this.sound.muted);
    this.hud.setAudioBtnState(this.sound.muted);
  }

  private cycleWeather(): void {
    const order: WeatherPreset[] = ['CLEAR', 'RAIN', 'STORM', 'HAIL'];
    const next = order[(order.indexOf(this.state.activeWeather) + 1) % order.length];
    this.state.activeWeather = next;
    this.sound.playClick(1050, 0.03);
    if (next === 'STORM') {
      this.sound.playThunder(0.75);
    }
  }

  private acknowledgeAtc(): void {
    if (this.state.atcPendingAck) {
      this.state.atcPendingAck = false;
      this.state.atcMessage = `已复诵收到 — ${this.state.atcMessage.slice(0, 44)}`;
      this.sound.playBeep(1100, 0.07, 'sine', 0.15);
    }
  }

  private findInteractiveAt(ndcX: number, ndcY: number): InteractiveControl | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const meshes = this.cockpit.interactives.map((i) => i.mesh);
    const hits = this.raycaster.intersectObjects(meshes, true);
    if (hits.length === 0) return null;
    const hitId = hits[0].object.userData.interactiveId;
    return this.cockpit.interactives.find((i) => i.id === hitId) || null;
  }

  private triggerRaycastClickAt(ndcX: number, ndcY: number): void {
    if (!this.inFlight) return;
    const ctrl = this.findInteractiveAt(ndcX, ndcY);
    if (ctrl && ctrl.onClick) {
      ctrl.onClick(this.state);
    }
  }

  private bindCockpitPointerEvents(): void {
    const updateNdc = (e: MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    this.canvas.addEventListener('mousemove', (e) => {
      if (!this.inFlight || this.input.virtualYokeActive || this.cockpit.isExteriorView) {
        this.tooltipEl.classList.add('hidden');
        this.hoveredCtrl = null;
        this.cockpit.setHoveredControl(null);
        return;
      }

      if (this.draggingCtrl && this.draggingCtrl.onDragY) {
        const dy = e.clientY - this.dragStartY;
        if (Math.abs(dy) > 2) this.dragMoved = true;
        this.dragStartY = e.clientY;
        this.draggingCtrl.onDragY(this.state, dy);
        this.renderTooltip(this.draggingCtrl, e.clientX, e.clientY);
        return;
      }

      updateNdc(e);
      const ctrl = this.findInteractiveAt(this.mouseNdc.x, this.mouseNdc.y);
      this.hoveredCtrl = ctrl;
      this.cockpit.setHoveredControl(ctrl ? ctrl.id : null);
      if (ctrl) {
        this.canvas.style.cursor = 'pointer';
        this.renderTooltip(ctrl, e.clientX, e.clientY);
      } else {
        this.canvas.style.cursor = 'crosshair';
        this.tooltipEl.classList.add('hidden');
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !this.inFlight || this.input.virtualYokeActive || this.cockpit.isExteriorView) return;
      this.sound.unlock();
      updateNdc(e);
      const ctrl = this.findInteractiveAt(this.mouseNdc.x, this.mouseNdc.y);
      if (ctrl) {
        this.draggingCtrl = ctrl;
        this.dragStartY = e.clientY;
        this.dragMoved = false;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button !== 0) return;
      if (this.draggingCtrl) {
        if (!this.dragMoved && this.draggingCtrl.onClick) {
          this.draggingCtrl.onClick(this.state);
        }
        this.draggingCtrl = null;
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.inFlight && !this.replay.active) return;
        const dir = e.deltaY < 0 ? 1 : -1;
        if (this.cockpit.isExteriorView || this.replay.active) {
          e.preventDefault();
          this.cockpit.zoomExterior(dir);
          return;
        }
        if (this.input.virtualYokeActive) return;
        if (this.hoveredCtrl && this.hoveredCtrl.onWheel) {
          e.preventDefault();
          this.hoveredCtrl.onWheel(this.state, dir);
          this.renderTooltip(this.hoveredCtrl, e.clientX, e.clientY);
        }
      },
      { passive: false }
    );
  }

  private renderTooltip(ctrl: InteractiveControl, clientX: number, clientY: number): void {
    this.tooltipEl.classList.remove('hidden');
    this.tooltipEl.innerHTML = `
      <div class="tt-title">${ctrl.title}</div>
      <div class="tt-state">${ctrl.getStateText(this.state)}</div>
      <div class="tt-hint">${ctrl.hint}</div>
    `;
    const x = Math.min(window.innerWidth - 280, clientX);
    const y = Math.min(window.innerHeight - 100, clientY);
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.bloomPass.setSize(window.innerWidth, window.innerHeight);
  }

  private loop(now: number): void {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    const flightInput = this.input.poll(rawDt);
    this.hud.updateGamepadStatus(this.input.gamepadConnected, this.input.gamepadName);

    if (this.replay.active) {
      // 15-Second Exterior Instant Replay Playback Loop!
      this.replay.step(rawDt, this.replayState);
      this.hud.updateReplayUi(
        this.replay.cursorSec,
        this.replay.durationSec,
        this.replay.playing,
        this.replay.playbackSpeed,
        this.cockpit.exteriorCamMode
      );
      const repDt = this.replay.playing ? rawDt * this.replay.playbackSpeed : 0;
      this.world.update(this.replayState, this.currentMission, repDt);
      this.cockpit.update(this.replayState, this.currentMission, this.camera, rawDt);
      this.exterior.update(this.replayState, this.currentMission, true, repDt);
      this.weather.update(this.replayState, this.camera, repDt);
      this.guides.update(this.replayState, this.currentMission, this.camera, false);
      this.composer.render();
      requestAnimationFrame((t) => this.loop(t));
      return;
    }

    if (this.inFlight && !this.paused) {
      // Auto-drop cruise fast-forward back to 1x on failure precursor, low AGL, stall, or approach!
      if (this.timeScale > 1) {
        const hasCrisis = this.state.failures.some((f) => f.stage === 'PRECURSOR' || f.stage === 'ACTIVE');
        if (
          this.state.onGround ||
          this.state.aglFt < 1100 ||
          this.state.distToDestNm < 5.4 ||
          this.state.stallWarning ||
          this.state.apDisconnectAlarmTimer > 0 ||
          hasCrisis
        ) {
          this.setTimeScale(1);
          this.sound.playBeep(660, 0.12, 'sine', 0.18);
        }
      }

      // Fixed 120 Hz Physics & Systems Stepping (scaled cleanly by timeScale 1x/2x/4x)
      if (!this.state.crashed && !this.state.completed) {
        this.physicsAccumulator += rawDt * this.timeScale;
        let steps = 0;
        const maxSteps = 8 * this.timeScale;
        while (this.physicsAccumulator >= this.FIXED_DT && steps < maxSteps) {
          stepFlightPhysics(this.state, flightInput, this.currentMission, this.FIXED_DT);
          stepAircraftSystems(this.state, this.currentMission, this.FIXED_DT);
          this.physicsAccumulator -= this.FIXED_DT;
          steps++;
        }
        this.replay.record(this.state, rawDt * this.timeScale);
      } else if (this.state.crashed && !this.debriefShown) {
        // Dramatic 1.35s exterior impact/sparks showcase before popping up the debrief modal!
        if (this.crashShowcaseTimer === 0) {
          this.selectCamera(4);
          this.cockpit.setExteriorCamMode('CHASE', false);
          this.setTimeScale(1);
        }
        this.crashShowcaseTimer += rawDt;
        this.state.sparkBurstTimer = Math.max(0, this.state.sparkBurstTimer - rawDt);
        if (this.crashShowcaseTimer < 0.75) {
          this.replay.record(this.state, rawDt);
        }
      }

      this.sound.update(this.state, rawDt);
      this.hud.updateInFlight(this.state, this.currentMission, flightInput, this.cockpit.isExteriorView);

      // Check Mission End / Crash -> Show Blackbox FDM Debrief (with 1.35s grace showcase on crash)
      const readyForDebrief =
        this.state.completed || (this.state.crashed && this.crashShowcaseTimer >= 1.35);
      if (readyForDebrief && !this.debriefShown) {
        this.debriefShown = true;
        this.setTimeScale(1);
        this.input.toggleVirtualYoke(false);
        this.tooltipEl.classList.add('hidden');
        const report = buildFdmReport(this.state, this.currentMission);
        this.hud.showDebrief(report, this.currentMission, this.replay.hasClip);
      }
    }

    // Always update 3D visuals, Weather, 3D Approach Guides & Avionics screens
    const visDt = this.paused ? 0 : rawDt;
    this.avionics.update(this.state, this.currentMission);
    if (this.inFlight && !this.debriefShown) {
      this.hud.updatePopoutMfd(this.avionics.pfdCanvas, this.avionics.ndCanvas, this.avionics.eicasCanvas);
    }
    this.world.update(this.state, this.currentMission, visDt);
    this.cockpit.update(this.state, this.currentMission, this.camera, visDt);
    this.exterior.update(this.state, this.currentMission, this.cockpit.isExteriorView, visDt);
    this.weather.update(this.state, this.camera, visDt);
    this.guides.update(this.state, this.currentMission, this.camera, this.inFlight && !this.debriefShown);
    const showFpv =
      this.inFlight &&
      !this.paused &&
      !this.debriefShown &&
      (this.cockpit.activePresetIdx === 0 ||
        this.cockpit.activePresetIdx === 3 ||
        (this.cockpit.isExteriorView && this.cockpit.exteriorCamMode === 'CHASE'));
    this.hud.updateFpvHud(this.state, this.camera, showFpv);
    this.composer.render();

    requestAnimationFrame((t) => this.loop(t));
  }
}

new FlightGameApp();
