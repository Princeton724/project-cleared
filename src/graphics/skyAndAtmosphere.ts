import * as THREE from 'three';
import { MissionConfig } from '../core/types';

/**
 * Atmospheric Rayleigh/Mie Scattering Sky Dome + PMREM Environment Reflection Generator
 * Gives all metallic/glass PBR materials realistic sky reflections instead of flat plastic!
 */
export class SkyAndAtmosphere {
  public skyMesh: THREE.Mesh;
  public sunDirection = new THREE.Vector3(0.5, 0.45, -0.7).normalize();
  private skyMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x164e96) },
        uHorizonColor: { value: new THREE.Color(0xa8d5f5) },
        uGroundColor: { value: new THREE.Color(0x284359) },
        uSunColor: { value: new THREE.Color(0xfff4d6) },
        uSunDir: { value: this.sunDirection.clone() },
        uSunGlowPower: { value: 14.0 },
        uNightStars: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uSunGlowPower;
        uniform float uNightStars;
        varying vec3 vWorldDir;

        float starHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;

          // Sky vertical Rayleigh gradient
          vec3 col;
          if (h >= 0.0) {
            float t = pow(clamp(h, 0.0, 1.0), 0.48);
            col = mix(uHorizonColor, uZenithColor, t);
          } else {
            float t = pow(clamp(-h, 0.0, 1.0), 0.35);
            col = mix(uHorizonColor, uGroundColor, t);
          }

          // Horizon warm atmospheric scatter band
          float horizonBand = exp(-abs(h) * 8.5);
          col = mix(col, uHorizonColor * 1.08, horizonBand * 0.35);

          // Mie solar/lunar halo + crisp disc (HDR > 1.0 triggers subtle UnrealBloom!)
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float wideHalo = pow(sunDot, uSunGlowPower) * 0.62;
          float tightHalo = pow(sunDot, 160.0) * 1.1;
          float sunDisc = smoothstep(0.9992, 0.9997, sunDot) * 2.4;
          col += uSunColor * (wideHalo + tightHalo + sunDisc) * smoothstep(-0.08, 0.08, h);

          // Crisp night starfield when in NIGHT mode
          if (uNightStars > 0.01 && h > 0.03) {
            vec3 cell = floor(dir * 260.0);
            float n = starHash(cell);
            if (n > 0.9945) {
              float mag = smoothstep(0.9945, 0.9998, n) * smoothstep(0.03, 0.28, h);
              col += vec3(0.85, 0.92, 1.0) * mag * 1.45 * uNightStars;
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(85000, 32, 24), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);
  }

  public applyMission(mission: MissionConfig): {
    fogColor: number;
    sunDir: THREE.Vector3;
    sunColor: number;
    sunIntensity: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
  } {
    let fogColor = 0xa4cde8;
    let sunColor = 0xfff8e8;
    let sunIntensity = 2.2;
    let hemiSky = 0x99ccff;
    let hemiGround = 0x3b4d3b;
    let hemiIntensity = 0.85;

    if (mission.timeOfDay === 'DUSK') {
      this.sunDirection.set(0.86, 0.14, -0.48).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x131d3d);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0xe88352);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x1c1b29);
      this.skyMat.uniforms.uSunColor.value.setHex(0xffb45c);
      this.skyMat.uniforms.uSunGlowPower.value = 8.0;
      this.skyMat.uniforms.uNightStars.value = 0.25;
      fogColor = 0x9e635b;
      sunColor = 0xff9b52;
      sunIntensity = 2.1;
      hemiSky = 0xc97b74;
      hemiGround = 0x24202e;
      hemiIntensity = 0.65;
    } else if (mission.timeOfDay === 'NIGHT') {
      this.sunDirection.set(-0.45, 0.55, -0.7).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x030712);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0x111e36);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x050912);
      this.skyMat.uniforms.uSunColor.value.setHex(0xbfd8ff);
      this.skyMat.uniforms.uSunGlowPower.value = 32.0;
      this.skyMat.uniforms.uNightStars.value = 1.0;
      fogColor = 0x0b1324;
      sunColor = 0x7ea8e8;
      sunIntensity = 0.55;
      hemiSky = 0x1e3256;
      hemiGround = 0x080d18;
      hemiIntensity = 0.42;
    } else {
      this.sunDirection.set(0.55, 0.58, -0.6).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x14539c);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0xb8ddf5);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x2d4b5e);
      this.skyMat.uniforms.uSunColor.value.setHex(0xfff6dc);
      this.skyMat.uniforms.uSunGlowPower.value = 16.0;
      this.skyMat.uniforms.uNightStars.value = 0.0;
      fogColor = 0xaad2ec;
      sunColor = 0xfff8e6;
      sunIntensity = 2.3;
      hemiSky = 0xa5d5ff;
      hemiGround = 0x3b5240;
      hemiIntensity = 0.88;
    }

    this.skyMat.uniforms.uSunDir.value.copy(this.sunDirection);

    // Bake PMREM IBL Environment Map directly from the atmospheric sky!
    const envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), this.skyMat);
    envScene.add(envDome);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.background = null; // Rendered by atmospheric skyMesh

    return {
      fogColor,
      sunDir: this.sunDirection.clone(),
      sunColor,
      sunIntensity,
      hemiSky,
      hemiGround,
      hemiIntensity,
    };
  }

  public updateCenter(x: number, y: number, z: number): void {
    this.skyMesh.position.set(x, y, z);
  }
}
