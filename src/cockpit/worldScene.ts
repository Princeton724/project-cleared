import * as THREE from 'three';
import { AircraftState, MissionConfig, RunwayDef } from '../core/types';
import { FT_TO_M } from '../scenarios/missions';
import {
  createOceanNormalTexture,
  createRunwayTexture,
  createSoftCloudTexture,
  fbm2D,
} from '../graphics/proceduralMaterials';
import { SkyAndAtmosphere } from '../graphics/skyAndAtmosphere';

export class WorldScene {
  public group = new THREE.Group();
  private papiLights: THREE.MeshBasicMaterial[] = [];
  private stormFlashLight: THREE.PointLight | null = null;
  public sunLight: THREE.DirectionalLight;
  private sunTarget = new THREE.Object3D();
  private hemiLight: THREE.HemisphereLight;
  private landingSpot: THREE.SpotLight;
  private landingTarget = new THREE.Object3D();
  private oceanNormalTex: THREE.CanvasTexture;
  private cloudTex: THREE.CanvasTexture;
  private sunDir = new THREE.Vector3(0.5, 0.5, -0.6).normalize();

  constructor(
    private scene: THREE.Scene,
    private sky: SkyAndAtmosphere
  ) {
    this.oceanNormalTex = createOceanNormalTexture();
    this.cloudTex = createSoftCloudTexture();

    this.sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    const d = 44;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.target = this.sunTarget;

    this.hemiLight = new THREE.HemisphereLight(0x99ccff, 0x304530, 0.8);
    this.landingSpot = new THREE.SpotLight(0xfff5d6, 0, 1600, Math.PI * 0.14, 0.55, 1.1);
    this.landingSpot.target = this.landingTarget;

    this.scene.add(this.group);
    this.scene.add(this.sunLight, this.sunTarget);
    this.scene.add(this.hemiLight);
    this.scene.add(this.landingSpot, this.landingTarget);
  }

  public loadMission(mission: MissionConfig): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.papiLights = [];
    this.stormFlashLight = null;

    // 1. Atmospheric Sky Dome + PMREM Environment Lighting + Fog
    const atmo = this.sky.applyMission(mission);
    this.sunDir.copy(atmo.sunDir);
    this.sunLight.color.setHex(atmo.sunColor);
    this.sunLight.intensity = atmo.sunIntensity;
    this.hemiLight.color.setHex(atmo.hemiSky);
    this.hemiLight.groundColor.setHex(atmo.hemiGround);
    this.hemiLight.intensity = atmo.hemiIntensity;

    // Exponential-feeling atmospheric distance fog tuned to mission visibility
    const fogNear = Math.min(450, mission.visibilityM * 0.14);
    this.scene.fog = new THREE.Fog(atmo.fogColor, fogNear, mission.visibilityM);

    // 2. Sparkling Normal-Mapped PBR Ocean
    const oceanColor =
      mission.timeOfDay === 'NIGHT' ? 0x040d1c : mission.timeOfDay === 'DUSK' ? 0x162d47 : 0x0e4770;
    const oceanGeo = new THREE.PlaneGeometry(200000, 200000);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: oceanColor,
      normalMap: this.oceanNormalTex,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.14,
      metalness: 0.42,
      envMapIntensity: 1.5,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(mission.arrival.x * 0.5, -3.2, mission.arrival.z * 0.5);
    ocean.receiveShadow = true;
    this.group.add(ocean);

    // 3. Procedural FBM Heightmap Coastal Islands & Airport Landmasses
    this.buildProceduralIsland(mission.departure, mission.timeOfDay, 11);
    this.buildProceduralIsland(mission.arrival, mission.timeOfDay, 47);
    this.buildCorridorMountainIslands(mission);

    // 4. High-Detail Runways, Aprons, Control Towers, ALS & 4-Light PAPI
    this.buildRunwayComplex(mission.departure, false, mission);
    this.buildRunwayComplex(mission.arrival, true, mission);

