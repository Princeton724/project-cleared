import * as THREE from 'three';
import { AircraftState, WeatherPreset } from '../core/types';

export interface WeatherAudioCallbacks {
  onThunder: (distanceFactor: number) => void;
  onHailImpact: () => void;
  onLightningStrikeNear: () => void;
}

/**
 * Real-time 3D Weather Engine:
 * - High-speed 3D Rain streaks rushing past aircraft velocity vector
 * - Bouncing luminous 3D Hailstones + rapid metallic cockpit impact triggers
 * - Forked HDR 3D Lightning Bolts connecting sky to sea/ground + blinding sky flash + thunder delay
 */
export class WeatherSystem {
  public group = new THREE.Group();

  // Rain line segments around camera/aircraft
  private rainLines: THREE.LineSegments;
  private rainPos: Float32Array;
  private readonly RAIN_COUNT = 650;

  // Hailstone instanced/points cluster around aircraft
  private hailPoints: THREE.Points;
  private hailPos: Float32Array;
  private readonly HAIL_COUNT = 340;

  // 3D Forked Lightning Bolt + Flash Light
  private boltGroup = new THREE.Group();
  private flashLight: THREE.PointLight;
  private boltLife = 0;
  private nextBoltTimer = 4.5;
  private pendingThunderDelay = -1;
  private pendingThunderDist = 1;
  private hailTapTimer = 0;

  constructor(
    scene: THREE.Scene,
    private audioCallbacks: WeatherAudioCallbacks
  ) {
    // 1. Rain Streak LineSegments
    this.rainPos = new Float32Array(this.RAIN_COUNT * 6);
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xcbe4ff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    this.group.add(this.rainLines);

    // 2. Hailstones Points (bright white-blue pellets that glint in bloom!)
    this.hailPos = new Float32Array(this.HAIL_COUNT * 3);
    const hailGeo = new THREE.BufferGeometry();
    hailGeo.setAttribute('position', new THREE.BufferAttribute(this.hailPos, 3));
    const hailMat = new THREE.PointsMaterial({
      color: new THREE.Color(1.45, 1.55, 1.75),
      size: 0.24,
      transparent: true,
      opacity: 0.92,
      sizeAttenuation: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.hailPoints = new THREE.Points(hailGeo, hailMat);
    this.hailPoints.frustumCulled = false;
    this.group.add(this.hailPoints);

    // 3. Lightning Bolt Group & Dramatic Sky Flash Light
    this.flashLight = new THREE.PointLight(0xb5dcff, 0, 12000);
    this.group.add(this.boltGroup, this.flashLight);

    this.initParticleSeeds();
    scene.add(this.group);
  }

  private initParticleSeeds(): void {
    for (let i = 0; i < this.RAIN_COUNT; i++) {
      const x = (Math.random() - 0.5) * 44;
      const y = (Math.random() - 0.5) * 26;
      const z = (Math.random() - 0.5) * 44;
      this.rainPos[i * 6] = x;
      this.rainPos[i * 6 + 1] = y;
      this.rainPos[i * 6 + 2] = z;
      this.rainPos[i * 6 + 3] = x;
      this.rainPos[i * 6 + 4] = y - 1.5;
      this.rainPos[i * 6 + 5] = z;
    }
    for (let i = 0; i < this.HAIL_COUNT; i++) {
      this.hailPos[i * 3] = (Math.random() - 0.5) * 34;
      this.hailPos[i * 3 + 1] = (Math.random() - 0.5) * 22;
      this.hailPos[i * 3 + 2] = (Math.random() - 0.5) * 34;
    }
  }

  private spawnLightningBolt(s: AircraftState): void {
    // Clear old bolt geometry
    while (this.boltGroup.children.length > 0) {
      const c = this.boltGroup.children[0] as THREE.Line;
      c.geometry.dispose();
      this.boltGroup.remove(c);
    }

    // Place dramatic forked lightning ahead in the pilot's forward arc (450m ~ 2400m away)
    const angleOffset = (Math.random() - 0.5) * 1.4;
    const boltHeading = s.headingRad + angleOffset;
    const dist = 480 + Math.random() * 1900;
    const bx = s.x + Math.sin(boltHeading) * dist;
    const bz = s.z - Math.cos(boltHeading) * dist;
    const topY = Math.max(s.y + 700, 1400);
    const botY = 0;

    const boltMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(2.4, 2.7, 3.6), // HDR white-violet lightning triggers crisp bloom!
      transparent: true,
      opacity: 1.0,
      toneMapped: false,
    });

    const segments = 16;
    const mainPts: THREE.Vector3[] = [];
    let curX = bx;
    let curZ = bz;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const y = THREE.MathUtils.lerp(topY, botY, t);
      if (i > 0 && i < segments) {
        curX += (Math.random() - 0.5) * 180;
        curZ += (Math.random() - 0.5) * 180;
      }
      mainPts.push(new THREE.Vector3(curX, y, curZ));

      // Add 2–3 jagged branches mid-way down
      if (i >= 4 && i <= 11 && Math.random() < 0.45) {
        const branchPts = [new THREE.Vector3(curX, y, curZ)];
        let brX = curX;
        let brY = y;
        let brZ = curZ;
        const dirX = (Math.random() - 0.5) * 160;
        const dirZ = (Math.random() - 0.5) * 160;
        for (let b = 1; b <= 4; b++) {
          brX += dirX * 0.45 + (Math.random() - 0.5) * 65;
          brY -= 115 + Math.random() * 60;
          brZ += dirZ * 0.45 + (Math.random() - 0.5) * 65;
          branchPts.push(new THREE.Vector3(brX, Math.max(0, brY), brZ));
        }
        const brGeo = new THREE.BufferGeometry().setFromPoints(branchPts);
        this.boltGroup.add(new THREE.Line(brGeo, boltMat));
      }
    }
    const mainGeo = new THREE.BufferGeometry().setFromPoints(mainPts);
    this.boltGroup.add(new THREE.Line(mainGeo, boltMat));

