import * as THREE from 'three';
import { MissionConfig } from '../core/types';
import { AtmosphericFogController } from './atmosphericFog';

/**
 * Instanced Sun-Lit Silver-Lining Volumetric-Style Cloud Deck & Thunderheads.
 * Replaces 165+ unlit flat THREE.Sprites with 2 GPU-instanced camera-billboarded draw calls:
 * - Vertical crown-to-belly lighting gradient (sunlit bright tops + cool shadowed undersides)
 * - Henyey-Greenstein forward-scattering silver/golden rim glow when facing the sun
 * - Internal lightning illumination on storm anvil cells
 * - Height-based aerial perspective blending seamlessly into the horizon
 */
export class LitCloudSystem {
  public group = new THREE.Group();
  private deckMat: THREE.ShaderMaterial | null = null;
  private stormMat: THREE.ShaderMaterial | null = null;

  constructor(
    private cloudTex: THREE.CanvasTexture,
    private atmoFog: AtmosphericFogController
  ) {}

  private createCloudMaterial(isStorm: boolean, mission: MissionConfig, sunDir: THREE.Vector3, sunColorHex: number): THREE.ShaderMaterial {
    const fogU = this.atmoFog.uniforms;

    let topColor = 0xffffff;
    let bottomColor = 0x8da6c4;
    let opacity = 0.76;
    let silverPower = 5.5;
    let silverStrength = 0.85;

    if (isStorm) {
      topColor = mission.timeOfDay === 'NIGHT' ? 0x1d2b40 : mission.timeOfDay === 'DUSK' ? 0x6b5663 : 0x5c6b7e;
      bottomColor = mission.timeOfDay === 'NIGHT' ? 0x090e18 : 0x1b2535;
      opacity = 0.88;
      silverPower = 4.5;
      silverStrength = 0.42;
    } else if (mission.timeOfDay === 'DUSK') {
      topColor = 0xffcfad;
      bottomColor = 0x4b3858;
      opacity = 0.74;
      silverPower = 4.2;
      silverStrength = 1.35;
    } else if (mission.timeOfDay === 'NIGHT') {
      topColor = 0x2a3e5e;
      bottomColor = 0x0c1424;
      opacity = 0.48;
      silverPower = 7.0;
      silverStrength = 0.45;
    }

    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: this.cloudTex },
        uTopColor: { value: new THREE.Color(topColor) },
        uBottomColor: { value: new THREE.Color(bottomColor) },
        uSunColor: { value: new THREE.Color(sunColorHex) },
        uSunDir: { value: sunDir.clone().normalize() },
        uOpacity: { value: opacity },
        uSilverPower: { value: silverPower },
        uSilverStrength: { value: silverStrength },
        uLightningGlow: { value: 0.0 },
        uAtmoFogColor: fogU.uAtmoFogColor,
        uAtmoSunColor: fogU.uAtmoSunColor,
        uAtmoSunDir: fogU.uAtmoSunDir,
        uAtmoDensity: fogU.uAtmoDensity,
        uAtmoHeightFalloff: fogU.uAtmoHeightFalloff,
        uAtmoSunScatter: fogU.uAtmoSunScatter,
        uAtmoSunPower: fogU.uAtmoSunPower,
      },
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec2 aScale;
        attribute float aShade;

        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vShade;

        void main() {
          vUv = uv;
          vShade = aShade;

          // Extract camera right & up axes directly from viewMatrix for crisp GPU billboarding
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

          vec3 worldPos = aOffset
            + camRight * (position.x * aScale.x)
            + camUp    * (position.y * aScale.y);

          vWorldPos = worldPos;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uOpacity;
        uniform float uSilverPower;
        uniform float uSilverStrength;
        uniform float uLightningGlow;

        uniform vec3 uAtmoFogColor;
        uniform vec3 uAtmoSunColor;
        uniform vec3 uAtmoSunDir;
        uniform float uAtmoDensity;
        uniform float uAtmoHeightFalloff;
        uniform float uAtmoSunScatter;
        uniform float uAtmoSunPower;

        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vShade;

        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float alpha = tex.a * uOpacity;
          if (alpha < 0.01) discard;

          vec3 rayVec = vWorldPos - cameraPosition;
          float dist = length(rayVec);
          vec3 rayDir = rayVec / max(dist, 0.0001);

          // Soft near-camera fade so flying directly through clouds feels misty instead of popping
          float nearFade = smoothstep(75.0, 420.0, dist);
          alpha *= nearFade;
          if (alpha < 0.005) discard;

          // Top-lit crown vs shaded cloud belly
          float vertGrad = smoothstep(0.18, 0.86, vUv.y);
          vec3 col = mix(uBottomColor, uTopColor, vertGrad) * vShade;

          // Henyey-Greenstein forward scattering "Silver Lining" around translucent cloud rims
          float sunAlign = max(dot(rayDir, normalize(uSunDir)), 0.0);
          float rimMask = smoothstep(0.04, 0.55, tex.a) * (1.0 - smoothstep(0.55, 0.96, tex.a) * 0.65);
          float silver = pow(sunAlign, uSilverPower) * uSilverStrength * (0.35 + 0.65 * rimMask);
          col += uSunColor * silver;

          // Internal storm lightning illumination
          if (uLightningGlow > 0.01) {
            float coreGlow = smoothstep(0.2, 0.9, tex.a);
            col += vec3(0.68, 0.86, 1.0) * uLightningGlow * coreGlow * 1.4;
          }

          // Shared Height-Based Aerial Perspective blending into horizon
          float camH = max(0.0, cameraPosition.y);
          float avgH = 0.5 * (camH + max(0.0, vWorldPos.y));
          float heightFactor = mix(0.28, 1.25, exp(-avgH * uAtmoHeightFalloff));
          float fogAmt = clamp(1.0 - exp(-dist * uAtmoDensity * heightFactor * 0.82), 0.0, 0.95);

          float mie = pow(sunAlign, uAtmoSunPower) * uAtmoSunScatter;
          vec3 scatterColor = mix(uAtmoFogColor, uAtmoSunColor * 1.12, clamp(mie, 0.0, 0.88));
          col = mix(col, scatterColor, fogAmt);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }

  private buildInstancedCloudMesh(
    puffs: Array<{ x: number; y: number; z: number; sx: number; sy: number; shade: number }>,
    mat: THREE.ShaderMaterial
  ): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;

    const count = puffs.length;
    const offsets = new Float32Array(count * 3);
    const scales = new Float32Array(count * 2);
    const shades = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const p = puffs[i];
      offsets[i * 3] = p.x;
      offsets[i * 3 + 1] = p.y;
      offsets[i * 3 + 2] = p.z;
      scales[i * 2] = p.sx;
      scales[i * 2 + 1] = p.sy;
      shades[i] = p.shade;
    }

    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
    geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shades, 1));
    geo.instanceCount = count;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  public rebuild(mission: MissionConfig, sunDir: THREE.Vector3, sunColorHex: number, cloudAltM: number): void {
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    if (this.deckMat) this.deckMat.dispose();
    if (this.stormMat) this.stormMat.dispose();
    this.deckMat = null;
    this.stormMat = null;

    // 1. Multi-lobe sunlit cumulus cloud deck (64 clusters x 4 puffs = 256 puffs in ONE draw call!)
    const deckPuffs: Array<{ x: number; y: number; z: number; sx: number; sy: number; shade: number }> = [];
    const spanX = Math.max(22000, mission.arrival.x + 18000);
    for (let i = 0; i < 64; i++) {
      const cx = (i / 64) * spanX - 6500;
      const cz = Math.sin(i * 1.93 + 0.5) * 18500 + Math.cos(i * 0.71) * 3200;
      const cy = cloudAltM + Math.cos(i * 2.7) * 360;

      for (let p = 0; p < 4; p++) {
        const w = 1350 + ((i * 197 + p * 331) % 1450);
        const h = w * (0.40 + (p === 2 ? 0.14 : 0));
        deckPuffs.push({
          x: cx + (p - 1.5) * 390,
          y: cy + (p === 2 ? 140 : p * 32),
          z: cz + Math.sin(p * 2.2 + i) * 340,
          sx: w,
          sy: h,
          shade: p === 0 ? 0.86 : p === 2 ? 1.06 : 0.96,
        });
      }
    }

    this.deckMat = this.createCloudMaterial(false, mission, sunDir, sunColorHex);
    this.group.add(this.buildInstancedCloudMesh(deckPuffs, this.deckMat));

    // 2. Towering Cumulonimbus Storm Stacks (ONE draw call for all storm cells)
    if (mission.storms.length > 0) {
      const stormPuffs: Array<{ x: number; y: number; z: number; sx: number; sy: number; shade: number }> = [];
      for (const cell of mission.storms) {
        for (let layer = 0; layer < 6; layer++) {
          for (let k = 0; k < 2; k++) {
            const sz = cell.radiusM * (1.45 + (layer >= 4 ? 0.65 : 0)) * (k === 0 ? 1.0 : 0.82);
            const ang = layer * 1.3 + k * 3.1;
            stormPuffs.push({
              x: cell.x + Math.cos(ang) * cell.radiusM * 0.22,
              y: 650 + layer * 720,
              z: cell.z + Math.sin(ang) * cell.radiusM * 0.22,
              sx: sz,
              sy: sz * 0.56,
              shade: 0.72 + (layer / 6) * 0.35,
            });
          }
        }
      }
      this.stormMat = this.createCloudMaterial(true, mission, sunDir, sunColorHex);
      this.group.add(this.buildInstancedCloudMesh(stormPuffs, this.stormMat));
    }
  }

  public update(lightningIntensity: number, weatherStorminess: number): void {
    if (this.stormMat) {
      this.stormMat.uniforms.uLightningGlow.value = lightningIntensity;
    }
    if (this.deckMat) {
      // Slightly thicken cloud deck opacity during active rain/storm
      const baseOp = this.deckMat.uniforms.uTopColor.value.r < 0.35 ? 0.48 : 0.74;
      this.deckMat.uniforms.uOpacity.value = Math.min(0.92, baseOp + weatherStorminess * 0.14);
    }
  }
}
