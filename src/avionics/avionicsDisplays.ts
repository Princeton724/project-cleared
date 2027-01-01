import * as THREE from 'three';
import { AircraftState, MissionConfig } from '../core/types';
import { NM_TO_M } from '../scenarios/missions';

function wrapDeg(d: number): number {
  let r = d % 360;
  if (r < 0) r += 360;
  return r;
}

export class AvionicsDisplays {
  public pfdCanvas: HTMLCanvasElement;
  public ndCanvas: HTMLCanvasElement;
  public eicasCanvas: HTMLCanvasElement;

  public pfdTexture: THREE.CanvasTexture;
  public ndTexture: THREE.CanvasTexture;
  public eicasTexture: THREE.CanvasTexture;

  private pfdCtx: CanvasRenderingContext2D;
  private ndCtx: CanvasRenderingContext2D;
  private eicasCtx: CanvasRenderingContext2D;

  private frameCounter = 0;

  constructor() {
    this.pfdCanvas = this.createCanvas(512, 512);
    this.ndCanvas = this.createCanvas(512, 512);
    this.eicasCanvas = this.createCanvas(512, 512);

    this.pfdCtx = this.pfdCanvas.getContext('2d')!;
    this.ndCtx = this.ndCanvas.getContext('2d')!;
    this.eicasCtx = this.eicasCanvas.getContext('2d')!;

    this.pfdTexture = new THREE.CanvasTexture(this.pfdCanvas);
    this.ndTexture = new THREE.CanvasTexture(this.ndCanvas);
    this.eicasTexture = new THREE.CanvasTexture(this.eicasCanvas);

    for (const tex of [this.pfdTexture, this.ndTexture, this.eicasTexture]) {
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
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
    // Update PFD every frame for buttery-smooth horizon; ND & EICAS every 2nd frame
    this.drawPfd(s);
    this.pfdTexture.needsUpdate = true;

    if (this.frameCounter % 2 === 0) {
      this.drawNd(s, mission);
      this.ndTexture.needsUpdate = true;
    } else {
      this.drawEicas(s);
      this.eicasTexture.needsUpdate = true;
    }
  }

  private drawOfflineScreen(ctx: CanvasRenderingContext2D, title: string, msg: string): void {
    ctx.fillStyle = '#05080e';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 496, 496);
    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 28px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 236);
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.fillText(msg, 256, 276);
  }

  private drawPfd(s: AircraftState): void {
    const ctx = this.pfdCtx;
    if (!s.elecMainBusOk) {
      this.drawOfflineScreen(ctx, 'PFD NO POWER', 'TURN ON MAIN PWR (VIEW 2)');
      return;
    }

    const ctrl = s.controls;
    ctx.fillStyle = '#070c14';
    ctx.fillRect(0, 0, 512, 512);

    // --- 1. Artificial Horizon (center 246, 252, size 240x240) ---
    const cx = 248;
    const cy = 252;
    const hw = 122;
    const hh = 122;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - hw, cy - hh, hw * 2, hh * 2, 14);
    ctx.clip();

    const pitchDeg = THREE.MathUtils.radToDeg(s.pitchRad);
    const bankRad = s.bankRad;
    const pxPerDeg = 5.4;

    ctx.translate(cx, cy);
    ctx.rotate(-bankRad);

    // Sky & Ground
    const pitchOffset = pitchDeg * pxPerDeg;
    ctx.fillStyle = '#1565c0';
    ctx.fillRect(-300, -400 + pitchOffset, 600, 400);
    ctx.fillStyle = '#7c4a1d';
    ctx.fillRect(-300, pitchOffset, 600, 400);

    // Horizon Line
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-220, pitchOffset);
    ctx.lineTo(220, pitchOffset);
    ctx.stroke();

    // Pitch ladder every 5 deg
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.lineWidth = 2;
    for (let deg = -30; deg <= 30; deg += 5) {
      if (deg === 0) continue;
      const y = pitchOffset - deg * pxPerDeg;
      const halfLen = deg % 10 === 0 ? 40 : 18;
      ctx.beginPath();
      ctx.moveTo(-halfLen, y);
      ctx.lineTo(halfLen, y);
      ctx.stroke();
      if (deg % 10 === 0) {
        ctx.fillText(String(Math.abs(deg)), -halfLen - 6, y + 4);
      }
    }

    // Flight Director (Magenta Crosshairs)
    if (ctrl.apMaster || ctrl.hdgHold || ctrl.altHold || ctrl.appArmed) {
      const fdY = (pitchDeg - s.fdPitchDeg) * pxPerDeg;
      const fdX = THREE.MathUtils.clamp((s.fdBankDeg - THREE.MathUtils.radToDeg(bankRad)) * 2.2, -70, 70);
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-55, fdY);
      ctx.lineTo(55, fdY);
      ctx.moveTo(fdX, -55);
      ctx.lineTo(fdX, 55);
      ctx.stroke();
    }

    ctx.restore();

    // Fixed Aircraft Symbol (yellow/black wings)
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 4;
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

    // Bank arc ticks
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, -Math.PI * 0.78, -Math.PI * 0.22);
    ctx.stroke();

    // --- 2. Left Airspeed Tape ---
    const spdX = 16;
    const spdW = 86;
    const tapeTop = 104;
    const tapeH = 296;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(spdX, tapeTop, spdW, tapeH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    ctx.strokeRect(spdX, tapeTop, spdW, tapeH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(spdX, tapeTop, spdW, tapeH);
    ctx.clip();

    const dispSpd = s.displayedIasKts;
    const pxPerKt = 2.6;
    const spdCenterY = tapeTop + tapeH * 0.5;

    // Stall band (red) & Overspeed barber pole
    const stallKts = s.flapDeg > 20 ? 112 : s.flapDeg > 5 ? 124 : 138;
    const stallY = spdCenterY + (dispSpd - stallKts) * pxPerKt;
    ctx.fillStyle = 'rgba(239, 68, 68, 0.75)';
    ctx.fillRect(spdX + spdW - 10, stallY, 10, 300);

    const vMax = s.flapDeg > 20 ? 165 : s.flapDeg > 5 ? 205 : 280;
    const vmaxY = spdCenterY - (vMax - dispSpd) * pxPerKt;
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(spdX + spdW - 10, vmaxY - 300, 10, 300);

    // Speed ticks
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.textAlign = 'right';
    const minKt = Math.max(0, Math.floor((dispSpd - 70) / 10) * 10);
    const maxKt = Math.ceil((dispSpd + 70) / 10) * 10;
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

    // Selected SPD Cyan Bug
    const bugY = spdCenterY - (ctrl.spdSelected - dispSpd) * pxPerKt;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(spdX + spdW, bugY);
    ctx.lineTo(spdX + spdW - 12, bugY - 7);
    ctx.lineTo(spdX + spdW - 12, bugY + 7);
    ctx.closePath();
    ctx.fill();

    // Vref / VR green marker
    const vMarker = s.hasTakenOff ? 132 : 128;
    const vLabel = s.hasTakenOff ? 'VREF' : 'VR';
    const vY = spdCenterY - (vMarker - dispSpd) * pxPerKt;
    ctx.fillStyle = '#22c55e';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(vLabel, spdX + 4, vY + 4);

    ctx.restore();

    // Digital IAS box
    ctx.fillStyle = s.pitotIced ? '#7f1d1d' : '#020617';
    ctx.strokeStyle = s.pitotIced ? '#ef4444' : '#ffffff';
    ctx.lineWidth = 2;
    ctx.fillRect(spdX - 2, spdCenterY - 18, spdW - 6, 36);
    ctx.strokeRect(spdX - 2, spdCenterY - 18, spdW - 6, 36);
    ctx.fillStyle = s.pitotIced ? '#fca5a5' : '#ffffff';
    ctx.font = 'bold 22px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(dispSpd)).padStart(3, '0'), spdX + 38, spdCenterY + 7);

    // Selected SPD header above tape
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(ctrl.spdSelected)} KT`, spdX + spdW / 2, tapeTop - 10);

    // --- 3. Right Altitude Tape & VSI ---
    const altX = 390;
    const altW = 88;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(altX, tapeTop, altW, tapeH);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(altX, tapeTop, altW, tapeH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(altX, tapeTop, altW, tapeH);
    ctx.clip();

    const altFt = s.altitudeFt;
    const pxPerFt = 0.14;
    const altCenterY = tapeTop + tapeH * 0.5;
    const minAlt = Math.floor((altFt - 1200) / 200) * 200;
    const maxAlt = Math.ceil((altFt + 1200) / 200) * 200;
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'left';
    for (let a = minAlt; a <= maxAlt; a += 200) {
      if (a < 0) continue;
      const y = altCenterY - (a - altFt) * pxPerFt;
      ctx.beginPath();
      ctx.moveTo(altX, y);
      ctx.lineTo(altX + 12, y);
      ctx.stroke();
      if (a % 400 === 0) {
        ctx.fillText(String(a), altX + 16, y + 4);
      }
    }

    // Selected ALT bug
    const altBugY = altCenterY - (ctrl.altSelected - altFt) * pxPerFt;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(altX, altBugY - 6, 12, 12);
    ctx.restore();

    // Digital Altitude Box
    ctx.fillStyle = '#020617';
    ctx.strokeStyle = '#ffffff';
    ctx.fillRect(altX + 4, altCenterY - 18, altW - 2, 36);
    ctx.strokeRect(altX + 4, altCenterY - 18, altW - 2, 36);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(altFt)), altX + 47, altCenterY + 7);

    // Selected ALT header
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.fillText(`${Math.round(ctrl.altSelected)}`, altX + altW / 2, tapeTop - 10);

    // VSI Vertical bar on far right
    const vsiX = 486;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(vsiX, tapeTop + 30, 18, tapeH - 60);
    const vsFrac = THREE.MathUtils.clamp(s.vsFpm / 2500, -1, 1);
    const vsMid = tapeTop + tapeH * 0.5;
    ctx.fillStyle = Math.abs(s.vsFpm) > 1500 ? '#f59e0b' : '#22c55e';
    const barH = vsFrac * ((tapeH - 60) * 0.48);
    ctx.fillRect(vsiX + 3, barH > 0 ? vsMid - barH : vsMid, 12, Math.abs(barH));

    // --- 4. ILS Glideslope & Localizer Diamonds ---
    if (s.ilsInRange) {
      // Glideslope vertical dots between horizon and alt tape
      const gsX = 378;
      ctx.fillStyle = '#94a3b8';
      for (let d = -2; d <= 2; d++) {
        ctx.beginPath();
        ctx.arc(gsX, cy + d * 26, d === 0 ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      // Magenta diamond
      const gsY = cy - s.gsDevDots * 26;
      ctx.fillStyle = s.gsCaptured ? '#e879f9' : '#f472b6';
      ctx.beginPath();
      ctx.moveTo(gsX, gsY - 8);
      ctx.lineTo(gsX + 7, gsY);
      ctx.lineTo(gsX, gsY + 8);
      ctx.lineTo(gsX - 7, gsY);
      ctx.closePath();
      ctx.fill();

      // Localizer horizontal dots below horizon
      const locY = 390;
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

    // --- 5. Bottom Heading Strip ---
    const hdgY = 424;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(114, hdgY, 268, 52);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(114, hdgY, 268, 52);

    const hdgDeg = wrapDeg(THREE.MathUtils.radToDeg(s.headingRad));
    ctx.save();
    ctx.beginPath();
    ctx.rect(114, hdgY, 268, 52);
    ctx.clip();
    const pxPerHdg = 4.2;
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#cbd5e1';
    ctx.font = 'bold 14px Consolas, monospace';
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
        ctx.fillText(label, x, hdgY + 32);
      }
    }
    // Selected HDG bug
    let hdgErr = ((ctrl.hdgSelected - hdgDeg + 540) % 360) - 180;
    const hdgBugX = cx + hdgErr * pxPerHdg;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(hdgBugX - 6, hdgY, 12, 8);
    ctx.restore();

    // Digital HDG box
    ctx.fillStyle = '#020617';
    ctx.strokeStyle = '#ffffff';
    ctx.fillRect(cx - 28, hdgY - 12, 56, 24);
    ctx.strokeRect(cx - 28, hdgY - 12, 56, 24);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(hdgDeg)).padStart(3, '0'), cx, hdgY + 5);

    // Radio Altimeter readout when below 2500 ft AGL
    if (s.aglFt < 2500) {
      ctx.fillStyle = s.aglFt < 200 ? '#facc15' : '#22c55e';
      ctx.font = 'bold 20px Consolas, monospace';
      ctx.fillText(`RA ${Math.round(s.aglFt)}`, cx, 368);
    }

    // --- 6. Top FMA Annunciator Bar ---
    ctx.fillStyle = '#0c1524';
    ctx.fillRect(10, 10, 492, 60);
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(10, 10, 492, 60);

    const drawFmaCell = (x: number, w: number, text: string, color: string) => {
      ctx.fillStyle = color;
      ctx.font = 'bold 17px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(text, x + w * 0.5, 46);
    };
    drawFmaCell(12, 118, ctrl.athrOn ? 'A/THR' : 'MAN THR', ctrl.athrOn ? '#22c55e' : '#94a3b8');
    drawFmaCell(
      134,
      120,
      s.locCaptured ? 'LOC*' : ctrl.appArmed ? 'LOC ARM' : ctrl.hdgHold ? 'HDG' : 'ROLL',
      s.locCaptured ? '#22c55e' : ctrl.appArmed ? '#38bdf8' : '#22c55e'
    );
    drawFmaCell(
      258,
      120,
      s.gsCaptured ? 'G/S*' : ctrl.appArmed ? 'G/S ARM' : ctrl.altHold ? 'ALT' : 'PITCH',
      s.gsCaptured ? '#22c55e' : ctrl.appArmed ? '#38bdf8' : '#22c55e'
    );
    drawFmaCell(
      382,
      118,
      ctrl.apMaster ? 'AP ON' : s.apDisconnectAlarmTimer > 0 ? 'AP OFF!' : 'HAND FLY',
      ctrl.apMaster ? '#22c55e' : s.apDisconnectAlarmTimer > 0 ? '#ef4444' : '#fbbf24'
    );

    if (s.pitotIced) {
      ctx.fillStyle = '#ef4444';
      ctx.font = 'bold 18px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('IAS UNRELIABLE — ANTI-ICE!', cx, 104);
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

    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, 512, 512);

    const cx = 256;
    const cy = 285;
    const rangeNm = 16;
    const pxPerM = 185 / (rangeNm * NM_TO_M);
    const hdgRad = s.headingRad;

    // World -> ND Heading-up coordinates
    const toNd = (wx: number, wz: number) => {
      const dx = wx - s.x;
      const dz = wz - s.z;
      // Rotate by -hdgRad so forward (-Z at hdg 0) points UP (-Y on canvas)
      const cos = Math.cos(hdgRad);
      const sin = Math.sin(hdgRad);
      // Forward component along heading
      const fwd = dx * sin - dz * cos;
      // Right component perpendicular to heading
      const right = dx * cos + dz * sin;
      return {
        x: cx + right * pxPerM,
        y: cy - fwd * pxPerM,
      };
    };

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 200, 0, Math.PI * 2);
    ctx.clip();

    // Weather Radar Storm Cells (Green -> Yellow -> Red core)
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

    // Arrival Runway Extended Centerline (ILS Beam Cone)
    const arr = mission.arrival;
    const arrH = THREE.MathUtils.degToRad(arr.headingDeg);
    const fx = Math.sin(arrH);
    const fz = -Math.cos(arrH);
    const rwyStart = toNd(arr.x, arr.z);
    const rwyEnd = toNd(arr.x + fx * arr.lengthM, arr.z + fz * arr.lengthM);
    const ilsOuter = toNd(arr.x - fx * 9 * NM_TO_M, arr.z - fz * 9 * NM_TO_M);

    ctx.strokeStyle = 'rgba(232, 121, 249, 0.7)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(ilsOuter.x, ilsOuter.y);
    ctx.lineTo(rwyStart.x, rwyStart.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Runway white bold bar
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(rwyStart.x, rwyStart.y);
    ctx.lineTo(rwyEnd.x, rwyEnd.y);
    ctx.stroke();

    // Flight Plan Waypoints & Magenta Path
    ctx.strokeStyle = '#d946ef';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    const depPt = toNd(mission.departure.x, mission.departure.z);
    ctx.moveTo(depPt.x, depPt.y);
    for (const wp of mission.waypoints) {
      const p = toNd(wp.x, wp.z);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();

    ctx.font = 'bold 12px Consolas, monospace';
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

    // Selected Heading Cyan Line
    const selRelRad = THREE.MathUtils.degToRad(s.controls.hdgSelected) - hdgRad;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(selRelRad) * 195, cy - Math.cos(selRelRad) * 195);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();

    // Range Rings & Compass Rose
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 95, 0, Math.PI * 2);
    ctx.arc(cx, cy, 190, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 30) {
      const a = THREE.MathUtils.degToRad(deg) - hdgRad;
      const rx = cx + Math.sin(a) * 192;
      const ry = cy - Math.cos(a) * 192;
      const tx = cx + Math.sin(a) * 208;
      const ty = cy - Math.cos(a) * 208;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * 182, cy - Math.cos(a) * 182);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
      ctx.fillText(lbl, tx, ty + 5);
    }

    // Own Aircraft Triangle
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 14);
    ctx.lineTo(cx - 10, cy + 12);
    ctx.lineTo(cx + 10, cy + 12);
    ctx.closePath();
    ctx.fill();

    // Top-Left GS / Wind Vector
    ctx.fillStyle = '#22c55e';
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`GS ${Math.round(s.groundSpeedKts)} KT`, 16, 30);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`WND ${String(Math.round(s.windDirDeg)).padStart(3, '0')}°/${Math.round(s.windSpeedKts)}KT`, 16, 52);

    // Top-Right Destination DME & Bearing
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e879f9';
    ctx.fillText(`${arr.name}`, 496, 30);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`DME ${s.distToDestNm.toFixed(1)} NM  BRG ${String(Math.round(s.bearingToDestDeg)).padStart(3, '0')}°`, 496, 52);

    // Top Center Heading Readout
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.fillRect(cx - 32, 16, 64, 30);
    ctx.strokeRect(cx - 32, 16, 64, 30);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(wrapDeg(THREE.MathUtils.radToDeg(hdgRad)))).padStart(3, '0'), cx, 38);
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

    ctx.fillStyle = '#060b12';
    ctx.fillRect(0, 0, 512, 512);

    // 1. Dual N1 Gauges (Top Left)
    for (let i = 0; i < 2; i++) {
      const eng = s.engines[i];
      const gx = 92 + i * 140;
      const gy = 98;
      const r = 52;

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(gx, gy, r, Math.PI * 0.75, Math.PI * 2.25);
      ctx.stroke();

      const frac = THREE.MathUtils.clamp(eng.n1 / 105, 0, 1);
      ctx.strokeStyle = eng.onFire ? '#ef4444' : eng.n1 > 98 ? '#f59e0b' : '#22c55e';
      ctx.beginPath();
      ctx.arc(gx, gy, r, Math.PI * 0.75, Math.PI * (0.75 + frac * 1.5));
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(eng.n1.toFixed(0) + '%', gx, gy + 7);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 13px Consolas, monospace';
      ctx.fillText(`ENG ${i + 1} N1`, gx, gy - 20);

      const thr = i === 0 ? s.controls.throttleL : s.controls.throttleR;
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

      // EGT & Oil Temp readout below dial
      ctx.fillStyle = eng.egt > 740 ? '#ef4444' : eng.egt > 680 ? '#f59e0b' : '#e2e8f0';
      ctx.font = 'bold 14px Consolas, monospace';
      ctx.fillText(`EGT ${Math.round(eng.egt)}°C`, gx, 176);
      ctx.fillStyle = eng.oilTemp > 125 ? '#f59e0b' : '#94a3b8';
      ctx.fillText(`OIL ${Math.round(eng.oilTemp)}°C`, gx, 196);
    }

    // 2. Fuel, Hydraulics, Flaps, Trim Status (Bottom Left)
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 218, 286, 278);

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
    drawBar(
      244,
      'FUEL LEFT',
      `${Math.round(s.fuelLeftKg)} KG`,
      s.fuelLeftKg / 2400,
      fuelDiff > 260 ? '#f59e0b' : '#38bdf8'
    );
    drawBar(
      284,
      'FUEL RIGHT',
      `${Math.round(s.fuelRightKg)} KG`,
      s.fuelRightKg / 2400,
      fuelDiff > 260 ? '#f59e0b' : '#38bdf8'
    );
    drawBar(
      324,
      'HYD PRESS',
      `${Math.round(s.hydPressurePsi)} PSI`,
      s.hydPressurePsi / 3000,
      s.hydPressurePsi < 1400 ? '#ef4444' : '#22c55e'
    );
    drawBar(
      364,
      'WING ICE',
      `${Math.round(s.iceAccumulation * 100)}%`,
      s.iceAccumulation,
      s.iceAccumulation > 0.2 ? '#f59e0b' : '#38bdf8'
    );

    // Config block (Flaps, Trim, Gear, Speedbrake)
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px Consolas, monospace';
    ctx.fillStyle = s.flapJammed ? '#ef4444' : '#22c55e';
    ctx.fillText(`FLAPS: ${Math.round(s.flapDeg)}°`, 24, 412);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`TRIM:  ${s.controls.pitchTrimDeg >= 0 ? '+' : ''}${s.controls.pitchTrimDeg.toFixed(1)}°`, 160, 412);

    ctx.fillStyle = s.gearJammed ? '#ef4444' : s.gearPos > 0.95 ? '#22c55e' : '#f59e0b';
    ctx.fillText(`GEAR:  ${s.gearJammed ? 'JAM!' : s.gearPos > 0.95 ? 'DOWN' : s.gearPos < 0.05 ? 'UP' : 'MOV'}`, 24, 444);
    ctx.fillStyle = s.controls.speedbrakeMode === 'FULL' ? '#f59e0b' : '#22c55e';
    ctx.fillText(`SPDBK: ${s.controls.speedbrakeMode}`, 160, 444);

    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`OAT:   ${Math.round(s.oatC)}°C`, 24, 476);
    ctx.fillStyle = s.controls.mainPwrMode === 'APU' ? '#38bdf8' : '#22c55e';
    ctx.fillText(`PWR:   ${s.controls.mainPwrMode}`, 160, 476);

    // 3. EICAS Alert Stack (Right Column)
    ctx.strokeStyle = '#334155';
    ctx.strokeRect(310, 16, 188, 480);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('EICAS ALERTS', 404, 38);

    ctx.textAlign = 'left';
    ctx.font = 'bold 12px Consolas, monospace';
    let ay = 64;
    if (s.eicasMessages.length === 0) {
      ctx.fillStyle = '#22c55e';
      ctx.fillText('ALL SYSTEMS NORMAL', 320, ay);
    } else {
      for (const msg of s.eicasMessages.slice(0, 16)) {
        ctx.fillStyle =
          msg.level === 'WARN' ? '#ef4444' : msg.level === 'CAUT' ? '#f59e0b' : '#38bdf8';
        // Word wrap cleanly in narrow alert column
        const txt = msg.text.length > 22 ? msg.text.slice(0, 22) : msg.text;
        ctx.fillText(txt, 318, ay);
        ay += 24;
      }
    }
  }
}
