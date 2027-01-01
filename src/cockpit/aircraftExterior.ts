import * as THREE from 'three';
import { AircraftState } from '../core/types';

/**
 * Stylized 3D exterior model of the RJ-200 twin-engine regional jet
 * Coordinates match aircraft local frame: -Z forward (nose), +X right wing, +Y up
 * Ground wheel contact sits cleanly at y = -2.2m to match physics gearHeightM = 2.2
 */
export class AircraftExterior {
  public root = new THREE.Group();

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
  private landingLightMat!: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    this.buildAirframe();
    this.root.visible = false; // Shown in Exterior 3D Chase View (View 5)
    scene.add(this.root);
  }

  private buildAirframe(): void {
    const bodyWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.15 });
    const bellyGray = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.2 });
    const stripeBlue = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.2 });
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.4, metalness: 0.25 });
    const controlMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.3 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.5 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0c192c, roughness: 0.1, metalness: 0.8 });

    // --- 1. Fuselage (Length ~24m, Radius 1.45m) ---
    const fuseMain = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 15.5, 20), bodyWhite);
    fuseMain.rotation.x = Math.PI / 2;
    fuseMain.position.set(0, 0.25, 0.2);
    this.root.add(fuseMain);

    // Blue airline livery cheatline
    const cheatline = new THREE.Mesh(new THREE.CylinderGeometry(1.435, 1.435, 15.4, 20), stripeBlue);
    cheatline.rotation.x = Math.PI / 2;
    cheatline.scale.set(1, 1, 0.18);
    cheatline.position.set(0, 0.12, 0.2);
    this.root.add(cheatline);

    // Nose cone & cockpit windshield band
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.42, 4.6, 20), bodyWhite);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0.15, -9.85);
    this.root.add(nose);

    const cockpitGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.32, 1.7, 16, 1, false, -Math.PI * 0.4, Math.PI * 0.8), glassMat);
    cockpitGlass.rotation.x = Math.PI / 2;
    cockpitGlass.rotation.y = Math.PI;
    cockpitGlass.position.set(0, 0.52, -8.2);
    this.root.add(cockpitGlass);

    // Tail cone
    const tailCone = new THREE.Mesh(new THREE.ConeGeometry(1.42, 5.8, 20), bodyWhite);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.set(0, 0.42, 10.8);
    this.root.add(tailCone);

    // Belly fairing
    const belly = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.75, 6.2), bellyGray);
    belly.position.set(0, -0.95, 0.6);
    this.root.add(belly);

    // --- 2. Swept Main Wings (Wingspan ~23.2m) ---
    const buildWing = (side: -1 | 1) => {
      const wingGroup = new THREE.Group();
      // Main wing slab
      const wing = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.26, 2.8), wingMat);
      wing.position.set(side * 5.6, -0.45, 1.1);
      wing.rotation.y = -side * 0.28; // swept back
      wing.rotation.z = side * 0.06; // subtle dihedral
      wingGroup.add(wing);

      // Winglet (blue airline tip)
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.45, 1.25), stripeBlue);
      winglet.position.set(side * 11.0, 0.45, 2.65);
      winglet.rotation.z = -side * 0.25;
      wingGroup.add(winglet);

      // Navigation tip light (Left Red, Right Green) + White Strobe
      const navLight = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 8, 8),
        new THREE.MeshBasicMaterial({ color: side === -1 ? 0xff2233 : 0x22ff66 })
      );
      navLight.position.set(side * 11.15, 0.0, 2.4);
      wingGroup.add(navLight);

      if (!this.strobeMat) {
        this.strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      }
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), this.strobeMat);
      strobe.position.set(side * 11.15, 0.0, 2.9);
      wingGroup.add(strobe);

      this.root.add(wingGroup);
    };
    buildWing(-1);
    buildWing(1);

    // Animated Flaps (inboard trailing edge)
    const setupFlap = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 3.8, -0.52, 2.05);
      pivot.rotation.y = -side * 0.28;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, 0.95), controlMat);
      mesh.position.set(0, 0, 0.45);
      pivot.add(mesh);
      this.root.add(pivot);
    };
    setupFlap(this.flapLeftPivot, -1);
    setupFlap(this.flapRightPivot, 1);

    // Animated Speedbrakes / Spoilers (top of inboard wing)
    const setupSpoiler = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 3.9, -0.28, 1.35);
      pivot.rotation.y = -side * 0.28;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 0.65), new THREE.MeshStandardMaterial({ color: 0xf59e0b }));
      mesh.position.set(0, 0, 0.32);
      pivot.add(mesh);
      this.root.add(pivot);
    };
    setupSpoiler(this.spoilerLeftPivot, -1);
    setupSpoiler(this.spoilerRightPivot, 1);

    // Animated Ailerons (outboard trailing edge)
    const setupAileron = (pivot: THREE.Group, side: -1 | 1) => {
      pivot.position.set(side * 8.4, -0.22, 3.25);
      pivot.rotation.y = -side * 0.28;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.12, 0.7), controlMat);
      mesh.position.set(0, 0, 0.35);
      pivot.add(mesh);
      this.root.add(pivot);
    };
    setupAileron(this.aileronLeftPivot, -1);
    setupAileron(this.aileronRightPivot, 1);

    // --- 3. Twin Wing-Mounted Turbofan Engines ---
    const buildEngine = (side: -1 | 1): { glow: THREE.MeshBasicMaterial; fire: THREE.Mesh } => {
      const eng = new THREE.Group();
      eng.position.set(side * 3.7, -1.15, -0.35);

      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.9, 2.2), bellyGray);
      pylon.position.set(0, 0.55, 0.3);
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.78, 3.6, 16), bodyWhite);
      nacelle.rotation.x = Math.PI / 2;
      const intakeRing = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.1, 10, 20), darkMetal);
      intakeRing.position.z = -1.8;
      const fanCore = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.3, 16), darkMetal);
      fanCore.rotation.x = Math.PI / 2;
      fanCore.position.z = -1.55;

      const glowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.2 });
      const exhaust = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.8, 12), glowMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.z = 2.6;

      // Engine Fire & Smoke VFX Cone (hidden unless onFire!)
      const fireMesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.95, 5.2, 10),
        new THREE.MeshBasicMaterial({ color: 0xff4500, transparent: true, opacity: 0.85 })
      );
      fireMesh.rotation.x = Math.PI / 2;
      fireMesh.position.z = 4.2;
      fireMesh.visible = false;

      eng.add(pylon, nacelle, intakeRing, fanCore, exhaust, fireMesh);
      this.root.add(eng);
      return { glow: glowMat, fire: fireMesh };
    };
    const e1 = buildEngine(-1);
    const e2 = buildEngine(1);
    this.eng1GlowMat = e1.glow;
    this.eng2GlowMat = e2.glow;
    this.fire1Mesh = e1.fire;
    this.fire2Mesh = e2.fire;

    // --- 4. Tailplane (Vertical Fin + Rudder + Horizontal Stabilizer + Elevator) ---
    const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.6, 3.4), stripeBlue);
    vFin.position.set(0, 2.75, 10.6);
    vFin.rotation.x = -0.35;
    this.root.add(vFin);

    this.rudderPivot.position.set(0, 2.75, 12.15);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.1, 1.05), bodyWhite);
    rudderMesh.position.set(0, 0, 0.5);
    this.rudderPivot.add(rudderMesh);
    this.root.add(this.rudderPivot);

    const hStab = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.22, 1.8), wingMat);
    hStab.position.set(0, 1.15, 11.2);
    this.root.add(hStab);

    this.elevatorPivot.position.set(0, 1.15, 12.05);
    const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.14, 0.72), controlMat);
    elevMesh.position.set(0, 0, 0.36);
    this.elevatorPivot.add(elevMesh);
    this.root.add(this.elevatorPivot);

    // --- 5. Retractable 3-Point Landing Gear (wheels touch y = -2.2m) ---
    const buildGearStrut = (group: THREE.Group, x: number, z: number, dualWheel: boolean) => {
      group.position.set(x, -0.95, z);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 1.1, 8), darkMetal);
      strut.position.y = -0.5;
      group.add(strut);

      const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
      if (dualWheel) {
        const wL = new THREE.Mesh(wheelGeo, tireMat);
        wL.rotation.z = Math.PI / 2;
        wL.position.set(-0.22, -0.95, 0);
        const wR = new THREE.Mesh(wheelGeo, tireMat);
        wR.rotation.z = Math.PI / 2;
        wR.position.set(0.22, -0.95, 0);
        group.add(wL, wR);
      } else {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(0, -0.95, 0);
        group.add(w);
      }
      this.root.add(group);
    };

    buildGearStrut(this.gearNoseGroup, 0, -7.2, false);
    buildGearStrut(this.gearLeftGroup, -2.35, 1.15, true);
    buildGearStrut(this.gearRightGroup, 2.35, 1.15, true);

    // Landing lights on wing roots
    this.landingLightMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
    for (const side of [-1, 1]) {
      const lLight = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.landingLightMat);
      lLight.position.set(side * 2.0, -0.65, -0.6);
      this.root.add(lLight);
    }
  }

  public update(s: AircraftState, visible: boolean): void {
    this.root.visible = visible;
    if (!visible) return;

    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(s.pitchRad, -s.headingRad, -s.bankRad);

    // Control surface & flap animations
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

    // Retractable landing gear animation
    const retract = 1 - s.gearPos;
    this.gearNoseGroup.rotation.x = retract * 1.45;
    this.gearLeftGroup.rotation.z = retract * 1.45;
    this.gearRightGroup.rotation.z = -retract * 1.45;
    const gearVisible = s.gearPos > 0.04;
    this.gearNoseGroup.visible = gearVisible;
    this.gearLeftGroup.visible = gearVisible;
    this.gearRightGroup.visible = gearVisible;

    // Engine exhaust glow & fire VFX
    this.eng1GlowMat.opacity = s.engines[0].running ? 0.1 + (s.engines[0].n1 / 100) * 0.45 : 0;
    this.eng2GlowMat.opacity = s.engines[1].running ? 0.1 + (s.engines[1].n1 / 100) * 0.45 : 0;
    this.eng1GlowMat.color.setHex(s.controls.throttleL < -0.02 ? 0xf59e0b : 0x38bdf8);
    this.eng2GlowMat.color.setHex(s.controls.throttleR < -0.02 ? 0xf59e0b : 0x38bdf8);

    this.fire1Mesh.visible = s.engines[0].onFire;
    this.fire2Mesh.visible = s.engines[1].onFire;
    if (s.engines[1].onFire) {
      const flicker = 0.85 + Math.sin(s.flightTimeSec * 35) * 0.25;
      this.fire2Mesh.scale.set(flicker, flicker, 0.9 + Math.cos(s.flightTimeSec * 29) * 0.3);
    }

    // Exterior strobes & landing lights
    const strobeOn = s.controls.extLights && s.elecMainBusOk && (s.flightTimeSec % 1.1 < 0.12);
    this.strobeMat.color.setHex(strobeOn ? 0xffffff : 0x222222);
    this.landingLightMat.color.setHex(s.controls.extLights && s.elecMainBusOk ? 0xfff8dc : 0x334155);
  }
}
