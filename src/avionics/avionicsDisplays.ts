import * as THREE from 'three';
import { AircraftState, MissionConfig } from '../core/types';
import { FT_TO_M, NM_TO_M } from '../scenarios/missions';

function wrapDeg(d: number): number {
  let r = d % 360;
  if (r < 0) r += 360;
  return r;
}

/**
 * High-Resolution (1024x1024 HiDPI) Aviation Glass-Cockpit Display Renderer:
 * - PFD: 5-Column FMA, Speed Trend Vector, Target-vs-Actual ΔSPD / ΔALT Comparison Badges,
 *   Green FPV Velocity Vector, Slip/Skid Trapezoid, Digital + Pointer V/S, RA & BARO QNH.
 * - ND + VSD: Dynamic 5/10/20/40 NM Heading-Up Plan Radar + Weather Cells + Wind Vector Arrow
 *   + Dedicated Bottom Vertical Situation Display (VSD) plotting real-time aircraft vs 3° Glideslope!
 * - EICAS: Dual N1 Arcs with Commanded Throttle Carets, Target-vs-Actual System Bars, Autobrake & Chrono.
 * - MCP 7-Segment LED Strip: Live glowing amber/emerald digital readouts directly on the 3D glareshield.
 * - ISFD: Independent Standby Attitude / Speed / Altitude instrument (survives Secondary Bus failure).
 */
export class AvionicsDisplays {
  public pfdCanvas: HTMLCanvasElement;
  public ndCanvas: HTMLCanvasElement;
  public eicasCanvas: HTMLCanvasElement;
  public mcpLedCanvas: HTMLCanvasElement;
  public isfdCanvas: HTMLCanvasElement;

  public pfdTexture: THREE.CanvasTexture;
  public ndTexture: THREE.CanvasTexture;
  public eicasTexture: THREE.CanvasTexture;
  public mcpLedTexture: THREE.CanvasTexture;
  public isfdTexture: THREE.CanvasTexture;

  private pfdCtx: CanvasRenderingContext2D;
  private ndCtx: CanvasRenderingContext2D;
  private eicasCtx: CanvasRenderingContext2D;
  private mcpLedCtx: CanvasRenderingContext2D;
  private isfdCtx: CanvasRenderingContext2D;

  private frameCounter = 0;
  private prevIas = 0;
  private iasAccelKtsPerSec = 0;

  constructor(maxAnisotropy = 16) {
    // 1024x1024 native backing canvases (drawn on crisp 512x512 logical grid scaled 2x!)
    this.pfdCanvas = this.createCanvas(1024, 1024);
    this.ndCanvas = this.createCanvas(1024, 1024);
    this.eicasCanvas = this.createCanvas(1024, 1024);
    this.mcpLedCanvas = this.createCanvas(1024, 128);
    this.isfdCanvas = this.createCanvas(512, 512);

    this.pfdCtx = this.pfdCanvas.getContext('2d')!;
    this.ndCtx = this.ndCanvas.getContext('2d')!;
    this.eicasCtx = this.eicasCanvas.getContext('2d')!;
    this.mcpLedCtx = this.mcpLedCanvas.getContext('2d')!;
    this.isfdCtx = this.isfdCanvas.getContext('2d')!;

    // Scale logical 512x512 coordinates -> crisp 1024x1024 retina raster!
    this.pfdCtx.scale(2, 2);
    this.ndCtx.scale(2, 2);
    this.eicasCtx.scale(2, 2);

    this.pfdTexture = new THREE.CanvasTexture(this.pfdCanvas);
    this.ndTexture = new THREE.CanvasTexture(this.ndCanvas);
    this.eicasTexture = new THREE.CanvasTexture(this.eicasCanvas);
    this.mcpLedTexture = new THREE.CanvasTexture(this.mcpLedCanvas);
    this.isfdTexture = new THREE.CanvasTexture(this.isfdCanvas);

    for (const tex of [
      this.pfdTexture,
      this.ndTexture,
      this.eicasTexture,
      this.mcpLedTexture,
      this.isfdTexture,
    ]) {
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = Math.min(16, maxAnisotropy);
      tex.colorSpace = THREE.SRGBColorSpace;
    }
  }

