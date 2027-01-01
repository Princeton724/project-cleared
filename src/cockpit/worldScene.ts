import * as THREE from 'three';
import { AircraftState, MissionConfig, RunwayDef } from '../core/types';
import { FT_TO_M } from '../scenarios/missions';
import { getCarrierMotion } from '../physics/flightModel';
import {
  createCarrierDeckTexture,
  createCountryRoadTexture,
  createRunwayTexture,
  createSoftCloudTexture,
  fbm2D,
} from '../graphics/proceduralMaterials';
import { SkyAndAtmosphere } from '../graphics/skyAndAtmosphere';
import { AtmosphericFogController } from '../graphics/atmosphericFog';
import { GerstnerOcean } from '../graphics/oceanShader';
import { LitCloudSystem } from '../graphics/litClouds';

interface WindsockAnim {
  swivel: THREE.Group;
  segments: THREE.Mesh[];
  phaseOffset: number;
}

export class WorldScene {
  public group = new THREE.Group();
  private papiLights: THREE.MeshBasicMaterial[] = [];
  private stormFlashLight: THREE.PointLight | null = null;
  public sunLight: THREE.DirectionalLight;
  private sunTarget = new THREE.Object3D();
  private hemiLight: THREE.HemisphereLight;
  private landingSpot: THREE.SpotLight;
  private landingTarget = new THREE.Object3D();
  private cloudTex: THREE.CanvasTexture;
  private sunDir = new THREE.Vector3(0.5, 0.5, -0.6).normalize();
  private atmoFog = new AtmosphericFogController();
  private ocean: GerstnerOcean;
  private litClouds: LitCloudSystem;
  private windsocks: WindsockAnim[] = [];
  private spinningProps: THREE.Object3D[] = [];
  private carrierShipGroups: Array<{ group: THREE.Group; baseY: number }> = [];
  private cowObstacleGroup: THREE.Group | null = null;
  private tractorObstacleGroup: THREE.Group | null = null;

