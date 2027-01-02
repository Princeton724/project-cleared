import * as THREE from 'three';
import { AircraftState, FdmReport, FlightInput, FlightPhase, MissionConfig, RunwayStyle, WeatherPreset } from '../core/types';
import { ExteriorCamMode } from '../cockpit/cockpitScene';
import { buildCustomSandboxMission, MISSIONS, SandboxOptions } from '../scenarios/missions';

const WEATHER_LABELS: Record<WeatherPreset, string> = {
  CLEAR: '晴朗',
  RAIN: '暴雨',
  STORM: '雷暴',
  HAIL: '冰雹',
};

const PHASE_LABELS: Record<FlightPhase, string> = {
  PREFLIGHT: '航前启动',
  LINEUP: '起飞就位',
  TAKEOFF: '起飞滑跑',
  CLIMB: '离场爬升',
  CRUISE: '航路巡航',
  DESCENT: '减速下降',
  APPROACH: 'ILS 进近',
  LANDING: '五边拉平',
  ROLLOUT: '接地刹停',
  GO_AROUND: '复飞重进',
  COMPLETED: '航程完成',
  CRASHED: '事故终止',
};

export type GameMode = 'FUN' | 'HARDCORE';

export interface HudCallbacks {
  onSelectMission: (mission: MissionConfig, startOnFinal: boolean, mode: GameMode) => void;
  onCameraPreset: (idx: number) => void;
  onSelectExteriorCamMode: (mode: ExteriorCamMode) => void;
  onToggleYoke: () => void;
  onAtcAck: () => void;
  onToggleMute: () => void;
  onCycleWeather: () => void;
  onCycleTimeScale: () => void;
  onToggleGuides: () => void;
  onResumePause: () => void;
  onRetryFinal: () => void;
  onRetry: () => void;
  onNextMission: () => void;
  onReturnMenu: () => void;
  onStartReplay: () => void;
  onReplayTogglePlay: () => void;
  onReplayToggleSpeed: () => void;
  onReplayScrub: (sec: number) => void;
  onReplayCameraMode: (mode: ExteriorCamMode) => void;
  onExitReplay: () => void;
  onSetSensitivity: (val: number) => void;
  onSetRollAssist: (val: number) => void;
  onToggleFpv: () => void;
  onToggleYawDamper: () => void;
  onTogglePopoutMfd: () => void;
}

export class HudController {
  private menuOverlay = document.getElementById('menu-overlay')!;
  private missionGrid = document.getElementById('mission-grid')!;
  private menuGamepadStatus = document.getElementById('menu-gamepad-status')!;
  private modeBtnFun = document.getElementById('mode-btn-fun')!;
  private modeBtnHardcore = document.getElementById('mode-btn-hardcore')!;
  private modeBanner = document.getElementById('mode-banner')!;
  private sandboxBody = document.getElementById('sandbox-body')!;
  private sandboxArrow = document.getElementById('sandbox-arrow')!;
  private activeMenuMode: GameMode = 'FUN';

  private topHud = document.getElementById('top-hud')!;
  private bottomHud = document.getElementById('bottom-hud')!;
  private guidanceCard = document.getElementById('guidance-card')!;
  private guidancePhasePill = document.getElementById('guidance-phase-pill')!;
  private guidanceDest = document.getElementById('guidance-dest')!;
  private guidanceAlert = document.getElementById('guidance-alert')!;
  private guidanceSteps = document.getElementById('guidance-steps')!;

  private throttleGauge = document.getElementById('throttle-gauge')!;
  private tgFill = document.getElementById('tg-fill')!;
  private tgMarker = document.getElementById('tg-marker')!;
  private tgVal = document.getElementById('tg-val')!;

  private extHud = document.getElementById('ext-hud')!;
  private extHorizonWrap = document.getElementById('ext-horizon-wrap')!;
  private extHorizonLine = document.getElementById('ext-horizon-line')!;
  private extCallout = document.getElementById('ext-callout')!;
  private extHint = document.getElementById('ext-hint')!;
  private extCamBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.ext-cam-btn'));
  private fpvBirdieEl = document.getElementById('fpv-birdie')!;
  private fpvFpaEl = document.getElementById('fpv-fpa')!;
  private slSens = document.getElementById('sl-sens') as HTMLInputElement;
  private valSens = document.getElementById('val-sens')!;
  private slRollAssist = document.getElementById('sl-roll-assist') as HTMLInputElement;
  private valRollAssist = document.getElementById('val-roll-assist')!;
  private btnToggleFpv = document.getElementById('btn-toggle-fpv')!;
  private btnToggleYd = document.getElementById('btn-toggle-yd')!;
  private _fpvProj = new THREE.Vector3();

  private atcBar = document.getElementById('atc-bar')!;
  private atcText = document.getElementById('atc-text')!;
  private btnAtcAck = document.getElementById('btn-atc-ack')!;
  private intercomToast = document.getElementById('intercom-toast')!;
  private intercomText = document.getElementById('intercom-text')!;
  private inputBadge = document.getElementById('input-badge')!;
  private btnToggleYoke = document.getElementById('btn-toggle-yoke')!;
  private btnPopoutMfd = document.getElementById('btn-popout-mfd')!;
  private mfdPopoutEl = document.getElementById('mfd-popout')!;
  private mfdTabPfdNd = document.getElementById('mfd-tab-pfdnd')!;
  private mfdTabEicas = document.getElementById('mfd-tab-eicas')!;
  private popoutCanvasL = document.getElementById('popout-canvas-l') as HTMLCanvasElement;
  private popoutCanvasR = document.getElementById('popout-canvas-r') as HTMLCanvasElement;
  private popoutCtxL = this.popoutCanvasL.getContext('2d')!;
  private popoutCtxR = this.popoutCanvasR.getContext('2d')!;
  public popoutMfdOpen = false;
  private popoutRightMode: 'ND' | 'EICAS' = 'ND';
  private btnAudio = document.getElementById('btn-audio')!;
  private btnWeather = document.getElementById('btn-weather')!;
  private btnTimeScale = document.getElementById('btn-timescale')!;
  private btnGuides = document.getElementById('btn-guides')!;
  private pauseOverlay = document.getElementById('pause-overlay')!;
  private lightningFlashEl = document.getElementById('lightning-flash')!;
  private frostOverlayEl = document.getElementById('frost-overlay')!;
  private camBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.cam-btn'));

  private qrhPanel = document.getElementById('qrh-panel')!;
  private qrhContent = document.getElementById('qrh-content')!;
  private qrhTabBtns = [
    document.getElementById('tab-checklist')!,
    document.getElementById('tab-emergency')!,
    document.getElementById('tab-controls')!,
  ];
  private activeQrhTab: 'checklist' | 'emergency' | 'controls' = 'checklist';

