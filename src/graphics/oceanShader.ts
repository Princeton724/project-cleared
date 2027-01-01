import * as THREE from 'three';
import { MissionConfig, WeatherPreset } from '../core/types';
import { AtmosphericFogController } from './atmosphericFog';

/**
 * High-performance Single-Draw-Call Radial-Stretched Gerstner 3D Ocean Surface.
 * - Nonlinearly clusters high vertex density (~15m) within 3 km of the aircraft/carrier
 *   while extending seamlessly 105 km to the horizon with zero near/far seam.
 * - 4-wave analytical Gerstner 3D vertex displacement + world-space micro-ripple normal detail.
 * - Physical Schlick Fresnel sky reflection + sparkling GGX-like sun specular glint path.
 * - Storm-reactive whitecap foam crests + animated coral/shoreline surf rings.
 * - Full Beer-Lambert height-based aerial perspective + Mie sun in-scattering matching world fog.
 */
export class GerstnerOcean {
  public mesh: THREE.Mesh;
  public material: THREE.ShaderMaterial;

  constructor(atmoFog: AtmosphericFogController) {
    // Base unit plane [-1..1] x [-1..1] with 136x136 subdivisions (radial stretch happens in vertex shader)
    const geo = new THREE.PlaneGeometry(2, 2, 136, 136);
    geo.rotateX(-Math.PI / 2);

    const fogU = atmoFog.uniforms;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFollowPos: { value: new THREE.Vector3(0, -3.2, 0) },
        uWaveAmp: { value: 1.0 },
        uStorminess: { value: 0.0 },
        uDeepColor: { value: new THREE.Color(0x06253f) },
        uShallowColor: { value: new THREE.Color(0x0c4a6e) },
        uSkyHorizonColor: { value: new THREE.Color(0xb8dcf5) },
        uSkyZenithColor: { value: new THREE.Color(0x1b4f8c) },
        uSunColor: { value: new THREE.Color(0xfff6dc) },
        uSunDir: { value: new THREE.Vector3(0.55, 0.58, -0.6).normalize() },
        uSunIntensity: { value: 1.6 },
        // Up to 2 coral atoll / island centers (x, z, outerFoamRadius, innerRadius) for animated surf foam
        uAtoll0: { value: new THREE.Vector4(0, 0, -1, 0) },
        uAtoll1: { value: new THREE.Vector4(0, 0, -1, 0) },
        // Shared height-based aerial perspective uniforms
        uAtmoFogColor: fogU.uAtmoFogColor,
        uAtmoSunColor: fogU.uAtmoSunColor,
        uAtmoSunDir: fogU.uAtmoSunDir,
        uAtmoDensity: fogU.uAtmoDensity,
        uAtmoHeightFalloff: fogU.uAtmoHeightFalloff,
        uAtmoSunScatter: fogU.uAtmoSunScatter,
        uAtmoSunPower: fogU.uAtmoSunPower,
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uFollowPos;
        uniform float uWaveAmp;

        varying vec3 vWorldPos;
        varying vec3 vWaveNormal;
        varying float vCrestFactor;

        // Evaluates one directional Gerstner wave (displaces xyz & accumulates tangent/binormal)
        void addGerstnerWave(
          vec2 dir, float steepness, float wavelength, float speedMul,
          vec2 baseXZ, float fade,
          inout vec3 disp, inout vec3 tangent, inout vec3 binormal, inout float crest
        ) {
          float k = 6.2831853 / wavelength;
          float c = sqrt(9.81 / k) * speedMul;
          vec2 d = normalize(dir);
          float f = k * (dot(d, baseXZ) - c * uTime);
          float a = (steepness / k) * fade * uWaveAmp;

          float cosF = cos(f);
          float sinF = sin(f);

          disp.x += d.x * (a * cosF);
          disp.y += a * sinF;
          disp.z += d.y * (a * cosF);

          float wa = k * a;
          tangent += vec3(
            -d.x * d.x * (wa * sinF),
            d.x * (wa * cosF),
            -d.x * d.y * (wa * sinF)
          );
          binormal += vec3(
            -d.x * d.y * (wa * sinF),
            d.y * (wa * cosF),
            -d.y * d.y * (wa * sinF)
          );
          crest += max(0.0, sinF) * fade;
        }

        void main() {
          // Nonlinear radial expansion: ultra-fine ~18m grid near aircraft, seamless 105 km horizon!
          vec2 p = position.xz; // [-1..1]
          float r = length(p);
          float scale = 2100.0 + pow(r, 3.3) * 102000.0;
          vec2 worldXZ = uFollowPos.xz + p * scale;

          // Fade 3D vertical displacement smoothly past 4.5 km so distant horizon stays crisp & artifact-free
          float distFromCenter = length(worldXZ - uFollowPos.xz);
          float waveFade = 1.0 - smoothstep(1400.0, 5200.0, distFromCenter);

          vec3 disp = vec3(0.0);
          vec3 tangent = vec3(1.0, 0.0, 0.0);
          vec3 binormal = vec3(0.0, 0.0, 1.0);
          float crest = 0.0;

          if (waveFade > 0.001) {
            addGerstnerWave(vec2(0.84, 0.54),  0.19, 105.0, 1.0,  worldXZ, waveFade, disp, tangent, binormal, crest);
            addGerstnerWave(vec2(-0.42, 0.91), 0.16,  64.0, 1.15, worldXZ, waveFade, disp, tangent, binormal, crest);
            addGerstnerWave(vec2(0.31, -0.95), 0.14,  38.0, 1.28, worldXZ, waveFade, disp, tangent, binormal, crest);
            addGerstnerWave(vec2(-0.88, -0.47),0.11,  24.0, 1.4,  worldXZ, waveFade, disp, tangent, binormal, crest);
          }

          vec3 finalPos = vec3(worldXZ.x + disp.x, uFollowPos.y + disp.y, worldXZ.y + disp.z);
          vWorldPos = finalPos;
          vWaveNormal = normalize(cross(binormal, tangent));
          vCrestFactor = crest * 0.25;

          gl_Position = projectionMatrix * viewMatrix * vec4(finalPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uStorminess;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyHorizonColor;
        uniform vec3 uSkyZenithColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uSunIntensity;
        uniform vec4 uAtoll0;
        uniform vec4 uAtoll1;

        uniform vec3 uAtmoFogColor;
        uniform vec3 uAtmoSunColor;
        uniform vec3 uAtmoSunDir;
        uniform float uAtmoDensity;
        uniform float uAtmoHeightFalloff;
        uniform float uAtmoSunScatter;
        uniform float uAtmoSunPower;

        varying vec3 vWorldPos;
        varying vec3 vWaveNormal;
        varying float vCrestFactor;

        // Lightweight analytic multi-directional micro-ripple normal perturbation (zero texture tiling!)
        vec2 rippleGrad(vec2 p, float t) {
          vec2 g = vec2(0.0);
          float a1 = dot(p, vec2(0.19, 0.11)) + t * 1.45;
          g += vec2(0.19, 0.11) * cos(a1) * 0.16;
          float a2 = dot(p, vec2(-0.14, 0.23)) - t * 1.72;
          g += vec2(-0.14, 0.23) * cos(a2) * 0.14;
          float a3 = dot(p, vec2(0.37, -0.29)) + t * 2.35;
          g += vec2(0.37, -0.29) * cos(a3) * 0.09;
          float a4 = dot(p, vec2(-0.53, -0.41)) - t * 2.85;
          g += vec2(-0.53, -0.41) * cos(a4) * 0.06;
          // Medium ocean chop swell visible from cruise altitude (2000-8000 ft)
          float m1 = dot(p, vec2(0.032, 0.021)) + t * 0.55;
          g += vec2(0.032, 0.021) * cos(m1) * 0.45;
          float m2 = dot(p, vec2(-0.025, 0.041)) - t * 0.62;
          g += vec2(-0.025, 0.041) * cos(m2) * 0.38;
          return g;
        }

        float surfFoamAt(vec4 atoll, vec2 wxz, float t) {
          if (atoll.z < 0.0) return 0.0;
          float d = length(wxz - atoll.xy);
          float inner = atoll.w;
          float outer = atoll.z;
          if (d > outer || d < inner * 0.5) return 0.0;
          float band = 1.0 - smoothstep(inner, outer, d);
          float ring = sin(d * 0.22 - t * 2.2) * 0.5 + 0.5;
          float chop = sin(wxz.x * 0.14 + t) * cos(wxz.y * 0.14 - t * 0.8) * 0.5 + 0.5;
          return smoothstep(0.45, 0.92, band * 0.85 + ring * band * 0.45) * (0.55 + 0.45 * chop);
        }

        void main() {
          vec3 rayVec = vWorldPos - cameraPosition;
          float dist = length(rayVec);
          vec3 V = normalize(-rayVec);
          vec3 L = normalize(uSunDir);

          // Attenuate high-frequency ripple normals at far distance to prevent specular aliasing shimmer
          float detailAtten = 1.0 - smoothstep(400.0, 9500.0, dist);
          vec2 rg = rippleGrad(vWorldPos.xz, uTime) * (0.35 + 0.65 * detailAtten) * (1.0 + uStorminess * 0.75);
          vec3 N = normalize(vWaveNormal + vec3(-rg.x, 0.0, -rg.y));

          // Physical Schlick Fresnel reflection
          float NoV = max(dot(N, V), 0.001);
          float fresnel = 0.025 + 0.975 * pow(1.0 - NoV, 5.0);

          // Reflected sky gradient (horizon -> zenith)
          vec3 R = reflect(-V, N);
          float reflH = clamp(R.y, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyHorizonColor, uSkyZenithColor, pow(reflH, 0.52));

          // Water body color + subtle turquoise subsurface scatter on sunlit wave crests
          float sss = pow(max(dot(V, -L + N * 0.4), 0.0), 3.0) * max(0.0, vCrestFactor) * (1.0 - uStorminess * 0.5);
          vec3 waterBody = mix(uDeepColor, uShallowColor, clamp(vCrestFactor * 0.65 + sss * 0.8, 0.0, 1.0));
          waterBody += vec3(0.04, 0.24, 0.26) * sss * uSunIntensity;

          vec3 col = mix(waterBody, skyRefl, clamp(fresnel * 0.92, 0.06, 0.94));

          // Dual-lobe solar specular glint path (crisp sparkling core + broad golden sheen)
          vec3 H = normalize(L + V);
          float NoH = max(dot(N, H), 0.0);
          float NoL = max(dot(N, L), 0.0);
          float specTight = pow(NoH, mix(260.0, 95.0, uStorminess)) * 2.35;
          float specBroad = pow(NoH, 28.0) * 0.28;
          col += uSunColor * (specTight + specBroad) * NoL * uSunIntensity * (0.45 + 0.55 * fresnel);

          // Storm-reactive whitecap foam on steep wave crests + coral island surf rings
          float chopNoise = sin(vWorldPos.x * 0.17 + uTime * 1.1) * cos(vWorldPos.z * 0.19 - uTime * 0.9) * 0.5 + 0.5;
          float whitecap = smoothstep(0.66 - uStorminess * 0.28, 0.92 - uStorminess * 0.18, vCrestFactor + chopNoise * 0.32)
                         * (0.18 + uStorminess * 0.72) * detailAtten;
          float surfFoam = max(
            surfFoamAt(uAtoll0, vWorldPos.xz, uTime),
            surfFoamAt(uAtoll1, vWorldPos.xz, uTime)
          );
          float totalFoam = clamp(whitecap + surfFoam * 0.78, 0.0, 0.9);
          vec3 foamCol = mix(uSkyHorizonColor * 0.85, vec3(0.95, 0.98, 1.0), 0.65) * (0.35 + 0.65 * clamp(uSunIntensity, 0.2, 1.2));
          col = mix(col, foamCol, totalFoam);

          // Shared Height-Based Aerial Perspective + Mie Solar In-Scattering
          vec3 rayDir = rayVec / max(dist, 0.0001);
          float camH = max(0.0, cameraPosition.y);
          float avgH = 0.5 * (camH + max(0.0, vWorldPos.y));
          float heightFactor = mix(0.28, 1.25, exp(-avgH * uAtmoHeightFalloff));
          float fogAmt = clamp(1.0 - exp(-dist * uAtmoDensity * heightFactor), 0.0, 0.985);

          float sunAlign = max(dot(rayDir, normalize(uAtmoSunDir)), 0.0);
          float mie = pow(sunAlign, uAtmoSunPower) * uAtmoSunScatter;
          vec3 scatterColor = mix(uAtmoFogColor, uAtmoSunColor * 1.12, clamp(mie, 0.0, 0.88));
          col = mix(col, scatterColor, fogAmt);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false; // Always spans entire visible world around aircraft
  }

  public configure(mission: MissionConfig, sunDir: THREE.Vector3, sunColorHex: number): void {
    const u = this.material.uniforms;
    u.uSunDir.value.copy(sunDir).normalize();
    u.uSunColor.value.setHex(sunColorHex);

    if (mission.timeOfDay === 'NIGHT') {
      u.uDeepColor.value.setHex(0x020914);
      u.uShallowColor.value.setHex(0x051629);
      u.uSkyHorizonColor.value.setHex(0x11223d);
      u.uSkyZenithColor.value.setHex(0x030712);
      u.uSunIntensity.value = 0.48;
    } else if (mission.timeOfDay === 'DUSK') {
      u.uDeepColor.value.setHex(0x0b1c30);
      u.uShallowColor.value.setHex(0x17364e);
      u.uSkyHorizonColor.value.setHex(0xe88352);
      u.uSkyZenithColor.value.setHex(0x192344);
      u.uSunIntensity.value = 1.65;
    } else {
      u.uDeepColor.value.setHex(0x062d4f);
      u.uShallowColor.value.setHex(0x0f5c7f);
      u.uSkyHorizonColor.value.setHex(0xb8dcf5);
      u.uSkyZenithColor.value.setHex(0x174d8c);
      u.uSunIntensity.value = 1.45;
    }

    // Register coral atoll shoreline foam zones if mission has SEA_ISLAND runways
    const setAtoll = (slot: THREE.Vector4, rwy: MissionConfig['departure']) => {
      if (rwy.style === 'SEA_ISLAND') {
        const hRad = THREE.MathUtils.degToRad(rwy.headingDeg);
        const cx = rwy.x + Math.sin(hRad) * rwy.lengthM * 0.5;
        const cz = rwy.z - Math.cos(hRad) * rwy.lengthM * 0.5;
        slot.set(cx, cz, rwy.lengthM * 0.72, rwy.lengthM * 0.34);
      } else {
        slot.set(0, 0, -1, 0);
      }
    };
    setAtoll(u.uAtoll0.value, mission.departure);
    setAtoll(u.uAtoll1.value, mission.arrival);
  }

  public update(camX: number, camZ: number, weather: WeatherPreset, dt: number): void {
    const u = this.material.uniforms;
    u.uTime.value += dt;
    // Follow aircraft continuously (wave math uses worldPos so zero vertex popping!)
    u.uFollowPos.value.set(camX, -3.2, camZ);

    const targetStorm =
      weather === 'STORM' || weather === 'HAIL' ? 1.0 : weather === 'RAIN' ? 0.45 : 0.05;
    const targetAmp =
      weather === 'STORM' || weather === 'HAIL' ? 1.85 : weather === 'RAIN' ? 1.25 : 0.72;
    u.uStorminess.value += (targetStorm - u.uStorminess.value) * Math.min(1, dt * 1.5);
    u.uWaveAmp.value += (targetAmp - u.uWaveAmp.value) * Math.min(1, dt * 1.5);
  }
}
