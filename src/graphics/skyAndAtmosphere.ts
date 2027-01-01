import * as THREE from 'three';
import { Lensflare, LensflareElement } from 'three/examples/jsm/objects/Lensflare.js';
import { MissionConfig } from '../core/types';

function createRadialFlareTexture(size: number, kind: 'SUN_CORE' | 'HALO_RING' | 'HEX_BOKEH'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  if (kind === 'SUN_CORE') {
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    g.addColorStop(0.14, 'rgba(255, 246, 224, 0.72)');
    g.addColorStop(0.38, 'rgba(255, 220, 175, 0.22)');
    g.addColorStop(1.0, 'rgba(255, 200, 150, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    // Subtle horizontal anamorphic streak
    const streak = ctx.createLinearGradient(0, half, size, half);
    streak.addColorStop(0, 'rgba(255,255,255,0)');
    streak.addColorStop(0.35, 'rgba(220,238,255,0.16)');
    streak.addColorStop(0.5, 'rgba(255,250,240,0.48)');
    streak.addColorStop(0.65, 'rgba(220,238,255,0.16)');
    streak.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = streak;
    ctx.fillRect(0, half - size * 0.025, size, size * 0.05);
  } else if (kind === 'HALO_RING') {
    const g = ctx.createRadialGradient(half, half, half * 0.58, half, half, half * 0.96);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, 'rgba(180,220,255,0.14)');
    g.addColorStop(0.7, 'rgba(255,220,180,0.18)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else {
    // Soft hexagonal optical aperture ghost
    ctx.save();
    ctx.translate(half, half);
    ctx.beginPath();
    const r = half * 0.72;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    g.addColorStop(0, 'rgba(255, 240, 210, 0.22)');
    g.addColorStop(0.85, 'rgba(165, 215, 255, 0.16)');
    g.addColorStop(1, 'rgba(165, 215, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Multi-Band Rayleigh/Mie Atmospheric Sky Dome + PMREM IBL Reflection Baker + Hardware-Occluded Sun Lensflare
 */
export class SkyAndAtmosphere {
  public skyMesh: THREE.Mesh;
  public sunDirection = new THREE.Vector3(0.5, 0.45, -0.7).normalize();
  private skyMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private flareAnchor: THREE.PointLight;
  private lensflare: Lensflare;

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x0f3d7a) },
        uMidSkyColor: { value: new THREE.Color(0x3a7bc4) },
        uHorizonColor: { value: new THREE.Color(0xb8dcf5) },
        uGroundColor: { value: new THREE.Color(0x213a4d) },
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
        uniform vec3 uMidSkyColor;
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

        float ditherIgn(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;

          // Rich 3-band Rayleigh vertical atmospheric transition (Horizon -> Mid-Sky -> Deep Zenith)
          vec3 col;
          if (h >= 0.0) {
            float midMix = smoothstep(0.0, 0.24, h);
            float zenMix = pow(clamp((h - 0.12) / 0.88, 0.0, 1.0), 0.72);
            col = mix(uHorizonColor, uMidSkyColor, midMix);
            col = mix(col, uZenithColor, zenMix);
          } else {
            float t = pow(clamp(-h, 0.0, 1.0), 0.32);
            col = mix(uHorizonColor, uGroundColor, t);
          }

          // Horizon luminous atmospheric scatter belt
          float horizonBand = exp(-abs(h) * 9.5);
          col = mix(col, uHorizonColor * 1.12, horizonBand * 0.38);

          // Mie solar/lunar halo + warm crepuscular horizon veil + HDR solar disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float wideHalo = pow(sunDot, uSunGlowPower) * 0.58;
          float horizonVeil = pow(sunDot, 3.0) * horizonBand * 0.32;
          float tightHalo = pow(sunDot, 160.0) * 1.05;
          float sunDisc = smoothstep(0.9992, 0.9997, sunDot) * 2.6;
          col += uSunColor * (wideHalo + horizonVeil + tightHalo + sunDisc) * smoothstep(-0.08, 0.08, h);

          // Subtle twinkling night starfield
          if (uNightStars > 0.01 && h > 0.03) {
            vec3 cell = floor(dir * 270.0);
            float n = starHash(cell);
            if (n > 0.9942) {
              float mag = smoothstep(0.9942, 0.9998, n) * smoothstep(0.03, 0.26, h);
              col += vec3(0.86, 0.93, 1.0) * mag * 1.45 * uNightStars;
            }
          }

          // Sub-pixel dithering kills sky banding cleanly
          col += (ditherIgn(gl_FragCoord.xy) - 0.5) / 255.0;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(85000, 36, 28), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);

    // Hardware-occluded optical Sun Lensflare (dimmed automatically behind cockpit pillars & mountains!)
    this.flareAnchor = new THREE.PointLight(0xffffff, 0, 1);
    const texCore = createRadialFlareTexture(256, 'SUN_CORE');
    const texRing = createRadialFlareTexture(256, 'HALO_RING');
    const texHex = createRadialFlareTexture(128, 'HEX_BOKEH');

    this.lensflare = new Lensflare();
    this.lensflare.addElement(new LensflareElement(texCore, 340, 0.0, new THREE.Color(0xfff4de)));
    this.lensflare.addElement(new LensflareElement(texRing, 180, 0.16, new THREE.Color(0xc8e4ff)));
    this.lensflare.addElement(new LensflareElement(texHex, 72, 0.42, new THREE.Color(0xffdfa8)));
    this.lensflare.addElement(new LensflareElement(texHex, 46, 0.62, new THREE.Color(0x9bd0ff)));
    this.lensflare.addElement(new LensflareElement(texHex, 95, 0.88, new THREE.Color(0xffd2a8)));
    this.flareAnchor.add(this.lensflare);
    this.scene.add(this.flareAnchor);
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
    let sunIntensity = 2.25;
    let hemiSky = 0x99ccff;
    let hemiGround = 0x3b4d3b;
    let hemiIntensity = 0.85;

    if (mission.timeOfDay === 'DUSK') {
      this.sunDirection.set(0.86, 0.14, -0.48).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x0d1736);
      this.skyMat.uniforms.uMidSkyColor.value.setHex(0x4a345c);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0xeb8450);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x181726);
      this.skyMat.uniforms.uSunColor.value.setHex(0xffb45c);
      this.skyMat.uniforms.uSunGlowPower.value = 7.5;
      this.skyMat.uniforms.uNightStars.value = 0.28;
      fogColor = 0x9e635b;
      sunColor = 0xff9b52;
      sunIntensity = 2.15;
      hemiSky = 0xc97b74;
      hemiGround = 0x24202e;
      hemiIntensity = 0.65;
      this.lensflare.visible = mission.visibilityM > 3500;
    } else if (mission.timeOfDay === 'NIGHT') {
      this.sunDirection.set(-0.45, 0.55, -0.7).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x02050e);
      this.skyMat.uniforms.uMidSkyColor.value.setHex(0x081326);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0x12223d);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x04070e);
      this.skyMat.uniforms.uSunColor.value.setHex(0xbfd8ff);
      this.skyMat.uniforms.uSunGlowPower.value = 32.0;
      this.skyMat.uniforms.uNightStars.value = 1.0;
      fogColor = 0x0b1324;
      sunColor = 0x7ea8e8;
      sunIntensity = 0.55;
      hemiSky = 0x1e3256;
      hemiGround = 0x080d18;
      hemiIntensity = 0.44;
      this.lensflare.visible = false; // No harsh sun lensflare at night!
    } else {
      this.sunDirection.set(0.55, 0.58, -0.6).normalize();
      this.skyMat.uniforms.uZenithColor.value.setHex(0x0d3b7d);
      this.skyMat.uniforms.uMidSkyColor.value.setHex(0x3b80c9);
      this.skyMat.uniforms.uHorizonColor.value.setHex(0xc2e2f7);
      this.skyMat.uniforms.uGroundColor.value.setHex(0x28475c);
      this.skyMat.uniforms.uSunColor.value.setHex(0xfff6dc);
      this.skyMat.uniforms.uSunGlowPower.value = 15.0;
      this.skyMat.uniforms.uNightStars.value = 0.0;
      fogColor = 0xaad2ec;
      sunColor = 0xfff8e6;
      sunIntensity = 2.35;
      hemiSky = 0xa5d5ff;
      hemiGround = 0x3b5240;
      hemiIntensity = 0.88;
      this.lensflare.visible = mission.visibilityM > 3500;
    }

    this.skyMat.uniforms.uSunDir.value.copy(this.sunDirection);

    // Bake PMREM IBL Environment Map directly from the upgraded 3-band atmospheric sky
    const envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), this.skyMat);
    envScene.add(envDome);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.background = null;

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
    // Position optical sun flare far along sun direction so cockpit pillars & mountains occlude it accurately
    this.flareAnchor.position.set(
      x + this.sunDirection.x * 48000,
      y + this.sunDirection.y * 48000,
      z + this.sunDirection.z * 48000
    );
  }
}
