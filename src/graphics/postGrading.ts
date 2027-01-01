import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { MissionConfig } from '../core/types';

/**
 * Lightweight Filmic Color Grading, Micro-Contrast, Optical Vignette & Triangular-PDF Dithering Pass.
 * Eliminates 8-bit sky gradient banding and gives DAY / DUSK / NIGHT distinct aviation cinema palettes.
 */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.08 },
    uVignette: { value: 0.16 },
    uShadowTint: { value: new THREE.Vector3(0.97, 0.99, 1.04) },
    uHighlightTint: { value: new THREE.Vector3(1.03, 1.01, 0.98) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    // Triangular-PDF dithering removes 8-bit banding in dark night/dusk sky gradients
    float ign(vec2 p) {
      vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
      return fract(magic.z * fract(dot(p, magic.xy)));
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Subtle S-curve contrast around perceptual midpoint
      col = (col - 0.5) * uContrast + 0.5;
      col = max(col, vec3(0.0));

      // Split-tone aviation grading (cool shadows, clean warm highlights)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 tint = mix(uShadowTint, uHighlightTint, smoothstep(0.15, 0.82, luma));
      col *= tint;

      // Tasteful saturation balance
      float gray = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(gray), col, uSaturation);

      // Gentle optical lens vignette (frames cockpit & horizon naturally)
      vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
      float vig = 1.0 - smoothstep(0.42, 1.08, length(centered)) * uVignette;
      col *= vig;

      // Subtle sub-LSB triangular dithering
      float n1 = ign(gl_FragCoord.xy);
      float n2 = ign(gl_FragCoord.xy + vec2(17.0, 31.0));
      col += ((n1 + n2) - 1.0) / 255.0;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

export class CinematicGradePass extends ShaderPass {
  constructor() {
    super(CinematicGradeShader);
  }

  public setTimeOfDay(tod: MissionConfig['timeOfDay']): void {
    if (tod === 'DUSK') {
      // Golden-hour cinema split-tone (deep indigo-teal shadows, rich amber sunlight)
      this.uniforms.uContrast.value = 1.08;
      this.uniforms.uSaturation.value = 1.12;
      this.uniforms.uVignette.value = 0.19;
      this.uniforms.uShadowTint.value.set(0.94, 0.97, 1.06);
      this.uniforms.uHighlightTint.value.set(1.06, 1.00, 0.93);
    } else if (tod === 'NIGHT') {
      // Crisp night-vision instrument contrast (deep obsidian navy, sharp luminous dials)
      this.uniforms.uContrast.value = 1.06;
      this.uniforms.uSaturation.value = 1.06;
      this.uniforms.uVignette.value = 0.16;
      this.uniforms.uShadowTint.value.set(0.95, 0.98, 1.05);
      this.uniforms.uHighlightTint.value.set(1.02, 1.02, 1.03);
    } else {
      // Crisp MSFS-inspired daylight clarity
      this.uniforms.uContrast.value = 1.05;
      this.uniforms.uSaturation.value = 1.06;
      this.uniforms.uVignette.value = 0.13;
      this.uniforms.uShadowTint.value.set(0.97, 0.99, 1.03);
      this.uniforms.uHighlightTint.value.set(1.03, 1.01, 0.98);
    }
  }
}