  private createCanvas(w: number, h: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  public update(s: AircraftState, mission: MissionConfig): void {
    this.frameCounter++;
    // Smooth 10-second airspeed trend estimate
    const rawAccel = (s.displayedIasKts - this.prevIas) * 60;
    this.prevIas = s.displayedIasKts;
    this.iasAccelKtsPerSec += (THREE.MathUtils.clamp(rawAccel, -12, 12) - this.iasAccelKtsPerSec) * 0.08;

    // PFD & MCP LED strip every frame for crisp attitude & knob feedback
    this.drawPfd(s);
    this.pfdTexture.needsUpdate = true;

    if (this.frameCounter % 2 === 0) {
      this.drawNd(s, mission);
      this.ndTexture.needsUpdate = true;
      this.drawMcpLeds(s);
      this.mcpLedTexture.needsUpdate = true;
    } else {
      this.drawEicas(s);
      this.eicasTexture.needsUpdate = true;
      this.drawIsfd(s);
      this.isfdTexture.needsUpdate = true;
    }
  }

  private drawOfflineScreen(ctx: CanvasRenderingContext2D, title: string, msg: string): void {
    ctx.fillStyle = '#04070d';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, 496, 496);
    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 236);
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 18px Consolas, monospace';
    ctx.fillText(msg, 256, 276);
  }

  private drawPfd(s: AircraftState): void {
    const ctx = this.pfdCtx;
    if (!s.elecMainBusOk) {
      this.drawOfflineScreen(ctx, 'PFD NO POWER', 'SET MAIN PWR ON (VIEW 2)');
      return;
    }

    const ctrl = s.controls;
    ctx.fillStyle = '#050911';
    ctx.fillRect(0, 0, 512, 512);

    // --- 1. Artificial Horizon (center 240, 246, wider 232x232) ---
    const cx = 240;
    const cy = 246;
    const hw = 118;
    const hh = 118;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - hw, cy - hh, hw * 2, hh * 2, 12);
    ctx.clip();

    const pitchDeg = THREE.MathUtils.radToDeg(s.pitchRad);
    const bankRad = s.bankRad;
    const pxPerDeg = 5.4;

    ctx.translate(cx, cy);
    ctx.rotate(-bankRad);

    // Rich aviation Sky & Ground gradients
    const pitchOffset = pitchDeg * pxPerDeg;
    const skyGrad = ctx.createLinearGradient(0, -300 + pitchOffset, 0, pitchOffset);
    skyGrad.addColorStop(0, '#0a3d82');
    skyGrad.addColorStop(1, '#1d74c8');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-300, -400 + pitchOffset, 600, 400);

    const gndGrad = ctx.createLinearGradient(0, pitchOffset, 0, 300 + pitchOffset);
    gndGrad.addColorStop(0, '#7c4a1d');
    gndGrad.addColorStop(1, '#3d220b');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-300, pitchOffset, 600, 400);

    // Crisp Horizon Line
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-220, pitchOffset);
    ctx.lineTo(220, pitchOffset);
    ctx.stroke();

    // Pitch ladder every 5 deg (clean dual-side numerals every 10 deg)
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 1.9;
    for (let deg = -30; deg <= 30; deg += 5) {
      if (deg === 0) continue;
      const y = pitchOffset - deg * pxPerDeg;
      const halfLen = deg % 10 === 0 ? 40 : 18;
      ctx.beginPath();
      ctx.moveTo(-halfLen, y);
      ctx.lineTo(halfLen, y);
      ctx.stroke();
      if (deg % 10 === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(deg)), -halfLen - 5, y + 4);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(deg)), halfLen + 5, y + 4);
      }
    }

    // Flight Director (Magenta Crosshairs — obeys FD switch!)
    if (ctrl.fdEnabled && (ctrl.apMaster || ctrl.hdgHold || ctrl.lnavArmed || ctrl.altHold || ctrl.vsHold || ctrl.appArmed)) {
      const fdY = (pitchDeg - s.fdPitchDeg) * pxPerDeg;
      const fdX = THREE.MathUtils.clamp((s.fdBankDeg - THREE.MathUtils.radToDeg(bankRad)) * 2.2, -72, 72);
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-58, fdY);
      ctx.lineTo(58, fdY);
      ctx.moveTo(fdX, -58);
      ctx.lineTo(fdX, 58);
      ctx.stroke();
    }

    ctx.restore();

    // Horizon bezel stroke
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(cx - hw, cy - hh, hw * 2, hh * 2, 12);
    ctx.stroke();

    // Bank angle arc & moving roll pointer + slip/skid trapezoid!
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.8;
    const bankR = 104;
    ctx.beginPath();
    ctx.arc(0, 0, bankR, -Math.PI * 0.78, -Math.PI * 0.22);
    ctx.stroke();
    for (const deg of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) {
      const a = -Math.PI / 2 + THREE.MathUtils.degToRad(deg);
      const inner = deg % 30 === 0 ? bankR - 8 : bankR - 5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * bankR, Math.sin(a) * bankR);
      ctx.stroke();
    }
    // Rotating bank triangle + slip skid bar
    ctx.rotate(-bankRad);
    ctx.fillStyle = Math.abs(THREE.MathUtils.radToDeg(bankRad)) > 32 ? '#f59e0b' : '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(0, -bankR + 2);
    ctx.lineTo(-6, -bankR + 12);
    ctx.lineTo(6, -bankR + 12);
    ctx.closePath();
    ctx.fill();
    const slipPx = THREE.MathUtils.clamp(s.slipDeg * 2.2, -16, 16);
    ctx.fillRect(slipPx - 6, -bankR + 14, 12, 4);
    ctx.restore();

    // Fixed Aircraft Symbol (crisp yellow/black chevron wings)
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(cx - 56, cy);
    ctx.lineTo(cx - 18, cy);
    ctx.lineTo(cx - 18, cy + 10);
    ctx.moveTo(cx + 56, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.lineTo(cx + 18, cy + 10);
    ctx.stroke();

    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(cx - 56, cy);
    ctx.lineTo(cx - 18, cy);
    ctx.lineTo(cx - 18, cy + 10);
    ctx.moveTo(cx + 56, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.lineTo(cx + 18, cy + 10);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - 4, cy - 4, 8, 8);

    // Authentic Green Flight Path Vector ("FPV Birdie") on PFD Attitude Display!
    if (ctrl.fpvEnabled && !s.onGround && s.groundSpeedKts > 25) {
      const fpvPitchDeg = THREE.MathUtils.radToDeg(s.flightPathPitchRad);
      const fpvX = cx + THREE.MathUtils.clamp(s.trackDriftDeg * 4.4, -92, 92);
      const fpvY = cy + THREE.MathUtils.clamp((pitchDeg - fpvPitchDeg) * pxPerDeg, -88, 88);
      ctx.save();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(fpvX, fpvY, 7.5, 0, Math.PI * 2);
      ctx.moveTo(fpvX - 20, fpvY);
      ctx.lineTo(fpvX - 7.5, fpvY);
      ctx.moveTo(fpvX + 7.5, fpvY);
      ctx.lineTo(fpvX + 20, fpvY);
      ctx.moveTo(fpvX, fpvY - 7.5);
      ctx.lineTo(fpvX, fpvY - 16);
      ctx.stroke();
      ctx.restore();
    }

    // --- 2. Left Airspeed Tape with Speed Trend Vector & Target-vs-Actual ΔSPD Badge ---
    const spdX = 12;
    const spdW = 88;
    const tapeTop = 104;
    const tapeH = 290;
    ctx.fillStyle = 'rgba(12, 20, 36, 0.94)';
    ctx.fillRect(spdX, tapeTop, spdW, tapeH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(spdX, tapeTop, spdW, tapeH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(spdX, tapeTop, spdW, tapeH);
    ctx.clip();

    const dispSpd = s.displayedIasKts;
    const pxPerKt = 2.65;
    const spdCenterY = tapeTop + tapeH * 0.5;

    // Stall band (red) & Overspeed barber pole
    const stallKts = s.flapDeg > 20 ? 112 : s.flapDeg > 5 ? 124 : 138;
    const stallY = spdCenterY + (dispSpd - stallKts) * pxPerKt;
    ctx.fillStyle = 'rgba(239, 68, 68, 0.78)';
    ctx.fillRect(spdX + spdW - 9, stallY, 9, 300);

    const vMax = s.flapDeg > 20 ? 165 : s.flapDeg > 5 ? 205 : 280;
    const vmaxY = spdCenterY - (vMax - dispSpd) * pxPerKt;
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(spdX + spdW - 9, vmaxY - 300, 9, 300);

    // Speed ticks (bolder, easier to read!)
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 15px Consolas, monospace';
    ctx.textAlign = 'right';
    const minKt = Math.max(0, Math.floor((dispSpd - 65) / 10) * 10);
    const maxKt = Math.ceil((dispSpd + 65) / 10) * 10;
    for (let k = minKt; k <= maxKt; k += 10) {
      const y = spdCenterY - (k - dispSpd) * pxPerKt;
      ctx.beginPath();
      ctx.moveTo(spdX + spdW - 18, y);
      ctx.lineTo(spdX + spdW, y);
      ctx.stroke();
      if (k % 20 === 0) {
        ctx.fillText(String(k), spdX + spdW - 22, y + 5);
      }
    }

    // 10-Second Speed Trend Prediction Vector (shows exact future speed in 10s!)
    if (Math.abs(this.iasAccelKtsPerSec) > 0.35) {
      const trendPx = THREE.MathUtils.clamp(this.iasAccelKtsPerSec * 10 * pxPerKt, -120, 120);
      const tx = spdX + spdW - 13;
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(tx, spdCenterY);
      ctx.lineTo(tx, spdCenterY - trendPx);
      ctx.stroke();
      ctx.fillStyle = '#e879f9';
      const dir = trendPx > 0 ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(tx, spdCenterY - trendPx + dir * 6);
      ctx.lineTo(tx - 4.5, spdCenterY - trendPx);
      ctx.lineTo(tx + 4.5, spdCenterY - trendPx);
      ctx.closePath();
      ctx.fill();
    }

    // Selected SPD Cyan Bug
    const bugY = spdCenterY - (ctrl.spdSelected - dispSpd) * pxPerKt;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(spdX + spdW, bugY);
    ctx.lineTo(spdX + spdW - 13, bugY - 8);
    ctx.lineTo(spdX + spdW - 13, bugY + 8);
    ctx.closePath();
    ctx.fill();

    // Vref / VR green marker
    const vMarker = s.hasTakenOff ? 132 : 128;
    const vLabel = s.hasTakenOff ? 'VREF' : 'VR';
    const vY = spdCenterY - (vMarker - dispSpd) * pxPerKt;
    ctx.fillStyle = '#22c55e';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(vLabel, spdX + 4, vY + 4);
    ctx.restore();

    // High-Contrast Digital IAS Box
    ctx.fillStyle = s.pitotIced ? '#7f1d1d' : '#020617';
    ctx.strokeStyle = s.pitotIced ? '#ef4444' : '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.fillRect(spdX - 2, spdCenterY - 21, spdW - 4, 42);
    ctx.strokeRect(spdX - 2, spdCenterY - 21, spdW - 4, 42);
    ctx.fillStyle = s.pitotIced ? '#fca5a5' : '#ffffff';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(dispSpd)).padStart(3, '0'), spdX + 40, spdCenterY + 9);

    // Target SPD Header + Instant ΔSPD Comparison Pill!
    ctx.fillStyle = '#0c1c30';
    ctx.fillRect(spdX, tapeTop - 28, spdW, 24);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(spdX, tapeTop - 28, spdW, 24);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.fillText(`${Math.round(ctrl.spdSelected)} KT`, spdX + spdW * 0.5, tapeTop - 10);

    const refSpd = s.phase === 'APPROACH' || s.phase === 'LANDING' ? 132 : ctrl.spdSelected;
    const spdErr = Math.round(dispSpd - refSpd);
    const spdOk = Math.abs(spdErr) <= 6;
    ctx.fillStyle = spdOk ? '#14532d' : Math.abs(spdErr) > 15 ? '#7f1d1d' : '#78350f';
    ctx.fillRect(spdX, tapeTop + tapeH + 4, spdW, 22);
    ctx.fillStyle = spdOk ? '#86efac' : Math.abs(spdErr) > 15 ? '#fecaca' : '#fde68a';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.fillText(spdOk ? 'ON SPD' : `Δ${spdErr > 0 ? '+' : ''}${spdErr} KT`, spdX + spdW * 0.5, tapeTop + tapeH + 19);

    // --- 3. Right Altitude Tape + Target ΔALT Pill + Digital/Pointer V/S ---
    const altX = 374;
    const altW = 88;
    ctx.fillStyle = 'rgba(12, 20, 36, 0.94)';
    ctx.fillRect(altX, tapeTop, altW, tapeH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(altX, tapeTop, altW, tapeH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(altX, tapeTop, altW, tapeH);
    ctx.clip();

    const baroOffsetFt = (ctrl.baroHpa - 1013) * 28;
    const altFt = s.altitudeFt + baroOffsetFt;
    const pxPerFt = 0.145;
    const altCenterY = tapeTop + tapeH * 0.5;
    const minAlt = Math.floor((altFt - 1100) / 200) * 200;
    const maxAlt = Math.ceil((altFt + 1100) / 200) * 200;
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.textAlign = 'left';
    for (let a = minAlt; a <= maxAlt; a += 200) {
      if (a < 0) continue;
      const y = altCenterY - (a - altFt) * pxPerFt;
      ctx.beginPath();
      ctx.moveTo(altX, y);
      ctx.lineTo(altX + 12, y);
      ctx.stroke();
      if (a % 400 === 0) {
        ctx.fillText(String(a), altX + 16, y + 5);
      }
    }

    // Selected ALT cyan bug
    const altBugY = altCenterY - (ctrl.altSelected - altFt) * pxPerFt;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(altX, altBugY - 7, 13, 14);
    ctx.restore();

    // High-Contrast Digital Altitude Box
    ctx.fillStyle = '#020617';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.fillRect(altX + 2, altCenterY - 21, altW, 42);
    ctx.strokeRect(altX + 2, altCenterY - 21, altW, 42);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 23px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(altFt)), altX + altW * 0.5 + 2, altCenterY + 8);

    // Selected ALT Cyan Box + BARO QNH / STD Pill below tape
    ctx.fillStyle = '#0c1c30';
    ctx.fillRect(altX, tapeTop - 28, altW, 24);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(altX, tapeTop - 28, altW, 24);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.fillText(`${Math.round(ctrl.altSelected)}`, altX + altW * 0.5, tapeTop - 10);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(altX, tapeTop + tapeH + 4, altW, 22);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(altX, tapeTop + tapeH + 4, altW, 22);
    ctx.fillStyle = ctrl.baroHpa === 1013 ? '#38bdf8' : '#facc15';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.fillText(ctrl.baroHpa === 1013 ? 'STD 1013' : `QNH ${ctrl.baroHpa}`, altX + altW * 0.5, tapeTop + tapeH + 19);

    // Upgraded Vertical Speed Indicator (Scale + Needle + Numeric Readout!)
    const vsiX = 468;
    const vsiW = 36;
    const vsiTop = tapeTop + 18;
    const vsiH = tapeH - 36;
    const vsMid = vsiTop + vsiH * 0.5;
    ctx.fillStyle = '#0c1424';
    ctx.fillRect(vsiX, vsiTop, vsiW, vsiH);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(vsiX, vsiTop, vsiW, vsiH);

    // VSI tick labels (+2, +1, 0, -1, -2 x1000 fpm)
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.textAlign = 'left';
    for (const k of [-2, -1, 0, 1, 2]) {
      const ty = vsMid - (k / 2.2) * (vsiH * 0.46);
      ctx.fillText(String(Math.abs(k)), vsiX + 4, ty + 4);
    }
    const vsFrac = THREE.MathUtils.clamp(s.vsFpm / 2200, -1, 1);
    const barY = vsMid - vsFrac * (vsiH * 0.46);
    ctx.strokeStyle = Math.abs(s.vsFpm) > 1500 ? '#f59e0b' : '#22c55e';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(vsiX + vsiW - 2, vsMid);
    ctx.lineTo(vsiX + 16, barY);
    ctx.stroke();

    // Numeric V/S readout box above/below scale
    const vsHundred = Math.round(s.vsFpm / 50) * 50;
    const vsBoxY = s.vsFpm >= 0 ? vsiTop - 22 : vsiTop + vsiH + 4;
    ctx.fillStyle = '#020617';
    ctx.fillRect(vsiX - 6, vsBoxY, 44, 18);
    ctx.fillStyle = Math.abs(s.vsFpm) > 1200 ? '#facc15' : '#86efac';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${vsHundred >= 0 ? '+' : ''}${(vsHundred / 100).toFixed(0)}`, vsiX + 16, vsBoxY + 13);

    // --- 4. ILS Glideslope & Localizer Diamonds ---
    if (s.ilsInRange) {
      const gsX = 365;
      ctx.fillStyle = '#94a3b8';
      for (let d = -2; d <= 2; d++) {
        ctx.beginPath();
        ctx.arc(gsX, cy + d * 26, d === 0 ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      const gsY = cy - s.gsDevDots * 26;
      ctx.fillStyle = s.gsCaptured ? '#e879f9' : '#f472b6';
      ctx.beginPath();
      ctx.moveTo(gsX, gsY - 8);
      ctx.lineTo(gsX + 7, gsY);
      ctx.lineTo(gsX, gsY + 8);
      ctx.lineTo(gsX - 7, gsY);
      ctx.closePath();
      ctx.fill();

      const locY = 382;
      ctx.fillStyle = '#94a3b8';
      for (let d = -2; d <= 2; d++) {
        ctx.beginPath();
        ctx.arc(cx + d * 28, locY, d === 0 ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      const locX = cx + s.locDevDots * 28;
      ctx.fillStyle = s.locCaptured ? '#e879f9' : '#f472b6';
      ctx.beginPath();
      ctx.moveTo(locX, locY - 7);
      ctx.lineTo(locX + 8, locY);
      ctx.lineTo(locX, locY + 7);
      ctx.lineTo(locX - 8, locY);
      ctx.closePath();
      ctx.fill();
    }

    // --- 5. Bottom Heading Strip + Green Track Diamond ---
    const hdgY = 434;
    ctx.fillStyle = '#0c1424';
    ctx.fillRect(108, hdgY, 264, 52);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(108, hdgY, 264, 52);

    const hdgDeg = wrapDeg(THREE.MathUtils.radToDeg(s.headingRad));
    ctx.save();
    ctx.beginPath();
    ctx.rect(108, hdgY, 264, 52);
    ctx.clip();
    const pxPerHdg = 4.2;
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 15px Consolas, monospace';
    ctx.textAlign = 'center';
    for (let offset = -35; offset <= 35; offset += 5) {
      const tickHdg = Math.round((hdgDeg + offset) / 5) * 5;
      const diff = tickHdg - hdgDeg;
      const x = cx + diff * pxPerHdg;
      ctx.beginPath();
      ctx.moveTo(x, hdgY);
      ctx.lineTo(x, hdgY + (tickHdg % 10 === 0 ? 14 : 8));
      ctx.stroke();
      if (tickHdg % 10 === 0) {
        const label = String(Math.round(wrapDeg(tickHdg) / 10)).padStart(2, '0');
        ctx.fillText(label, x, hdgY + 34);
      }
    }
    let hdgErr = ((ctrl.hdgSelected - hdgDeg + 540) % 360) - 180;
    const hdgBugX = cx + hdgErr * pxPerHdg;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(hdgBugX - 6, hdgY, 12, 8);

    if (!s.onGround && s.groundSpeedKts > 25) {
      const trkX = cx + THREE.MathUtils.clamp(s.trackDriftDeg, -30, 30) * pxPerHdg;
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(trkX, hdgY + 3);
      ctx.lineTo(trkX + 6, hdgY + 10);
      ctx.lineTo(trkX, hdgY + 17);
      ctx.lineTo(trkX - 6, hdgY + 10);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();

    // Digital HDG box
    ctx.fillStyle = '#020617';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.fillRect(cx - 30, hdgY - 14, 60, 26);
    ctx.strokeRect(cx - 30, hdgY - 14, 60, 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(hdgDeg)).padStart(3, '0'), cx, hdgY + 5);

    // High-Visibility Radio Altimeter readout below 2500 ft AGL
    if (s.aglFt < 2500) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(cx - 52, 336, 104, 28);
      ctx.fillStyle = s.aglFt < 200 ? '#facc15' : '#34d399';
      ctx.font = 'bold 21px Consolas, monospace';
      ctx.fillText(`RA ${Math.round(s.aglFt)}`, cx, 357);
    }

    // --- 6. Standard 5-Column FMA Annunciator Bar ---
    ctx.fillStyle = '#0b1322';
    ctx.fillRect(8, 8, 496, 56);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(8, 8, 496, 56);

    const drawFma = (x: number, w: number, top: string, sub: string, col: string) => {
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(x + w, 10);
      ctx.lineTo(x + w, 62);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.font = 'bold 15px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(top, x + w * 0.5, 33);
      if (sub) {
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 11px Consolas, monospace';
        ctx.fillText(sub, x + w * 0.5, 53);
      }
    };
    drawFma(8, 96, ctrl.athrOn ? 'SPD' : 'MAN THR', ctrl.athrOn ? 'A/THR' : '', ctrl.athrOn ? '#22c55e' : '#94a3b8');
    drawFma(
      104,
      102,
      s.locCaptured ? 'LOC*' : ctrl.lnavArmed ? 'LNAV' : ctrl.hdgHold ? 'HDG' : 'ROLL',
      ctrl.appArmed && !s.locCaptured ? 'LOC ARM' : '',
      s.locCaptured || ctrl.lnavArmed ? '#22c55e' : '#38bdf8'
    );
    drawFma(
      206,
      104,
      s.gsCaptured ? 'G/S*' : ctrl.vsHold ? `V/S ${ctrl.vsSelectedFpm >= 0 ? '+' : ''}${ctrl.vsSelectedFpm}` : ctrl.altHold ? 'ALT' : 'PITCH',
      ctrl.appArmed && !s.gsCaptured ? 'G/S ARM' : '',
      s.gsCaptured || ctrl.vsHold ? '#22c55e' : '#38bdf8'
    );
    drawFma(
      310,
      98,
      ctrl.apMaster ? 'AP ON' : s.apDisconnectAlarmTimer > 0 ? 'AP OFF!' : 'MANUAL',
      ctrl.fdEnabled ? 'FD ON' : 'FD OFF',
      ctrl.apMaster ? '#22c55e' : s.apDisconnectAlarmTimer > 0 ? '#ef4444' : '#fbbf24'
    );
    drawFma(
      408,
      96,
      ctrl.yawDamper ? 'YD ON' : 'YD OFF',
      `AB ${ctrl.autobrakeMode}`,
      ctrl.yawDamper ? '#34d399' : '#f59e0b'
    );

    if (s.pitotIced) {
      ctx.fillStyle = '#ef4444';
      ctx.font = 'bold 17px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('IAS UNRELIABLE — ON ANTI-ICE!', cx, 94);
    }
  }

  private drawNd(s: AircraftState, mission: MissionConfig): void {
    const ctx = this.ndCtx;
    if (!s.elecMainBusOk || !s.elecSecondaryBusOk) {
      this.drawOfflineScreen(
        ctx,
        s.genFaultActive ? 'BUS FAULT (GEN LOSS)' : 'ND NO POWER',
        s.genFaultActive ? 'SET MAIN PWR -> APU (VIEW 2)' : 'TURN ON MAIN PWR (VIEW 2)'
      );
      return;
    }

    ctx.fillStyle = '#040911';
    ctx.fillRect(0, 0, 512, 512);

    // Split layout: Top 360px = Dynamic Heading-Up Radar; Bottom 146px = VSD Vertical Glideslope Profile!
    const splitY = 362;
    const cx = 256;
    const cy = 228;
    const rangeNm = s.controls.ndRangeNm;
    const pxPerM = 152 / (rangeNm * NM_TO_M);
    const hdgRad = s.headingRad;

    const toNd = (wx: number, wz: number) => {
      const dx = wx - s.x;
      const dz = wz - s.z;
      const cos = Math.cos(hdgRad);
      const sin = Math.sin(hdgRad);
      const fwd = dx * sin - dz * cos;
      const right = dx * cos + dz * sin;
      return {
        x: cx + right * pxPerM,
        y: cy - fwd * pxPerM,
      };
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(8, 56, 496, splitY - 60);
    ctx.clip();

    // Weather Radar Storm Cells
    for (const cell of mission.storms) {
      const p = toNd(cell.x, cell.z);
      const r = cell.radiusM * pxPerM;
      const grad = ctx.createRadialGradient(p.x, p.y, r * 0.15, p.x, p.y, r);
      grad.addColorStop(0, 'rgba(239, 68, 68, 0.85)');
      grad.addColorStop(0.45, 'rgba(234, 179, 8, 0.65)');
      grad.addColorStop(0.8, 'rgba(34, 197, 94, 0.45)');
      grad.addColorStop(1, 'rgba(34, 197, 94, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Arrival Runway Extended Centerline (ILS Beam)
    const arr = mission.arrival;
    const arrH = THREE.MathUtils.degToRad(arr.headingDeg);
    const fx = Math.sin(arrH);
    const fz = -Math.cos(arrH);
    const rwyStart = toNd(arr.x, arr.z);
    const rwyEnd = toNd(arr.x + fx * arr.lengthM, arr.z + fz * arr.lengthM);
    const ilsOuter = toNd(arr.x - fx * 9 * NM_TO_M, arr.z - fz * 9 * NM_TO_M);

    ctx.strokeStyle = 'rgba(232, 121, 249, 0.78)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(ilsOuter.x, ilsOuter.y);
    ctx.lineTo(rwyStart.x, rwyStart.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Runway white bold bar
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(rwyStart.x, rwyStart.y);
    ctx.lineTo(rwyEnd.x, rwyEnd.y);
    ctx.stroke();

    // Flight Plan Waypoints & Magenta Path
    ctx.strokeStyle = '#d946ef';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    const depPt = toNd(mission.departure.x, mission.departure.z);
    ctx.moveTo(depPt.x, depPt.y);
    for (const wp of mission.waypoints) {
      const p = toNd(wp.x, wp.z);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();

    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'left';
    mission.waypoints.forEach((wp, idx) => {
      const p = toNd(wp.x, wp.z);
      ctx.fillStyle = idx === s.activeWaypointIdx ? '#f472b6' : '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 6);
      ctx.lineTo(p.x + 6, p.y);
      ctx.lineTo(p.x, p.y + 6);
      ctx.lineTo(p.x - 6, p.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillText(wp.name, p.x + 9, p.y + 4);
    });

    // Selected Heading Cyan Dashed Line
    const selRelRad = THREE.MathUtils.degToRad(s.controls.hdgSelected) - hdgRad;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(selRelRad) * 165, cy - Math.cos(selRelRad) * 165);
    ctx.stroke();

    // Green Actual Ground Track Vector Line!
    if (!s.onGround && s.groundSpeedKts > 20) {
      const trkRel = THREE.MathUtils.degToRad(s.trackDriftDeg);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.sin(trkRel) * 160, cy - Math.cos(trkRel) * 160);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Range Rings + Range Labels (e.g. 5 NM / 10 NM)
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, 76, 0, Math.PI * 2);
    ctx.arc(cx, cy, 152, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${rangeNm * 0.5}NM`, cx + 56, cy - 54);
    ctx.fillText(`${rangeNm}NM`, cx + 114, cy - 110);

    // Compass ticks
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 30) {
      const a = THREE.MathUtils.degToRad(deg) - hdgRad;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * 144, cy - Math.cos(a) * 144);
      ctx.lineTo(cx + Math.sin(a) * 152, cy - Math.cos(a) * 152);
      ctx.stroke();
      const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
      ctx.fillText(lbl, cx + Math.sin(a) * 164, cy - Math.cos(a) * 164 + 4);
    }

    // Own Aircraft Symbol
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 13);
    ctx.lineTo(cx - 9, cy + 11);
    ctx.lineTo(cx + 9, cy + 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Top Telemetry Bar: GS / Wind Arrow / Heading Box / DME & Range
    ctx.fillStyle = '#22c55e';
    ctx.font = 'bold 15px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`GS ${Math.round(s.groundSpeedKts)}  RNG ${rangeNm}NM`, 14, 26);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`WND ${String(Math.round(s.windDirDeg)).padStart(3, '0')}°/${Math.round(s.windSpeedKts)}KT`, 14, 48);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#e879f9';
    ctx.fillText(`${arr.name}`, 498, 26);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`DME ${s.distToDestNm.toFixed(1)}  BRG ${String(Math.round(s.bearingToDestDeg)).padStart(3, '0')}°`, 498, 48);

    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.fillRect(cx - 32, 12, 64, 30);
    ctx.strokeRect(cx - 32, 12, 64, 30);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(wrapDeg(THREE.MathUtils.radToDeg(hdgRad)))).padStart(3, '0'), cx, 34);

    // --- BOTTOM PANEL: VSD (Vertical Situation Display — Live Approach Glideslope Profile!) ---
    const vsdX = 12;
    const vsdY = splitY + 4;
    const vsdW = 488;
    const vsdH = 138;
    ctx.fillStyle = '#070e1a';
    ctx.fillRect(vsdX, vsdY, vsdW, vsdH);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(vsdX, vsdY, vsdW, vsdH);

    // VSD Axis: X = Distance to Destination (Left = Own Aircraft at max(10, dist+1) NM -> Right = Runway at 0 NM)
    const maxDistNm = Math.max(6, Math.min(20, Math.ceil(s.distToDestNm + 1.5)));
    const maxAltFt = Math.max(3000, Math.ceil((Math.max(s.altitudeFt, arr.elevationM / FT_TO_M + 1800) + 600) / 1000) * 1000);
    const chartL = vsdX + 44;
    const chartR = vsdX + vsdW - 18;
    const chartT = vsdY + 20;
    const chartB = vsdY + vsdH - 18;
    const mapX = (dNm: number) => chartR - (THREE.MathUtils.clamp(dNm, 0, maxDistNm) / maxDistNm) * (chartR - chartL);
    const mapY = (altFtVal: number) => chartB - (THREE.MathUtils.clamp(altFtVal, 0, maxAltFt) / maxAltFt) * (chartB - chartT);

    // Horizontal altitude grid lines
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
    ctx.lineWidth = 1;
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    const altStep = maxAltFt > 6000 ? 2000 : 1000;
    for (let a = 0; a <= maxAltFt; a += altStep) {
      const y = mapY(a);
      ctx.beginPath();
      ctx.moveTo(chartL, y);
      ctx.lineTo(chartR, y);
      ctx.stroke();
      ctx.fillText(`${a}`, chartL - 4, y + 4);
    }

    // Destination Terrain & Runway Threshold Block
    const rwyElevFt = arr.elevationM / FT_TO_M;
    const rwyX = mapX(0);
    const rwyY = mapY(rwyElevFt);
    ctx.fillStyle = arr.style === 'CARRIER' ? '#38bdf8' : arr.style === 'CLIFF_SLOPE' ? '#94a3b8' : '#334155';
    ctx.fillRect(rwyX - 6, rwyY, 18, chartB - rwyY);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rwyX - 6, rwyY - 3, 18, 3);

    // Ideal 3° ILS Glideslope Corridor (318 ft per NM!)
    const gsOuterNm = Math.min(maxDistNm, 10);
    const gsOuterAlt = rwyElevFt + gsOuterNm * 318 + 50;
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(mapX(gsOuterNm), mapY(gsOuterAlt));
    ctx.lineTo(rwyX, rwyY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Selected ALT cyan horizontal target line
    const selAltY = mapY(s.controls.altSelected);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(chartL, selAltY);
    ctx.lineTo(chartR, selAltY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Own Aircraft Position & Live Projected Flight Path Ray on VSD!
    const acX = mapX(s.distToDestNm);
    const acY = mapY(s.altitudeFt);
    if (!s.onGround && s.groundSpeedKts > 35) {
      const fpaTan = Math.tan(s.flightPathPitchRad);
      const projNm = Math.min(s.distToDestNm, 3.5);
      const projAlt = s.altitudeFt + projNm * NM_TO_M * fpaTan / FT_TO_M;
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(acX, acY);
      ctx.lineTo(mapX(s.distToDestNm - projNm), mapY(projAlt));
      ctx.stroke();
    }

    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(acX + 9, acY);
    ctx.lineTo(acX - 6, acY - 5);
    ctx.lineTo(acX - 6, acY + 5);
    ctx.closePath();
    ctx.fill();

    // VSD Title & High/Low Instant Guidance Text
    const idealHereFt = rwyElevFt + s.distToDestNm * 318 + 50;
    const gsErrFt = Math.round(s.altitudeFt - idealHereFt);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillText('VSD 3° 垂直下滑剖面', chartL + 4, vsdY + 14);
    ctx.textAlign = 'right';
    if (s.distToDestNm < 10 && !s.onGround) {
      const onPath = Math.abs(gsErrFt) < 160;
      ctx.fillStyle = onPath ? '#34d399' : gsErrFt > 0 ? '#facc15' : '#f87171';
      ctx.fillText(onPath ? 'ON 3° G/S' : `${gsErrFt > 0 ? '偏高 +' : '偏低 '}${gsErrFt} FT`, chartR, vsdY + 14);
    }
  }

  private drawEicas(s: AircraftState): void {
    const ctx = this.eicasCtx;
    if (!s.elecMainBusOk || !s.elecSecondaryBusOk) {
      this.drawOfflineScreen(
        ctx,
        s.genFaultActive ? 'EICAS BUS LOSS' : 'EICAS OFF',
        s.genFaultActive ? 'SET MAIN PWR -> APU (VIEW 2)' : 'TURN ON MAIN PWR (VIEW 2)'
      );
      return;
    }

    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, 512, 512);

    // 1. Dual N1 Arc Gauges with Commanded Throttle Caret!
    for (let i = 0; i < 2; i++) {
      const eng = s.engines[i];
      const thr = i === 0 ? s.controls.throttleL : s.controls.throttleR;
      const gx = 88 + i * 144;
      const gy = 96;
      const r = 52;

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(gx, gy, r, Math.PI * 0.75, Math.PI * 2.25);
      ctx.stroke();

      const frac = THREE.MathUtils.clamp(eng.n1 / 105, 0, 1);
      ctx.strokeStyle = eng.onFire ? '#ef4444' : eng.n1 > 98 ? '#f59e0b' : '#22c55e';
      ctx.beginPath();
      ctx.arc(gx, gy, r, Math.PI * 0.75, Math.PI * (0.75 + frac * 1.5));
      ctx.stroke();

      // Commanded Throttle Target Caret on N1 Ring (instant visual comparison vs spooling N1!)
      const cmdN1 = eng.running ? 22 + Math.abs(thr) * (thr < 0 ? 148 : 78) : 0;
      const cmdFrac = THREE.MathUtils.clamp(cmdN1 / 105, 0, 1);
      const cmdAng = Math.PI * (0.75 + cmdFrac * 1.5);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(gx + Math.cos(cmdAng) * (r - 9), gy + Math.sin(cmdAng) * (r - 9));
      ctx.lineTo(gx + Math.cos(cmdAng) * (r + 9), gy + Math.sin(cmdAng) * (r + 9));
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 22px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(eng.n1.toFixed(0) + '%', gx, gy + 8);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.fillText(`ENG ${i + 1} N1`, gx, gy - 20);

      if (eng.onFire) {
        ctx.fillStyle = '#ef4444';
        ctx.fillText('FIRE!', gx, gy + 36);
      } else if (thr < -0.02 && eng.running) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillText('REV', gx, gy + 36);
      } else if (eng.starting) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('START', gx, gy + 36);
      }

      ctx.fillStyle = eng.egt > 740 ? '#ef4444' : eng.egt > 680 ? '#f59e0b' : '#e2e8f0';
      ctx.font = 'bold 14px Consolas, monospace';
      ctx.fillText(`EGT ${Math.round(eng.egt)}°C`, gx, 174);
      ctx.fillStyle = eng.oilTemp > 125 ? '#f59e0b' : '#94a3b8';
      ctx.fillText(`OIL ${Math.round(eng.oilTemp)}°C`, gx, 194);
    }

    // 2. Fuel, Hydraulics, Wing Ice & Config Status
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 214, 286, 284);

    const drawBar = (y: number, label: string, valText: string, frac: number, color: string) => {
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, 24, y);
      ctx.fillStyle = color;
      ctx.textAlign = 'right';
      ctx.fillText(valText, 288, y);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(24, y + 6, 264, 10);
      ctx.fillStyle = color;
      ctx.fillRect(24, y + 6, 264 * THREE.MathUtils.clamp(frac, 0, 1), 10);
    };

    const fuelDiff = Math.abs(s.fuelLeftKg - s.fuelRightKg);
    drawBar(240, 'FUEL LEFT', `${Math.round(s.fuelLeftKg)} KG`, s.fuelLeftKg / 2400, fuelDiff > 260 ? '#f59e0b' : '#38bdf8');
    drawBar(278, 'FUEL RIGHT', `${Math.round(s.fuelRightKg)} KG`, s.fuelRightKg / 2400, fuelDiff > 260 ? '#f59e0b' : '#38bdf8');
    drawBar(316, 'HYD PRESS', `${Math.round(s.hydPressurePsi)} PSI`, s.hydPressurePsi / 3000, s.hydPressurePsi < 1400 ? '#ef4444' : '#22c55e');
    drawBar(354, 'WING ICE', `${Math.round(s.iceAccumulation * 100)}%`, s.iceAccumulation, s.iceAccumulation > 0.2 ? '#f59e0b' : '#38bdf8');

    ctx.textAlign = 'left';
    ctx.font = 'bold 15px Consolas, monospace';
    ctx.fillStyle = s.flapJammed ? '#ef4444' : '#22c55e';
    ctx.fillText(`FLAPS: ${Math.round(s.flapDeg)}°`, 24, 404);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`TRIM:  ${s.controls.pitchTrimDeg >= 0 ? '+' : ''}${s.controls.pitchTrimDeg.toFixed(1)}°`, 158, 404);

    ctx.fillStyle = s.gearJammed ? '#ef4444' : s.gearPos > 0.95 ? '#22c55e' : '#f59e0b';
    ctx.fillText(`GEAR:  ${s.gearJammed ? 'JAM!' : s.gearPos > 0.95 ? 'DOWN' : s.gearPos < 0.05 ? 'UP' : 'MOV'}`, 24, 434);
    ctx.fillStyle = s.controls.speedbrakeMode === 'FULL' ? '#f59e0b' : '#22c55e';
    ctx.fillText(`SPDBK: ${s.controls.speedbrakeMode}`, 158, 434);

    ctx.fillStyle = s.controls.autobrakeMode === 'OFF' ? '#94a3b8' : '#38bdf8';
    ctx.fillText(`A/BRK: ${s.controls.autobrakeMode}`, 24, 464);
    const mins = Math.floor(s.flightTimeSec / 60);
    const secs = Math.floor(s.flightTimeSec % 60);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`CHR:   ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`, 158, 464);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.fillText(`OAT ${Math.round(s.oatC)}°C  ·  PWR ${s.controls.mainPwrMode}`, 24, 488);

    // 3. EICAS Alert Stack (Right Column)
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(310, 14, 190, 484);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('EICAS ALERTS', 405, 36);

    ctx.textAlign = 'left';
    ctx.font = 'bold 13px Consolas, monospace';
    let ay = 64;
    if (s.eicasMessages.length === 0) {
      ctx.fillStyle = '#22c55e';
      ctx.fillText('ALL SYSTEMS NORMAL', 320, ay);
    } else {
      for (const msg of s.eicasMessages.slice(0, 16)) {
        ctx.fillStyle =
          msg.level === 'WARN' ? '#ef4444' : msg.level === 'CAUT' ? '#f59e0b' : '#38bdf8';
        const txt = msg.text.length > 21 ? msg.text.slice(0, 21) : msg.text;
        ctx.fillText(txt, 318, ay);
        ay += 25;
      }
    }
  }

  /**
   * Live Glowing 7-Segment LED Strip embedded along the top of the 3D Glareshield MCP!
   */
  private drawMcpLeds(s: AircraftState): void {
    const ctx = this.mcpLedCtx;
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, 1024, 128);
    ctx.strokeStyle = '#243044';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 1020, 124);

    if (!s.elecMainBusOk) return;
    const c = s.controls;

    const drawWindow = (x: number, w: number, label: string, val: string, col: string) => {
      ctx.fillStyle = '#03060a';
      ctx.fillRect(x, 34, w, 78);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, 34, w, 78);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 20px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, x + w * 0.5, 25);
      ctx.fillStyle = col;
      ctx.font = 'bold 46px Consolas, monospace';
      ctx.fillText(val, x + w * 0.5, 89);
    };

    drawWindow(16, 174, 'BARO hPa', c.baroHpa === 1013 ? 'STD' : String(c.baroHpa), '#38bdf8');
    drawWindow(206, 184, 'IAS / MACH', String(Math.round(c.spdSelected)).padStart(3, '0'), '#fbbf24');
    drawWindow(406, 184, 'HDG / TRK', c.lnavArmed ? '---' : String(Math.round(c.hdgSelected)).padStart(3, '0'), '#fbbf24');
    drawWindow(606, 200, 'ALTITUDE', String(Math.round(c.altSelected)).padStart(5, '0'), '#fbbf24');
    const vsTxt = c.vsHold
      ? `${c.vsSelectedFpm >= 0 ? '+' : ''}${Math.round(c.vsSelectedFpm)}`
      : '----';
    drawWindow(822, 186, 'VERT SPD', vsTxt, c.vsHold ? '#34d399' : '#64748b');
  }

  /**
   * Independent Standby Flight Instrument (ISFD): always runs on Main Bus / Battery backup!
   */
  private drawIsfd(s: AircraftState): void {
    const ctx = this.isfdCtx;
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, 512, 512);
    if (!s.elecMainBusOk) {
      this.drawOfflineScreen(ctx, 'STBY OFF', 'MAIN PWR');
      return;
    }

    const cx = 256;
    const cy = 248;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(24, 24, 464, 464, 28);
    ctx.clip();

    const pitchDeg = THREE.MathUtils.radToDeg(s.pitchRad);
    ctx.translate(cx, cy);
    ctx.rotate(-s.bankRad);
    const po = pitchDeg * 6.5;
    ctx.fillStyle = '#145ca8';
    ctx.fillRect(-350, -450 + po, 700, 450);
    ctx.fillStyle = '#6c3f18';
    ctx.fillRect(-350, po, 700, 450);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-250, po);
    ctx.lineTo(250, po);
    ctx.stroke();
    ctx.restore();

    // Standby aircraft chevron
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 72, cy);
    ctx.lineTo(cx - 22, cy);
    ctx.moveTo(cx + 22, cy);
    ctx.lineTo(cx + 72, cy);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - 6, cy - 6, 12, 12);

    // Compact IAS & ALT boxes on sides
    ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
    ctx.fillRect(28, 214, 112, 66);
    ctx.fillRect(372, 214, 116, 66);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3;
    ctx.strokeRect(28, 214, 112, 66);
    ctx.strokeRect(372, 214, 116, 66);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(s.displayedIasKts)), 84, 261);
    ctx.fillText(String(Math.round(s.altitudeFt)), 430, 261);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.fillText(`STBY · ${s.controls.baroHpa} hPa`, cx, 466);
  }
}