    // 5. Soft Layered Volumetric-Style Cloud Deck & Thunderheads
    this.buildSoftCloudsAndStorms(mission);
  }

  private buildProceduralIsland(rwy: RunwayDef, tod: MissionConfig['timeOfDay'], seed: number): void {
    const size = 15000;
    const segs = 72;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
    const cx = rwy.x + Math.sin(hRad) * rwy.lengthM * 0.5;
    const cz = rwy.z - Math.cos(hRad) * rwy.lengthM * 0.5;
    const fx = Math.sin(hRad);
    const fz = -Math.cos(hRad);
    const rx = Math.cos(hRad);
    const rz = Math.sin(hRad);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const tmpCol = new THREE.Color();

    const nightMul = tod === 'NIGHT' ? 0.28 : tod === 'DUSK' ? 0.72 : 1.0;

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = cx + lx;
      const wz = cz + lz;

      // Coordinates relative to runway center
      const dx = wx - cx;
      const dz = wz - cz;
      const along = dx * fx + dz * fz;
      const cross = dx * rx + dz * rz;

      // Distance from island center (organic radial falloff into ocean)
      const radial = Math.hypot(lx, lz) / (size * 0.46);
      const coastNoise = fbm2D(wx * 0.00028 + seed, wz * 0.00028 - seed, 4);
      const islandMask = THREE.MathUtils.clamp(1.18 - radial + (coastNoise - 0.5) * 0.45, 0, 1);

      // Runway + approach corridor clearance mask (smooth flat airport plateau!)
      const rwyClearAlong = Math.max(0, Math.abs(along) - (rwy.lengthM * 0.56 + 380));
      const rwyClearCross = Math.max(0, Math.abs(cross) - 460);
      const rwyClearDist = Math.hypot(rwyClearAlong * 0.55, rwyClearCross);
      const hillBlend = THREE.MathUtils.smoothstep(rwyClearDist, 0, 1850);

      // Multi-octave mountain height
      const ridge = fbm2D(wx * 0.00042 + seed * 2, wz * 0.00042 + seed, 5);
      const detail = fbm2D(wx * 0.0014 - seed, wz * 0.0014, 3);
      const mountainH = Math.pow(Math.max(0, ridge - 0.25), 1.65) * 1150 + detail * 85;

      // Ensure airport ground stays cleanly at elevationM - 0.18 while coastlines dip under sea (-12m)
      let y = -14;
      if (islandMask > 0.01) {
        const baseLand = THREE.MathUtils.lerp(-14, rwy.elevationM - 0.16, THREE.MathUtils.smoothstep(islandMask, 0.02, 0.28));
        y = baseLand + mountainH * hillBlend * THREE.MathUtils.smoothstep(islandMask, 0.2, 0.65);
      }
      // Guarantee strict flat safety around runway & approach funnel
      if (Math.abs(along) < rwy.lengthM * 0.58 + 500 && Math.abs(cross) < 420) {
        y = rwy.elevationM - 0.16;
      }

      pos.setY(i, y);

      // Elevation-based organic biome coloring (Sand -> Lush Grass -> Deep Pine -> Granite -> Snow)
      if (y < -1.2) {
        tmpCol.setHex(0xc2a878); // Wet coastal sand
      } else if (y < 22) {
        tmpCol.setHex(0x4b7440); // Coastal meadow / airfield turf
      } else if (y < 165) {
        tmpCol.setHex(0x315435); // Deep alpine forest
      } else if (y < 360) {
        tmpCol.setHex(0x5b6166); // Granite mountain slopes
      } else {
        tmpCol.setHex(0xe2e8f0); // Snow-dusted peaks
      }
      // Add subtle natural color variation
      const shade = (0.86 + detail * 0.28) * nightMul;
      colors[i * 3] = tmpCol.r * shade;
      colors[i * 3 + 1] = tmpCol.g * shade;
      colors[i * 3 + 2] = tmpCol.b * shade;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: false,
    });
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.position.set(cx, 0, cz);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildCorridorMountainIslands(mission: MissionConfig): void {
    const nightMul = mission.timeOfDay === 'NIGHT' ? 0.26 : mission.timeOfDay === 'DUSK' ? 0.72 : 1.0;
    const midZ = (mission.departure.z + mission.arrival.z) * 0.5;

    // 6 sculpted FBM mountain islands flanking North & South of the flight corridor
    for (let k = 0; k < 6; k++) {
      const side = k % 2 === 0 ? 1 : -1;
      const frac = 0.22 + (k / 5) * 0.58;
      const ix = mission.departure.x + (mission.arrival.x - mission.departure.x) * frac;
      const iz = midZ + side * (7800 + (k % 3) * 2800);

      const size = 9500;
      const geo = new THREE.PlaneGeometry(size, size, 32, 32);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const cols = new Float32Array(pos.count * 3);
      const c = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const r = Math.hypot(lx, lz) / (size * 0.45);
        const mask = Math.max(0, 1 - r * r);
        const n = fbm2D((ix + lx) * 0.00045 + k * 7, (iz + lz) * 0.00045, 4);
        const h = -12 + mask * (280 + Math.pow(n, 1.5) * 1450);
        pos.setY(i, h);

        if (h < 18) c.setHex(0xb8a074);
        else if (h < 220) c.setHex(0x335737);
        else if (h < 540) c.setHex(0x5d646b);
        else c.setHex(0xeaf0f6);

        cols[i * 3] = c.r * nightMul;
        cols[i * 3 + 1] = c.g * nightMul;
        cols[i * 3 + 2] = c.b * nightMul;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.02 })
      );
      mesh.position.set(ix, 0, iz);
      this.group.add(mesh);
    }
  }

  private buildRunwayComplex(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    const tod = mission.timeOfDay;
    const rwyGroup = new THREE.Group();
    rwyGroup.position.set(rwy.x, rwy.elevationM + 0.04, rwy.z);
    rwyGroup.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    // 1. Weathered PBR Asphalt Runway Surface (Reflective when wet!)
    const rwyTex = createRunwayTexture(rwy.id, mission.runwayWet);
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(rwy.widthM, rwy.lengthM),
      new THREE.MeshStandardMaterial({
        map: rwyTex,
        roughness: mission.runwayWet ? 0.24 : 0.88,
        metalness: mission.runwayWet ? 0.22 : 0.04,
      })
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(0, 0, -rwy.lengthM * 0.5);
    surface.receiveShadow = true;
    rwyGroup.add(surface);

    // 2. Parallel Taxiway, Connecting Stubs & Yellow Centerlines
    const tarmacMat = new THREE.MeshStandardMaterial({
      color: mission.runwayWet ? 0x1e242e : 0x2f3640,
      roughness: mission.runwayWet ? 0.28 : 0.9,
    });
    const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

    const parallelTwy = new THREE.Mesh(new THREE.PlaneGeometry(24, rwy.lengthM + 60), tarmacMat);
    parallelTwy.rotation.x = -Math.PI / 2;
    parallelTwy.position.set(rwy.widthM * 0.5 + 88, -0.03, -rwy.lengthM * 0.5);
    parallelTwy.receiveShadow = true;
    rwyGroup.add(parallelTwy);

    const twyYellow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, rwy.lengthM + 40), yellowLineMat);
    twyYellow.rotation.x = -Math.PI / 2;
    twyYellow.position.set(rwy.widthM * 0.5 + 88, -0.01, -rwy.lengthM * 0.5);
    rwyGroup.add(twyYellow);

    for (const stubZ of [-45, -rwy.lengthM * 0.5, -rwy.lengthM + 45]) {
      const stub = new THREE.Mesh(new THREE.PlaneGeometry(92, 24), tarmacMat);
      stub.rotation.x = -Math.PI / 2;
      stub.position.set(rwy.widthM * 0.5 + 42, -0.02, stubZ);
      stub.receiveShadow = true;
      rwyGroup.add(stub);

      const line = new THREE.Mesh(new THREE.PlaneGeometry(88, 0.85), yellowLineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(rwy.widthM * 0.5 + 42, -0.005, stubZ);
      rwyGroup.add(line);
    }

    // 3. Detailed Control Tower, Hangars & Apron Buildings (Left side of runway)
    const wallMat = new THREE.MeshStandardMaterial({
      color: tod === 'NIGHT' ? 0x3b485e : 0xdce4ee,
      roughness: 0.65,
      metalness: 0.15,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.35 });
    const warmWindowMat = new THREE.MeshBasicMaterial({
      color: tod === 'DAY' ? 0x38bdf8 : new THREE.Color(1.4, 1.15, 0.72), // HDR glow at dusk/night!
      toneMapped: false,
    });

    const tower = new THREE.Group();
    tower.position.set(-165, 0, -rwy.lengthM * 0.44);
    const tBase = new THREE.Mesh(new THREE.BoxGeometry(22, 10, 22), wallMat);
    tBase.position.y = 5;
    const tShaft = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.2, 34, 8), wallMat);
    tShaft.position.y = 25;
    const tCab = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 8.2, 8.5, 10), warmWindowMat);
    tCab.position.y = 45;
    const tRoof = new THREE.Mesh(new THREE.ConeGeometry(13, 4.5, 10), roofMat);
    tRoof.position.y = 51.5;
    const tBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(1.8, 8, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.2, 0.2), toneMapped: false })
    );
    tBeacon.position.y = 55.5;
    tower.add(tBase, tShaft, tCab, tRoof, tBeacon);
    rwyGroup.add(tower);

    // Terminal & Arched Hangars
    const terminal = new THREE.Mesh(new THREE.BoxGeometry(46, 15, 165), wallMat);
    terminal.position.set(-215, 7.5, -rwy.lengthM * 0.48);
    const termGlass = new THREE.Mesh(new THREE.BoxGeometry(47, 5.5, 154), warmWindowMat);
    termGlass.position.set(-215, 9.5, -rwy.lengthM * 0.48);
    rwyGroup.add(terminal, termGlass);

    for (let h = 0; h < 2; h++) {
      const hangar = new THREE.Mesh(
        new THREE.CylinderGeometry(24, 24, 58, 12, 1, false, 0, Math.PI),
        roofMat
      );
      hangar.rotation.z = Math.PI / 2;
      hangar.rotation.y = Math.PI / 2;
      hangar.position.set(-195, 0, -rwy.lengthM * 0.22 - h * 80);
      rwyGroup.add(hangar);
    }

    // 4. HDR Luminous Runway Edge Lights, Threshold Bars, ALS Gantries & 4-Light PAPI
    // Using toneMapped: false + RGB > 1.0 triggers tasteful UnrealBloom halo!
    const bloomBoost = tod === 'DAY' ? 1.15 : 2.3;
    const whiteBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.0 * bloomBoost, 0.96 * bloomBoost, 0.86 * bloomBoost),
      toneMapped: false,
    });
    const greenBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.15 * bloomBoost, 1.05 * bloomBoost, 0.4 * bloomBoost),
      toneMapped: false,
    });
    const redBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.2 * bloomBoost, 0.14 * bloomBoost, 0.16 * bloomBoost),
      toneMapped: false,
    });
    const amberBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.15 * bloomBoost, 0.72 * bloomBoost, 0.15 * bloomBoost),
      toneMapped: false,
    });
    const bulbGeo = new THREE.SphereGeometry(tod === 'DAY' ? 0.75 : 1.15, 6, 6);

    for (let d = 0; d <= rwy.lengthM; d += 100) {
      const mat = d > rwy.lengthM - 600 ? amberBulbMat : whiteBulbMat;
      const lMesh = new THREE.Mesh(bulbGeo, mat);
      lMesh.position.set(-rwy.widthM * 0.54, 0.75, -d);
      const rMesh = new THREE.Mesh(bulbGeo, mat);
      rMesh.position.set(rwy.widthM * 0.54, 0.75, -d);
      rwyGroup.add(lMesh, rMesh);
    }

    for (let x = -rwy.widthM * 0.46; x <= rwy.widthM * 0.46; x += 5.5) {
      const gBulb = new THREE.Mesh(bulbGeo, greenBulbMat);
      gBulb.position.set(x, 0.75, 1.2);
      const rBulb = new THREE.Mesh(bulbGeo, redBulbMat);
      rBulb.position.set(x, 0.75, -rwy.lengthM - 1.2);
      rwyGroup.add(gBulb, rBulb);
    }

    if (isArrival) {
      const postMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.7 });
      for (let d = 60; d <= 780; d += 60) {
        const barWidth = d === 300 ? 34 : 10;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(barWidth * 2 + 2, 0.45, 0.45), postMat);
        bar.position.set(0, 1.6, d);
        rwyGroup.add(bar);
        for (let x = -barWidth; x <= barWidth; x += 6.5) {
          const alsBulb = new THREE.Mesh(new THREE.SphereGeometry(tod === 'DAY' ? 0.9 : 1.35, 6, 6), whiteBulbMat);
          alsBulb.position.set(x, 2.0, d);
          rwyGroup.add(alsBulb);
        }
      }

      // 4 PAPI units in dark housing boxes on left side 300m past threshold
      const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
      const papiGeo = new THREE.SphereGeometry(1.45, 8, 8);
      for (let i = 0; i < 4; i++) {
        const px = -rwy.widthM * 0.72 - i * 8.5;
        const box = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.0, 2.2), housingMat);
        box.position.set(px, 1.0, -300);
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(2.2, 2.2, 2.2),
          toneMapped: false,
        });
        this.papiLights.push(mat);
        const lens = new THREE.Mesh(papiGeo, mat);
        lens.position.set(px, 1.35, -298.8);
        rwyGroup.add(box, lens);
      }
    }

    this.group.add(rwyGroup);
  }

  private buildSoftCloudsAndStorms(mission: MissionConfig): void {
    const cloudAltM = Math.min(mission.cloudCeilingFt, 8500) * FT_TO_M;
    const cloudTint =
      mission.timeOfDay === 'NIGHT' ? 0x22324d : mission.timeOfDay === 'DUSK' ? 0xf2a58a : 0xffffff;

    // Layered soft sprite cloud clusters (atmospheric & lightweight)
    for (let i = 0; i < 55; i++) {
      const cx = (i / 55) * (mission.arrival.x + 14000) - 5000;
      const cz = Math.sin(i * 1.9 + 0.5) * 16500;
      const cy = cloudAltM + Math.cos(i * 2.7) * 320;

      for (let p = 0; p < 3; p++) {
        const mat = new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: cloudTint,
          transparent: true,
          opacity: mission.timeOfDay === 'NIGHT' ? 0.38 : 0.62,
          depthWrite: false,
        });
        const sp = new THREE.Sprite(mat);
        const scaleW = 1400 + ((i * 193 + p * 311) % 1300);
        sp.scale.set(scaleW, scaleW * 0.44, 1);
        sp.position.set(cx + (p - 1) * 420, cy + p * 55, cz + Math.sin(p * 2.1) * 300);
        this.group.add(sp);
      }
    }

    // Dark thunderhead storm cloud stacks
    for (const cell of mission.storms) {
      for (let layer = 0; layer < 5; layer++) {
        const mat = new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: layer > 2 ? 0x475569 : 0x1e293b,
          transparent: true,
          opacity: 0.82,
          depthWrite: false,
        });
        const sp = new THREE.Sprite(mat);
        const sz = cell.radiusM * (1.55 + (layer === 4 ? 0.55 : 0));
        sp.scale.set(sz, sz * 0.58, 1);
        sp.position.set(cell.x, 700 + layer * 780, cell.z);
        this.group.add(sp);
      }

      if (!this.stormFlashLight) {
        this.stormFlashLight = new THREE.PointLight(0xa5d4ff, 0, 16000);
        this.stormFlashLight.position.set(cell.x, 2000, cell.z);
        this.group.add(this.stormFlashLight);
      }
    }
  }

  public update(s: AircraftState, mission: MissionConfig, dt: number): void {
    // Keep Sky Dome & Crisp Shadow Frustum centered around the aircraft!
    this.sky.updateCenter(s.x, s.y, s.z);
    this.sunLight.position.set(
      s.x + this.sunDir.x * 110,
      s.y + this.sunDir.y * 110,
      s.z + this.sunDir.z * 110
    );
    this.sunTarget.position.set(s.x, s.y, s.z);

    // Gently scroll ocean normal map so sunlight sparkles across moving waves
    this.oceanNormalTex.offset.x = (this.oceanNormalTex.offset.x + dt * 0.014) % 1;
    this.oceanNormalTex.offset.y = (this.oceanNormalTex.offset.y + dt * 0.009) % 1;

    // Update HDR 4-light PAPI glideslope colors
    if (this.papiLights.length === 4) {
      const boost = mission.timeOfDay === 'DAY' ? 1.4 : 2.5;
      const thresholds = [-0.9, -0.3, 0.3, 0.9];
      for (let i = 0; i < 4; i++) {
        const isRed = s.gsDevDots > thresholds[i];
        if (isRed) {
          this.papiLights[i].color.setRGB(1.25 * boost, 0.12 * boost, 0.15 * boost);
        } else {
          this.papiLights[i].color.setRGB(1.0 * boost, 0.98 * boost, 0.94 * boost);
        }
      }
    }

    // Landing lights spotlight beam
    if (s.controls.extLights && s.elecMainBusOk) {
      const hRad = s.headingRad;
      const pRad = s.pitchRad;
      this.landingSpot.intensity = mission.timeOfDay === 'DAY' ? 0.8 : 6.0;
      this.landingSpot.position.set(s.x, s.y - 0.8, s.z);
      const fwdX = Math.sin(hRad) * Math.cos(pRad);
      const fwdY = Math.sin(pRad) - 0.08;
      const fwdZ = -Math.cos(hRad) * Math.cos(pRad);
      this.landingTarget.position.set(s.x + fwdX * 190, s.y + fwdY * 190, s.z + fwdZ * 190);
    } else {
      this.landingSpot.intensity = 0;
    }

    // Storm lightning flash
    if (this.stormFlashLight) {
      const flash = Math.sin(s.flightTimeSec * 19) > 0.985 && Math.sin(s.flightTimeSec * 2.7) > 0.6;
      this.stormFlashLight.intensity = flash ? 12 : 0;
    }
  }
}
