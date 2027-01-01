import * as THREE from 'three';
import { AircraftState, MissionConfig } from '../core/types';
import { getRunwayCoords } from '../physics/flightModel';

interface GateEntry {
  mesh: THREE.LineLoop;
  mat: THREE.LineBasicMaterial;
  distBeforeAimM: number;
}

/**
 * Toggleable 3D Highway-in-the-Sky Approach Gates along the exact 3-degree glideslope
 * + 2D screen-space runway/carrier target diamond projection for effortless visual acquisition.
 */
export class ApproachGuides {
  public group = new THREE.Group();
  public enabled = true;
  private gates: GateEntry[] = [];
  private aimWorldPos = new THREE.Vector3();
  private markerEl: HTMLElement;
  private markerDistEl: HTMLElement;
  private markerNameEl: HTMLElement;
  private projVec = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.markerEl = document.getElementById('target-rwy-marker')!;
    this.markerNameEl = document.getElementById('trm-name')!;
    this.markerDistEl = document.getElementById('trm-dist')!;
  }

  public loadMission(mission: MissionConfig): void {
    while (this.group.children.length > 0) {
      const c = this.group.children[0] as THREE.LineLoop;
      c.geometry.dispose();
      this.group.remove(c);
    }
    this.gates = [];

    const arr = mission.arrival;
    const hRad = THREE.MathUtils.degToRad(arr.headingDeg);
    const fx = Math.sin(hRad);
    const fz = -Math.cos(hRad);
    const aimM = arr.style === 'CARRIER' ? 115 : arr.style === 'CLIFF_SLOPE' ? 140 : 300;
    const slopeBoostM = arr.style === 'CLIFF_SLOPE' ? 20 : 0;
    const aimX = arr.x + fx * aimM;
    const aimZ = arr.z + fz * aimM;
    this.aimWorldPos.set(aimX, arr.elevationM + slopeBoostM + 12, aimZ);

    // Build 9 luminous 3D rectangular approach gates from 6800m (3.7 NM) down to 550m before aiming point
    const distancesM = [6800, 5800, 4800, 3900, 3100, 2400, 1750, 1150, 620];
    const gsTan = Math.tan(THREE.MathUtils.degToRad(3.0));

    for (const d of distancesM) {
      const gx = aimX - fx * d;
      const gz = aimZ - fz * d;
      const gy = arr.elevationM + slopeBoostM + d * gsTan + 16;

      // Scale gate width tighter as you approach the threshold for crisp visual funneling
      const hw = THREE.MathUtils.lerp(24, 95, d / 6800);
      const hh = THREE.MathUtils.lerp(13, 52, d / 6800);
      const pts = [
        new THREE.Vector3(-hw, -hh, 0),
        new THREE.Vector3(hw, -hh, 0),
        new THREE.Vector3(hw, hh, 0),
        new THREE.Vector3(-hw, hh, 0),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(0.3, 1.5, 2.2),
        transparent: true,
        opacity: 0.72,
        toneMapped: false,
      });
      const loop = new THREE.LineLoop(geo, mat);
      loop.position.set(gx, gy, gz);
      loop.rotation.y = -hRad;
      this.group.add(loop);
      this.gates.push({ mesh: loop, mat, distBeforeAimM: d });
    }
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    if (!on) this.markerEl.classList.add('hidden');
  }

  public update(s: AircraftState, mission: MissionConfig, camera: THREE.Camera, inFlight: boolean): void {
    this.group.visible = this.enabled && inFlight;
    if (!this.enabled || !inFlight) {
      this.markerEl.classList.add('hidden');
      return;
    }

    const arr = mission.arrival;
    const coords = getRunwayCoords(s.x, s.z, arr);
    const aimM = arr.style === 'CARRIER' ? 115 : arr.style === 'CLIFF_SLOPE' ? 140 : 300;
    const curDistBeforeAim = aimM - coords.alongM;

    // Highlight next upcoming gate in bright emerald green; hide passed gates cleanly
    let highlightedNext = false;
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      if (g.distBeforeAimM > curDistBeforeAim + 120) {
        g.mesh.visible = false;
      } else {
        g.mesh.visible = true;
        if (!highlightedNext) {
          highlightedNext = true;
          g.mat.color.setRGB(0.25, 2.1, 0.85);
          g.mat.opacity = 0.92;
        } else {
          g.mat.color.setRGB(0.28, 1.45, 2.2);
          g.mat.opacity = 0.48;
        }
      }
    }

    // Project arrival runway/carrier aiming point to screen-space diamond marker!
    this.projVec.copy(this.aimWorldPos).project(camera);
    const inFront = this.projVec.z < 1.0 && this.projVec.z > -1.0;
    if (inFront && s.distToDestNm > 0.25 && !s.completed) {
      const sx = (this.projVec.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-this.projVec.y * 0.5 + 0.5) * window.innerHeight;
      const clampedX = THREE.MathUtils.clamp(sx, 48, window.innerWidth - 48);
      const clampedY = THREE.MathUtils.clamp(sy, 64, window.innerHeight - 96);
      this.markerEl.classList.remove('hidden');
      this.markerEl.style.left = `${clampedX}px`;
      this.markerEl.style.top = `${clampedY}px`;
      this.markerNameEl.textContent = arr.style === 'CARRIER' ? `⚓ ${arr.name}` : `🛬 ${arr.name}`;
      this.markerDistEl.textContent = `${s.distToDestNm.toFixed(1)} NM`;
    } else {
      this.markerEl.classList.add('hidden');
    }
  }
}
