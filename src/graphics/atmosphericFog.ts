import * as THREE from 'three';
import { MissionConfig } from '../core/types';

export interface AtmosphericFogUniforms {
  uAtmoFogColor: { value: THREE.Color };
  uAtmoSunColor: { value: THREE.Color };
  uAtmoSunDir: { value: THREE.Vector3 };
  uAtmoDensity: { value: number };
  uAtmoHeightFalloff: { value: number };
  uAtmoSunScatter: { value: number };
  uAtmoSunPower: { value: number };
}

/**
 * Shared Height-Based Exponential Aerial Perspective + Mie Sun In-Scattering Uniforms.
 * Replaces Three.js flat linear fog on terrain, ocean, islands, runways, and exterior world meshes.
 */
export class AtmosphericFogController {
  public uniforms: AtmosphericFogUniforms = {
    uAtmoFogColor: { value: new THREE.Color(0x9ec8e8) },
    uAtmoSunColor: { value: new THREE.Color(0xffe7b8) },
    uAtmoSunDir: { value: new THREE.Vector3(0.55, 0.58, -0.6).normalize() },
    uAtmoDensity: { value: 0.000085 },
    uAtmoHeightFalloff: { value: 0.0014 },
    uAtmoSunScatter: { value: 0.42 },
    uAtmoSunPower: { value: 7.0 },
  };

  public configure(mission: MissionConfig, fogColorHex: number, sunDir: THREE.Vector3, sunColorHex: number): void {
    this.uniforms.uAtmoFogColor.value.setHex(fogColorHex);
    this.uniforms.uAtmoSunColor.value.setHex(sunColorHex);
    this.uniforms.uAtmoSunDir.value.copy(sunDir).normalize();

    // Map mission visibility (meters) -> analytical optical density (at dist = visibilityM, fog ~95% opaque)
    const vis = Math.max(900, mission.visibilityM);
    this.uniforms.uAtmoDensity.value = 3.0 / vis;

    if (mission.timeOfDay === 'DUSK') {
      this.uniforms.uAtmoHeightFalloff.value = 0.0011;
      this.uniforms.uAtmoSunScatter.value = 0.72;
      this.uniforms.uAtmoSunPower.value = 5.5;
    } else if (mission.timeOfDay === 'NIGHT') {
      this.uniforms.uAtmoHeightFalloff.value = 0.00085;
      this.uniforms.uAtmoSunScatter.value = 0.16;
      this.uniforms.uAtmoSunPower.value = 10.0;
    } else {
      this.uniforms.uAtmoHeightFalloff.value = 0.00135;
      this.uniforms.uAtmoSunScatter.value = 0.45;
      this.uniforms.uAtmoSunPower.value = 8.0;
    }
  }

  /**
   * Hooks physically-inspired height-based aerial perspective directly into any Three.js MeshStandardMaterial.
   */
  public applyToMaterial(mat: THREE.MeshStandardMaterial): void {
    // Disable Three.js legacy linear fog on hooked materials so we own the exact scatter math
    mat.fog = false;
    const u = this.uniforms;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uAtmoFogColor = u.uAtmoFogColor;
      shader.uniforms.uAtmoSunColor = u.uAtmoSunColor;
      shader.uniforms.uAtmoSunDir = u.uAtmoSunDir;
      shader.uniforms.uAtmoDensity = u.uAtmoDensity;
      shader.uniforms.uAtmoHeightFalloff = u.uAtmoHeightFalloff;
      shader.uniforms.uAtmoSunScatter = u.uAtmoSunScatter;
      shader.uniforms.uAtmoSunPower = u.uAtmoSunPower;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vAtmoWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 atmoWp = vec4( transformed, 1.0 );
           #ifdef USE_INSTANCING
             atmoWp = instanceMatrix * atmoWp;
           #endif
           atmoWp = modelMatrix * atmoWp;
           vAtmoWorldPos = atmoWp.xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vAtmoWorldPos;
           uniform vec3 uAtmoFogColor;
           uniform vec3 uAtmoSunColor;
           uniform vec3 uAtmoSunDir;
           uniform float uAtmoDensity;
           uniform float uAtmoHeightFalloff;
           uniform float uAtmoSunScatter;
           uniform float uAtmoSunPower;`
        )
        .replace(
          '#include <fog_fragment>',
          `{
             vec3 rayVec = vAtmoWorldPos - cameraPosition;
             float dist = length(rayVec);
             vec3 rayDir = rayVec / max(dist, 0.0001);

             // Analytical height-based marine/alpine haze density integration
             float camH = max(0.0, cameraPosition.y);
             float fragH = max(0.0, vAtmoWorldPos.y);
             float avgH = 0.5 * (camH + fragH);
             float heightFactor = mix(0.28, 1.25, exp(-avgH * uAtmoHeightFalloff));

             // Exponential Beer-Lambert optical extinction
             float fogAmt = 1.0 - exp(-dist * uAtmoDensity * heightFactor);
             fogAmt = clamp(fogAmt, 0.0, 0.985);

             // Mie forward solar in-scattering warms horizon mist when facing the sun
             float sunAlign = max(dot(rayDir, normalize(uAtmoSunDir)), 0.0);
             float mie = pow(sunAlign, uAtmoSunPower) * uAtmoSunScatter;
             vec3 scatterColor = mix(uAtmoFogColor, uAtmoSunColor * 1.12, clamp(mie, 0.0, 0.88));

             gl_FragColor.rgb = mix(gl_FragColor.rgb, scatterColor, fogAmt);
           }`
        );
    };
    mat.customProgramCacheKey = () => 'atmo-height-fog-v1';
    mat.needsUpdate = true;
  }
}