  constructor(
    private scene: THREE.Scene,
    private sky: SkyAndAtmosphere
  ) {
    this.cloudTex = createSoftCloudTexture();
    this.ocean = new GerstnerOcean(this.atmoFog);
    this.litClouds = new LitCloudSystem(this.cloudTex, this.atmoFog);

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
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.radius = 2.6;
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
    this.spinningProps = [];
    this.carrierShipGroups = [];
    this.windsocks = [];
    this.cowObstacleGroup = null;
    this.tractorObstacleGroup = null;

    // 1. Atmospheric Sky Dome + PMREM Environment Lighting + Height-Based Aerial Perspective Fog
    const atmo = this.sky.applyMission(mission);
    this.sunDir.copy(atmo.sunDir);
    this.sunLight.color.setHex(atmo.sunColor);
    this.sunLight.intensity = atmo.sunIntensity;
    this.hemiLight.color.setHex(atmo.hemiSky);
    this.hemiLight.groundColor.setHex(atmo.hemiGround);
    this.hemiLight.intensity = atmo.hemiIntensity;

    // Configure custom GLSL Height-Based Aerial Perspective + Sun In-Scattering
    this.atmoFog.configure(mission, atmo.fogColor, atmo.sunDir, atmo.sunColor);
    // Use smooth FogExp2 for sprites/lights to match our Beer-Lambert analytical falloff!
    this.scene.fog = new THREE.FogExp2(atmo.fogColor, 2.2 / Math.max(900, mission.visibilityM));

    // 2. Physical 3D Gerstner Wave Ocean with Fresnel Sun Glint, Whitecaps & Shoreline Surf Foam
    this.ocean.configure(mission, atmo.sunDir, atmo.sunColor);
    this.group.add(this.ocean.mesh);

    // 3. Procedural Terrain matching each runway's style + Instanced Forests & Dusk/Night City Lights
    if (mission.departure.style === 'SEA_ISLAND') {
      this.buildCoralAtollIsland(mission.departure, mission.timeOfDay);
    } else if (mission.departure.style !== 'CARRIER' && mission.departure.style !== 'CLIFF_SLOPE') {
      this.buildProceduralIsland(mission.departure, mission.timeOfDay, 11);
    }

    if (mission.arrival.style === 'SEA_ISLAND') {
      this.buildCoralAtollIsland(mission.arrival, mission.timeOfDay);
    } else if (mission.arrival.style !== 'CARRIER' && mission.arrival.style !== 'CLIFF_SLOPE') {
      this.buildProceduralIsland(mission.arrival, mission.timeOfDay, 47);
    }

    this.buildCorridorMountainIslands(mission);

    // 4. Multi-Style Runways: Airport / Aircraft Carrier / Country Dirt Road / Sea Island / Lukla Cliff
    this.buildStyledRunway(mission.departure, false, mission);
    this.buildStyledRunway(mission.arrival, true, mission);

    // 5. GPU-Instanced Silver-Lining Sun-Lit Cloud Deck & Thunderheads
    const cloudAltM = Math.min(mission.cloudCeilingFt, 8500) * FT_TO_M;
    this.litClouds.rebuild(mission, atmo.sunDir, atmo.sunColor, cloudAltM);
    this.group.add(this.litClouds.group);
    this.setupStormFlashLight(mission);

    // 6. Inject Physically-Inspired Height-Based Aerial Perspective onto all PBR World Materials!
    const hooked = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        if (!hooked.has(obj.material)) {
          hooked.add(obj.material);
          this.atmoFog.applyToMaterial(obj.material);
        }
      }
    });
  }

  private sampleIslandHeight(
    rwy: RunwayDef,
    cx: number,
    cz: number,
    fx: number,
    fz: number,
    rx: number,
    rz: number,
    size: number,
    seed: number,
    wx: number,
    wz: number
  ): { y: number; detail: number; along: number; cross: number } {
    const lx = wx - cx;
    const lz = wz - cz;
    const along = lx * fx + lz * fz;
    const cross = lx * rx + lz * rz;

    const radial = Math.hypot(lx, lz) / (size * 0.46);
    const coastNoise = fbm2D(wx * 0.00028 + seed, wz * 0.00028 - seed, 4);
    const islandMask = THREE.MathUtils.clamp(1.18 - radial + (coastNoise - 0.5) * 0.45, 0, 1);

    const rwyClearAlong = Math.max(0, Math.abs(along) - (rwy.lengthM * 0.56 + 380));
    const rwyClearCross = Math.max(0, Math.abs(cross) - 460);
    const rwyClearDist = Math.hypot(rwyClearAlong * 0.55, rwyClearCross);
    const hillBlend = THREE.MathUtils.smoothstep(rwyClearDist, 0, 1850);

    const ridge = fbm2D(wx * 0.00042 + seed * 2, wz * 0.00042 + seed, 5);
    const detail = fbm2D(wx * 0.0014 - seed, wz * 0.0014, 3);
    const mountainH = Math.pow(Math.max(0, ridge - 0.25), 1.65) * 1150 + detail * 85;

    let y = -14;
    if (islandMask > 0.01) {
      const baseLand = THREE.MathUtils.lerp(-14, rwy.elevationM - 0.16, THREE.MathUtils.smoothstep(islandMask, 0.02, 0.28));
      y = baseLand + mountainH * hillBlend * THREE.MathUtils.smoothstep(islandMask, 0.2, 0.65);
    }
    if (Math.abs(along) < rwy.lengthM * 0.58 + 500 && Math.abs(cross) < 420) {
      y = rwy.elevationM - 0.16;
    }
    return { y, detail, along, cross };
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

      const { y, detail } = this.sampleIslandHeight(rwy, cx, cz, fx, fz, rx, rz, size, seed, wx, wz);
      pos.setY(i, y);

      // Elevation-based organic biome coloring (Country Road = Golden Farmland!)
      const isFarm = rwy.style === 'COUNTRY_ROAD';
      if (y < -1.2) {
        tmpCol.setHex(0xc2a878); // Wet coastal sand
      } else if (y < 22) {
        if (isFarm) {
          const fieldHash = (Math.floor(wx / 320) + Math.floor(wz / 320)) & 3;
          tmpCol.setHex(fieldHash === 0 ? 0xc29b48 : fieldHash === 1 ? 0x6b843b : fieldHash === 2 ? 0xa38544 : 0x4f7236);
        } else {
          tmpCol.setHex(0x4b7440); // Coastal meadow / airfield turf
        }
      } else if (y < 165) {
        tmpCol.setHex(0x315435); // Deep alpine forest
      } else if (y < 360) {
        tmpCol.setHex(0x5b6166); // Granite mountain slopes
      } else {
        tmpCol.setHex(0xe2e8f0); // Snow-dusted peaks
      }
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

    // Populate high-density GPU-Instanced Forest & Dusk/Night City Light Clusters on this island!
    this.buildInstancedIslandForest(rwy, tod, cx, cz, fx, fz, rx, rz, size, seed);
    this.buildNightCityLights(rwy, tod, cx, cz, fx, fz, rx, rz, size, seed);
  }

  /**
   * High-Density GPU-Instanced Forest (420+ trees in 2 draw calls!)
   * Strictly clears the runway & approach corridor and hugs terrain height via sampleIslandHeight.
   */
  private buildInstancedIslandForest(
    rwy: RunwayDef,
    tod: MissionConfig['timeOfDay'],
    cx: number,
    cz: number,
    fx: number,
    fz: number,
    rx: number,
    rz: number,
    size: number,
    seed: number
  ): void {
    const isFarm = rwy.style === 'COUNTRY_ROAD';
    const targetCount = isFarm ? 280 : 460;
    const placements: Array<{ x: number; y: number; z: number; scale: number; rotY: number; tint: number }> = [];

    let rng = (seed * 9301 + 49297) % 233280;
    const rand = () => {
      rng = (rng * 9301 + 49297) % 233280;
      return rng / 233280;
    };

    for (let attempt = 0; attempt < targetCount * 6 && placements.length < targetCount; attempt++) {
      // Cluster denser near airport perimeter (within 500..4600m) for rich low-altitude flyover visuals
      const dist = 340 + Math.pow(rand(), 1.35) * 4400;
      const ang = rand() * Math.PI * 2;
      const wx = cx + Math.cos(ang) * dist;
      const wz = cz + Math.sin(ang) * dist;

      const { y, along, cross } = this.sampleIslandHeight(rwy, cx, cz, fx, fz, rx, rz, size, seed, wx, wz);
      // Only grow trees above shoreline and below alpine rock line
      if (y < 2.2 || y > 215) continue;
      // Strict runway + taxiway + terminal + approach funnel clearance!
      if (Math.abs(along) < rwy.lengthM * 0.56 + 420 && Math.abs(cross) < 310) continue;
      // Also clear approach/departure extended centerline funnel
      if (Math.abs(cross) < 165 && Math.abs(along) < rwy.lengthM * 0.5 + 1500) continue;

      const forestPatch = fbm2D(wx * 0.0012 + seed, wz * 0.0012 - seed, 2);
      if (forestPatch < (isFarm ? 0.44 : 0.34)) continue;

      placements.push({
        x: wx,
        y,
        z: wz,
        scale: 0.75 + rand() * 0.95,
        rotY: rand() * Math.PI * 2,
        tint: rand(),
      });
    }

    if (placements.length === 0) return;

    const nightMul = tod === 'NIGHT' ? 0.32 : tod === 'DUSK' ? 0.76 : 1.0;
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.72, 5.2, 5);
    trunkGeo.translate(0, 2.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x523925).multiplyScalar(nightMul),
      roughness: 0.95,
    });

    const crownGeo = isFarm
      ? new THREE.DodecahedronGeometry(4.4, 0)
      : new THREE.ConeGeometry(4.1, 13.5, 6);
    crownGeo.translate(0, isFarm ? 8.0 : 10.2, 0);
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.02,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, placements.length);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y - 0.35, p.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(p.scale, p.scale * (0.9 + p.tint * 0.28), p.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);

      if (isFarm) {
        col.setHex(p.tint > 0.72 ? 0x9c6b2f : p.tint > 0.38 ? 0x3f6b32 : 0x2d5428);
      } else {
        col.setHex(p.tint > 0.65 ? 0x2a5432 : p.tint > 0.3 ? 0x214429 : 0x34613a);
      }
      col.multiplyScalar(nightMul);
      crowns.setColorAt(i, col);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

    this.group.add(trunks, crowns);
  }

  /**
   * HDR Glowing Dusk/Night Coastal City Lights, Highway Ribbons & Illuminated Town Skyline!
   * Triggers subtle selective UnrealBloom halo so night/dusk approaches feel alive.
   */
  private buildNightCityLights(
    rwy: RunwayDef,
    tod: MissionConfig['timeOfDay'],
    cx: number,
    cz: number,
    fx: number,
    fz: number,
    rx: number,
    rz: number,
    size: number,
    seed: number
  ): void {
    const isDark = tod === 'NIGHT' || tod === 'DUSK';
    const isFarm = rwy.style === 'COUNTRY_ROAD';
    const lightPts: Array<{ x: number; y: number; z: number; s: number; col: THREE.Color }> = [];
    const bldgPlacements: Array<{ x: number; y: number; z: number; w: number; h: number; d: number; rot: number }> = [];

    let rng = (seed * 4127 + 19391) % 233280;
    const rand = () => {
      rng = (rng * 9301 + 49297) % 233280;
      return rng / 233280;
    };

    const bloomScale = tod === 'NIGHT' ? 2.15 : tod === 'DUSK' ? 1.45 : 0.0;
    const palette = [
      new THREE.Color(1.0 * bloomScale, 0.72 * bloomScale, 0.30 * bloomScale), // Sodium amber streetlight
      new THREE.Color(0.95 * bloomScale, 0.88 * bloomScale, 0.72 * bloomScale), // Warm residential window
      new THREE.Color(0.55 * bloomScale, 0.82 * bloomScale, 1.05 * bloomScale), // Cool commercial LED
    ];

    // 2 coastal town districts flanking the airport (opposite side from high mountains, well clear of runway!)
    const districtCenters: Array<[number, number]> = isFarm
      ? [[-950, -400]]
      : [
          [-1050, -350],
          [1150, 420],
        ];

    for (const [dCross, dAlong] of districtCenters) {
      const gridCols = isFarm ? 5 : 9;
      const gridRows = isFarm ? 5 : 8;
      for (let gx = -gridCols; gx <= gridCols; gx++) {
        for (let gz = -gridRows; gz <= gridRows; gz++) {
          const along = dAlong + gz * 135 + (rand() - 0.5) * 35;
          const cross = dCross + gx * 135 + (rand() - 0.5) * 35;
          if (Math.abs(cross) < 340 && Math.abs(along) < rwy.lengthM * 0.65 + 700) continue;

          const wx = cx + fx * along + rx * cross;
          const wz = cz + fz * along + rz * cross;
          const { y } = this.sampleIslandHeight(rwy, cx, cz, fx, fz, rx, rz, size, seed, wx, wz);
          if (y < 1.5 || y > 78) continue;

          // Low-rise urban silhouette block (visible day & night)
          if (rand() > 0.38) {
            const h = isFarm ? 7 + rand() * 8 : 10 + rand() * 28;
            bldgPlacements.push({
              x: wx,
              y,
              z: wz,
              w: 16 + rand() * 18,
              h,
              d: 16 + rand() * 18,
              rot: -THREE.MathUtils.degToRad(rwy.headingDeg),
            });
            if (isDark) {
              lightPts.push({
                x: wx,
                y: y + h * 0.65,
                z: wz,
                s: 1.9 + rand() * 1.4,
                col: palette[Math.floor(rand() * palette.length)],
              });
            }
          } else if (isDark && rand() > 0.22) {
            // Streetlight point along avenues
            lightPts.push({
              x: wx,
              y: y + 4.5,
              z: wz,
              s: 1.45 + rand() * 0.9,
              col: palette[0],
            });
          }
        }
      }
    }

    // Coastal access highway sodium-light ribbon at dusk/night
    if (isDark && !isFarm) {
      for (let k = -16; k <= 16; k++) {
        const along = k * 145;
        const cross = -560 - Math.sin(k * 0.25) * 140;
        const wx = cx + fx * along + rx * cross;
        const wz = cz + fz * along + rz * cross;
        const { y } = this.sampleIslandHeight(rwy, cx, cz, fx, fz, rx, rz, size, seed, wx, wz);
        if (y < 1.2 || y > 95) continue;
        lightPts.push({
          x: wx,
          y: y + 5.5,
          z: wz,
          s: 1.65,
          col: palette[0],
        });
      }
    }

    if (bldgPlacements.length > 0) {
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      bGeo.translate(0, 0.5, 0);
      const bMat = new THREE.MeshStandardMaterial({
        color: tod === 'NIGHT' ? 0x1c2536 : tod === 'DUSK' ? 0x475569 : 0x9aa6b5,
        roughness: 0.72,
        metalness: 0.18,
      });
      const bInst = new THREE.InstancedMesh(bGeo, bMat, bldgPlacements.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < bldgPlacements.length; i++) {
        const b = bldgPlacements[i];
        dummy.position.set(b.x, b.y - 0.5, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        bInst.setMatrixAt(i, dummy.matrix);
      }
      bInst.instanceMatrix.needsUpdate = true;
      this.group.add(bInst);
    }

    if (lightPts.length > 0) {
      const lGeo = new THREE.OctahedronGeometry(1.0, 0);
      const lMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
      const lInst = new THREE.InstancedMesh(lGeo, lMat, lightPts.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < lightPts.length; i++) {
        const pt = lightPts[i];
        dummy.position.set(pt.x, pt.y, pt.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(pt.s);
        dummy.updateMatrix();
        lInst.setMatrixAt(i, dummy.matrix);
        lInst.setColorAt(i, pt.col);
      }
      lInst.instanceMatrix.needsUpdate = true;
      if (lInst.instanceColor) lInst.instanceColor.needsUpdate = true;
      this.group.add(lInst);
    }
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

  private buildStyledRunway(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    if (rwy.style === 'CARRIER') {
      this.buildAircraftCarrier(rwy, isArrival, mission);
    } else if (rwy.style === 'CLIFF_SLOPE') {
      this.buildLuklaCliffRunway(rwy, isArrival, mission);
      this.buildWindsock(rwy, mission, Math.tan(THREE.MathUtils.degToRad(rwy.slopeDeg ?? 8.0)) * 180);
    } else if (rwy.style === 'COUNTRY_ROAD') {
      this.buildCountryRoadComplex(rwy, isArrival, mission);
      this.buildWindsock(rwy, mission, 0);
    } else if (rwy.style === 'SEA_ISLAND') {
      this.buildSeaIslandRunway(rwy, isArrival, mission);
      this.buildWindsock(rwy, mission, 0);
    } else {
      this.buildRunwayComplex(rwy, isArrival, mission);
      this.buildWindsock(rwy, mission, 0);
    }
  }

  /**
   * Animated 3D Aviation Windsock beside land runways:
   * Rotates into mission.windDirDeg (pointing downwind), droops/inflates by wind speed, and ripples live!
   */
  private buildWindsock(rwy: RunwayDef, mission: MissionConfig, extraElevM: number): void {
    const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
    const fx = Math.sin(hRad);
    const fz = -Math.cos(hRad);
    const rx = Math.cos(hRad);
    const rz = Math.sin(hRad);

    const alongM = Math.min(220, rwy.lengthM * 0.25);
    const crossM = -(rwy.widthM * 0.5 + 26);

    const root = new THREE.Group();
    root.position.set(
      rwy.x + fx * alongM + rx * crossM,
      rwy.elevationM + extraElevM,
      rwy.z + fz * alongM + rz * crossM
    );

    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.5 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 7.6, 8), poleMat);
    pole.position.y = 3.8;
    const obsLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 6, 6),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.4, 0.2, 0.2),
        toneMapped: false,
      })
    );
    obsLight.position.y = 7.75;
    root.add(pole, obsLight);

    const swivel = new THREE.Group();
    swivel.position.set(0, 7.1, 0);
    // Point downwind: windDirDeg is the direction wind blows FROM, so downwind is windDirDeg + 180°
    const downwindRad = THREE.MathUtils.degToRad((mission.windDirDeg + 180) % 360);
    swivel.rotation.y = -downwindRad;

    const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.72, side: THREE.DoubleSide });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72, side: THREE.DoubleSide });

    const segments: THREE.Mesh[] = [];
    const radii = [
      [0.52, 0.44],
      [0.44, 0.36],
      [0.36, 0.28],
      [0.28, 0.20],
    ];
    let parentObj: THREE.Object3D = swivel;
    for (let i = 0; i < 4; i++) {
      const segGeo = new THREE.CylinderGeometry(radii[i][1], radii[i][0], 1.15, 10, 1, true);
      segGeo.rotateX(-Math.PI / 2); // Extend along -Z (forward in yaw-0 North frame)
      segGeo.translate(0, 0, -0.575);
      const segMesh = new THREE.Mesh(segGeo, i % 2 === 0 ? orangeMat : whiteMat);
      segMesh.position.set(0, 0, i === 0 ? -0.35 : -1.10);
      parentObj.add(segMesh);
      parentObj = segMesh;
      segments.push(segMesh);
    }

    root.add(swivel);
    this.windsocks.push({ swivel, segments, phaseOffset: (rwy.x + rwy.z) * 0.01 });
    this.group.add(root);
  }

  /**
   * Himalayan Lukla-Style 8-Degree Steep Sloped Mountain Cliff Airport!
   * Sheer 420m drop-off at threshold + tilted asphalt ramp + towering snow granite wall at far end!
   */
  private buildLuklaCliffRunway(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    const grp = new THREE.Group();
    grp.position.set(rwy.x, rwy.elevationM, rwy.z);
    grp.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    const slopeDeg = rwy.slopeDeg ?? 8.0;
    const slopeRad = THREE.MathUtils.degToRad(slopeDeg);
    const nightMul = mission.timeOfDay === 'NIGHT' ? 0.35 : mission.timeOfDay === 'DUSK' ? 0.78 : 1.0;

    const rockMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x525b66).multiplyScalar(nightMul),
      roughness: 0.92,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xeef4fa).multiplyScalar(nightMul),
      roughness: 0.75,
    });

    const endRise = Math.tan(slopeRad) * rwy.lengthM;
    const cliffBody = new THREE.Mesh(new THREE.BoxGeometry(360, rwy.elevationM + 260, rwy.lengthM + 240), rockMat);
    cliffBody.position.set(0, -(rwy.elevationM + 260) * 0.5 + endRise * 0.5 - 2, -rwy.lengthM * 0.5 - 115);
    cliffBody.rotation.x = slopeRad;
    cliffBody.receiveShadow = true;
    grp.add(cliffBody);

    const wallZ = slopeDeg > 0 ? -rwy.lengthM - 150 : 220;
    const wallY = slopeDeg > 0 ? endRise + 220 : 240;
    const wallPeak = new THREE.Mesh(new THREE.ConeGeometry(420, 620, 7), snowMat);
    wallPeak.position.set(0, wallY, wallZ);
    grp.add(wallPeak);

    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const pk = new THREE.Mesh(new THREE.ConeGeometry(280 + k * 70, 520 + k * 140, 6), k % 2 === 0 ? snowMat : rockMat);
        pk.position.set(side * (340 + k * 140), 120 + k * 90, -k * 380 - 150);
        grp.add(pk);
      }
    }

    const slopeLen = rwy.lengthM / Math.cos(slopeRad);
    const rwyTex = createRunwayTexture(rwy.id, mission.runwayWet);
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(rwy.widthM, slopeLen),
      new THREE.MeshStandardMaterial({ map: rwyTex, roughness: 0.85 })
    );
    surface.rotation.x = -Math.PI / 2 + slopeRad;
    surface.position.set(0, endRise * 0.5 + 0.08, -rwy.lengthM * 0.5);
    surface.receiveShadow = true;
    grp.add(surface);

    const beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 1.8, 0.35), toneMapped: false });
    const redMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.2, 0.2), toneMapped: false });
    const bulbGeo = new THREE.SphereGeometry(1.05, 6, 6);
    for (let d = 0; d <= rwy.lengthM; d += 65) {
      const ly = Math.tan(slopeRad) * d + 0.9;
      const bL = new THREE.Mesh(bulbGeo, d > rwy.lengthM - 150 ? redMat : beaconMat);
      bL.position.set(-rwy.widthM * 0.56, ly, -d);
      const bR = new THREE.Mesh(bulbGeo, d > rwy.lengthM - 150 ? redMat : beaconMat);
      bR.position.set(rwy.widthM * 0.56, ly, -d);
      grp.add(bL, bR);
    }

    const chalet = new THREE.Mesh(new THREE.BoxGeometry(24, 10, 32), new THREE.MeshStandardMaterial({ color: 0x7c2d12 }));
    chalet.position.set(-54, endRise * 0.65 + 5, -rwy.lengthM * 0.65);
    grp.add(chalet);

    // Instanced snow-dusted Himalayan alpine pines flanking the cliff shoulders
    const pineCount = 120;
    const pTrunkGeo = new THREE.CylinderGeometry(0.35, 0.58, 4.2, 5);
    pTrunkGeo.translate(0, 2.1, 0);
    const pCrownGeo = new THREE.ConeGeometry(3.5, 11.5, 6);
    pCrownGeo.translate(0, 8.2, 0);
    const pTrunks = new THREE.InstancedMesh(
      pTrunkGeo,
      new THREE.MeshStandardMaterial({ color: new THREE.Color(0x473324).multiplyScalar(nightMul), roughness: 0.94 }),
      pineCount
    );
    const pCrowns = new THREE.InstancedMesh(
      pCrownGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
      pineCount
    );
    const pDummy = new THREE.Object3D();
    const pCol = new THREE.Color();
    for (let i = 0; i < pineCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const along = ((i * 53) % Math.max(200, Math.floor(rwy.lengthM - 40))) + 20;
      const cross = side * (rwy.widthM * 0.5 + 34 + ((i * 29) % 105));
      const py = Math.tan(slopeRad) * along - 1.5;
      const sc = 0.72 + ((i * 17) % 10) * 0.07;
      pDummy.position.set(cross, py, -along);
      pDummy.rotation.set(0, i * 1.1, 0);
      pDummy.scale.setScalar(sc);
      pDummy.updateMatrix();
      pTrunks.setMatrixAt(i, pDummy.matrix);
      pCrowns.setMatrixAt(i, pDummy.matrix);
      pCol.setHex(i % 3 === 0 ? 0xcad9e0 : 0x264b35).multiplyScalar(nightMul);
      pCrowns.setColorAt(i, pCol);
    }
    pTrunks.instanceMatrix.needsUpdate = true;
    pCrowns.instanceMatrix.needsUpdate = true;
    if (pCrowns.instanceColor) pCrowns.instanceColor.needsUpdate = true;
    grp.add(pTrunks, pCrowns);

    if (isArrival) {
      const papiGeo = new THREE.SphereGeometry(1.35, 8, 8);
      for (let i = 0; i < 4; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2), toneMapped: false });
        this.papiLights.push(mat);
        const unit = new THREE.Mesh(papiGeo, mat);
        unit.position.set(-rwy.widthM * 0.72 - i * 6, Math.tan(slopeRad) * 140 + 1.5, -140);
        grp.add(unit);
      }
    }

    this.group.add(grp);
  }

  /**
   * Tropical Coral Atoll Island with Turquoise Shallow Lagoon & White Sand Beach
   */
  private buildCoralAtollIsland(rwy: RunwayDef, tod: MissionConfig['timeOfDay']): void {
    const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
    const cx = rwy.x + Math.sin(hRad) * rwy.lengthM * 0.5;
    const cz = rwy.z - Math.cos(hRad) * rwy.lengthM * 0.5;
    const nightMul = tod === 'NIGHT' ? 0.3 : tod === 'DUSK' ? 0.78 : 1.0;

    const atoll = new THREE.Group();
    atoll.position.set(cx, 0, cz);
    atoll.rotation.y = -hRad;

    // Outer turquoise coral lagoon shelf (shimmering shallow water)
    const lagoonMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x14b8a6).multiplyScalar(nightMul),
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.78,
    });
    const lagoon = new THREE.Mesh(new THREE.CylinderGeometry(rwy.lengthM * 0.78, rwy.lengthM * 0.92, 1.4, 32), lagoonMat);
    lagoon.scale.set(0.45, 1, 1.05);
    lagoon.position.y = -2.7;
    atoll.add(lagoon);

    // Bright white coral sand beach rim
    const sandMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xf3e5c0).multiplyScalar(nightMul),
      roughness: 0.92,
    });
    const beach = new THREE.Mesh(new THREE.CylinderGeometry(rwy.lengthM * 0.58, rwy.lengthM * 0.65, 2.8, 32), sandMat);
    beach.scale.set(0.28, 1, 1.04);
    beach.position.y = -1.62;
    beach.receiveShadow = true;
    atoll.add(beach);

    // Lush emerald tropical interior grass strip
    const grassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x3a8244).multiplyScalar(nightMul),
      roughness: 0.9,
    });
    const turf = new THREE.Mesh(new THREE.CylinderGeometry(rwy.lengthM * 0.52, rwy.lengthM * 0.55, 0.4, 28), grassMat);
    turf.scale.set(0.22, 1, 1.0);
    turf.position.y = -0.22;
    turf.receiveShadow = true;
    atoll.add(turf);

    this.group.add(atoll);
  }

  /**
   * Tropical Sea Island Runway lined with 3D Palm Trees, Beach Cabanas & Pier
   */
  private buildSeaIslandRunway(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    this.buildRunwayComplex(rwy, isArrival, mission);

    const palmGroup = new THREE.Group();
    palmGroup.position.set(rwy.x, rwy.elevationM, rwy.z);
    palmGroup.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c5434, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x228b3b, roughness: 0.75 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xd9a05b, roughness: 0.85 });
    const cabanaMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.7 });

    // Clusters of 3D palm trees along both beaches (safely clear of wingspan!)
    for (let d = 80; d < rwy.lengthM - 80; d += 115) {
      for (const side of [-1, 1]) {
        const px = side * (rwy.widthM * 0.5 + 34 + ((d * 17) % 35));
        const h = 9 + ((d * 13) % 6);
        const tree = new THREE.Group();
        tree.position.set(px, 0, -d);

        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.48, h, 6), trunkMat);
        trunk.position.y = h * 0.5;
        trunk.rotation.z = side * 0.14;
        tree.add(trunk);

        for (let f = 0; f < 6; f++) {
          const ang = (f / 6) * Math.PI * 2;
          const frond = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 4.4), leafMat);
          frond.position.set(Math.sin(ang) * 1.9 + side * 0.7, h - 0.2, Math.cos(ang) * 1.9);
          frond.rotation.y = ang;
          frond.rotation.x = 0.35;
          tree.add(frond);
        }
        palmGroup.add(tree);
      }
    }

    // Resort Beach Cabanas & Wooden Pier on right beach
    for (let c = 0; c < 4; c++) {
      const cab = new THREE.Group();
      cab.position.set(rwy.widthM * 0.5 + 78, 0, -320 - c * 140);
      const walls = new THREE.Mesh(new THREE.BoxGeometry(12, 5.5, 10), cabanaMat);
      walls.position.y = 2.75;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(9.5, 4.2, 4), roofMat);
      roof.position.y = 7.4;
      roof.rotation.y = Math.PI / 4;
      cab.add(walls, roof);
      if (mission.timeOfDay !== 'DAY') {
        const lantern = new THREE.Mesh(
          new THREE.SphereGeometry(0.95, 6, 6),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 1.45, 0.55), toneMapped: false })
        );
        lantern.position.set(-6.5, 4.2, 0);
        cab.add(lantern);
      }
      palmGroup.add(cab);
    }

    this.group.add(palmGroup);
  }

  /**
   * Narrow Country Dirt & Gravel Road lined with Red Barns, Silos, Windmills & Fence Posts
   */
  private buildCountryRoadComplex(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    const tod = mission.timeOfDay;
    const grp = new THREE.Group();
    grp.position.set(rwy.x, rwy.elevationM + 0.04, rwy.z);
    grp.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    // Packed Dirt & Gravel Road Surface
    const dirtTex = createCountryRoadTexture();
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(rwy.widthM + 6, rwy.lengthM),
      new THREE.MeshStandardMaterial({ map: dirtTex, roughness: 0.96, metalness: 0.02 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -rwy.lengthM * 0.5);
    road.receiveShadow = true;
    grp.add(road);

    // Wooden fence posts along both edges (at ±24m so RJ-200 23.2m wingspan clears cleanly when centered!)
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4c32, roughness: 0.92 });
    const postGeo = new THREE.BoxGeometry(0.35, 1.8, 0.35);
    const railGeo = new THREE.BoxGeometry(0.18, 0.22, 36);
    for (let d = 20; d < rwy.lengthM - 20; d += 36) {
      for (const side of [-1, 1]) {
        const fx = side * (rwy.widthM * 0.5 + 12);
        const post = new THREE.Mesh(postGeo, woodMat);
        post.position.set(fx, 0.9, -d);
        const rail = new THREE.Mesh(railGeo, woodMat);
        rail.position.set(fx, 1.35, -d - 18);
        grp.add(post, rail);
      }
    }

    // Classic Red Barns, Metallic Grain Silos & Spinning Windmills
    const barnRed = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.78 });
    const roofDark = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });
    const siloMetal = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.75 });
    const treeFoliage = new THREE.MeshStandardMaterial({ color: 0x2f5e2e, roughness: 0.88 });

    const barnCoords = [
      [-68, -320],
      [78, -680],
      [-75, -1180],
    ];
    for (const [bx, bz] of barnCoords) {
      const barn = new THREE.Group();
      barn.position.set(bx, 0, bz);
      const body = new THREE.Mesh(new THREE.BoxGeometry(22, 12, 32), barnRed);
      body.position.y = 6;
      body.castShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(19, 7, 4), roofDark);
      roof.position.y = 15.5;
      roof.rotation.y = Math.PI / 4;
      const silo = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 22, 14), siloMetal);
      silo.position.set(16, 11, -6);
      const siloCap = new THREE.Mesh(new THREE.SphereGeometry(4.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), siloMetal);
      siloCap.position.set(16, 22, -6);
      barn.add(body, roof, silo, siloCap);
      grp.add(barn);
    }

    // Spinning Farm Windmills!
    for (const [wx, wz] of [[65, -240], [-64, -840]]) {
      const mill = new THREE.Group();
      mill.position.set(wx, 0, wz);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.4, 24, 6), siloMetal);
      mast.position.y = 12;
      const rotor = new THREE.Group();
      rotor.position.set(0, 23, 1.2);
      for (let b = 0; b < 4; b++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.9, 9.5, 0.12), new THREE.MeshStandardMaterial({ color: 0xf1f5f9 }));
        blade.rotation.z = (b * Math.PI) / 2;
        blade.position.set(Math.sin((b * Math.PI) / 2) * 4.5, Math.cos((b * Math.PI) / 2) * 4.5, 0);
        rotor.add(blade);
      }
      this.spinningProps.push(rotor);
      mill.add(mast, rotor);
      grp.add(mill);
    }

    // Country trees flanking fields
    for (let d = 100; d < rwy.lengthM; d += 140) {
      for (const side of [-1, 1]) {
        const tx = side * (42 + ((d * 19) % 45));
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 5, 6), woodMat);
        trunk.position.set(tx, 2.5, -d);
        const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(4.5, 1), treeFoliage);
        crown.position.set(tx, 7.5, -d);
        grp.add(trunk, crown);
      }
    }

    // Makeshift glowing amber emergency flares / lanterns along dirt lane so pilots see it at Dusk/Storm!
    const flareMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.4, 0.25),
      toneMapped: false,
    });
    const flareGeo = new THREE.SphereGeometry(tod === 'DAY' ? 0.65 : 1.05, 6, 6);
    for (let d = 0; d <= rwy.lengthM; d += 110) {
      const fL = new THREE.Mesh(flareGeo, flareMat);
      fL.position.set(-rwy.widthM * 0.54, 0.8, -d);
      const fR = new THREE.Mesh(flareGeo, flareMat);
      fR.position.set(rwy.widthM * 0.54, 0.8, -d);
      grp.add(fL, fR);
    }

    // Portable PAPI on left edge for glideslope reference
    if (isArrival) {
      const papiGeo = new THREE.SphereGeometry(1.3, 8, 8);
      for (let i = 0; i < 4; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2), toneMapped: false });
        this.papiLights.push(mat);
        const unit = new THREE.Mesh(papiGeo, mat);
        unit.position.set(-rwy.widthM * 0.9 - i * 6, 1.2, -260);
        grp.add(unit);
      }

      // Dynamic Fun Obstacles: Black-and-white Cows crossing at alongM=680m & Red Farm Tractor at alongM=1020m!
      const cows = new THREE.Group();
      cows.position.set(0, 0, -680);
      const cowWhite = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85 });
      const cowSpot = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
      for (let c = 0; c < 3; c++) {
        const cow = new THREE.Group();
        cow.position.set((c - 1) * 4.2, 0, (c % 2) * 2.5);
        const torso = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, 1.3), cowWhite);
        torso.position.y = 1.5;
        const spot = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.1, 1.35), cowSpot);
        spot.position.set(0.3, 1.6, 0);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.85, 0.85), cowSpot);
        head.position.set(1.6, 1.95, 0);
        cow.add(torso, spot, head);
        cows.add(cow);
      }
      this.cowObstacleGroup = cows;
      grp.add(cows);

      const tractor = new THREE.Group();
      tractor.position.set(0, 0, -1020);
      const tBody = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.0, 2.2), new THREE.MeshStandardMaterial({ color: 0xdc2626 }));
      tBody.position.y = 1.8;
      const tCab = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.8, 2.0), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
      tCab.position.set(-0.6, 3.2, 0);
      const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827 });
      const bigW = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.5, 12), wheelMat);
      bigW.rotation.x = Math.PI / 2;
      bigW.position.set(-1.1, 1.1, 0);
      tractor.add(tBody, tCab, bigW);
      this.tractorObstacleGroup = tractor;
      grp.add(tractor);
    }

    this.group.add(grp);
  }

  /**
   * Massive CVN-77 Aircraft Carrier in Open Ocean!
   * Includes 18m elevated steel flight deck, starboard Carrier Island (舰岛) with rotating radar,
   * 4 arresting wires, optical landing system (Meatball/PAPI), HDR deck lights & white sea wake!
   */
  private buildAircraftCarrier(rwy: RunwayDef, isArrival: boolean, mission: MissionConfig): void {
    const grp = new THREE.Group();
    grp.position.set(rwy.x, 0, rwy.z);
    grp.rotation.y = -THREE.MathUtils.degToRad(rwy.headingDeg);

    const deckY = rwy.elevationM; // 18m above ocean!
    const hullGray = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.45 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.55 });
    const bridgeGlass = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 1.25, 0.8),
      toneMapped: false,
    });

    // 1. Massive Armored Naval Hull + Red Antifouling Waterline + Flared Flight Deck Sponsons
    const hullLower = new THREE.Mesh(new THREE.BoxGeometry(rwy.widthM * 0.72, deckY + 4, rwy.lengthM * 0.92), hullGray);
    hullLower.position.set(2, deckY * 0.5 - 2, -rwy.lengthM * 0.5);
    hullLower.receiveShadow = true;
    grp.add(hullLower);

    const waterline = new THREE.Mesh(
      new THREE.BoxGeometry(rwy.widthM * 0.74, 3.2, rwy.lengthM * 0.93),
      new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.8 })
    );
    waterline.position.set(2, -1.6, -rwy.lengthM * 0.5);
    grp.add(waterline);

    // Flared steel flight deck slab (520m long x 72m wide with starboard island overhang)
    const deckSlab = new THREE.Mesh(new THREE.BoxGeometry(rwy.widthM + 26, 2.6, rwy.lengthM + 14), darkSteel);
    deckSlab.position.set(7, deckY - 1.3, -rwy.lengthM * 0.5);
    deckSlab.receiveShadow = true;
    grp.add(deckSlab);

    // High-res Steel Flight Deck Surface with CVN-77 markings & 4 arresting wires
    const deckTex = createCarrierDeckTexture();
    const deckSurface = new THREE.Mesh(
      new THREE.PlaneGeometry(rwy.widthM, rwy.lengthM),
      new THREE.MeshStandardMaterial({
        map: deckTex,
        roughness: mission.runwayWet ? 0.30 : 0.72,
        metalness: 0.32,
      })
    );
    deckSurface.rotation.x = -Math.PI / 2;
    deckSurface.position.set(0, deckY + 0.04, -rwy.lengthM * 0.5);
    deckSurface.receiveShadow = true;
    grp.add(deckSurface);

    // 2. Iconic Starboard Carrier Island Superstructure (舰岛, positioned right of landing lane at +X = +36m!)
    const island = new THREE.Group();
    island.position.set(rwy.widthM * 0.5 + 10.5, deckY, -rwy.lengthM * 0.54);

    const iBase = new THREE.Mesh(new THREE.BoxGeometry(11, 14, 48), hullGray);
    iBase.position.y = 7;
    iBase.castShadow = true;
    const iBridge = new THREE.Mesh(new THREE.BoxGeometry(12.5, 6, 28), hullGray);
    iBridge.position.set(0, 17, -4);
    const iBridgeWin = new THREE.Mesh(new THREE.BoxGeometry(13, 2.4, 24), bridgeGlass);
    iBridgeWin.position.set(0, 17.5, -4);
    const iPriFly = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5.5, 16), darkSteel);
    iPriFly.position.set(-1.5, 22.5, -8);
    const iPriFlyWin = new THREE.Mesh(new THREE.BoxGeometry(10, 2.2, 13), bridgeGlass);
    iPriFlyWin.position.set(-1.5, 23, -8);
    const iFunnel = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 14), darkSteel);
    iFunnel.position.set(0.5, 19, 13);

    // Tall Radar Lattice Mast + Rotating Phased-Array Radar Bar + Red Obstruction Light
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.8, 22, 6), hullGray);
    mast.position.set(0, 34, -4);
    const radarDish = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.8, 1.1), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.6 }));
    radarDish.position.set(0, 44, -4);
    this.spinningProps.push(radarDish);

    const mastBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(1.4, 8, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 0.15, 0.15), toneMapped: false })
    );
    mastBeacon.position.set(0, 46.5, -4);

    // Giant Illuminated "77" Hull Number Plate on Carrier Island Side!
    const numCanvas = document.createElement('canvas');
    numCanvas.width = 256;
    numCanvas.height = 256;
    const nctx = numCanvas.getContext('2d')!;
    nctx.fillStyle = '#334155';
    nctx.fillRect(0, 0, 256, 256);
    nctx.fillStyle = '#f8fafc';
    nctx.font = 'bold 165px Consolas, sans-serif';
    nctx.textAlign = 'center';
    nctx.textBaseline = 'middle';
    nctx.fillText('77', 128, 134);
    const numPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(numCanvas) })
    );
    numPlate.rotation.y = -Math.PI / 2;
    numPlate.position.set(-5.7, 9, -8);

    island.add(iBase, iBridge, iBridgeWin, iPriFly, iPriFlyWin, iFunnel, mast, radarDish, mastBeacon, numPlate);
    grp.add(island);

    // 3. Carrier Deck HDR Lights + Stern Centerline Drop Lights + Fresnel Lens Optical Landing System
    const amberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.5, 0.2), toneMapped: false });
    const greenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 2.5, 0.6), toneMapped: false });
    const redMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.2, 0.2), toneMapped: false });
    const bulbGeo = new THREE.SphereGeometry(0.95, 6, 6);

    for (let d = 0; d <= rwy.lengthM; d += 44) {
      const l = new THREE.Mesh(bulbGeo, amberMat);
      l.position.set(-rwy.widthM * 0.48, deckY + 0.6, -d);
      const r = new THREE.Mesh(bulbGeo, amberMat);
      r.position.set(rwy.widthM * 0.48, deckY + 0.6, -d);
      grp.add(l, r);
    }
    // Stern green threshold bar + bow red bar
    for (let x = -rwy.widthM * 0.44; x <= rwy.widthM * 0.44; x += 5) {
      const g = new THREE.Mesh(bulbGeo, greenMat);
      g.position.set(x, deckY + 0.6, 0.5);
      const r = new THREE.Mesh(bulbGeo, redMat);
      r.position.set(x, deckY + 0.6, -rwy.lengthM - 0.5);
      grp.add(g, r);
    }
    // Vertical stern lineup "Drop Lights" down the transom face (classic naval carrier cue!)
    for (let y = 3; y <= deckY - 1; y += 3) {
      const drop = new THREE.Mesh(bulbGeo, amberMat);
      drop.position.set(0, y, 2.5);
      grp.add(drop);
    }

    // Port-side Optical Landing System (Meatball / 4-light glideslope indicator at wire #3)
    if (isArrival) {
      const olsFrame = new THREE.Mesh(new THREE.BoxGeometry(16, 4.5, 1.5), darkSteel);
      olsFrame.position.set(-rwy.widthM * 0.56 - 7, deckY + 2.2, -135);
      grp.add(olsFrame);
      const papiGeo = new THREE.SphereGeometry(1.35, 8, 8);
      for (let i = 0; i < 4; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.4, 2.4), toneMapped: false });
        this.papiLights.push(mat);
        const unit = new THREE.Mesh(papiGeo, mat);
        unit.position.set(-rwy.widthM * 0.56 - 1 - i * 4.2, deckY + 2.2, -134);
        grp.add(unit);
      }
    }

    // 4. White Foamy Ocean Wake Trail stretching 950m behind the carrier stern!
    const wakeCanvas = document.createElement('canvas');
    wakeCanvas.width = 128;
    wakeCanvas.height = 512;
    const wctx = wakeCanvas.getContext('2d')!;
    const wg = wctx.createLinearGradient(0, 0, 0, 512);
    wg.addColorStop(0, 'rgba(225, 244, 255, 0.72)');
    wg.addColorStop(0.45, 'rgba(186, 230, 253, 0.35)');
    wg.addColorStop(1, 'rgba(186, 230, 253, 0)');
    wctx.fillStyle = wg;
    wctx.beginPath();
    wctx.moveTo(42, 0);
    wctx.lineTo(86, 0);
    wctx.lineTo(124, 512);
    wctx.lineTo(4, 512);
    wctx.closePath();
    wctx.fill();
    const wake = new THREE.Mesh(
      new THREE.PlaneGeometry(78, 950),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(wakeCanvas),
        transparent: true,
        depthWrite: false,
      })
    );
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(2, -2.85, 480);
    grp.add(wake);

    // Pivot carrier ship group around longitudinal midpoint so swell pitching matches physics!
    const pivot = new THREE.Group();
    const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
    pivot.position.set(
      rwy.x + Math.sin(hRad) * rwy.lengthM * 0.5,
      0,
      rwy.z - Math.cos(hRad) * rwy.lengthM * 0.5
    );
    pivot.rotation.y = -hRad;
    grp.position.set(0, 0, rwy.lengthM * 0.5);
    grp.rotation.y = 0;
    pivot.add(grp);

    // Escort Naval Destroyer steaming 260m to Port side!
    const ddg = new THREE.Group();
    ddg.position.set(-260, 0, -40);
    const dHull = new THREE.Mesh(new THREE.BoxGeometry(18, 9, 155), hullGray);
    dHull.position.y = 2.5;
    const dSuper = new THREE.Mesh(new THREE.BoxGeometry(12, 13, 46), hullGray);
    dSuper.position.set(0, 11, -10);
    const dMast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.2, 18, 6), darkSteel);
    dMast.position.set(0, 24, -14);
    const dWake = new THREE.Mesh(
      new THREE.PlaneGeometry(28, 420),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(wakeCanvas), transparent: true, depthWrite: false })
    );
    dWake.rotation.x = -Math.PI / 2;
    dWake.position.set(0, -2.7, 260);
    ddg.add(dHull, dSuper, dMast, dWake);
    pivot.add(ddg);

    this.carrierShipGroups.push({ group: pivot, baseY: 0 });
    this.group.add(pivot);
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

  private setupStormFlashLight(mission: MissionConfig): void {
    for (const cell of mission.storms) {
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

    // Update Gerstner 3D Ocean Waves + Fresnel Glint + Whitecaps around aircraft
    this.ocean.update(s.x, s.z, s.activeWeather, dt);

    // Update Silver-Lining Clouds internal storm lightning glow & weather opacity
    const weatherStorm =
      s.activeWeather === 'STORM' || s.activeWeather === 'HAIL' ? 1.0 : s.activeWeather === 'RAIN' ? 0.45 : 0.0;
    this.litClouds.update(s.lightningFlashIntensity, weatherStorm);

    // Animate 3D Aviation Windsocks (droop/inflate by wind speed + live wind gust flutter)
    if (this.windsocks.length > 0) {
      const windNorm = THREE.MathUtils.clamp((mission.windSpeedKts + mission.windGustKts * 0.35) / 18, 0.12, 1.0);
      const baseDroop = -0.95 * (1 - windNorm);
      for (const ws of this.windsocks) {
        const t = s.flightTimeSec * (3.5 + windNorm * 6.5) + ws.phaseOffset;
        ws.swivel.rotation.y += Math.sin(t * 0.35) * 0.0006;
        for (let i = 0; i < ws.segments.length; i++) {
          const seg = ws.segments[i];
          const wave = Math.sin(t - i * 0.95) * (0.04 + windNorm * 0.08);
          seg.rotation.x = (i === 0 ? baseDroop * 0.55 : baseDroop * 0.16) + wave;
          seg.rotation.y = Math.cos(t * 1.15 - i * 0.85) * (0.045 + windNorm * 0.09);
        }
      }
    }

    // Spin carrier radar dishes & farm windmills
    for (const prop of this.spinningProps) {
      if (prop.position.y > 35) prop.rotation.y += dt * 1.4; // Carrier radar
      else prop.rotation.z -= dt * 1.6; // Farm windmill
    }

    // Animate Ocean Swell Pitching & Heaving on Carrier Decks!
    if (this.carrierShipGroups.length > 0) {
      const mot = getCarrierMotion(s.flightTimeSec, s.activeWeather);
      for (const c of this.carrierShipGroups) {
        c.group.position.y = c.baseY + mot.heaveM;
        c.group.rotation.x = -mot.pitchRad;
        c.group.rotation.z = mot.rollRad;
      }
    }

    // Animate Country Road Cows & Tractor!
    if (this.cowObstacleGroup) {
      if (s.cowsScattered) {
        this.cowObstacleGroup.position.x += (44 - this.cowObstacleGroup.position.x) * Math.min(1, dt * 2.2);
      } else {
        this.cowObstacleGroup.position.x = Math.sin(s.flightTimeSec * 0.55) * 9.5;
      }
    }
    if (this.tractorObstacleGroup) {
      if (s.cowsScattered) {
        this.tractorObstacleGroup.position.x += (-36 - this.tractorObstacleGroup.position.x) * Math.min(1, dt * 1.4);
      } else {
        this.tractorObstacleGroup.position.x = Math.cos(s.flightTimeSec * 0.38) * 10.0;
      }
    }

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
