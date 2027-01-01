import * as THREE from 'three';
import { AircraftState, MissionConfig, RunwayDef } from '../core/types';
import { FT_TO_M } from '../scenarios/missions';

export class WorldScene {
  public group = new THREE.Group();
  private papiLights: THREE.MeshBasicMaterial[] = [];
  private stormFlashLight: THREE.PointLight | null = null;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private landingSpot: THREE.SpotLight;
  private landingTarget = new THREE.Object3D();

  constructor(private scene: THREE.Scene) {
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1.4);
    this.hemiLight = new THREE.HemisphereLight(0x88c0f0, 0x304530, 0.75);
    this.landingSpot = new THREE.SpotLight(0xfff5d6, 0, 1400, Math.PI * 0.14, 0.5, 1.2);
    this.scene.add(this.group);
    this.scene.add(this.sunLight);
    this.scene.add(this.hemiLight);
    this.scene.add(this.landingSpot);
    this.scene.add(this.landingTarget);
    this.landingSpot.target = this.landingTarget;
  }

  public loadMission(mission: MissionConfig): void {
    // Clear previous world geometry
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
    }
    this.papiLights = [];
    this.stormFlashLight = null;

    // 1. Sky, Lighting & Atmospheric Fog
    let skyColor = 0x6ba6df;
    let fogColor = 0x8bbce8;
    if (mission.timeOfDay === 'DUSK') {
      skyColor = 0x2c2238;
      fogColor = 0x66404a;
      this.sunLight.color.setHex(0xff9b54);
      this.sunLight.intensity = 1.25;
      this.sunLight.position.set(8000, 1800, -4000);
      this.hemiLight.color.setHex(0x8c5a6c);
      this.hemiLight.groundColor.setHex(0x1f1d28);
      this.hemiLight.intensity = 0.6;
    } else if (mission.timeOfDay === 'NIGHT') {
      skyColor = 0x050914;
      fogColor = 0x080f1d;
      this.sunLight.color.setHex(0x7ca2d6);
      this.sunLight.intensity = 0.35;
      this.sunLight.position.set(-4000, 5000, 2000);
      this.hemiLight.color.setHex(0x1a2844);
      this.hemiLight.groundColor.setHex(0x06090f);
      this.hemiLight.intensity = 0.35;
    } else {
      this.sunLight.color.setHex(0xfffaf0);
      this.sunLight.intensity = 1.5;
      this.sunLight.position.set(4000, 7000, -3000);
      this.hemiLight.color.setHex(0x9bd2ff);
      this.hemiLight.groundColor.setHex(0x3a5238);
      this.hemiLight.intensity = 0.78;
    }

    this.scene.background = new THREE.Color(skyColor);
    const fogNear = Math.min(250, mission.visibilityM * 0.12);
    this.scene.fog = new THREE.Fog(fogColor, fogNear, mission.visibilityM);

    // 2. Vast Ocean & Landmass Bases
    const oceanGeo = new THREE.PlaneGeometry(180000, 180000);
    const oceanMat = new THREE.MeshLambertMaterial({
      color: mission.timeOfDay === 'NIGHT' ? 0x071426 : mission.timeOfDay === 'DUSK' ? 0x1a3048 : 0x1c5c8a,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(mission.arrival.x * 0.5, -2.5, mission.arrival.z * 0.5);
    this.group.add(ocean);

    // Airport islands / plateaus around Departure & Arrival
    this.buildAirportIsland(mission.departure, mission.timeOfDay);
    this.buildAirportIsland(mission.arrival, mission.timeOfDay);

    // 3. Departure & Arrival Runways with ALS + PAPI
    this.buildRunway(mission.departure, false, mission.timeOfDay);
    this.buildRunway(mission.arrival, true, mission.timeOfDay);

    // 4. Scenic Low-Poly Mountains along corridor (kept safely clear of flight path!)
    this.buildScenicMountains(mission);

    // 5. Cloud Deck & Storm Cells
    this.buildCloudsAndStorms(mission);
  }

  private buildAirportIsland(rwy: RunwayDef, tod: MissionConfig['timeOfDay']): void {
    const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
    const cx = rwy.x + Math.sin(hRad) * rwy.lengthM * 0.5;
    const cz = rwy.z - Math.cos(hRad) * rwy.lengthM * 0.5;

    const landColor = tod === 'NIGHT' ? 0x101c15 : tod === 'DUSK' ? 0x2c3b28 : 0x3b6e3c;
    const islandGeo = new THREE.CylinderGeometry(rwy.lengthM * 0.85, rwy.lengthM * 1.15, 6, 16);
    const islandMat = new THREE.MeshLambertMaterial({ color: landColor });
    const island = new THREE.Mesh(islandGeo, islandMat);
    island.position.set(cx, rwy.elevationM - 3.05, cz);
    this.group.add(island);

    // Control Tower & Terminal silhouettes beside runway
    const towerMat = new THREE.MeshLambertMaterial({ color: tod === 'NIGHT' ? 0x243044 : 0xd0d8e2 });
    const glassMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const towerGroup = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(14, 38, 14), towerMat);
    shaft.position.y = 19;
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(11, 8, 9, 8), glassMat);
    cab.position.y = 42;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff3333 }));
    beacon.position.y = 49;
    towerGroup.add(shaft, cab, beacon);

    // Place 190m to the left of midpoint
    const rx = Math.cos(hRad);
    const rz = Math.sin(hRad);
    towerGroup.position.set(cx - rx * 190, rwy.elevationM, cz - rz * 190);
    this.group.add(towerGroup);

    // Terminal building
    const term = new THREE.Mesh(new THREE.BoxGeometry(140, 16, 42), towerMat);
    term.position.set(cx - rx * 230, rwy.elevationM + 8, cz - rz * 230);
    term.rotation.y = -hRad + Math.PI / 2;
    this.group.add(term);
  }

  private buildRunway(rwy: RunwayDef, isArrival: boolean, tod: MissionConfig['timeOfDay']): void {
    const rwyGroup = new THREE.Group();
    rwyGroup.position.set(rwy.x, rwy.elevationM + 0.04, rwy.z);
    rwyGroup.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    // Runway Asphalt Canvas Texture (sharp centerline, piano keys, aiming point!)
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 256;
    texCanvas.height = 1024;
    const ctx = texCanvas.getContext('2d')!;
    ctx.fillStyle = '#252930';
    ctx.fillRect(0, 0, 256, 1024);

    // Subtle tire rubber marks in touchdown zone
    ctx.fillStyle = 'rgba(10,12,16,0.45)';
    ctx.fillRect(68, 760, 44, 180);
    ctx.fillRect(144, 760, 44, 180);

    // Edge solid white lines
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(14, 0, 6, 1024);
    ctx.fillRect(236, 0, 6, 1024);

    // Threshold piano keys (bottom = z=0 threshold, top = far end)
    for (let i = 0; i < 6; i++) {
      const x = 34 + i * 32;
      ctx.fillRect(x, 965, 18, 48);
      ctx.fillRect(x, 12, 18, 48);
    }

    // Aiming point markers (big white blocks ~300m in)
    ctx.fillRect(46, 845, 36, 56);
    ctx.fillRect(174, 845, 36, 56);
    ctx.fillRect(46, 125, 36, 56);
    ctx.fillRect(174, 125, 36, 56);

    // Centerline dashes
    for (let y = 75; y < 945; y += 44) {
      ctx.fillRect(124, y, 8, 24);
    }

    const rwyTex = new THREE.CanvasTexture(texCanvas);
    rwyTex.anisotropy = 8;

    // Plane extends along -Z from 0 to -lengthM
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(rwy.widthM, rwy.lengthM),
      new THREE.MeshLambertMaterial({ map: rwyTex })
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(0, 0, -rwy.lengthM * 0.5);
    rwyGroup.add(surface);

    // Hold-short taxiway stub on departure right side
    const stub = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 26),
      new THREE.MeshLambertMaterial({ color: 0x303640 })
    );
    stub.rotation.x = -Math.PI / 2;
    stub.position.set(rwy.widthM * 0.5 + 35, -0.02, -45);
    rwyGroup.add(stub);

    // Runway Edge Lights, Threshold Green Lights, Far End Red Lights
    const lightSize = tod === 'DAY' ? 1.0 : 1.7;
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x22ff66 });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xff2233 });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xffaa22 });
    const bulbGeo = new THREE.SphereGeometry(lightSize, 6, 6);

    for (let d = 0; d <= rwy.lengthM; d += 120) {
      const mat = d > rwy.lengthM - 600 ? amberMat : whiteMat;
      const lMesh = new THREE.Mesh(bulbGeo, mat);
      lMesh.position.set(-rwy.widthM * 0.54, 0.8, -d);
      const rMesh = new THREE.Mesh(bulbGeo, mat);
      rMesh.position.set(rwy.widthM * 0.54, 0.8, -d);
      rwyGroup.add(lMesh, rMesh);
    }

    // Green threshold bar & red far-end bar
    for (let x = -rwy.widthM * 0.45; x <= rwy.widthM * 0.45; x += 6) {
      const gBulb = new THREE.Mesh(bulbGeo, greenMat);
      gBulb.position.set(x, 0.8, 1);
      const rBulb = new THREE.Mesh(bulbGeo, redMat);
      rBulb.position.set(x, 0.8, -rwy.lengthM - 1);
      rwyGroup.add(gBulb, rBulb);
    }

    // Approach Lighting System (ALS) & 4-Light PAPI on Arrival Runway
    if (isArrival) {
      for (let d = 60; d <= 720; d += 60) {
        const barWidth = d === 300 ? 32 : 8;
        for (let x = -barWidth; x <= barWidth; x += 8) {
          const alsBulb = new THREE.Mesh(new THREE.SphereGeometry(lightSize * 1.15, 6, 6), whiteMat);
          alsBulb.position.set(x, 1.4, d);
          rwyGroup.add(alsBulb);
        }
      }

      // 4 PAPI units at left side, 300m past threshold
      const papiGeo = new THREE.SphereGeometry(2.1, 8, 8);
      for (let i = 0; i < 4; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: i < 2 ? 0xffffff : 0xff2222 });
        this.papiLights.push(mat);
        const unit = new THREE.Mesh(papiGeo, mat);
        unit.position.set(-rwy.widthM * 0.72 - i * 8, 1.6, -300);
        rwyGroup.add(unit);
      }
    }

    this.group.add(rwyGroup);
  }

  private buildScenicMountains(mission: MissionConfig): void {
    const mtnColor =
      mission.timeOfDay === 'NIGHT' ? 0x0e1522 : mission.timeOfDay === 'DUSK' ? 0x3b2c38 : 0x4b6852;
    const snowColor =
      mission.timeOfDay === 'NIGHT' ? 0x263248 : mission.timeOfDay === 'DUSK' ? 0xb58989 : 0xe2e8f0;
    const mtnMat = new THREE.MeshLambertMaterial({ color: mtnColor, flatShading: true });
    const capMat = new THREE.MeshLambertMaterial({ color: snowColor, flatShading: true });

    const midX = (mission.departure.x + mission.arrival.x) * 0.5;
    const midZ = (mission.departure.z + mission.arrival.z) * 0.5;

    // Place scenic peaks safely offset north/south of corridor (>= 6.5km off track)
    const count = 28;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const frac = (i / count - 0.15) * 1.3;
      const px = mission.departure.x + (mission.arrival.x - mission.departure.x) * frac + Math.sin(i * 4.3) * 3000;
      const pz = midZ + side * (7000 + (i % 5) * 2600);
      const height = 450 + ((i * 271) % 1100);
      const radius = 1400 + ((i * 419) % 1800);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 6), mtnMat);
      cone.position.set(px, height * 0.5 - 10, pz);
      this.group.add(cone);

      if (height > 900) {
        const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.34, height * 0.34, 6), capMat);
        cap.position.set(px, height * 0.83 - 10, pz);
        this.group.add(cap);
      }
    }
    void midX;
  }

  private buildCloudsAndStorms(mission: MissionConfig): void {
    const cloudAltM = Math.min(mission.cloudCeilingFt, 9000) * FT_TO_M;
    const cloudColor =
      mission.timeOfDay === 'NIGHT' ? 0x162033 : mission.timeOfDay === 'DUSK' ? 0x9e6a73 : 0xf1f5f9;
    const cloudMat = new THREE.MeshLambertMaterial({
      color: cloudColor,
      transparent: true,
      opacity: 0.78,
    });
    const puffGeo = new THREE.DodecahedronGeometry(340, 1);

    for (let i = 0; i < 42; i++) {
      const cx = (i / 42) * (mission.arrival.x + 8000) - 3000;
      const cz = Math.sin(i * 1.7) * 14000;
      const cy = cloudAltM + Math.cos(i * 2.3) * 380;
      const puff = new THREE.Mesh(puffGeo, cloudMat);
      puff.scale.set(2.4, 0.55, 1.7);
      puff.position.set(cx, cy, cz);
      this.group.add(puff);
    }

    // Dark thunderhead storm towers
    const stormMat = new THREE.MeshLambertMaterial({
      color: 0x1e2430,
      transparent: true,
      opacity: 0.9,
    });
    for (const cell of mission.storms) {
      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(cell.radiusM * 0.55, cell.radiusM * 0.85, 4200, 10),
        stormMat
      );
      tower.position.set(cell.x, 2200, cell.z);
      this.group.add(tower);

      const anvil = new THREE.Mesh(
        new THREE.CylinderGeometry(cell.radiusM * 1.05, cell.radiusM * 0.6, 700, 10),
        stormMat
      );
      anvil.position.set(cell.x, 4400, cell.z);
      this.group.add(anvil);

      if (!this.stormFlashLight) {
        this.stormFlashLight = new THREE.PointLight(0x9ec5ff, 0, 14000);
        this.stormFlashLight.position.set(cell.x, 1800, cell.z);
        this.group.add(this.stormFlashLight);
      }
    }
  }

  public update(s: AircraftState, mission: MissionConfig): void {
    // Update 4-light PAPI based on actual glideslope deviation (-2.5 = way high, 0 = on 3° path, +2.5 = way low)
    // Remember gsDevDots > 0 means glideslope is ABOVE aircraft (aircraft is LOW -> more RED lights)
    if (this.papiLights.length === 4) {
      const thresholds = [-0.9, -0.3, 0.3, 0.9];
      for (let i = 0; i < 4; i++) {
        const isRed = s.gsDevDots > thresholds[i];
        this.papiLights[i].color.setHex(isRed ? 0xff1e27 : 0xffffff);
      }
    }

    // Landing lights spotlight beam
    if (s.controls.extLights && s.elecMainBusOk) {
      const hRad = s.headingRad;
      const pRad = s.pitchRad;
      this.landingSpot.intensity = mission.timeOfDay === 'DAY' ? 0.6 : 4.5;
      this.landingSpot.position.set(s.x, s.y - 0.8, s.z);
      const fwdX = Math.sin(hRad) * Math.cos(pRad);
      const fwdY = Math.sin(pRad) - 0.08;
      const fwdZ = -Math.cos(hRad) * Math.cos(pRad);
      this.landingTarget.position.set(s.x + fwdX * 180, s.y + fwdY * 180, s.z + fwdZ * 180);
    } else {
      this.landingSpot.intensity = 0;
    }

    // Occasional lightning flash in storm cells
    if (this.stormFlashLight) {
      const flash = Math.sin(s.flightTimeSec * 19) > 0.985 && Math.sin(s.flightTimeSec * 2.7) > 0.6;
      this.stormFlashLight.intensity = flash ? 8 : 0;
    }
  }
}
