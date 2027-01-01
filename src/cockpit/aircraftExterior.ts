import * as THREE from 'three';
import { AircraftState, MissionConfig } from '../core/types';
import {
  createBrushedMetalTexture,
  createFuselageLiveryTexture,
  createSmokeTexture,
} from '../graphics/proceduralMaterials';

interface SmokeParticle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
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
  private particleGroup = new THREE.Group();
  private particles: SmokeParticle[] = [];
  private smokeTex: THREE.CanvasTexture;
  private wasOnGround = true;
  private fireSmokeTimer = 0;
  private dirtDustTimer = 0;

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
    this.buildAirframe();
    this.root.visible = false;
    scene.add(this.root);
    scene.add(this.particleGroup);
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

    this.fuseMat = new THREE.MeshStandardMaterial({
      map: createFuselageLiveryTexture(false),
      roughness: 0.26,
      metalness: 0.22,
      envMapIntensity: 1.25,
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
    this.root.add(fuseMain);

    // Sculpted 2-stage aerodynamic nose + radome tip
    const noseMid = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.40, 2.5, 28), whitePaint);
    noseMid.rotation.x = Math.PI / 2;
    noseMid.position.set(0, 0.17, -8.85);
    noseMid.castShadow = true;
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.95, 24, 16), whitePaint);
    noseTip.scale.set(1.0, 0.92, 2.25);
    noseTip.position.set(0, 0.08, -10.05);
    noseTip.castShadow = true;
    this.root.add(noseMid, noseTip);

    // Reflective 6-pane curved flight deck windshield visor
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(1.02, 1.28, 1.25, 20, 1, false, -Math.PI * 0.36, Math.PI * 0.72),
      glassMat
    );
    visor.rotation.x = Math.PI / 2;
    visor.rotation.y = Math.PI;
    visor.position.set(0, 0.56, -8.55);
    this.root.add(visor);

    // Smooth tapered tailcone + APU exhaust nozzle
    const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 1.40, 6.2, 24), whitePaint);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.set(0, 0.48, 11.1);
    tailCone.castShadow = true;
    const apuNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.65, 14), darkMetal);
    apuNozzle.rotation.x = Math.PI / 2;
    apuNozzle.position.set(0, 0.54, 14.3);
    this.root.add(tailCone, apuNozzle);

    // Wing-body belly fairing + VHF antennas + red anti-collision beacons
    const belly = new THREE.Mesh(new THREE.CapsuleGeometry(1.05, 5.2, 8, 16), wingAluminum);
    belly.rotation.x = Math.PI / 2;
    belly.scale.set(1.15, 0.65, 1);
    belly.position.set(0, -0.82, 0.7);
    this.root.add(belly);

    const ant1 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.4), whitePaint);
    ant1.position.set(0, 1.85, -3.5);
    ant1.rotation.x = -0.35;
    this.root.add(ant1);

    this.beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.15, 0.15), toneMapped: false });
    const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), this.beaconMat);
    topBeacon.position.set(0, 1.68, 1.2);
    const botBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), this.beaconMat);
    botBeacon.position.set(0, -1.52, 0.8);
    this.root.add(topBeacon, botBeacon);

    // --- 2. True Lofted Tapered Swept Airfoil Wings + Blended Winglets ---
    this.strobeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 2.8, 3.0), toneMapped: false });

    for (const side of [-1, 1] as const) {
      const wingGeo = createSweptAirfoilWingGeo(side, 10.6, 3.9, 1.35, 3.1, 0.78);
      const wingMesh = new THREE.Mesh(wingGeo, wingAluminum);
      wingMesh.position.set(0, -0.55, -0.2);
      wingMesh.castShadow = true;
      wingMesh.receiveShadow = true;
      this.root.add(wingMesh);

      // Blended airline-blue curved winglet
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.55, 1.25), airlineBlue);
      winglet.position.set(side * 11.88, 0.92, 3.1);
      winglet.rotation.z = -side * 0.24;
      winglet.rotation.x = -0.22;
      winglet.castShadow = true;
      this.root.add(winglet);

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
      this.root.add(navLight, strobe);
    }

    // Animated Trailing-Edge Flaps, Spoilers & Ailerons
    const setupFlap = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 4.2, -0.42, 2.15);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 0.85), controlMat);
      mesh.position.set(0, 0, 0.42);
      mesh.castShadow = true;
      pivot.add(mesh);
      this.root.add(pivot);
    };
    setupFlap(this.flapLeftPivot, -1);
    setupFlap(this.flapRightPivot, 1);

    const setupSpoiler = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 4.4, -0.18, 1.45);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 0.62), darkMetal);
      mesh.position.set(0, 0, 0.31);
      pivot.add(mesh);
      this.root.add(pivot);
    };
    setupSpoiler(this.spoilerLeftPivot, -1);
    setupSpoiler(this.spoilerRightPivot, 1);

    const setupAileron = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 8.9, 0.02, 3.15);
      pivot.rotation.y = -side * 0.27;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.58), controlMat);
      mesh.position.set(0, 0, 0.29);
      pivot.add(mesh);
      this.root.add(pivot);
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
      this.root.add(eng);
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
    this.root.add(vFin);

    // Gold airline chevron accent on tailfin
    const finAccent = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 2.7), goldAccent);
    finAccent.position.set(0, 4.1, 11.7);
    finAccent.rotation.x = 0.22;
    this.root.add(finAccent);

    this.rudderPivot.position.set(0, 3.65, 12.6);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.2, 1.05), whitePaint);
    rudderMesh.position.set(0, 0, 0.52);
    this.rudderPivot.add(rudderMesh);
    this.root.add(this.rudderPivot);

    // Tapered swept horizontal tailplanes
    for (const side of [-1, 1] as const) {
      const hTailGeo = createSweptAirfoilWingGeo(side, 3.6, 1.9, 0.82, 1.15, 0.22);
      const hTail = new THREE.Mesh(hTailGeo, wingAluminum);
      hTail.position.set(-side * 0.8, 1.15, 10.9);
      hTail.castShadow = true;
      this.root.add(hTail);
    }

    this.elevatorPivot.position.set(0, 1.25, 12.4);
    const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.12, 0.68), controlMat);
    elevMesh.position.set(0, 0, 0.34);
    this.elevatorPivot.add(elevMesh);
    this.root.add(this.elevatorPivot);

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
      this.root.add(group);
    };

    buildGearStrut(this.gearNoseGroup, 0, -7.4, false);
    buildGearStrut(this.gearLeftGroup, -2.4, 1.15, true);
    buildGearStrut(this.gearRightGroup, 2.4, 1.15, true);

    this.landingLightMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 2.5, 2.1),
      toneMapped: false,
    });
    for (const side of [-1, 1]) {
      const lLight = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.landingLightMat);
      lLight.position.set(side * 2.1, -0.62, -0.75);
      this.root.add(lLight);
    }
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

  public update(s: AircraftState, mission: MissionConfig, visible: boolean, dt: number): void {
    this.root.visible = visible;
    this.particleGroup.visible = visible;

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
    if (visible && isDirtRoll) {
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

    // Emit dramatic dark smoke trail when Engine 2 is on fire!
    if (visible && s.engines[1].onFire) {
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

    if (!visible) return;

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

    // Retractable landing gear
    const retract = 1 - s.gearPos;
    this.gearNoseGroup.rotation.x = retract * 1.45;
    this.gearLeftGroup.rotation.z = retract * 1.45;
    this.gearRightGroup.rotation.z = -retract * 1.45;
    const gearVisible = s.gearPos > 0.04;
    this.gearNoseGroup.visible = gearVisible;
    this.gearLeftGroup.visible = gearVisible;
    this.gearRightGroup.visible = gearVisible;

    // Engine HDR exhaust glow & fire cone
    this.eng1GlowMat.opacity = s.engines[0].running ? 0.08 + (s.engines[0].n1 / 100) * 0.42 : 0;
    this.eng2GlowMat.opacity = s.engines[1].running ? 0.08 + (s.engines[1].n1 / 100) * 0.42 : 0;
    if (s.controls.throttleL < -0.02) this.eng1GlowMat.color.setRGB(2.4, 1.4, 0.25);
    else this.eng1GlowMat.color.setRGB(0.45, 1.45, 2.4);
    if (s.controls.throttleR < -0.02) this.eng2GlowMat.color.setRGB(2.4, 1.4, 0.25);
    else this.eng2GlowMat.color.setRGB(0.45, 1.45, 2.4);

    this.fire1Mesh.visible = s.engines[0].onFire;
    this.fire2Mesh.visible = s.engines[1].onFire;
    if (s.engines[1].onFire) {
      const flicker = 0.85 + Math.sin(s.flightTimeSec * 35) * 0.25;
      this.fire2Mesh.scale.set(flicker, flicker, 0.9 + Math.cos(s.flightTimeSec * 29) * 0.3);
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
