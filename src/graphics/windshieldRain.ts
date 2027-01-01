import * as THREE from 'three';
import { AircraftState } from '../core/types';

/**
 * Procedural GLSL Windshield Raindrop & Aerodynamic Streak Shader with Real Synchronized Wiper Clearing!
 * - Parked/slow: droplets slide downward under gravity
 * - Fast flight: droplets streak upward/outward with slipstream airflow
 * - Synced with 3D metallic wiper blades: sweeping clears a clean fan-shaped arc that gradually re-wets!
 */
export class WindshieldRainSystem {
  public material: THREE.ShaderMaterial;
  public wipersOn = true;
  public wiperPhase = 0;
  private autoTriggered = false;

  // Exposed wiper blade angles (radians, 0 = parked bottom-outer, ~1.25 = swept inner)
  public wiperAngleL = 0;
  public wiperAngleR = 0;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uRainIntensity: { value: 0 },
        uAirspeedNorm: { value: 0 },
        uWiperActive: { value: 0 },
        uWiperPhase: { value: 0 },
        uFrostAmount: { value: 0 },
        uTintColor: { value: new THREE.Color(0x9bc8eb) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uRainIntensity;
        uniform float uAirspeedNorm;
        uniform float uWiperActive;
        uniform float uWiperPhase;
        uniform float uFrostAmount;
        uniform vec3 uTintColor;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        // Procedural multi-scale animated raindrop cell layer
        float rainLayer(vec2 uv, float t, float speedSign, vec2 gridScale) {
          vec2 st = uv * gridScale;
          float colId = floor(st.x);
          float colRand = hash21(vec2(colId, gridScale.x));

          // Move downward when parked, upward when flying fast!
          st.y += t * (0.45 + colRand * 0.55) * speedSign + colRand * 12.0;

          vec2 cellId = floor(st);
          vec2 gv = fract(st) - 0.5;
          float n = hash21(cellId);

          // Horizontal wobble + teardrop vertical stretch
          float xOff = (n - 0.5) * 0.62 + sin(st.y * 2.5 + n * 6.28) * 0.08;
          float yOff = sin(t * 1.8 + n * 6.28) * 0.18;
          vec2 dropPos = gv - vec2(xOff, yOff);

          // Stretched oval drop shape
          dropPos.y *= mix(0.68, 0.34, uAirspeedNorm);
          float d = length(dropPos);
          float drop = smoothstep(0.19, 0.05, d);

          // Thin glistening trail behind each moving droplet
          float trailMask = smoothstep(0.08, 0.015, abs(gv.x - xOff));
          float trailDir = speedSign > 0.0 ? smoothstep(-0.45, 0.1, gv.y - yOff) : smoothstep(0.45, -0.1, gv.y - yOff);
          float trail = trailMask * trailDir * 0.35 * smoothstep(0.48, 0.05, abs(gv.y - yOff));

          return clamp(drop + trail, 0.0, 1.0) * step(0.28, n);
        }

        // Computes how recently a wiper blade swept past pixel p relative to its pivot
        float wiperClearMask(vec2 p, vec2 pivot, float minAng, float maxAng, float sweepNorm, float sweepDir) {
          vec2 d = p - pivot;
          float r = length(d);
          if (r < 0.06 || r > 0.44) return 0.0;
          float ang = atan(d.y, d.x);
          if (ang < minAng || ang > maxAng) return 0.0;
          float angNorm = (ang - minAng) / (maxAng - minAng);
          // Distance behind the moving wiper blade (0 = just wiped crystal clear, 1 = re-wetted)
          float behind = sweepDir > 0.0 ? (sweepNorm - angNorm) : (angNorm - sweepNorm);
          if (behind < 0.0) behind += 1.0;
          // Smooth re-wetting recovery over ~1.1s
          return smoothstep(0.95, 0.04, behind) * smoothstep(0.44, 0.40, r) * smoothstep(0.06, 0.09, r);
        }

        void main() {
          // Subtle base armored glass Fresnel sheen (never obscures visibility!)
          vec2 centerOff = abs(vUv - 0.5) * 2.0;
          float edgeSheen = smoothstep(0.55, 1.0, max(centerOff.x, centerOff.y));
          vec3 baseCol = uTintColor * (0.45 + edgeSheen * 0.4);
          float alpha = 0.032 + edgeSheen * 0.045;

          // Subtle windshield edge frost in icy/hail weather when anti-ice is OFF
          if (uFrostAmount > 0.01) {
            float frostEdge = smoothstep(0.42, 1.02, length(centerOff * vec2(0.85, 1.0)));
            float frostNoise = hash21(floor(vUv * 180.0)) * 0.35 + 0.65;
            float frost = frostEdge * uFrostAmount * frostNoise;
            baseCol = mix(baseCol, vec3(0.84, 0.94, 1.0), frost * 0.85);
            alpha = max(alpha, frost * 0.62);
          }

          if (uRainIntensity > 0.01) {
            // Aspect-corrected coordinates for circular drops & wiper arcs (windshield ~2.4:1)
            vec2 p = vec2(vUv.x * 2.35, vUv.y);
            // Smooth transition from gravity down (+1) to high-speed slipstream up (-1)
            float speedSign = mix(1.0, -1.65, smoothstep(0.18, 0.55, uAirspeedNorm));
            float t = uTime * (1.0 + uAirspeedNorm * 2.2);

            float r1 = rainLayer(p, t, speedSign, vec2(11.0, 7.5));
            float r2 = rainLayer(p + vec2(0.37, 0.19), t * 1.25, speedSign, vec2(19.0, 12.5)) * 0.72;
            float r3 = rainLayer(p + vec2(0.71, 0.53), t * 0.85, speedSign, vec2(30.0, 21.0)) * 0.42;
            float droplets = clamp(r1 + r2 + r3, 0.0, 1.0) * uRainIntensity;

            // Apply synchronized left & right wiper clear-fan arcs!
            float clearFactor = 0.0;
            if (uWiperActive > 0.5) {
              float cyc = fract(uWiperPhase);
              float sweepNorm = cyc < 0.5 ? (cyc * 2.0) : (2.0 - cyc * 2.0);
              float sweepDir = cyc < 0.5 ? 1.0 : -1.0;

              // Left pilot pane wiper (pivoted bottom-inner left of center pillar)
              float clearL = wiperClearMask(p, vec2(1.02, -0.02), 1.48, 2.72, 1.0 - sweepNorm, -sweepDir);
              // Right copilot pane wiper (mirrored)
              float clearR = wiperClearMask(p, vec2(1.33, -0.02), 0.42, 1.66, sweepNorm, sweepDir);
              clearFactor = max(clearL, clearR);
            }

            float finalDrops = droplets * (1.0 - clearFactor * 0.88);
            // Glistening bright rim highlight + subtle translucent wet film
            vec3 dropCol = mix(vec3(0.72, 0.86, 0.98), vec3(1.15, 1.22, 1.32), finalDrops);
            float wetFilm = 0.09 * uRainIntensity * (1.0 - clearFactor * 0.82);

            baseCol = mix(baseCol, dropCol, clamp(finalDrops * 0.9 + wetFilm, 0.0, 1.0));
            alpha = clamp(alpha + finalDrops * 0.54 + wetFilm, 0.0, 0.78);
          }

          gl_FragColor = vec4(baseCol, alpha);
        }
      `,
    });
  }

  public toggleWipers(): void {
    this.wipersOn = !this.wipersOn;
  }

  public update(s: AircraftState, dt: number): void {
    const rainAmt =
      s.activeWeather === 'HAIL'
        ? 1.0
        : s.activeWeather === 'STORM'
          ? 0.92
          : s.activeWeather === 'RAIN'
            ? 0.72
            : 0.0;

    // Auto-enable wipers the first time rain hits so players immediately enjoy the wiping effect
    if (rainAmt > 0.1 && !this.autoTriggered) {
      this.autoTriggered = true;
      this.wipersOn = true;
    } else if (rainAmt <= 0.05) {
      this.autoTriggered = false;
    }

    const active = this.wipersOn && rainAmt > 0.05 && s.elecMainBusOk;
    if (active) {
      const speed = s.activeWeather === 'STORM' || s.activeWeather === 'HAIL' ? 0.92 : 0.65;
      this.wiperPhase = (this.wiperPhase + dt * speed) % 1.0;
    } else {
      // Park smoothly back to resting angle
      this.wiperPhase = Math.max(0, this.wiperPhase - dt * 1.4);
    }

    const cyc = this.wiperPhase;
    const sweep = cyc < 0.5 ? cyc * 2.0 : 2.0 - cyc * 2.0;
    // Smooth sinusoidal easing at blade reversal points
    const eased = 0.5 - 0.5 * Math.cos(sweep * Math.PI);
    this.wiperAngleL = eased * 1.22; // sweeps from parked outer-bottom up toward center pillar
    this.wiperAngleR = eased * 1.22;

    this.material.uniforms.uTime.value = s.flightTimeSec;
    this.material.uniforms.uRainIntensity.value += (rainAmt - this.material.uniforms.uRainIntensity.value) * Math.min(1, dt * 4);
    this.material.uniforms.uAirspeedNorm.value = THREE.MathUtils.clamp(s.iasKts / 180, 0, 1);
    this.material.uniforms.uWiperActive.value = active ? 1.0 : 0.0;
    this.material.uniforms.uWiperPhase.value = this.wiperPhase;
    this.material.uniforms.uFrostAmount.value = s.windshieldIceOpacity;
  }
}
