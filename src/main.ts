import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AircraftState, MissionConfig, WeatherPreset } from './core/types';
import { MISSIONS } from './scenarios/missions';
import { createInitialAircraftState, stepAircraftSystems, buildFdmReport } from './systems/aircraftSystems';
import { stepFlightPhysics } from './physics/flightModel';
import { AvionicsDisplays } from './avionics/avionicsDisplays';
import { SkyAndAtmosphere } from './graphics/skyAndAtmosphere';
import { WeatherSystem } from './graphics/weatherSystem';
import { WorldScene } from './cockpit/worldScene';
import { CockpitScene, InteractiveControl } from './cockpit/cockpitScene';
import { AircraftExterior } from './cockpit/aircraftExterior';
import { InputManager } from './input/inputManager';
import { SoundEngine } from './audio/soundEngine';
import { HudController } from './ui/hudController';

class FlightGameApp {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private sky: SkyAndAtmosphere;
  private weather: WeatherSystem;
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
  private state: AircraftState;
  private inFlight = false;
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
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.04, 140000);

    // Post-processing: selective UnrealBloom for HDR sun, runway/PAPI lights, exhaust & cockpit LEDs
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
    this.avionics = new AvionicsDisplays();
    this.world = new WorldScene(this.scene, this.sky);
    this.cockpit = new CockpitScene(this.scene, this.avionics, () => this.sound.playClick());
    this.exterior = new AircraftExterior(this.scene);

    this.state = createInitialAircraftState(this.currentMission);
    this.world.loadMission(this.currentMission);
    this.cockpit.setTimeOfDay(this.currentMission.timeOfDay);
    this.exterior.setTimeOfDay(this.currentMission.timeOfDay);

    this.hud = new HudController({
      onSelectMission: (m) => this.startMission(m),
      onCameraPreset: (idx) => this.selectCamera(idx),
      onToggleYoke: () => this.toggleYoke(),
      onAtcAck: () => this.acknowledgeAtc(),
      onToggleMute: () => this.toggleMute(),
      onCycleWeather: () => this.cycleWeather(),
      onRetry: () => this.startMission(this.currentMission),
      onNextMission: () => {
        const next = MISSIONS.find((m) => m.id === this.currentMission.id + 1);
        if (next) this.startMission(next);
      },
      onReturnMenu: () => this.returnToMenu(),
    });

    this.input = new InputManager(this.canvas, {
      onCameraPreset: (idx) => {
        if (this.inFlight) this.selectCamera(idx);
      },
      onToggleGear: () => {
        if (this.inFlight && !this.state.onGround) {
          this.state.controls.gearLeverDown = !this.state.controls.gearLeverDown;
          this.sound.playClick(520, 0.05);
        }
      },
      onToggleParkingBrake: () => {
        if (this.inFlight) {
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
        if (!this.inFlight) return;
        const next = THREE.MathUtils.clamp(this.state.controls.flapDetent + dir, 0, 2) as 0 | 1 | 2;
        if (next !== this.state.controls.flapDetent) {
          this.state.controls.flapDetent = next;
          this.sound.playClick(640, 0.04);
        }
      },
      onToggleYoke: () => {
        if (this.inFlight) this.toggleYoke();
      },
      onToggleQrh: () => {
        if (this.inFlight) this.hud.toggleQrh();
      },
      onAtcAck: () => {
        if (this.inFlight) this.acknowledgeAtc();
      },
      onToggleMute: () => this.toggleMute(),
      onGamepadClick: (ndcX, ndcY) => this.triggerRaycastClickAt(ndcX, ndcY),
      onFreelookDelta: (dx, dy) => {
        if (this.inFlight) this.cockpit.addFreelook(dx, dy);
      },
      onResetFreelook: () => this.cockpit.resetFreelook(),
    });

    this.bindCockpitPointerEvents();
    window.addEventListener('resize', () => this.onResize());

    // Render idle cockpit backdrop behind Mission Menu
    this.hud.showMenu();
    requestAnimationFrame((t) => this.loop(t));
  }

  private startMission(mission: MissionConfig): void {
    this.sound.unlock();
    this.currentMission = mission;
    this.state = createInitialAircraftState(mission);
    this.world.loadMission(mission);
    this.cockpit.setTimeOfDay(mission.timeOfDay);
    this.exterior.setTimeOfDay(mission.timeOfDay);
    this.selectCamera(0);
    this.input.toggleVirtualYoke(false);
    this.inFlight = true;
    this.debriefShown = false;
    this.hud.showInFlight();
    this.sound.playBeep(880, 0.08, 'sine', 0.15);
  }

  private returnToMenu(): void {
    this.inFlight = false;
    this.input.toggleVirtualYoke(false);
    this.tooltipEl.classList.add('hidden');
    this.hud.showMenu();
  }

  private selectCamera(idx: number): void {
    this.cockpit.setCameraPreset(idx);
    this.hud.setActiveCameraBtn(idx);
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
        if (!this.inFlight) return;
        const dir = e.deltaY < 0 ? 1 : -1;
        if (this.cockpit.isExteriorView) {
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

    if (this.inFlight) {
      // Fixed 120 Hz Physics & Systems Stepping
      this.physicsAccumulator += rawDt;
      let steps = 0;
      while (this.physicsAccumulator >= this.FIXED_DT && steps < 8) {
        stepFlightPhysics(this.state, flightInput, this.currentMission, this.FIXED_DT);
        stepAircraftSystems(this.state, this.currentMission, this.FIXED_DT);
        this.physicsAccumulator -= this.FIXED_DT;
        steps++;
      }

      this.sound.update(this.state, rawDt);
      this.hud.updateInFlight(this.state, this.currentMission, flightInput, this.cockpit.isExteriorView);

      // Check Mission End / Crash -> Show Blackbox FDM Debrief
      if ((this.state.completed || this.state.crashed) && !this.debriefShown) {
        this.debriefShown = true;
        this.input.toggleVirtualYoke(false);
        this.tooltipEl.classList.add('hidden');
        const report = buildFdmReport(this.state, this.currentMission);
        this.hud.showDebrief(report, this.currentMission);
      }
    }

    // Always update 3D visuals, Weather & Avionics screens
    this.avionics.update(this.state, this.currentMission);
    this.world.update(this.state, this.currentMission, rawDt);
    this.cockpit.update(this.state, this.camera, rawDt);
    this.exterior.update(this.state, this.currentMission, this.cockpit.isExteriorView, rawDt);
    this.weather.update(this.state, this.camera, rawDt);
    this.composer.render();

    requestAnimationFrame((t) => this.loop(t));
  }
}

new FlightGameApp();