    this.flashLight.position.set(bx, s.y + 350, bz);
    this.boltLife = 0.28 + Math.random() * 0.14;
    s.lightningFlashIntensity = dist < 950 ? 1.0 : 0.65;

    // Realistic speed-of-sound thunder delay (0.3s ~ 2.4s)
    this.pendingThunderDist = THREE.MathUtils.clamp(1 - (dist - 450) / 2200, 0.25, 1.0);
    this.pendingThunderDelay = Math.max(0.25, (dist / 340) * 0.35);

    if (dist < 850) {
      this.audioCallbacks.onLightningStrikeNear();
    }
  }

  public update(s: AircraftState, camera: THREE.Camera, dt: number): void {
    const wx: WeatherPreset = s.activeWeather;
    const hasRain = wx === 'RAIN' || wx === 'STORM' || wx === 'HAIL';
    const hasStorm = wx === 'STORM' || wx === 'HAIL';
    const hasHail = wx === 'HAIL';

    this.rainLines.visible = hasRain;
    this.hailPoints.visible = hasHail;
    s.hailIntensity = hasHail ? 1.0 : 0.0;

    // Center precipitation volume around active camera (works cleanly in BOTH Cockpit & View 5 Exterior!)
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;

    // Relative airflow streak vector (rain falls at -24 m/s minus aircraft velocity)
    const relVx = s.windX - s.vx;
    const relVy = -26 - s.vy;
    const relVz = s.windZ - s.vz;
    const streakScale = hasStorm ? 0.055 : 0.042;

    if (hasRain) {
      const boxW = 44;
      const boxH = 26;
      const halfW = boxW * 0.5;
      const halfH = boxH * 0.5;
      for (let i = 0; i < this.RAIN_COUNT; i++) {
        let px = this.rainPos[i * 6] + relVx * dt;
        let py = this.rainPos[i * 6 + 1] + relVy * dt;
        let pz = this.rainPos[i * 6 + 2] + relVz * dt;

        // Wrap particles cleanly around camera box
        if (px < cx - halfW) px += boxW;
        else if (px > cx + halfW) px -= boxW;
        if (py < cy - halfH) py += boxH;
        else if (py > cy + halfH) py -= boxH;
        if (pz < cz - halfW) pz += boxW;
        else if (pz > cz + halfW) pz -= boxW;

        // Re-seed if camera jumped far (e.g. mission start/reset)
        if (Math.abs(px - cx) > boxW || Math.abs(py - cy) > boxH || Math.abs(pz - cz) > boxW) {
          px = cx + (Math.random() - 0.5) * boxW;
          py = cy + (Math.random() - 0.5) * boxH;
          pz = cz + (Math.random() - 0.5) * boxW;
        }

        this.rainPos[i * 6] = px;
        this.rainPos[i * 6 + 1] = py;
        this.rainPos[i * 6 + 2] = pz;
        this.rainPos[i * 6 + 3] = px + relVx * streakScale;
        this.rainPos[i * 6 + 4] = py + relVy * streakScale;
        this.rainPos[i * 6 + 5] = pz + relVz * streakScale;
      }
      (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    if (hasHail) {
      const boxW = 34;
      const boxH = 22;
      const halfW = boxW * 0.5;
      const halfH = boxH * 0.5;
      for (let i = 0; i < this.HAIL_COUNT; i++) {
        let px = this.hailPos[i * 3] + (relVx * 1.1) * dt;
        let py = this.hailPos[i * 3 + 1] + (-34 - s.vy) * dt;
        let pz = this.hailPos[i * 3 + 2] + (relVz * 1.1) * dt;

        if (px < cx - halfW) px += boxW;
        else if (px > cx + halfW) px -= boxW;
        if (py < cy - halfH) py += boxH;
        else if (py > cy + halfH) py -= boxH;
        if (pz < cz - halfW) pz += boxW;
        else if (pz > cz + halfW) pz -= boxW;

        if (Math.abs(px - cx) > boxW || Math.abs(py - cy) > boxH || Math.abs(pz - cz) > boxW) {
          px = cx + (Math.random() - 0.5) * boxW;
          py = cy + (Math.random() - 0.5) * boxH;
          pz = cz + (Math.random() - 0.5) * boxW;
        }

        this.hailPos[i * 3] = px;
        this.hailPos[i * 3 + 1] = py;
        this.hailPos[i * 3 + 2] = pz;
      }
      (this.hailPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      // Trigger crisp metallic hailstone roof-hammering audio taps!
      this.hailTapTimer -= dt;
      if (this.hailTapTimer <= 0) {
        this.hailTapTimer = 0.045 + Math.random() * 0.095;
        this.audioCallbacks.onHailImpact();
      }
    }

    // Lightning Bolt & Thunder Scheduler
    if (hasStorm) {
      this.nextBoltTimer -= dt;
      if (this.nextBoltTimer <= 0) {
        this.spawnLightningBolt(s);
        this.nextBoltTimer = wx === 'STORM' ? 4.5 + Math.random() * 6.5 : 6.0 + Math.random() * 8.0;
      }
    }

    if (this.boltLife > 0) {
      this.boltLife -= dt;
      const flicker = Math.sin(this.boltLife * 95) > -0.3 ? 1 : 0.25;
      this.boltGroup.visible = true;
      this.flashLight.intensity = 28 * flicker * Math.max(0, this.boltLife / 0.35);
    } else {
      this.boltGroup.visible = false;
      this.flashLight.intensity = 0;
    }

    // Decay cockpit flash intensity smoothly
    s.lightningFlashIntensity = Math.max(0, s.lightningFlashIntensity - dt * 3.8);

    // Delayed Thunder Rumble
    if (this.pendingThunderDelay > 0) {
      this.pendingThunderDelay -= dt;
      if (this.pendingThunderDelay <= 0) {
        this.audioCallbacks.onThunder(this.pendingThunderDist);
        this.pendingThunderDelay = -1;
      }
    }
  }
}
