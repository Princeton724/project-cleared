import { AircraftState } from '../core/types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private eng1Osc: OscillatorNode | null = null;
  private eng2Osc: OscillatorNode | null = null;
  private eng1Gain: GainNode | null = null;
  private eng2Gain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private alarmTimer = 0;
  public muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.35;
    this.masterGain.connect(this.ctx.destination);

    // Dual turbofan turbine oscillators (sawtooth + lowpass = authentic fan whine/hum)
    const engFilter = this.ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 420;
    engFilter.connect(this.masterGain);

    this.eng1Gain = this.ctx.createGain();
    this.eng1Gain.gain.value = 0;
    this.eng1Gain.connect(engFilter);

    this.eng1Osc = this.ctx.createOscillator();
    this.eng1Osc.type = 'sawtooth';
    this.eng1Osc.frequency.value = 70;
    this.eng1Osc.connect(this.eng1Gain);
    this.eng1Osc.start();

    this.eng2Gain = this.ctx.createGain();
    this.eng2Gain.gain.value = 0;
    this.eng2Gain.connect(engFilter);

    this.eng2Osc = this.ctx.createOscillator();
    this.eng2Osc.type = 'sawtooth';
    this.eng2Osc.frequency.value = 73; // Slight natural twin-engine beat frequency
    this.eng2Osc.connect(this.eng2Gain);
    this.eng2Osc.start();

    // Aerodynamic Wind / Reverse Thrust Noise Buffer
    const bufSize = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = noiseBuf;
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 350;
    this.windFilter.Q.value = 0.8;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    noiseSrc.start();

    this.initialized = true;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.35, this.ctx.currentTime, 0.04);
    }
  }

  public playClick(pitchHz = 950, duration = 0.03): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.35, t + duration);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration);
  }

  public playBeep(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.22): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + dur);
  }

  public playThunder(intensity = 0.8): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220 + intensity * 260, t);
    filter.frequency.exponentialRampToValueAtTime(48, t + 2.8);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.55 * intensity, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.28 * intensity, t + 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3.1);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 3.2);
  }

  public playHailImpact(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const baseHz = 1400 + Math.random() * 1900;
    osc.frequency.setValueAtTime(baseHz, t);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.25, t + 0.022);
    g.gain.setValueAtTime(0.11 + Math.random() * 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.025);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.028);
  }

  public playCableCatch(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    // Heavy metallic arresting cable snap & hydraulic brake whine
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.65);
    g.gain.setValueAtTime(0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.8);
  }

  public playCatapultLaunch(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    // Explosive steam hiss + pneumatic shuttle roar!
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(750, t);
    filter.frequency.exponentialRampToValueAtTime(2200, t + 1.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.55, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.5);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 2.6);
  }

  public playMetalScrape(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    // Heavy metallic impact thud + screeching high-frequency tarmac scrape!
    const impactOsc = this.ctx.createOscillator();
    const impactGain = this.ctx.createGain();
    impactOsc.type = 'sawtooth';
    impactOsc.frequency.setValueAtTime(165, t);
    impactOsc.frequency.exponentialRampToValueAtTime(42, t + 0.35);
    impactGain.gain.setValueAtTime(0.45, t);
    impactGain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    impactOsc.connect(impactGain);
    impactGain.connect(this.masterGain);
    impactOsc.start(t);
    impactOsc.stop(t + 0.4);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, t);
    bp.Q.setValueAtTime(4.2, t);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.75);
  }

  public speakGpws(code: string): void {
    if (this.muted) return;
    const map: Record<string, string> = {
      ALT_500: 'Five hundred',
      ALT_200: 'Two hundred',
      ALT_100: 'One hundred',
      ALT_50: 'Fifty',
      ALT_40: 'Forty',
      ALT_30: 'Thirty',
      ALT_20: 'Twenty',
      ALT_10: 'Ten',
      RETARD: 'Retard, retard',
      TOO_LOW_GEAR: 'Too low, gear',
      PULL_UP: 'Pull up, pull up',
      SINK_RATE: 'Sink rate',
      WINDSHEAR: 'Windshear, windshear, go around',
      FIRE: 'Engine two fire',
      CONFIG: 'Takeoff configuration warning',
      CAUTION: '',
    };

    if (code === 'CAUTION') {
      this.playBeep(740, 0.22, 'triangle', 0.25);
      return;
    }
    if (code === 'CABLE_CATCH') {
      this.playCableCatch();
      return;
    }
    if (code === 'CATAPULT') {
      this.playCatapultLaunch();
      return;
    }
    if (code === 'SCRAPE') {
      this.playMetalScrape();
      return;
    }
    if (code === 'FIRE' || code === 'PULL_UP' || code === 'WINDSHEAR') {
      this.playBeep(920, 0.14, 'square', 0.22);
      setTimeout(() => this.playBeep(680, 0.14, 'square', 0.22), 160);
    }

    const phrase = map[code];
    if (phrase && 'speechSynthesis' in window) {
      try {
        const u = new SpeechSynthesisUtterance(phrase);
        u.lang = 'en-US';
        u.rate = 1.15;
        u.pitch = 0.85;
        u.volume = 0.85;
        window.speechSynthesis.speak(u);
      } catch {
        // Ignore browser speech errors gracefully
      }
    }
  }

  public update(s: AircraftState, dt: number): void {
    // Process queued GPWS events
    while (s.pendingGpws.length > 0) {
      const code = s.pendingGpws.shift()!;
      this.speakGpws(code);
    }

    if (!this.ctx || !this.initialized) return;
    const t = this.ctx.currentTime;

    // Engine hum tracks N1 smoothly
    const e1 = s.engines[0].n1;
    const e2 = s.engines[1].n1;
    if (this.eng1Osc && this.eng1Gain) {
      this.eng1Osc.frequency.setTargetAtTime(55 + e1 * 1.9, t, 0.08);
      this.eng1Gain.gain.setTargetAtTime(e1 > 2 ? 0.04 + (e1 / 100) * 0.12 : 0, t, 0.08);
    }
    if (this.eng2Osc && this.eng2Gain) {
      this.eng2Osc.frequency.setTargetAtTime(57 + e2 * 1.92, t, 0.08);
      this.eng2Gain.gain.setTargetAtTime(e2 > 2 ? 0.04 + (e2 / 100) * 0.12 : 0, t, 0.08);
    }

    // Wind + Reverse roar
    if (this.windGain && this.windFilter) {
      const revActive = (s.controls.throttleL < -0.05 || s.controls.throttleR < -0.05) && s.onGround;
      const airFactor = Math.min(1, (s.iasKts / 260) ** 1.8);
      const dragExtra = s.gearPos * 0.08 + s.speedbrakePos * 0.1 + (revActive ? 0.25 : 0);
      this.windGain.gain.setTargetAtTime(airFactor * 0.18 + dragExtra, t, 0.08);
      this.windFilter.frequency.setTargetAtTime(220 + s.iasKts * 3.2 + (revActive ? 280 : 0), t, 0.08);
    }

    // Repeating Master Warning / Stall / AP Disconnect alarms
    this.alarmTimer += dt;
    if (s.apDisconnectAlarmTimer > 0 && this.alarmTimer > 0.22) {
      this.alarmTimer = 0;
      this.playBeep(s.flightTimeSec % 0.44 < 0.22 ? 880 : 660, 0.15, 'sawtooth', 0.2);
    } else if (s.stallWarning && this.alarmTimer > 0.14) {
      this.alarmTimer = 0;
      // Stick shaker rattle
      this.playClick(160, 0.06);
    } else if (s.controls.masterWarnLit && this.alarmTimer > 0.65) {
      this.alarmTimer = 0;
      this.playBeep(960, 0.14, 'square', 0.15);
    } else if (s.overspeed && this.alarmTimer > 0.18) {
      this.alarmTimer = 0;
      this.playClick(1600, 0.025);
    }
  }
}