  private debriefOverlay = document.getElementById('debrief-overlay')!;
  private debriefTitle = document.getElementById('debrief-title')!;
  private debriefSubtitle = document.getElementById('debrief-subtitle')!;
  private debriefGrade = document.getElementById('debrief-grade')!;
  private debriefMetrics = document.getElementById('debrief-metrics')!;
  private debriefEvents = document.getElementById('debrief-events')!;
  private btnNextMission = document.getElementById('btn-next-mission')!;
  private btnWatchReplay = document.getElementById('btn-watch-replay') as HTMLButtonElement;
  private replayBar = document.getElementById('replay-bar')!;
  private replayTimeEl = document.getElementById('replay-time')!;
  private replayScrubber = document.getElementById('replay-scrubber') as HTMLInputElement;
  private btnReplayPlay = document.getElementById('btn-replay-play')!;
  private btnReplaySpeed = document.getElementById('btn-replay-speed')!;
  private replayCamBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.replay-cam-btn'));

  // Telemetry refs
  private elIas = document.getElementById('hud-ias')!;
  private elAlt = document.getElementById('hud-alt')!;
  private elVs = document.getElementById('hud-vs')!;
  private elHdg = document.getElementById('hud-hdg')!;
  private elPitch = document.getElementById('hud-pitch')!;
  private elN1 = document.getElementById('hud-n1')!;
  private elFlap = document.getElementById('hud-flap')!;
  private elTrim = document.getElementById('hud-trim')!;
  private elGear = document.getElementById('hud-gear')!;
  private elBrk = document.getElementById('hud-brk')!;

  private lastQrhUpdate = 0;
  private lastGuidanceUpdate = 0;

  constructor(private callbacks: HudCallbacks) {
    this.renderMissionCards();
    this.bindUiEvents();
  }

