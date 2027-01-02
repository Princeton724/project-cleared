import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AircraftState, MissionConfig } from '../core/types';
import {
  createBrushedMetalTexture,
  createFuselageLiveryTexture,
  createFuselagePbrMaps,
  createSmokeTexture,
} from '../graphics/proceduralMaterials';

interface VortexRibbon {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  points: THREE.Vector3[];
  maxPts: number;
}

interface SmokeParticle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  floorY: number;
}

/**
 * Builds a true lofted tapered swept airfoil wing BufferGeometry
 */
function createSweptAirfoilWingGeo(
  side: -1 | 1,
  span: number,
  rootChord: number,
  tipChord: number,
  sweepZ: number,
  dihedralY: number
): THREE.BufferGeometry {
  // 2D airfoil cross-section normalized [0..1] chord (x=chord from LE, y=thickness)
  const profile: Array<[number, number]> = [
    [0.0, 0.0],
    [0.08, 0.055],
    [0.25, 0.085],
    [0.52, 0.068],
    [0.82, 0.032],
    [1.0, 0.004],
    [0.82, -0.015],
    [0.48, -0.026],
    [0.18, -0.028],
    [0.05, -0.018],
  ];
  const n = profile.length;
  const positions: number[] = [];
  const indices: number[] = [];

  const rootX = side * 1.15;
  const tipX = side * (1.15 + span);

  // Root ring vertices (0..n-1)
  for (const [u, v] of profile) {
    positions.push(rootX, v * rootChord, -0.35 * rootChord + u * rootChord);
  }
  // Tip ring vertices (n..2n-1)
  for (const [u, v] of profile) {
    positions.push(
      tipX,
      dihedralY + v * tipChord,
      sweepZ - 0.35 * tipChord + u * tipChord
    );
  }

  // Side skin quads
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const r0 = i;
    const r1 = next;
    const t0 = n + i;
    const t1 = n + next;
    if (side === 1) {
      indices.push(r0, t0, t1, r0, t1, r1);
    } else {
      indices.push(r0, t1, t0, r0, r1, t1);
    }
  }

  // Tip cap
  const tipCenterIdx = positions.length / 3;
  positions.push(tipX, dihedralY + 0.02 * tipChord, sweepZ + 0.15 * tipChord);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    if (side === 1) indices.push(tipCenterIdx, n + next, n + i);
    else indices.push(tipCenterIdx, n + i, n + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-detail stylized-realistic 3D exterior RJ-200 Regional Twin-Jet
 * Includes airfoil swept wings, livery & glowing cabin windows, spinning turbofan blades,
 * retractable oleo gear struts, HDR lights, and real touchdown tire smoke + fire smoke particles!
 */
export class AircraftExterior {
  public root = new THREE.Group();
  private glbExteriorGroup = new THREE.Group();
  private glbLoaded = false;
  private glbGearNose = new THREE.Group();
  private glbGearLeft = new THREE.Group();
  private glbGearRight = new THREE.Group();
  private glbLightBeamGroup = new THREE.Group();
  private glbFire1Mesh!: THREE.Mesh;
  private glbFire2Mesh!: THREE.Mesh;
  private glbEng1GlowMat!: THREE.MeshBasicMaterial;
  private glbEng2GlowMat!: THREE.MeshBasicMaterial;

  private fuselageGroup = new THREE.Group();
  private wingsAndEnginesGroup = new THREE.Group();
  private particleGroup = new THREE.Group();
  private particles: SmokeParticle[] = [];
  private sparks: SparkParticle[] = [];
  private sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 0.85);
  private sparkEmitTimer = 0;
  private smokeTex: THREE.CanvasTexture;
  private wasOnGround = true;
  private fireSmokeTimer = 0;
  private dirtDustTimer = 0;
  private revSprayTimer = 0;
  private vortexGroup = new THREE.Group();
  private vortices: [VortexRibbon, VortexRibbon] | null = null;
  private vortexSampleTimer = 0;
  private lightBeamMat!: THREE.ShaderMaterial;
  private lightBeamGroup = new THREE.Group();
  private gearDoors: THREE.Mesh[] = [];
  private _tipWorldL = new THREE.Vector3();
  private _tipWorldR = new THREE.Vector3();

  private fuseMat!: THREE.MeshStandardMaterial;
  private fan1Group = new THREE.Group();
  private fan2Group = new THREE.Group();

  private flapLeftPivot = new THREE.Group();
  private flapRightPivot = new THREE.Group();
  private spoilerLeftPivot = new THREE.Group();
  private spoilerRightPivot = new THREE.Group();
  private aileronLeftPivot = new THREE.Group();
  private aileronRightPivot = new THREE.Group();
  private elevatorPivot = new THREE.Group();
  private rudderPivot = new THREE.Group();

  private gearNoseGroup = new THREE.Group();
  private gearLeftGroup = new THREE.Group();
  private gearRightGroup = new THREE.Group();

  private eng1GlowMat!: THREE.MeshBasicMaterial;
  private eng2GlowMat!: THREE.MeshBasicMaterial;
  private fire1Mesh!: THREE.Mesh;
  private fire2Mesh!: THREE.Mesh;
  private strobeMat!: THREE.MeshBasicMaterial;
  private beaconMat!: THREE.MeshBasicMaterial;
  private landingLightMat!: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    this.smokeTex = createSmokeTexture();
    this.root.add(this.glbExteriorGroup, this.fuselageGroup, this.wingsAndEnginesGroup);
    this.glbExteriorGroup.visible = false;
    this.buildAirframe();
    this.buildGlbAttachmentsAndLoad();
    this.initWingtipVortices();
    scene.add(this.root);
    scene.add(this.particleGroup);
    scene.add(this.vortexGroup);
  }

  /**
   * Loads the real CC-BY-4.0 Blender-modeled twin-jet airliner (./models/rj200.glb)
   * and attaches precisely aligned retractable oleo landing gear, HDR lights, Tyndall cones & fire/exhaust!
   */
  private buildGlbAttachmentsAndLoad(): void {
    const whitePaint = new THREE.MeshStandardMaterial({ color: 0xeff4fa, roughness: 0.28, metalness: 0.22 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.88 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x151820, roughness: 0.92, metalness: 0.05 });

    // 1. Retractable 3-Point Oleo Landing Gear extending cleanly from GLB belly down to exact runway level (y = -2.20)
    const buildGlbGear = (grp: THREE.Group, x: number, y: number, z: number, strutLen: number, dual: boolean) => {
      grp.position.set(x, y, z);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.10, strutLen * 0.62, 12), whitePaint);
      upper.position.y = -strutLen * 0.31;
      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, strutLen * 0.42, 12), chromeMat);
      piston.position.y = -strutLen * 0.72;
      const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, strutLen * 0.55, 8), whitePaint);
      brace.position.set(x === 0 ? 0 : -Math.sign(x) * 0.25, -strutLen * 0.34, x === 0 ? 0.24 : 0);
      brace.rotation.z = x === 0 ? 0 : Math.sign(x) * 0.52;
      brace.rotation.x = x === 0 ? -0.45 : 0;
      grp.add(upper, piston, brace);

      const wheelR = dual ? 0.36 : 0.28;
      const wheelY = -strutLen + wheelR;
      const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.24, 20);
      const hubGeo = new THREE.CylinderGeometry(wheelR * 0.48, wheelR * 0.48, 0.26, 12);
      const addW = (wx: number) => {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, wheelY, 0);
        w.castShadow = true;
        const h = new THREE.Mesh(hubGeo, chromeMat);
        h.rotation.z = Math.PI / 2;
        h.position.set(wx, wheelY, 0);
        grp.add(w, h);
      };
      if (dual) {
        addW(-0.22);
        addW(0.22);
      } else {
        addW(-0.14);
        addW(0.14);
      }
      this.glbExteriorGroup.add(grp);
    };
    // Fitted GLB belly sits at y=-0.33, nose at z=-11.88 -> extend struts down to exact y=-2.20!
    buildGlbGear(this.glbGearNose, 0, -0.32, -8.5, 1.88, false);
    buildGlbGear(this.glbGearLeft, -2.35, -0.25, 0.35, 1.95, true);
    buildGlbGear(this.glbGearRight, 2.35, -0.25, 0.35, 1.95, true);

    // 2. HDR Navigation, Strobe, Anti-Collision Beacons & Volumetric Landing Light Cones at exact GLB coords
    const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.beaconMat);
    topBeacon.position.set(0, 2.42, 0.4);
    const botBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.beaconMat);
    botBeacon.position.set(0, -0.38, 1.1);
    this.glbExteriorGroup.add(topBeacon, botBeacon);

    const beamGeo = new THREE.ConeGeometry(7.0, 68, 20, 1, true);
    beamGeo.translate(0, -34, 0);
    beamGeo.rotateX(-Math.PI / 2);

    for (const side of [-1, 1] as const) {
      // Wingtip nav & strobe pinned to exact GLB sharklet tips (±11.98, 3.12, 3.71)
      const nav = new THREE.Mesh(
        new THREE.SphereGeometry(0.15, 8, 8),
        new THREE.MeshBasicMaterial({
          color: side === -1 ? new THREE.Color(2.6, 0.15, 0.2) : new THREE.Color(0.15, 2.6, 0.45),
          toneMapped: false,
        })
      );
      nav.position.set(side * 11.96, 3.10, 3.55);
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.strobeMat);
      strobe.position.set(side * 11.98, 3.14, 3.85);
      this.glbExteriorGroup.add(nav, strobe);

      // Wing-root landing lights & Tyndall beams
      const lLight = new THREE.Mesh(new THREE.SphereGeometry(0.20, 8, 8), this.landingLightMat);
      lLight.position.set(side * 1.95, 0.22, -2.05);
      this.glbExteriorGroup.add(lLight);

      const cone = new THREE.Mesh(beamGeo, this.lightBeamMat);
      cone.position.set(side * 1.95, 0.22, -2.15);
      cone.rotation.x = -0.05;
      this.glbLightBeamGroup.add(cone);
    }
    this.glbExteriorGroup.add(this.glbLightBeamGroup);

    // 3. Twin Engine Exhaust Glow & Engine Fire Cones aligned to exact GLB engine exhausts (±3.30, -0.57, -0.45)
    const makeGlbExhaust = (side: -1 | 1) => {
      const glowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.45, 1.45, 2.4),
        transparent: true,
        opacity: 0.15,
        toneMapped: false,
      });
      const exh = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.65, 12), glowMat);
      exh.rotation.x = Math.PI / 2;
      exh.position.set(side * 3.30, -0.57, 0.35);

      const fire = new THREE.Mesh(
        new THREE.ConeGeometry(0.85, 5.2, 12),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(2.8, 0.95, 0.15),
          transparent: true,
          opacity: 0.88,
          toneMapped: false,
        })
      );
      fire.rotation.x = Math.PI / 2;
      fire.position.set(side * 3.30, -0.57, 1.95);
      fire.visible = false;
      this.glbExteriorGroup.add(exh, fire);
      return { glowMat, fire };
    };
    const ge1 = makeGlbExhaust(-1);
    const ge2 = makeGlbExhaust(1);
    this.glbEng1GlowMat = ge1.glowMat;
    this.glbEng2GlowMat = ge2.glowMat;
    this.glbFire1Mesh = ge1.fire;
    this.glbFire2Mesh = ge2.fire;

    // 4. Async load real Blender-modeled CC-BY-4.0 Airliner GLB
    const loader = new GLTFLoader();
    loader.load(
      './models/rj200.glb',
      (gltf) => {
        const model = gltf.scene;
        // Exact mathematically verified fit: 24.0m wingspan, Nose -> -Z, Tail -> +Z, Up -> +Y
        model.scale.setScalar(0.6764);
        model.rotation.y = Math.PI / 2;
        model.position.set(0, 0.78, -1.2);
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.roughness = 0.24;
                m.metalness = 0.34;
                m.envMapIntensity = 1.45;
                if (m.map) {
                  m.map.anisotropy = 16;
                  m.map.needsUpdate = true;
                }
                m.needsUpdate = true;
              }
            }
          }
        });
        this.glbExteriorGroup.add(model);
        this.glbLoaded = true;
      },
      undefined,
      (err) => {
        console.warn('GLB airliner fallback active:', err);
      }
    );
  }

  private initWingtipVortices(): void {
    const makeRibbon = (): VortexRibbon => {
      const maxPts = 36;
      const geo = new THREE.BufferGeometry();
      const positions = new Float32Array(maxPts * 2 * 3);
      const uvs = new Float32Array(maxPts * 2 * 2);
      const indices: number[] = [];
      for (let i = 0; i < maxPts - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
      for (let i = 0; i < maxPts; i++) {
        const u = i / (maxPts - 1);
        uvs[i * 4] = u;
        uvs[i * 4 + 1] = 0;
        uvs[i * 4 + 2] = u;
        uvs[i * 4 + 3] = 1;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);

      // Soft tapered condensation vapor gradient texture
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 32;
      const ctx = c.getContext('2d')!;
      const gH = ctx.createLinearGradient(0, 0, 128, 0);
      gH.addColorStop(0, 'rgba(240, 248, 255, 0.72)');
      gH.addColorStop(0.35, 'rgba(225, 240, 255, 0.42)');
      gH.addColorStop(1, 'rgba(225, 240, 255, 0.0)');
      ctx.fillStyle = gH;
      ctx.fillRect(0, 0, 128, 32);
      const tex = new THREE.CanvasTexture(c);

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      this.vortexGroup.add(mesh);
      return { mesh, mat, points: [], maxPts };
    };
    this.vortices = [makeRibbon(), makeRibbon()];
  }

  public setTimeOfDay(tod: MissionConfig['timeOfDay']): void {
    const nightGlow = tod === 'NIGHT' || tod === 'DUSK';
    this.fuseMat.map = createFuselageLiveryTexture(nightGlow);
    this.fuseMat.emissive.setHex(nightGlow ? 0x3b2c12 : 0x000000);
    this.fuseMat.emissiveIntensity = nightGlow ? 0.25 : 0;
    this.fuseMat.needsUpdate = true;
  }

  private buildAirframe(): void {
    const brushedTex = createBrushedMetalTexture();
    const { roughnessMap: fuseRough, bumpMap: fuseBump } = createFuselagePbrMaps();

    this.fuseMat = new THREE.MeshStandardMaterial({
      map: createFuselageLiveryTexture(false),
      roughnessMap: fuseRough,
      bumpMap: fuseBump,
      bumpScale: 0.015,
      roughness: 1.0,
      metalness: 0.24,
      envMapIntensity: 1.35,
    });
    const whitePaint = new THREE.MeshStandardMaterial({
      color: 0xf4f7fb,
      roughness: 0.24,
      metalness: 0.2,
      envMapIntensity: 1.2,
    });
    const wingAluminum = new THREE.MeshStandardMaterial({
      color: 0xd9e2ec,
      roughness: 0.30,
      metalness: 0.42,
      envMapIntensity: 1.35,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      map: brushedTex,
      color: 0xe2e8f0,
      roughness: 0.18,
      metalness: 0.88,
      envMapIntensity: 1.6,
    });
    const airlineBlue = new THREE.MeshStandardMaterial({
      color: 0x0369a1,
      roughness: 0.26,
      metalness: 0.28,
      envMapIntensity: 1.2,
    });
    const goldAccent = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.28,
      metalness: 0.55,
    });
    const controlMat = new THREE.MeshStandardMaterial({ color: 0x8d99ae, roughness: 0.38, metalness: 0.38 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.65 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x14171d, roughness: 0.92, metalness: 0.05 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x081424,
      roughness: 0.06,
      metalness: 0.92,
      envMapIntensity: 1.8,
    });

    // --- 1. Sleek Cylindrical Fuselage with Contoured Nose & Tail ---
    const fuseMain = new THREE.Mesh(new THREE.CylinderGeometry(1.40, 1.40, 15.6, 28), this.fuseMat);
    fuseMain.rotation.x = Math.PI / 2;
    fuseMain.position.set(0, 0.25, 0.2);
    fuseMain.castShadow = true;
    fuseMain.receiveShadow = true;
    this.fuselageGroup.add(fuseMain);

    // Sculpted 2-stage aerodynamic nose + radome tip
    const noseMid = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.40, 2.5, 28), whitePaint);
    noseMid.rotation.x = Math.PI / 2;
    noseMid.position.set(0, 0.17, -8.85);
    noseMid.castShadow = true;
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.95, 24, 16), whitePaint);
    noseTip.scale.set(1.0, 0.92, 2.25);
    noseTip.position.set(0, 0.08, -10.05);
    noseTip.castShadow = true;
    this.fuselageGroup.add(noseMid, noseTip);

    // Reflective 6-pane curved flight deck windshield visor
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(1.02, 1.28, 1.25, 20, 1, false, -Math.PI * 0.36, Math.PI * 0.72),
      glassMat
    );
    visor.rotation.x = Math.PI / 2;
    visor.rotation.y = Math.PI;
    visor.position.set(0, 0.56, -8.55);
    this.fuselageGroup.add(visor);

    // Smooth tapered tailcone + APU exhaust nozzle
    const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 1.40, 6.2, 24), whitePaint);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.set(0, 0.48, 11.1);
    tailCone.castShadow = true;
    const apuNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.65, 14), darkMetal);
    apuNozzle.rotation.x = Math.PI / 2;
    apuNozzle.position.set(0, 0.54, 14.3);
    this.fuselageGroup.add(tailCone, apuNozzle);

    // Wing-body belly fairing + VHF antennas + red anti-collision beacons
    const belly = new THREE.Mesh(new THREE.CapsuleGeometry(1.05, 5.2, 8, 16), wingAluminum);
    belly.rotation.x = Math.PI / 2;
    belly.scale.set(1.15, 0.65, 1);
    belly.position.set(0, -0.82, 0.7);
    this.fuselageGroup.add(belly);

    const ant1 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.4), whitePaint);
    ant1.position.set(0, 1.85, -3.5);
    ant1.rotation.x = -0.35;
    this.fuselageGroup.add(ant1);

    this.beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.15, 0.15), toneMapped: false });
    const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), this.beaconMat);
    topBeacon.position.set(0, 1.68, 1.2);
    const botBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), this.beaconMat);
    botBeacon.position.set(0, -1.52, 0.8);
    this.fuselageGroup.add(topBeacon, botBeacon);

    // --- 2. True Lofted Tapered Swept Airfoil Wings + Blended Winglets (Visible through Cockpit Side Windows!) ---
    this.strobeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 2.8, 3.0), toneMapped: false });

    for (const side of [-1, 1] as const) {
      const wingGeo = createSweptAirfoilWingGeo(side, 10.6, 3.9, 1.35, 3.1, 0.78);
      const wingMesh = new THREE.Mesh(wingGeo, wingAluminum);
      wingMesh.position.set(0, -0.55, -0.2);
      wingMesh.castShadow = true;
      wingMesh.receiveShadow = true;
      this.wingsAndEnginesGroup.add(wingMesh);

      // Blended airline-blue curved winglet
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.55, 1.25), airlineBlue);
      winglet.position.set(side * 11.88, 0.92, 3.1);
      winglet.rotation.z = -side * 0.24;
      winglet.rotation.x = -0.22;
      winglet.castShadow = true;
      this.wingsAndEnginesGroup.add(winglet);

      // Polished chrome leading-edge de-icing strip along wing sweep
      const leStrip = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.035, 10.9, 8), chromeMat);
      leStrip.rotation.z = Math.PI / 2 - side * 0.07;
      leStrip.rotation.y = -side * 0.27;
      leStrip.position.set(side * 6.4, -0.15, 0.25);
      this.wingsAndEnginesGroup.add(leStrip);

      // 3 Canoe-shaped Underwing Flap Track Fairings (signature commercial jet detail!)
      for (const fIdx of [0, 1, 2]) {
        const fx = side * (3.1 + fIdx * 2.25);
        const fz = 1.65 + fIdx * 0.62;
        const fy = -0.58 + fIdx * 0.14;
        const fairing = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 1.35, 6, 10), whitePaint);
        fairing.rotation.x = Math.PI / 2;
        fairing.position.set(fx, fy, fz);
        fairing.castShadow = true;
        this.wingsAndEnginesGroup.add(fairing);
      }

      // HDR Wingtip Nav (Red/Green) & White Strobe
      const navLight = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 8, 8),
        new THREE.MeshBasicMaterial({
          color: side === -1 ? new THREE.Color(2.5, 0.15, 0.2) : new THREE.Color(0.15, 2.5, 0.45),
          toneMapped: false,
        })
      );
      navLight.position.set(side * 11.85, 0.25, 2.55);
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.strobeMat);
      strobe.position.set(side * 11.85, 0.28, 3.35);
      this.wingsAndEnginesGroup.add(navLight, strobe);
    }

    // Animated Trailing-Edge Flaps, Spoilers & Ailerons
    const setupFlap = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 4.2, -0.42, 2.15);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 0.85), controlMat);
      mesh.position.set(0, 0, 0.42);
      mesh.castShadow = true;
      pivot.add(mesh);
      this.wingsAndEnginesGroup.add(pivot);
    };
    setupFlap(this.flapLeftPivot, -1);
    setupFlap(this.flapRightPivot, 1);

    const setupSpoiler = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 4.4, -0.18, 1.45);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 0.62), darkMetal);
      mesh.position.set(0, 0, 0.31);
      pivot.add(mesh);
      this.wingsAndEnginesGroup.add(pivot);
    };
    setupSpoiler(this.spoilerLeftPivot, -1);
    setupSpoiler(this.spoilerRightPivot, 1);

    const setupAileron = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 8.9, 0.02, 3.15);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.58), controlMat);
      mesh.position.set(0, 0, 0.29);
      pivot.add(mesh);
      this.wingsAndEnginesGroup.add(pivot);
    };
    setupAileron(this.aileronLeftPivot, -1);
    setupAileron(this.aileronRightPivot, 1);

    // --- 3. Detailed Twin Turbofan Engines with Spinning N1 Fan Blades ---
    const buildEngine = (
      side: -1 | 1,
      fanGroup: THREE.Group
    ): { glow: THREE.MeshBasicMaterial; fire: THREE.Mesh } => {
      const eng = new THREE.Group();
      eng.position.set(side * 3.85, -1.12, -0.45);

      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 2.6), wingAluminum);
      pylon.position.set(0, 0.58, 0.45);
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.74, 3.65, 24), whitePaint);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.castShadow = true;
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.81, 0.48, 24), airlineBlue);
      stripe.rotation.x = Math.PI / 2;
      stripe.position.z = -0.9;

      // Chrome metallic intake lip
      const intakeLip = new THREE.Mesh(new THREE.TorusGeometry(0.80, 0.095, 12, 24), chromeMat);
      intakeLip.position.z = -1.82;

      // Dark intake throat + 14 Spinning Turbofan Blades + Spinner Cone
      const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.5, 20), darkMetal);
      throat.rotation.x = Math.PI / 2;
      throat.position.z = -1.45;

      fanGroup.position.set(0, 0, -1.42);
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.42, 14), darkMetal);
      spinner.rotation.x = -Math.PI / 2;
      spinner.position.z = -0.15;
      fanGroup.add(spinner);

      const bladeGeo = new THREE.BoxGeometry(0.11, 0.68, 0.04);
      for (let b = 0; b < 14; b++) {
        const angle = (b / 14) * Math.PI * 2;
        const blade = new THREE.Mesh(bladeGeo, chromeMat);
        blade.position.set(Math.cos(angle) * 0.38, Math.sin(angle) * 0.38, 0);
        blade.rotation.z = angle + Math.PI / 2;
        blade.rotation.x = 0.42;
        fanGroup.add(blade);
      }

      // Rear core exhaust cone
      const coreCone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.35, 16), darkMetal);
      coreCone.rotation.x = Math.PI / 2;
      coreCone.position.z = 2.15;

      const glowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.5, 1.4, 2.2),
        transparent: true,
        opacity: 0.15,
        toneMapped: false,
      });
      const exhaust = new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.7, 12), glowMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.z = 2.9;

      const fireMesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.92, 5.4, 12),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(2.6, 0.9, 0.15),
          transparent: true,
          opacity: 0.88,
          toneMapped: false,
        })
      );
      fireMesh.rotation.x = Math.PI / 2;
      fireMesh.position.z = 4.4;
      fireMesh.visible = false;

      eng.add(pylon, nacelle, stripe, intakeLip, throat, fanGroup, coreCone, exhaust, fireMesh);
      this.wingsAndEnginesGroup.add(eng);
      return { glow: glowMat, fire: fireMesh };
    };

    const e1 = buildEngine(-1, this.fan1Group);
    const e2 = buildEngine(1, this.fan2Group);
    this.eng1GlowMat = e1.glow;
    this.eng2GlowMat = e2.glow;
    this.fire1Mesh = e1.fire;
    this.fire2Mesh = e2.fire;

    // --- 4. Swept Vertical Tailfin (Airline Livery) & Tapered Horizontal Stabilizers ---
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(4.2, 0);
    finShape.lineTo(5.8, 4.9);
    finShape.lineTo(3.4, 4.9);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.28, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04 });
    finGeo.translate(-2.4, 0, -0.14);
    finGeo.rotateY(-Math.PI / 2);
    const vFin = new THREE.Mesh(finGeo, airlineBlue);
    vFin.position.set(0, 1.25, 10.6);
    vFin.castShadow = true;
    this.fuselageGroup.add(vFin);

    // Gold airline chevron accent on tailfin
    const finAccent = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 2.7), goldAccent);
    finAccent.position.set(0, 4.1, 11.7);
    finAccent.rotation.x = 0.22;
    this.fuselageGroup.add(finAccent);

    this.rudderPivot.position.set(0, 3.65, 12.6);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.2, 1.05), whitePaint);
    rudderMesh.position.set(0, 0, 0.52);
    this.rudderPivot.add(rudderMesh);
    this.fuselageGroup.add(this.rudderPivot);

    // Tapered swept horizontal tailplanes
    for (const side of [-1, 1] as const) {
      const hTailGeo = createSweptAirfoilWingGeo(side, 3.6, 1.9, 0.82, 1.15, 0.22);
      const hTail = new THREE.Mesh(hTailGeo, wingAluminum);
      hTail.position.set(-side * 0.8, 1.15, 10.9);
      hTail.castShadow = true;
      this.fuselageGroup.add(hTail);
    }

    this.elevatorPivot.position.set(0, 1.25, 12.4);
    const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.12, 0.68), controlMat);
    elevMesh.position.set(0, 0, 0.34);
    this.elevatorPivot.add(elevMesh);
    this.fuselageGroup.add(this.elevatorPivot);

    // --- 5. Retractable 3-Point Oleo Landing Gear + Bright Landing Lights ---
    const buildGearStrut = (group: THREE.Group, x: number, z: number, dualWheel: boolean) => {
      group.position.set(x, -0.92, z);
      const upperStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.72, 10), whitePaint);
      upperStrut.position.y = -0.34;
      const oleoPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.45, 10), chromeMat);
      oleoPiston.position.y = -0.78;
      group.add(upperStrut, oleoPiston);

      const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.25, 18);
      const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.27, 12);
      const addWheel = (wx: number) => {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, -0.95, 0);
        w.castShadow = true;
        const hub = new THREE.Mesh(hubGeo, chromeMat);
        hub.rotation.z = Math.PI / 2;
        hub.position.set(wx, -0.95, 0);
        group.add(w, hub);
      };
      if (dualWheel) {
        addWheel(-0.23);
        addWheel(0.23);
      } else {
        addWheel(0);
      }
      this.fuselageGroup.add(group);
    };

    buildGearStrut(this.gearNoseGroup, 0, -7.4, false);
    buildGearStrut(this.gearLeftGroup, -2.4, 1.15, true);
    buildGearStrut(this.gearRightGroup, 2.4, 1.15, true);

    // Animated Landing Gear Bay Doors (open when gear extends, seal cleanly in cruise!)
    this.gearDoors = [];
    for (const side of [-1, 1]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 1.35), wingAluminum);
      door.position.set(side * 2.78, -1.25, 1.15);
      this.gearDoors.push(door);
      this.fuselageGroup.add(door);
    }

    // HDR Wing-Root Landing Lights + Volumetric Tyndall Light Cones (Fresnel Soft Shader!)
    this.landingLightMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 2.5, 2.1),
      toneMapped: false,
    });
    this.lightBeamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: 0.0 },
        uColor: { value: new THREE.Color(0xfff3d4) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          // Soft Fresnel silhouette fade so cone edges look like real hazy Tyndall beams!
          float edge = pow(abs(dot(vNormalView, vViewDir)), 1.65);
          float lengthFade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.85) * smoothstep(0.0, 0.06, vUv.y);
          float a = edge * lengthFade * uOpacity;
          gl_FragColor = vec4(uColor, a);
        }
      `,
    });

    const beamGeo = new THREE.ConeGeometry(7.2, 68, 20, 1, true);
    // Point cone apex at origin extending forward along -Z
    beamGeo.translate(0, -34, 0);
    beamGeo.rotateX(-Math.PI / 2);

    for (const side of [-1, 1]) {
      const lLight = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.landingLightMat);
      lLight.position.set(side * 2.1, -0.62, -0.75);
      this.wingsAndEnginesGroup.add(lLight);

      const cone = new THREE.Mesh(beamGeo, this.lightBeamMat);
      cone.position.set(side * 2.1, -0.62, -0.85);
      cone.rotation.x = -0.05; // angled slightly down toward runway
      this.lightBeamGroup.add(cone);
    }
    this.wingsAndEnginesGroup.add(this.lightBeamGroup);
  }

  private spawnSmokePuff(
    wx: number,
    wy: number,
    wz: number,
    colorHex: number,
    startScale: number,
    life: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: this.smokeTex,
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(wx, wy, wz);
    sp.scale.set(startScale, startScale, 1);
    this.particleGroup.add(sp);
    this.particles.push({ sprite: sp, vx, vy, vz, age: 0, life, startScale });
  }

  private spawnSparkBurst(
    wx: number,
    wy: number,
    wz: number,
    backX: number,
    backZ: number,
    floorY: number,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length > 140) break;
      const hot = Math.random();
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(
          3.4 + hot * 1.2,
          1.45 + hot * 1.5,
          0.22 + hot * 0.45
        ),
        toneMapped: false,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(
        wx + (Math.random() - 0.5) * 0.7,
        wy + Math.random() * 0.35,
        wz + (Math.random() - 0.5) * 0.7
      );
      const speed = 14 + Math.random() * 24;
      const spreadX = (Math.random() - 0.5) * 12;
      const spreadZ = (Math.random() - 0.5) * 12;
      const vx = backX * speed + spreadX;
      const vy = 3.2 + Math.random() * 7.5;
      const vz = backZ * speed + spreadZ;
      mesh.lookAt(mesh.position.x + vx, mesh.position.y + vy, mesh.position.z + vz);
      this.particleGroup.add(mesh);
      this.sparks.push({
        mesh,
        mat,
        vx,
        vy,
        vz,
        age: 0,
        life: 0.32 + Math.random() * 0.42,
        floorY,
      });
    }
  }

  public update(s: AircraftState, mission: MissionConfig, isExteriorView: boolean, dt: number): void {
    // Use real Blender-modeled GLB airliner in exterior 3D views; keep clean side-window wings in interior cockpit!
    const useGlb = isExteriorView && this.glbLoaded;
    this.root.visible = true;
    this.glbExteriorGroup.visible = useGlb;
    this.fuselageGroup.visible = isExteriorView && !useGlb;
    this.wingsAndEnginesGroup.visible = !useGlb;
    this.wingsAndEnginesGroup.position.set(0, isExteriorView ? 0 : 0.15, isExteriorView ? 0 : 1.65);
    this.particleGroup.visible = true;

    const isDirtRoll =
      s.onGround &&
      s.groundSpeedKts > 18 &&
      ((mission.arrival.style === 'COUNTRY_ROAD' && s.distToDestNm < 2.0) ||
        (mission.departure.style === 'COUNTRY_ROAD' && s.distToDestNm > 5.0));

    // Emit realistic white tire-rubber touchdown smoke (or brown dust on dirt road!)
    if (s.onGround && !this.wasOnGround && s.hasTakenOff && s.groundSpeedKts > 45) {
      const hRad = s.headingRad;
      const rx = Math.cos(hRad);
      const rz = Math.sin(hRad);
      const puffCount = Math.min(8, Math.max(3, Math.round(Math.abs(s.vsFpm) / 110)));
      const puffColor = isDirtRoll ? 0xb89668 : 0xe2e8f0;
      for (let i = 0; i < puffCount; i++) {
        for (const side of [-2.4, 2.4]) {
          this.spawnSmokePuff(
            s.x + rx * side + (Math.random() - 0.5) * 0.8,
            Math.max(0.4, s.y - 1.9),
            s.z + rz * side + (Math.random() - 0.5) * 0.8,
            puffColor,
            1.6 + Math.random() * 1.1,
            1.8 + Math.random() * 0.9,
            s.windX * 0.6 + (Math.random() - 0.5) * 3,
            1.2 + Math.random() * 1.4,
            s.windZ * 0.6 + (Math.random() - 0.5) * 3
          );
        }
      }
    }
    this.wasOnGround = s.onGround;

    // Continuous dusty rooster-tail when rolling on Country Dirt Road!
    if (isExteriorView && isDirtRoll) {
      this.dirtDustTimer += dt;
      if (this.dirtDustTimer > 0.06) {
        this.dirtDustTimer = 0;
        const hRad = s.headingRad;
        const rx = Math.cos(hRad);
        const rz = Math.sin(hRad);
        for (const side of [-2.4, 2.4]) {
          this.spawnSmokePuff(
            s.x + rx * side,
            Math.max(0.4, s.y - 1.85),
            s.z + rz * side,
            0xb59163,
            1.8,
            1.2,
            s.windX * 0.5,
            2.1,
            s.windZ * 0.5
          );
        }
      }
    }

    // Emit dramatic dark smoke trail when Engine 2 is on fire (visible from both cockpit side window & exterior!)
    if (s.engines[1].onFire) {
      this.fireSmokeTimer += dt;
      if (this.fireSmokeTimer > 0.055) {
        this.fireSmokeTimer = 0;
        const hRad = s.headingRad;
        const rx = Math.cos(hRad);
        const rz = Math.sin(hRad);
        const fx = Math.sin(hRad);
        const fz = -Math.cos(hRad);
        this.spawnSmokePuff(
          s.x + rx * 3.85 - fx * 3.2,
          s.y - 1.1,
          s.z + rz * 3.85 - fz * 3.2,
          0x1e293b,
          2.2,
          1.4,
          -fx * 18,
          1.5,
          -fz * 18
        );
      }
    }

    // Wet-runway Reverse Thrust Water Mist Spray!
    const revActive = s.onGround && (s.controls.throttleL < -0.05 || s.controls.throttleR < -0.05);
    const isWet = mission.runwayWet || s.activeWeather !== 'CLEAR';
    if (isExteriorView && revActive && isWet && s.groundSpeedKts > 25) {
      this.revSprayTimer += dt;
      if (this.revSprayTimer > 0.05) {
        this.revSprayTimer = 0;
        const hRad = s.headingRad;
        const rx = Math.cos(hRad);
        const rz = Math.sin(hRad);
        for (const side of [-3.85, 3.85]) {
          this.spawnSmokePuff(
            s.x + rx * side,
            Math.max(0.5, s.y - 1.1),
            s.z + rz * side,
            0xdbeafe,
            2.1,
            0.85,
            s.windX * 0.5 + rx * (side > 0 ? 4.5 : -4.5),
            2.4,
            s.windZ * 0.5 + rz * (side > 0 ? 4.5 : -4.5)
          );
        }
      }
    }

    // Update Wingtip Condensation Vortices (active on high AoA, steep banks, or humid rain/storm flight!)
    if (this.vortices) {
      const humid = s.activeWeather !== 'CLEAR' ? 0.45 : 0;
      const aoaBoost = THREE.MathUtils.clamp((s.aoaDeg - 6.5) / 6.0, 0, 1);
      const gBoost = THREE.MathUtils.clamp((s.gForce - 1.2) / 0.6, 0, 1);
      const speedMask = !s.onGround ? THREE.MathUtils.clamp((s.iasKts - 95) / 45, 0, 1) : 0;
      const targetOpacity = THREE.MathUtils.clamp(Math.max(aoaBoost, gBoost, humid) * speedMask * 0.65, 0, 0.68);

      this.vortexSampleTimer += dt;
      const shouldPush = this.vortexSampleTimer >= 0.032;
      if (shouldPush) this.vortexSampleTimer = 0;

      this.root.updateMatrixWorld();
      if (useGlb) {
        this._tipWorldL.set(-11.98, 3.12, 3.71).applyMatrix4(this.root.matrixWorld);
        this._tipWorldR.set(11.98, 3.12, 3.71).applyMatrix4(this.root.matrixWorld);
      } else {
        this._tipWorldL.set(-11.95, 1.55, 3.45).applyMatrix4(this.wingsAndEnginesGroup.matrixWorld);
        this._tipWorldR.set(11.95, 1.55, 3.45).applyMatrix4(this.wingsAndEnginesGroup.matrixWorld);
      }
      const tips = [this._tipWorldL, this._tipWorldR];

      for (let vIdx = 0; vIdx < 2; vIdx++) {
        const rib = this.vortices[vIdx];
        rib.mat.opacity += (targetOpacity - rib.mat.opacity) * Math.min(1, dt * 4);
        rib.mesh.visible = rib.mat.opacity > 0.02;

        if (shouldPush) {
          if (rib.points.length === 0 || rib.points[0].distanceToSquared(tips[vIdx]) > 14000) {
            rib.points = []; // Reset on mission teleport/retry
          }
          rib.points.unshift(tips[vIdx].clone());
          if (rib.points.length > rib.maxPts) rib.points.pop();

          if (rib.points.length >= 2) {
            const posAttr = rib.mesh.geometry.attributes.position as THREE.BufferAttribute;
            for (let i = 0; i < rib.maxPts; i++) {
              const pt = rib.points[Math.min(i, rib.points.length - 1)];
              const halfW = 0.08 + (i / rib.maxPts) * 0.42;
              posAttr.setXYZ(i * 2, pt.x, pt.y - halfW, pt.z);
              posAttr.setXYZ(i * 2 + 1, pt.x, pt.y + halfW, pt.z);
            }
            posAttr.needsUpdate = true;
          }
        }
      }
    }

    // HDR Ballistic Metallic Sparks on Tailstrike / Hard Landing Gear Stress / Belly & Wingtip Scrape!
    if (s.sparkBurstTimer > 0.02) {
      this.sparkEmitTimer += dt;
      if (this.sparkEmitTimer >= 0.024) {
        this.sparkEmitTimer = 0;
        const hRad = s.headingRad;
        const fx = Math.sin(hRad);
        const fz = -Math.cos(hRad);
        const rx = Math.cos(hRad);
        const rz = Math.sin(hRad);
        const floorY = Math.max(0.05, s.y - 2.15);

        let sx = s.x;
        let sy = s.y - 1.65;
        let sz = s.z;
        if (s.sparkOrigin === 'TAIL') {
          sx = s.x - fx * 11.2;
          sy = Math.max(floorY + 0.15, s.y - 1.45);
          sz = s.z - fz * 11.2;
        } else if (s.sparkOrigin === 'WING_L' || s.sparkOrigin === 'WING_R') {
          const side = s.sparkOrigin === 'WING_R' ? 1 : -1;
          sx = s.x + rx * (11.2 * side) - fx * 2.5;
          sy = Math.max(floorY + 0.15, s.y - 1.2);
          sz = s.z + rz * (11.2 * side) - fz * 2.5;
        } else if (s.sparkOrigin === 'GEAR') {
          const side = Math.random() > 0.5 ? 2.4 : -2.4;
          sx = s.x + rx * side;
          sy = Math.max(floorY + 0.12, s.y - 1.9);
          sz = s.z + rz * side;
        }
        this.spawnSparkBurst(sx, sy, sz, -fx, -fz, floorY, 6);
        if (Math.random() < 0.45) {
          this.spawnSmokePuff(sx, sy + 0.25, sz, 0x334155, 1.5, 1.1, -fx * 10, 2.2, -fz * 10);
        }
      }
    }

    // Update ballistic sparks (gravity + tarmac bounce + fiery ember fade)
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += dt;
      if (sp.age >= sp.life) {
        this.particleGroup.remove(sp.mesh);
        sp.mat.dispose();
        this.sparks.splice(i, 1);
        continue;
      }
      sp.vy -= 18.5 * dt;
      sp.mesh.position.x += sp.vx * dt;
      sp.mesh.position.y += sp.vy * dt;
      sp.mesh.position.z += sp.vz * dt;
      if (sp.mesh.position.y < sp.floorY) {
        sp.mesh.position.y = sp.floorY;
        sp.vy = Math.abs(sp.vy) * 0.42;
        sp.vx *= 0.82;
        sp.vz *= 0.82;
      }
      sp.mesh.lookAt(sp.mesh.position.x + sp.vx, sp.mesh.position.y + sp.vy, sp.mesh.position.z + sp.vz);
      const remain = 1 - sp.age / sp.life;
      sp.mat.opacity = remain;
      sp.mat.color.setRGB(3.5 * remain, 1.8 * remain * remain, 0.3 * remain * remain);
    }

    // Update smoke particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particleGroup.remove(p.sprite);
        (p.sprite.material as THREE.SpriteMaterial).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const frac = p.age / p.life;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      const sc = p.startScale * (1 + frac * 3.6);
      p.sprite.scale.set(sc, sc, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = (1 - frac) * 0.65;
    }

    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(s.pitchRad, -s.headingRad, -s.bankRad);

    // Spin turbofan blades proportional to N1!
    this.fan1Group.rotation.z += (s.engines[0].n1 * 0.32) * dt;
    this.fan2Group.rotation.z += (s.engines[1].n1 * 0.32) * dt;

    // Control surfaces
    const flapRad = THREE.MathUtils.degToRad(s.flapDeg * 1.15);
    this.flapLeftPivot.rotation.x = -flapRad;
    this.flapRightPivot.rotation.x = -flapRad;

    const sbRad = s.speedbrakePos * 0.85;
    this.spoilerLeftPivot.rotation.x = sbRad;
    this.spoilerRightPivot.rotation.x = sbRad;

    this.aileronLeftPivot.rotation.x = -s.aileronDeflection * 0.45;
    this.aileronRightPivot.rotation.x = s.aileronDeflection * 0.45;
    this.elevatorPivot.rotation.x = s.elevatorDeflection * 0.42;
    this.rudderPivot.rotation.y = -s.rudderDeflection * 0.48;

    // Retractable landing gear (synced for both GLB exterior & fallback airframe!)
    const retract = 1 - s.gearPos;
    this.gearNoseGroup.rotation.x = retract * 1.45;
    this.gearLeftGroup.rotation.z = retract * 1.45;
    this.gearRightGroup.rotation.z = -retract * 1.45;
    this.glbGearNose.rotation.x = retract * 1.45;
    this.glbGearLeft.rotation.z = retract * 1.45;
    this.glbGearRight.rotation.z = -retract * 1.45;
    const gearVisible = s.gearPos > 0.04;
    this.gearNoseGroup.visible = gearVisible;
    this.gearLeftGroup.visible = gearVisible;
    this.gearRightGroup.visible = gearVisible;
    this.glbGearNose.visible = gearVisible;
    this.glbGearLeft.visible = gearVisible;
    this.glbGearRight.visible = gearVisible;
    for (const door of this.gearDoors) {
      door.visible = s.gearPos > 0.04;
    }

    // Volumetric Landing Light Cones intensity (dramatic at Dusk/Night/Fog, subtle in bright day)
    const beamsOn = s.controls.extLights && s.elecMainBusOk;
    const beamTarget = !beamsOn
      ? 0
      : mission.timeOfDay === 'NIGHT'
        ? 0.34
        : mission.timeOfDay === 'DUSK' || s.activeWeather !== 'CLEAR'
          ? 0.22
          : 0.07;
    this.lightBeamGroup.visible = beamTarget > 0.01;
    this.glbLightBeamGroup.visible = beamTarget > 0.01;
    this.lightBeamMat.uniforms.uOpacity.value += (beamTarget - this.lightBeamMat.uniforms.uOpacity.value) * Math.min(1, dt * 6);

    // Engine HDR exhaust glow & fire cone (synced on GLB + fallback)
    const e1Op = s.engines[0].running ? 0.08 + (s.engines[0].n1 / 100) * 0.42 : 0;
    const e2Op = s.engines[1].running ? 0.08 + (s.engines[1].n1 / 100) * 0.42 : 0;
    this.eng1GlowMat.opacity = e1Op;
    this.eng2GlowMat.opacity = e2Op;
    this.glbEng1GlowMat.opacity = e1Op;
    this.glbEng2GlowMat.opacity = e2Op;
    if (s.controls.throttleL < -0.02) {
      this.eng1GlowMat.color.setRGB(2.4, 1.4, 0.25);
      this.glbEng1GlowMat.color.setRGB(2.4, 1.4, 0.25);
    } else {
      this.eng1GlowMat.color.setRGB(0.45, 1.45, 2.4);
      this.glbEng1GlowMat.color.setRGB(0.45, 1.45, 2.4);
    }
    if (s.controls.throttleR < -0.02) {
      this.eng2GlowMat.color.setRGB(2.4, 1.4, 0.25);
      this.glbEng2GlowMat.color.setRGB(2.4, 1.4, 0.25);
    } else {
      this.eng2GlowMat.color.setRGB(0.45, 1.45, 2.4);
      this.glbEng2GlowMat.color.setRGB(0.45, 1.45, 2.4);
    }

    this.fire1Mesh.visible = s.engines[0].onFire;
    this.fire2Mesh.visible = s.engines[1].onFire;
    this.glbFire1Mesh.visible = s.engines[0].onFire;
    this.glbFire2Mesh.visible = s.engines[1].onFire;
    if (s.engines[1].onFire) {
      const flicker = 0.85 + Math.sin(s.flightTimeSec * 35) * 0.25;
      const zScale = 0.9 + Math.cos(s.flightTimeSec * 29) * 0.3;
      this.fire2Mesh.scale.set(flicker, flicker, zScale);
      this.glbFire2Mesh.scale.set(flicker, flicker, zScale);
    }

    // Strobe, red rotating beacon, and landing lights
    const strobeOn = s.controls.extLights && s.elecMainBusOk && (s.flightTimeSec % 1.15 < 0.09);
    this.strobeMat.color.setRGB(strobeOn ? 3.2 : 0.15, strobeOn ? 3.2 : 0.15, strobeOn ? 3.5 : 0.18);
    const beaconOn = s.elecMainBusOk && (s.flightTimeSec % 1.4 < 0.16);
    this.beaconMat.color.setRGB(beaconOn ? 3.0 : 0.22, beaconOn ? 0.15 : 0.03, beaconOn ? 0.15 : 0.03);
    const ltsOn = s.controls.extLights && s.elecMainBusOk;
    this.landingLightMat.color.setRGB(ltsOn ? 2.8 : 0.2, ltsOn ? 2.7 : 0.22, ltsOn ? 2.2 : 0.28);
  }
}