  private renderMissionCards(): void {
    // Clean 4 + 4 split (Zero choice overload, symmetric 2x2 grids!)
    const funIds = [1, 2, 3, 8];
    const hardcoreIds = [5, 4, 6, 7];
    const targetIds = this.activeMenuMode === 'FUN' ? funIds : hardcoreIds;
    const list = targetIds
      .map((id) => MISSIONS.find((m) => m.id === id))
      .filter((m): m is MissionConfig => Boolean(m));

    this.missionGrid.innerHTML = '';
    list.forEach((m, idx) => {
      const card = document.createElement('div');
      const isFeatured = idx === 0;
      card.className = `mission-item${isFeatured ? ' featured' : ''}`;
      const badgeText =
        this.activeMenuMode === 'FUN' && idx === 0
          ? '推荐首玩'
          : this.activeMenuMode === 'HARDCORE' && idx === 0
            ? '硬核入门'
            : m.difficulty;

      card.innerHTML = `
        <div class="mission-top">
          <span class="mission-lvl">${m.code}</span>
          <span class="mission-diff">${badgeText}</span>
        </div>
        <h3>${m.title.replace(/^Lv\.\d+\s*/, '')}</h3>
        <div class="mission-meta">${m.subtitle}</div>
        <div class="mission-footer-row">
          <span class="mission-start-hint">点击起飞 →</span>
          <button class="mission-final-link" title="跳过巡航直接从五边 3.4 NM 练习降落">仅练降落</button>
        </div>
      `;
      card.querySelector('.mission-final-link')!.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSelectMission(m, true, this.activeMenuMode);
      });
      card.addEventListener('click', () => this.callbacks.onSelectMission(m, false, this.activeMenuMode));
      this.missionGrid.appendChild(card);
    });
  }

  private setMenuMode(mode: GameMode): void {
    this.activeMenuMode = mode;
    this.modeBtnFun.classList.toggle('active', mode === 'FUN');
    this.modeBtnHardcore.classList.toggle('active', mode === 'HARDCORE');
    this.modeBtnHardcore.classList.toggle('hardcore', mode === 'HARDCORE');
    this.modeBanner.classList.toggle('hardcore', mode === 'HARDCORE');
    this.modeBanner.innerHTML =
      mode === 'FUN'
        ? '当前为 <b>娱乐爽飞版</b> — 已启用 3D 空中进近引导框与热舱启动；点击任意航线直接执飞'
        : '当前为 <b>硬核机长版</b> — 已切换纯仪表盲降（按 U 可临时开启引导框），启用冷舱启动与系统故障';
    this.renderMissionCards();
  }

  private bindUiEvents(): void {
    document.getElementById('btn-menu')!.addEventListener('click', () => this.callbacks.onReturnMenu());
    this.btnToggleYoke.addEventListener('click', () => this.callbacks.onToggleYoke());
    this.btnPopoutMfd.addEventListener('click', () => this.callbacks.onTogglePopoutMfd());
    document.getElementById('btn-close-mfd')!.addEventListener('click', () => this.callbacks.onTogglePopoutMfd());
    this.mfdTabPfdNd.addEventListener('click', () => {
      this.popoutRightMode = 'ND';
      this.mfdTabPfdNd.classList.add('active');
      this.mfdTabEicas.classList.remove('active');
    });
    this.mfdTabEicas.addEventListener('click', () => {
      this.popoutRightMode = 'EICAS';
      this.mfdTabEicas.classList.add('active');
      this.mfdTabPfdNd.classList.remove('active');
    });
    this.btnAtcAck.addEventListener('click', () => this.callbacks.onAtcAck());
    this.btnAudio.addEventListener('click', () => this.callbacks.onToggleMute());
    this.btnWeather.addEventListener('click', () => this.callbacks.onCycleWeather());
    this.btnTimeScale.addEventListener('click', () => this.callbacks.onCycleTimeScale());
    this.btnGuides.addEventListener('click', () => this.callbacks.onToggleGuides());
    document.getElementById('btn-qrh')!.addEventListener('click', () => this.toggleQrh());
    document.getElementById('btn-close-qrh')!.addEventListener('click', () => this.toggleQrh(false));

    document.getElementById('btn-pause-resume')!.addEventListener('click', () => this.callbacks.onResumePause());
    document.getElementById('btn-pause-final')!.addEventListener('click', () => this.callbacks.onRetryFinal());
    document.getElementById('btn-pause-restart')!.addEventListener('click', () => this.callbacks.onRetry());
    document.getElementById('btn-pause-menu')!.addEventListener('click', () => this.callbacks.onReturnMenu());

    this.slSens.addEventListener('input', () => {
      const v = Number(this.slSens.value);
      this.valSens.textContent = `${v.toFixed(2)}×`;
      this.callbacks.onSetSensitivity(v);
    });
    this.slRollAssist.addEventListener('input', () => {
      const v = Number(this.slRollAssist.value);
      this.valRollAssist.textContent = `${Math.round(v * 100)}%`;
      this.callbacks.onSetRollAssist(v);
    });
    this.btnToggleFpv.addEventListener('click', () => this.callbacks.onToggleFpv());
    this.btnToggleYd.addEventListener('click', () => this.callbacks.onToggleYawDamper());

    this.camBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cam ?? 0);
        this.callbacks.onCameraPreset(idx);
      });
    });

    this.extCamBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = (btn.dataset.extcam ?? 'CHASE') as ExteriorCamMode;
        this.callbacks.onSelectExteriorCamMode(mode);
      });
    });

    this.qrhTabBtns[0].addEventListener('click', () => this.setQrhTab('checklist'));
    this.qrhTabBtns[1].addEventListener('click', () => this.setQrhTab('emergency'));
    this.qrhTabBtns[2].addEventListener('click', () => this.setQrhTab('controls'));

    document.getElementById('btn-retry-final')!.addEventListener('click', () => this.callbacks.onRetryFinal());
    document.getElementById('btn-retry')!.addEventListener('click', () => this.callbacks.onRetry());
    this.btnNextMission.addEventListener('click', () => this.callbacks.onNextMission());
    document.getElementById('btn-debrief-menu')!.addEventListener('click', () => this.callbacks.onReturnMenu());
    this.btnWatchReplay.addEventListener('click', () => this.callbacks.onStartReplay());
    this.btnReplayPlay.addEventListener('click', () => this.callbacks.onReplayTogglePlay());
    this.btnReplaySpeed.addEventListener('click', () => this.callbacks.onReplayToggleSpeed());
    this.replayScrubber.addEventListener('input', () => {
      this.callbacks.onReplayScrub(Number(this.replayScrubber.value));
    });
    this.replayCamBtns.forEach((b) => {
      b.addEventListener('click', () => {
        const mode = (b.dataset.rcam ?? 'FLYBY') as ExteriorCamMode;
        this.callbacks.onReplayCameraMode(mode);
      });
    });
    document.getElementById('btn-replay-exit')!.addEventListener('click', () => this.callbacks.onExitReplay());

    const readSandboxOpts = (): SandboxOptions => ({
      depStyle: (document.getElementById('sb-dep') as HTMLSelectElement).value as RunwayStyle,
      arrStyle: (document.getElementById('sb-arr') as HTMLSelectElement).value as RunwayStyle,
      distNm: Number((document.getElementById('sb-dist') as HTMLSelectElement).value),
      timeOfDay: (document.getElementById('sb-time') as HTMLSelectElement).value as SandboxOptions['timeOfDay'],
      weather: (document.getElementById('sb-weather') as HTMLSelectElement).value as WeatherPreset,
      failureMode: (document.getElementById('sb-fail') as HTMLSelectElement).value as SandboxOptions['failureMode'],
    });
    document.getElementById('btn-launch-sandbox')!.addEventListener('click', () => {
      this.callbacks.onSelectMission(buildCustomSandboxMission(readSandboxOpts()), false, this.activeMenuMode);
    });
    document.getElementById('btn-launch-sandbox-final')!.addEventListener('click', () => {
      this.callbacks.onSelectMission(buildCustomSandboxMission(readSandboxOpts()), true, this.activeMenuMode);
    });

    this.modeBtnFun.addEventListener('click', () => this.setMenuMode('FUN'));
    this.modeBtnHardcore.addEventListener('click', () => this.setMenuMode('HARDCORE'));

    document.getElementById('btn-toggle-sandbox')!.addEventListener('click', () => {
      const hidden = this.sandboxBody.classList.toggle('hidden');
      this.sandboxArrow.textContent = hidden ? '展开' : '收起';
    });

    // Zero-hesitation Quick Play button!
    document.getElementById('btn-quick-play')!.addEventListener('click', () => {
      const targetId = this.activeMenuMode === 'FUN' ? 8 : 5; // Fun -> Carrier Catapult to Lukla! Hardcore -> Cold Start ILS!
      const mission = MISSIONS.find((m) => m.id === targetId) || MISSIONS[0];
      this.callbacks.onSelectMission(mission, false, this.activeMenuMode);
    });
  }

  public showMenu(): void {
    this.menuOverlay.classList.remove('hidden');
    this.debriefOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.topHud.classList.add('hidden');
    this.bottomHud.classList.add('hidden');
    this.guidanceCard.classList.add('hidden');
    this.throttleGauge.classList.add('hidden');
    this.extHud.classList.add('hidden');
    this.qrhPanel.classList.add('hidden');
    this.intercomToast.classList.add('hidden');
    this.replayBar.classList.add('hidden');
    this.fpvBirdieEl.classList.add('hidden');
    this.mfdPopoutEl.classList.add('hidden');
    this.popoutMfdOpen = false;
    this.btnPopoutMfd.classList.remove('active-soft');
    this.lightningFlashEl.style.opacity = '0';
    this.frostOverlayEl.style.opacity = '0';
  }

  public showInFlight(): void {
    this.menuOverlay.classList.add('hidden');
    this.debriefOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.topHud.classList.remove('hidden');
    this.bottomHud.classList.remove('hidden');
    this.guidanceCard.classList.remove('hidden');
    this.throttleGauge.classList.remove('hidden');
    this.replayBar.classList.add('hidden');
    this.lastGuidanceUpdate = 0;
  }

  public setReplayModeUi(active: boolean): void {
    this.replayBar.classList.toggle('hidden', !active);
    this.debriefOverlay.classList.toggle('hidden', active);
    this.topHud.classList.toggle('hidden', active);
    this.bottomHud.classList.toggle('hidden', active);
    this.guidanceCard.classList.toggle('hidden', active);
    this.throttleGauge.classList.toggle('hidden', active);
    this.extHud.classList.add('hidden');
    this.qrhPanel.classList.add('hidden');
  }

  public updateReplayUi(
    cursorSec: number,
    durationSec: number,
    playing: boolean,
    speed: 0.5 | 1.0,
    camMode: ExteriorCamMode
  ): void {
    this.replayTimeEl.textContent = `${cursorSec.toFixed(1).padStart(4, '0')}s / ${durationSec.toFixed(1)}s`;
    this.replayScrubber.max = durationSec.toFixed(2);
    this.replayScrubber.value = cursorSec.toFixed(2);
    this.btnReplayPlay.textContent = playing ? '暂停' : '播放';
    this.btnReplaySpeed.textContent = speed === 0.5 ? '0.5× 慢放' : '1.0× 正常';
    this.replayCamBtns.forEach((b) => b.classList.toggle('active', b.dataset.rcam === camMode));
  }

  public setActiveCameraBtn(idx: number): void {
    this.camBtns.forEach((b, i) => b.classList.toggle('active', i === idx));
  }

  public setExteriorCamModeState(mode: ExteriorCamMode, wingSide: -1 | 1 = -1): void {
    this.extCamBtns.forEach((b) => b.classList.toggle('active', b.dataset.extcam === mode));
    this.extHorizonWrap.classList.toggle('hidden', mode !== 'CHASE');
    if (mode === 'CHASE') {
      this.extHint.textContent = '追尾环绕 · 右键 360° 环绕 · 滚轮缩放 · V 切换机位 · 1 返回驾驶舱';
    } else if (mode === 'WING') {
      const seat = wingSide === -1 ? '左舷 14A' : '右舷 14F';
      this.extHint.textContent = `客舱舷窗 (${seat}) · 再点按钮切左右舷 · 右键环视 · 滚轮变焦 · V 切换机位`;
    } else {
      this.extHint.textContent = '塔台/舰岛长焦追拍 · 滚轮拉近焦距 · V 切换机位 · 1 返回驾驶舱';
    }
  }

  public setYokeBtnState(hidden: boolean): void {
    this.btnToggleYoke.textContent = hidden ? '驾驶盘:隐' : '驾驶盘';
  }

  public togglePopoutMfd(force?: boolean): void {
    this.popoutMfdOpen = force !== undefined ? force : !this.popoutMfdOpen;
    this.mfdPopoutEl.classList.toggle('hidden', !this.popoutMfdOpen);
    this.btnPopoutMfd.classList.toggle('active-soft', this.popoutMfdOpen);
  }

  public updatePopoutMfd(
    pfdCanvas: HTMLCanvasElement,
    ndCanvas: HTMLCanvasElement,
    eicasCanvas: HTMLCanvasElement
  ): void {
    if (!this.popoutMfdOpen) return;
    this.popoutCtxL.drawImage(pfdCanvas, 0, 0, 512, 512);
    const rightSrc = this.popoutRightMode === 'ND' ? ndCanvas : eicasCanvas;
    this.popoutCtxR.drawImage(rightSrc, 0, 0, 512, 512);
  }

  public setAudioBtnState(muted: boolean): void {
    this.btnAudio.innerHTML = muted
      ? '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 6v4h3l4 3V3l-4 3h-3z"/><path d="M11.5 6l3 4M14.5 6l-3 4"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 6v4h3l4 3V3l-4 3h-3z"/><path d="M12 5.5a3.5 3.5 0 010 5"/></svg>';
  }

  public setTimeScaleState(scale: number): void {
    this.btnTimeScale.textContent = `${scale}× 速`;
    this.btnTimeScale.classList.toggle('fast-active', scale > 1);
  }

  public setGuidesState(on: boolean): void {
    this.btnGuides.textContent = on ? '引导框' : '引导关';
    this.btnGuides.classList.toggle('active-soft', on);
  }

  public setPaused(paused: boolean): void {
    this.pauseOverlay.classList.toggle('hidden', !paused);
  }

  public syncTuningUi(sens: number, rollAssist: number, fpvOn: boolean, ydOn: boolean): void {
    this.slSens.value = sens.toFixed(2);
    this.valSens.textContent = `${sens.toFixed(2)}×`;
    this.slRollAssist.value = rollAssist.toFixed(2);
    this.valRollAssist.textContent = `${Math.round(rollAssist * 100)}%`;
    this.btnToggleFpv.textContent = fpvOn ? 'FPV 航迹标: 开 (Y)' : 'FPV 航迹标: 关 (Y)';
    this.btnToggleFpv.classList.toggle('active-soft', fpvOn);
    this.btnToggleYd.textContent = ydOn ? 'YD 偏航阻尼: 开' : 'YD 偏航阻尼: 关';
    this.btnToggleYd.classList.toggle('active-soft', ydOn);
  }

  public updateFpvHud(s: AircraftState, camera: THREE.PerspectiveCamera, allowShow: boolean): void {
    const speedMs = Math.hypot(s.vx, s.vy, s.vz);
    if (!allowShow || !s.controls.fpvEnabled || s.onGround || speedMs < 18) {
      this.fpvBirdieEl.classList.add('hidden');
      return;
    }
    // Project distant 3D velocity ray (1800m ahead -> zero parallax!) onto screen
    this._fpvProj.set(
      s.x + (s.vx / speedMs) * 1800,
      s.y + (s.vy / speedMs) * 1800,
      s.z + (s.vz / speedMs) * 1800
    );
    this._fpvProj.project(camera);

    if (
      this._fpvProj.z >= 1 ||
      Math.abs(this._fpvProj.x) > 0.94 ||
      Math.abs(this._fpvProj.y) > 0.86
    ) {
      this.fpvBirdieEl.classList.add('hidden');
      return;
    }

    const px = (this._fpvProj.x * 0.5 + 0.5) * window.innerWidth;
    const py = (-this._fpvProj.y * 0.5 + 0.5) * window.innerHeight;
    this.fpvBirdieEl.classList.remove('hidden');
    this.fpvBirdieEl.style.left = `${px}px`;
    this.fpvBirdieEl.style.top = `${py}px`;

    const fpaDeg = THREE.MathUtils.radToDeg(s.flightPathPitchRad);
    const aligned = s.ilsInRange && Math.abs(s.locDevDots) < 0.35;
    this.fpvBirdieEl.classList.toggle('aligned', aligned);
    this.fpvFpaEl.textContent = `${fpaDeg >= 0 ? '+' : ''}${fpaDeg.toFixed(1)}°`;
  }

  public toggleQrh(force?: boolean): void {
    const show = force !== undefined ? force : this.qrhPanel.classList.contains('hidden');
    this.qrhPanel.classList.toggle('hidden', !show);
    this.lastQrhUpdate = 0;
  }

  private setQrhTab(tab: 'checklist' | 'emergency' | 'controls'): void {
    this.activeQrhTab = tab;
    const keys: Array<'checklist' | 'emergency' | 'controls'> = ['checklist', 'emergency', 'controls'];
    this.qrhTabBtns.forEach((b, i) => b.classList.toggle('active', keys[i] === tab));
    this.lastQrhUpdate = 0;
  }

  public updateGamepadStatus(connected: boolean, name: string): void {
    if (connected) {
      this.menuGamepadStatus.textContent = `🎮 已连接飞控外设: ${name.slice(0, 48)}（左摇杆飞控 / LT-RT 舵 / LB-RB 配平 / 十字键切视角）`;
    }
  }

  public updateInFlight(
    s: AircraftState,
    mission: MissionConfig,
    input: FlightInput,
    isExteriorView: boolean
  ): void {
    const ctrl = s.controls;

    // 1. Bottom Telemetry Capsules
    this.elIas.textContent = String(Math.round(s.displayedIasKts));
    this.elAlt.textContent = String(Math.round(s.altitudeFt));
    this.elVs.textContent = `${s.vsFpm >= 0 ? '+' : ''}${Math.round(s.vsFpm)}`;
    const hdg = ((Math.round(THREE.MathUtils.radToDeg(s.headingRad)) % 360) + 360) % 360;
    this.elHdg.textContent = String(hdg).padStart(3, '0');
    const pitchDeg = THREE.MathUtils.radToDeg(s.pitchRad);
    this.elPitch.textContent = `${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(1)}`;
    this.elN1.textContent = `${Math.round(s.engines[0].n1)}/${Math.round(s.engines[1].n1)}`;
    this.elFlap.textContent = `${Math.round(s.flapDeg)}°`;
    this.elTrim.textContent = `${ctrl.pitchTrimDeg >= 0 ? '+' : ''}${ctrl.pitchTrimDeg.toFixed(1)}°`;
    this.elGear.textContent = s.gearJammed ? '卡阻!' : s.gearPos > 0.95 ? '下放' : s.gearPos < 0.05 ? '收起' : '收放中';
    this.elBrk.textContent = ctrl.parkingBrake ? '驻车(P)' : input.brake > 0.1 ? '踩刹中' : '松开';
    this.elBrk.style.color = ctrl.parkingBrake ? '#fbbf24' : '#86efac';

    // 2. Left Vertical Throttle/Reverse Bar (avg throttle)
    const avgThr = (ctrl.throttleL + ctrl.throttleR) * 0.5;
    // Map -0.35..1.0 to 0%..100% height (0 is at 26%)
    if (avgThr >= 0) {
      const hPct = avgThr * 74;
      this.tgFill.style.bottom = '26%';
      this.tgFill.style.height = `${hPct}%`;
      this.tgFill.style.background = avgThr > 0.88 ? 'linear-gradient(0deg, #0ea5e9, #22c55e, #f59e0b)' : 'linear-gradient(0deg, #0ea5e9, #22c55e)';
      this.tgMarker.style.bottom = `${26 + hPct}%`;
      this.tgVal.textContent = `${Math.round(avgThr * 100)}%`;
      this.tgVal.style.color = '#e2e8f0';
    } else {
      const revPct = (Math.abs(avgThr) / 0.35) * 26;
      this.tgFill.style.bottom = `${26 - revPct}%`;
      this.tgFill.style.height = `${revPct}%`;
      this.tgFill.style.background = '#f59e0b';
      this.tgMarker.style.bottom = `${26 - revPct}%`;
      this.tgVal.textContent = 'REV';
      this.tgVal.style.color = '#fbbf24';
    }

    // 3. Exterior 3D View Minimal Horizon & Center Callout
    this.extHud.classList.toggle('hidden', !isExteriorView);
    if (isExteriorView) {
      const bankDeg = THREE.MathUtils.radToDeg(s.bankRad);
      const pitchPx = THREE.MathUtils.clamp(pitchDeg * 3.4, -70, 70);
      this.extHorizonLine.style.transform = `translateY(${pitchPx}px) rotate(${-bankDeg}deg)`;

      let calloutText = '';
      let danger = false;
      if (s.stalling || s.stallWarning) {
        calloutText = '⚠️ 失速警告！推杆低头 (W) + 推满油门 (R)';
        danger = true;
      } else if (s.onGround && ctrl.parkingBrake && avgThr > 0.25) {
        calloutText = '⚠️ 驻车刹车未松开！按 P 键松刹即可加速滑跑';
      } else if (s.onGround && !s.hasTakenOff && s.iasKts >= 122) {
        calloutText = '🛫 已达抬轮速度 VR！轻按 S 键柔和拉杆抬起机头';
      } else if (!s.onGround && s.aglFt < 450 && s.gearPos < 0.85 && s.vsFpm < -200) {
        calloutText = '🔴 未放起落架！立刻按 G 放下起落架';
        danger = true;
      } else if (!s.onGround && s.phase === 'LANDING' && s.aglFt < 60 && s.aglFt > 5) {
        calloutText = '🛬 接地拉平！轻拉 S 抬头 4° + 收光油门 (F)';
      }

      this.extCallout.classList.toggle('hidden', !calloutText);
      this.extCallout.classList.toggle('danger', danger);
      if (calloutText) this.extCallout.textContent = calloutText;
    }

    // Weather button & Lightning/Frost full-screen VFX overlays
    this.btnWeather.textContent = WEATHER_LABELS[s.activeWeather];
    this.lightningFlashEl.style.opacity = String(Math.min(0.68, s.lightningFlashIntensity * 0.68));
    this.frostOverlayEl.style.opacity = String(isExteriorView ? 0 : s.windshieldIceOpacity * 0.85);

    // 4. Input badge & ATC & Intercom
    if (input.inputSource === 'GAMEPAD') {
      this.inputBadge.textContent = '手柄';
    } else if (input.inputSource === 'VIRTUAL_YOKE') {
      this.inputBadge.textContent = '虚拟杆';
    } else {
      this.inputBadge.textContent = '键鼠';
    }

    this.atcText.textContent = s.atcMessage;
    this.btnAtcAck.classList.toggle('hidden', !s.atcPendingAck);
    this.atcBar.classList.toggle('urgent', s.atcPendingAck);

    if (s.intercomTimerSec > 0 && s.intercomMessage) {
      this.intercomToast.classList.remove('hidden');
      this.intercomText.textContent = s.intercomMessage;
    } else {
      this.intercomToast.classList.add('hidden');
    }

    // 5. Refresh Left Guidance Card (8 Hz for super crisp progress bars)
    const now = performance.now();
    if (now - this.lastGuidanceUpdate > 120) {
      this.lastGuidanceUpdate = now;
      this.renderGuidanceCard(s, mission);
    }

    // 6. Refresh QRH Kneeboard at 3 Hz when open
    if (!this.qrhPanel.classList.contains('hidden') && now - this.lastQrhUpdate > 320) {
      this.lastQrhUpdate = now;
      this.renderQrh(s);
    }
  }

  private renderGuidanceCard(s: AircraftState, mission: MissionConfig): void {
    const ctrl = s.controls;
    this.guidancePhasePill.textContent = PHASE_LABELS[s.phase];
    this.guidanceDest.textContent = `距终点 ${s.distToDestNm.toFixed(1)} NM · 方位 ${String(Math.round(s.bearingToDestDeg)).padStart(3, '0')}°`;

    // Active emergency quick action banner
    let alertHtml = '';
    let isCaution = false;
    if (s.engines[1].onFire) {
      alertHtml = '🔥 2号发火警！按 <b>2</b> 切顶板 → 点击拔出红柄 <b>FIRE 2</b> 灭火！';
    } else if (s.engines[1].firePrecursor) {
      alertHtml = '⚠️ 先兆：2号发滑油超温！做好按 2 拔 FIRE 2 准备';
      isCaution = true;
    } else if (s.genFaultActive) {
      alertHtml = '⚡ 主发电跳脱！按 <b>2</b> 切顶板 → 点 <b>MAIN PWR → APU</b>';
      isCaution = true;
    } else if (s.pitotIced || (s.inIcingZone && !ctrl.antiIce)) {
      alertHtml = '❄️ 结冰告警！按 <b>2</b> 切顶板 → 点击开启 <b>ANTI-ICE</b>';
      isCaution = true;
    } else if (s.fuelLeakLeftActive && !ctrl.fuelXfeed) {
      alertHtml = '⛽ 左翼漏油！按 <b>2</b> 切顶板 → 点击开启 <b>FUEL X-FEED</b>';
      isCaution = true;
    } else if (s.hydFaultActive && !ctrl.stbyHyd) {
      alertHtml = '🔧 液压失压卡轮！按 <b>2</b> 切顶板 → 点击开启 <b>STBY HYD</b>';
      isCaution = true;
    } else if (s.stalling || s.stallWarning) {
      alertHtml = '⚠️ 失速告警！轻按 <b>W</b> 低头 + 推油门 <b>R</b> 增速！';
    }

    this.guidanceAlert.classList.toggle('hidden', !alertHtml);
    this.guidanceAlert.classList.toggle('caution', isCaution);
    this.guidanceAlert.innerHTML = alertHtml;

    const makeStep = (title: string, status: string, state: 'done' | 'active' | 'todo', barPct?: number) => `
      <div class="g-step ${state}">
        <div class="g-step-top"><span>${state === 'done' ? '✔' : state === 'active' ? '▶' : '○'} ${title}</span><span>${status}</span></div>
        ${barPct !== undefined ? `<div class="g-bar"><div class="g-bar-fill" style="width:${Math.max(0, Math.min(100, barPct))}%"></div></div>` : ''}
      </div>
    `;

    const avgThrPct = Math.round(((ctrl.throttleL + ctrl.throttleR) * 0.5) * 100);
    const steps: string[] = [];

    if (s.phase === 'PREFLIGHT') {
      const pwrOk = ctrl.mainPwrMode !== 'OFF';
      const engOk = s.engines[0].running && s.engines[1].running;
      const flapOk = ctrl.flapDetent >= 1;
      steps.push(makeStep('按 2 开总电源 MAIN PWR', ctrl.mainPwrMode, pwrOk ? 'done' : 'active'));
      steps.push(
        makeStep(
          '按 3 拨双发 ENG 1/2 启动',
          engOk ? '双发就绪' : `N1 ${Math.round(s.engines[0].n1)}%`,
          engOk ? 'done' : pwrOk ? 'active' : 'todo',
          (s.engines[0].n1 / 22) * 100
        )
      );
      steps.push(makeStep('放起飞襟翼 15° (按 ]) + 外部灯', `${[0, 15, 30][ctrl.flapDetent]}°`, flapOk ? 'done' : engOk ? 'active' : 'todo'));
    } else if (s.phase === 'LINEUP' || s.phase === 'TAKEOFF') {
      if (s.catapultState === 'ARMED' || s.catapultState === 'FIRING') {
        steps.push(makeStep('航母蒸汽弹射：长按 R 推满油门', `${Math.max(0, avgThrPct)}%`, avgThrPct >= 88 ? 'done' : 'active', Math.max(0, avgThrPct)));
        steps.push(makeStep('按 K 键（或 P 松刹）点火 3.2G 弹射！', s.catapultState === 'FIRING' ? '🔥 弹射加速中!' : '已锁定待发射', s.catapultState === 'FIRING' ? 'done' : 'active'));
        steps.push(makeStep('冲出舰首轻按 S 拉起爬升', `${Math.round(s.iasKts)} kt`, s.hasTakenOff ? 'done' : 'todo', (s.iasKts / 145) * 100));
      } else {
        const brkOff = !ctrl.parkingBrake;
        const thrReady = avgThrPct >= 85;
        steps.push(makeStep('松开驻车刹车 (按 P 键)', brkOff ? '已松开' : '已锁死!', brkOff ? 'done' : 'active'));
        steps.push(
          makeStep(
            '长按 R 推油门至 90%+',
            `${Math.max(0, avgThrPct)}%`,
            thrReady ? 'done' : brkOff ? 'active' : 'todo',
            Math.max(0, avgThrPct)
          )
        );
        steps.push(
          makeStep(
            mission.departure.style === 'CLIFF_SLOPE' ? '冲下 -8° 悬崖拉起机头 (S)' : '加速至 128 kt 轻按 S 抬头',
            `${Math.round(s.iasKts)} / 128 kt`,
            s.hasTakenOff ? 'done' : thrReady ? 'active' : 'todo',
            (s.iasKts / 128) * 100
          )
        );
        steps.push(makeStep('按 5 可切外部 3D 看起飞姿态', ctrl.extLights ? '灯 ON' : '未开灯(2)', ctrl.extLights ? 'done' : 'todo'));
      }
    } else if (s.phase === 'CLIMB') {
      const gearUp = s.gearPos < 0.1;
      const flapsUp = ctrl.flapDetent === 0;
      steps.push(makeStep('收起起落架 (按 G 键)', gearUp ? '已收起' : '下放中', gearUp ? 'done' : 'active'));
      steps.push(makeStep('超 160 kt 收光襟翼 (按 [)', `${Math.round(s.flapDeg)}°`, flapsUp ? 'done' : gearUp ? 'active' : 'todo'));
      steps.push(
        makeStep(
          `爬升至巡航高度 ${mission.cruiseAltFt} ft`,
          `${Math.round(s.altitudeFt)} ft`,
          s.altitudeFt >= mission.cruiseAltFt - 400 ? 'done' : 'active',
          (s.altitudeFt / mission.cruiseAltFt) * 100
        )
      );
    } else if (s.phase === 'CRUISE') {
      steps.push(makeStep(`保持约 ${mission.cruiseAltFt} ft / 230 kt`, `${Math.round(s.altitudeFt)} ft`, 'active'));
      steps.push(makeStep('可按 1 点击 AP 自动驾驶稳飞', ctrl.apMaster ? 'AP ON' : '手飞中', ctrl.apMaster ? 'done' : 'todo'));
      steps.push(makeStep(`飞向 ${mission.arrival.name}`, `剩 ${s.distToDestNm.toFixed(1)} NM`, 'todo'));
    } else if (s.phase === 'DESCENT' || s.phase === 'GO_AROUND') {
      const spdLow = s.iasKts < 200;
      steps.push(makeStep('收油门(F)减速至 < 200 kt', `${Math.round(s.iasKts)} kt`, spdLow ? 'done' : 'active'));
      steps.push(makeStep('下高至 2,000 ft 对准跑道 090°', `${Math.round(s.altitudeFt)} ft`, s.altitudeFt < 2400 ? 'done' : 'active'));
      steps.push(makeStep('按 1 点击 APP 截获盲降下滑道', ctrl.appArmed ? '已预位' : '未预位', ctrl.appArmed ? 'done' : 'todo'));
    } else if (s.phase === 'APPROACH' || s.phase === 'LANDING') {
      const gearOk = s.gearPos > 0.95;
      const flapOk = ctrl.flapDetent === 2;
      const isCarrier = mission.arrival.style === 'CARRIER';
      const isDirt = mission.arrival.style === 'COUNTRY_ROAD';
      const isCliff = mission.arrival.style === 'CLIFF_SLOPE';
      steps.push(makeStep('放起落架确认三绿灯 (按 G)', gearOk ? '3 GREEN' : s.gearJammed ? '卡阻!' : '未放!', gearOk ? 'done' : 'active'));
      steps.push(makeStep('放满着陆襟翼 30° (按 ])', `${Math.round(s.flapDeg)}°`, flapOk ? 'done' : gearOk ? 'active' : 'todo'));
      steps.push(
        makeStep(
          isCarrier
            ? '对准摇晃航母甲板拦阻索 (132 kt)'
            : isCliff
              ? '对准雪山 +8° 悬崖上坡 (130 kt)'
              : isDirt
                ? s.cowsScattered
                  ? '奶牛已散！稳住窄土路降落'
                  : '⚠️ 路上有奶牛/拖拉机！可低空轰油门驱散'
                : '五边控速 ~132 kt 对准跑道',
          `${Math.round(s.iasKts)} kt`,
          Math.abs(s.iasKts - 132) < 16 ? 'done' : 'active'
        )
      );
      steps.push(
        makeStep(
          isCarrier ? '听 LSO 播报压上甲板挂索！' : isCliff ? '接地立刻满反推+刹车防撞山墙！' : '50ft 轻拉 S 拉平 + 收油门(F)',
          `离地 ${Math.round(s.aglFt)} ft`,
          s.aglFt < 120 ? 'active' : 'todo'
        )
      );
    } else if (s.phase === 'ROLLOUT') {
      if (s.arrestingWireCaught > 0) {
        steps.push(makeStep(`已勾住 CVN-77 第 ${s.arrestingWireCaught} 号拦阻索！`, '急停中', 'done'));
        steps.push(makeStep('保持机头居中等待甲板停稳', `${Math.round(s.groundSpeedKts)} kt`, s.groundSpeedKts < 15 ? 'done' : 'active'));
      } else {
        const revOn = ctrl.throttleL < -0.05 || ctrl.throttleR < -0.05;
        steps.push(makeStep('长按 F 拉起反推 REV 减速', revOn ? 'REV 展开' : '未开反推', revOn ? 'done' : 'active'));
        steps.push(makeStep('按住 B 键踩刹车停稳', `${Math.round(s.groundSpeedKts)} kt`, s.groundSpeedKts < 15 ? 'done' : 'active'));
      }
    }

    this.guidanceSteps.innerHTML = steps.join('');
  }

  private renderQrh(s: AircraftState): void {
    const ctrl = s.controls;

    if (this.activeQrhTab === 'checklist') {
      const row = (label: string, done: boolean, right: string) =>
        `<div class="chk-item ${done ? 'done' : 'todo'}"><span>${done ? '✔' : '○'} ${label}</span><span>${right}</span></div>`;

      this.qrhContent.innerHTML = `
        <div class="chk-group">
          <h4>1. 航前 20 秒快启 (视角 2 & 3)</h4>
          ${row('总电源 MAIN PWR (视角2)', ctrl.mainPwrMode !== 'OFF', ctrl.mainPwrMode)}
          ${row('左/右发主电门 RUN (视角3)', ctrl.eng1Master && ctrl.eng2Master, s.engines[0].running && s.engines[1].running ? '双发就绪' : '待启动')}
          ${row('起飞襟翼 15° (] 键或视角3)', ctrl.flapDetent >= 1, `${[0, 15, 30][ctrl.flapDetent]}°`)}
          ${row('起降外部灯 EXT LTS (视角2)', ctrl.extLights, ctrl.extLights ? 'ON' : 'OFF')}
          ${row('松开驻车刹车 (P 键或视角3)', !ctrl.parkingBrake, ctrl.parkingBrake ? 'SET' : 'OFF')}
        </div>
        <div class="chk-group">
          <h4>2. 起飞与爬升</h4>
          ${row('128 kt (VR) 柔和拉杆抬轮 (S)', s.hasTakenOff, '8°~12° 仰角')}
          ${row('正爬升率收起落架 (G)', !ctrl.gearLeverDown && s.hasTakenOff, s.gearPos < 0.1 ? 'UP' : 'DOWN')}
          ${row('160 kt 以上收光襟翼 ([)', ctrl.flapDetent === 0 && s.hasTakenOff, `${Math.round(s.flapDeg)}°`)}
          ${row('巡航可接通 AP + A/THR (视角1)', ctrl.apMaster, ctrl.apMaster ? 'AP ON' : '手飞')}
        </div>
        <div class="chk-group">
          <h4>3. 五边着陆前检查单</h4>
          ${row('速度 < 200 kt 放起落架三绿灯', ctrl.gearLeverDown && s.gearPos > 0.95 && s.hasTakenOff, s.gearJammed ? '卡阻!' : '3 GREEN')}
          ${row('放满着陆襟翼 30° (Vref 132 kt)', ctrl.flapDetent === 2 && s.hasTakenOff, `${Math.round(s.flapDeg)}°`)}
          ${row('减速板预位 ARMED (视角3)', ctrl.speedbrakeMode === 'ARMED', ctrl.speedbrakeMode)}
          ${row('接地后收油门拉入 REV 反推 + 刹车(B)', s.touchdownRecorded && ctrl.throttleL < -0.05, 'REV + B')}
        </div>
      `;
    } else if (this.activeQrhTab === 'emergency') {
      const cards: string[] = [];

      if (s.engines[1].onFire || s.engines[1].firePrecursor) {
        cards.push(`
          <div class="qrh-alert-card">
            <h5>🔥 2 号发动机过热 / 火警 (最高优先级)</h5>
            <ol>
              <li>切 <b>视角 2 (顶板)</b>，点击拔出红色发光 <b>FIRE 2 灭火拉柄</b>（自动断油灭火）。</li>
              <li>左发油门推至 80%+ 维持空速，微踩左舵 (Q/LT) 抵消偏航，正常单发落地。</li>
            </ol>
          </div>
        `);
      }
      if (s.pitotIced || (s.inIcingZone && !ctrl.antiIce)) {
        cards.push(`
          <div class="qrh-alert-card caution">
            <h5>❄️ 空速管与机翼结冰</h5>
            <ol>
              <li>切 <b>视角 2 (顶板)</b>，开启 <b>ANTI-ICE 全机防冰</b>。</li>
              <li>若 AP 跳脱，保持 3° 俯仰姿态与 65% N1 手飞约 15 秒等待融冰。</li>
            </ol>
          </div>
        `);
      }
      if (s.genFaultActive) {
        cards.push(`
          <div class="qrh-alert-card caution">
            <h5>⚡ 主发电机跳脱 (ND/EICAS 断电)</h5>
            <ol>
              <li>切 <b>视角 2 (顶板)</b>，将 <b>MAIN PWR</b> 点击切换至 <b>APU</b> 档瞬间恢复全屏供电。</li>
            </ol>
          </div>
        `);
      }
      if (s.fuelLeakLeftActive && !ctrl.fuelXfeed) {
        cards.push(`
          <div class="qrh-alert-card caution">
            <h5>⛽ 左翼燃油泄漏 / 横滚偏重</h5>
            <ol>
              <li>切 <b>视角 2 (顶板)</b>，点击打开 <b>FUEL X-FEED 燃油交输阀</b>平衡油量。</li>
            </ol>
          </div>
        `);
      }
      if (s.hydFaultActive && !ctrl.stbyHyd) {
        cards.push(`
          <div class="qrh-alert-card caution">
            <h5>🔧 主液压失压 / 起落架卡阻红灯</h5>
            <ol>
              <li>切 <b>视角 2 (顶板)</b>，点击开启 <b>STBY HYD 备用液压电泵</b>恢复操纵并解锁放轮。</li>
            </ol>
          </div>
        `);
      }

      if (cards.length === 0) {
        cards.push(`
          <div class="chk-group">
            <h4>✅ 当前无未处置特情</h4>
            <p style="color:#94a3b8;margin:4px 0;">以下为 RJ-200 19 键速查应急准则：</p>
            <p><b>火警</b>：顶板(2)一把拔出对应 <b>FIRE 1/2</b> 拉柄即可关车灭火。</p>
            <p><b>结冰</b>：顶板(2)开 <b>ANTI-ICE</b>。</p>
            <p><b>黑屏</b>：顶板(2) <b>MAIN PWR → APU</b>。</p>
            <p><b>漏油</b>：顶板(2)开 <b>FUEL X-FEED</b>。</p>
            <p><b>卡轮</b>：顶板(2)开 <b>STBY HYD</b>。</p>
            <p><b>五边风切变/进近不稳</b>：油门推满 100% 拉起 <b>复飞 (Go-Around)</b> 可获安全加分！</p>
          </div>
        `);
      }
      this.qrhContent.innerHTML = cards.join('');
    } else {
      this.qrhContent.innerHTML = `
        <div class="chk-group">
          <h4>🎥 5 大视角切换</h4>
          <p><b>1</b> 主仪表 | <b>2</b> 顶板 6 大开关 | <b>3</b> 油门台 | <b>4</b> 窗外目视 | <b>5</b> 外部 3D 第三视角<br/>
          在 <b>5 外部 3D 视角</b>下：右键拖动 360° 环绕观察飞机，滚轮拉近拉远，按 <b>V</b> 重置视角。</p>
        </div>
        <div class="chk-group">
          <h4>🎮 手柄 / USB 飞行摇杆 (推荐最佳体验)</h4>
          <p><b>左摇杆</b>：连续比例俯仰 / 横滚<br/>
          <b>LT / RT</b>：方向舵与地面转向（同踩=最大刹车）<br/>
          <b>LB / RB</b>：俯仰配平轮微调 | <b>Y / A</b>：增减油门（落地长按 A 进反推）<br/>
          <b>X / B</b>：收 / 放三档襟翼 | <b>十字键</b>：瞬切驾驶舱视角 | <b>R3</b>：准星点舱</p>
        </div>
        <div class="chk-group">
          <h4>🖱️ 键鼠操作</h4>
          <p><b>Space 空格</b>：切换「鼠标虚拟操纵盘」↔「鼠标点舱」<br/>
          <b>P</b>：驻车刹车 | <b>R/F</b>：油门/反推 | <b>S/W</b>：抬头/低头 | <b>A/D</b>：滚转<br/>
          <b>Q/E</b>：方向舵 | <b>Z/X</b>：配平 | <b>B</b>：脚刹 | <b>G</b>：起落架 | <b>[/]</b>：襟翼</p>
        </div>
      `;
    }
  }

  public showDebrief(report: FdmReport, mission: MissionConfig, hasReplayClip = false): void {
    this.debriefOverlay.classList.remove('hidden');
    this.replayBar.classList.add('hidden');
    this.qrhPanel.classList.add('hidden');
    this.intercomToast.classList.add('hidden');
    this.extHud.classList.add('hidden');
    this.btnWatchReplay.classList.toggle('hidden', !hasReplayClip);

    this.debriefTitle.textContent = report.crashed ? '航班事故调查报告' : `${mission.title} — 圆满停稳`;
    this.debriefSubtitle.textContent = report.crashed
      ? `事故原因：${report.crashReason}`
      : `总飞行时长 ${Math.floor(report.flightTimeSec / 60)}分${report.flightTimeSec % 60}秒 · 综合得分 ${report.totalScore} / 100`;

    this.debriefGrade.textContent = report.grade;
    this.debriefGrade.className = 'grade-stamp';
    if (report.grade === 'F' || report.grade === 'D') this.debriefGrade.classList.add('fail');
    else if (report.grade === 'C' || report.grade === 'B') this.debriefGrade.classList.add('warn');

    this.debriefMetrics.innerHTML = `
      <div class="metric-box"><div class="m-label">接地垂直速度 (Touchdown)</div><div class="m-val">${report.touchdownVsFpm} fpm</div></div>
      <div class="metric-box"><div class="m-label">跑道中线偏差</div><div class="m-val">${Math.abs(report.touchdownCenterlineM).toFixed(1)} m</div></div>
      <div class="metric-box"><div class="m-label">接地区纵向误差</div><div class="m-val">${report.touchdownZoneErrM >= 0 ? '+' : ''}${report.touchdownZoneErrM} m</div></div>
      <div class="metric-box"><div class="m-label">最大过载 / 最大坡度</div><div class="m-val">${report.maxG.toFixed(2)}G / ${report.maxBankDeg}°</div></div>
      <div class="metric-box"><div class="m-label">特情排障完成</div><div class="m-val">${report.failuresResolved} / ${report.failuresTotal}</div></div>
      <div class="metric-box"><div class="m-label">专业复飞次数</div><div class="m-val">${report.goAroundCount} 次</div></div>
    `;

    if (report.events.length === 0) {
      this.debriefEvents.innerHTML = '<div style="color:#86efac;">全程无任何违规扣分，飞行品质无可挑剔！</div>';
    } else {
      this.debriefEvents.innerHTML = report.events
        .map((e) => {
          const col = e.category === 'BONUS' ? '#86efac' : e.category === 'PENALTY' ? '#fca5a5' : '#cbd5e1';
          const mm = String(Math.floor(e.timeSec / 60)).padStart(2, '0');
          const ss = String(Math.floor(e.timeSec % 60)).padStart(2, '0');
          return `<div style="color:${col}">[${mm}:${ss}] ${e.text}</div>`;
        })
        .join('');
    }

    const hasNext = mission.id < MISSIONS.length;
    this.btnNextMission.classList.toggle('hidden', !hasNext || report.crashed);
  }
}
