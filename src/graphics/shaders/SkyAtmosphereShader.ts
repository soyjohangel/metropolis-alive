import * as THREE from 'three';

export interface SkyAtmosphereUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uMoonDir: THREE.IUniform<THREE.Vector3>;
  uTime: THREE.IUniform<number>;
  uNightFactor: THREE.IUniform<number>;
  uTurbidity: THREE.IUniform<number>;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(worldPosition.xyz - cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uTime;
uniform float uNightFactor;
uniform float uTurbidity;

varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = rot * p * 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  vec3 sunDir = normalize(uSunDir);
  vec3 moonDir = normalize(uMoonDir);
  float elev = clamp(dir.y, -0.25, 1.0);
  float horizonMask = pow(1.0 - max(elev, 0.0), 4.2);

  // Rayleigh scattering approximation across 24h cycle.
  float sunHeight = sunDir.y;
  float dayAmount = smoothstep(-0.18, 0.25, sunHeight);
  float sunsetAmount = exp(-pow((sunHeight - 0.04) * 5.2, 2.0));

  vec3 dayZenith = vec3(0.11, 0.34, 0.72);
  vec3 dayHorizon = vec3(0.60, 0.76, 0.94);
  vec3 duskZenith = vec3(0.12, 0.16, 0.38);
  vec3 duskHorizon = vec3(0.95, 0.44, 0.22);
  vec3 nightZenith = vec3(0.015, 0.025, 0.065);
  vec3 nightHorizon = vec3(0.045, 0.068, 0.13);

  vec3 zenithCol = mix(nightZenith, dayZenith, dayAmount);
  zenithCol = mix(zenithCol, duskZenith, sunsetAmount * 0.65);

  vec3 horizonCol = mix(nightHorizon, dayHorizon, dayAmount);
  horizonCol = mix(horizonCol, duskHorizon, sunsetAmount * 0.85);

  vec3 sky = mix(zenithCol, horizonCol, pow(1.0 - max(elev, 0.0), 2.35));

  // Mie forward scattering around the sun.
  float sunCos = max(dot(dir, sunDir), 0.0);
  float miePhase = pow(sunCos, 9.0) * 0.45 + pow(sunCos, 128.0) * 2.2;
  vec3 sunTint = mix(vec3(1.0, 0.45, 0.18), vec3(1.0, 0.94, 0.84), smoothstep(0.0, 0.35, sunHeight));
  sky += sunTint * miePhase * (0.28 + 0.18 * uTurbidity) * smoothstep(-0.15, 0.05, sunHeight);

  // Crisp solar disc with HDR radiance for subtle bloom near horizon.
  float sunDisc = smoothstep(0.9990, 0.99965, sunCos);
  sky += sunTint * sunDisc * 4.5 * smoothstep(-0.08, 0.04, sunHeight);

  // Soft low-altitude atmospheric glow band at sunrise/sunset.
  float azDot = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
  sky += vec3(0.95, 0.42, 0.16) * horizonMask * pow(azDot, 3.0) * sunsetAmount * 0.55;

  // Moon disc and soft halo during twilight/night.
  float moonCos = max(dot(dir, moonDir), 0.0);
  float moonDisc = smoothstep(0.9988, 0.9994, moonCos);
  float moonHalo = pow(moonCos, 18.0) * 0.16;
  sky += vec3(0.75, 0.84, 1.0) * (moonDisc * 2.1 + moonHalo) * smoothstep(-0.1, 0.15, moonDir.y) * uNightFactor;

  // Stylized atmospheric cloud wisps drifting with wind.
  if (dir.y > 0.03) {
    vec2 cloudUv = dir.xz / (dir.y + 0.24) * 1.45;
    cloudUv += vec2(uTime * 0.012, uTime * 0.005);
    float c1 = fbm(cloudUv);
    float c2 = fbm(cloudUv * 2.1 - vec2(uTime * 0.008, 0.0));
    float cloudDensity = smoothstep(0.50, 0.78, c1 * 0.75 + c2 * 0.35);
    cloudDensity *= smoothstep(0.03, 0.22, dir.y);
    float lit = 0.55 + 0.45 * pow(sunCos, 2.0);
    vec3 cloudDay = mix(vec3(0.76, 0.81, 0.88), vec3(1.02, 0.98, 0.92), lit);
    vec3 cloudDusk = vec3(1.02, 0.62, 0.42);
    vec3 cloudNight = vec3(0.09, 0.12, 0.19);
    vec3 cloudColor = mix(cloudNight, cloudDay, dayAmount);
    cloudColor = mix(cloudColor, cloudDusk, sunsetAmount * 0.72);
    sky = mix(sky, cloudColor, cloudDensity * 0.68);
  }

  // Procedural starfield visible at night above the horizon.
  if (uNightFactor > 0.05 && dir.y > 0.05) {
    vec2 starGrid = floor(dir.xz / max(dir.y, 0.08) * 130.0);
    float starRand = hash21(starGrid);
    if (starRand > 0.9962) {
      float twinkle = 0.72 + 0.28 * sin(uTime * 2.5 + starRand * 190.0);
      float starElev = smoothstep(0.06, 0.35, dir.y);
      sky += vec3(0.88, 0.92, 1.0) * twinkle * starElev * uNightFactor * 1.35;
    }
  }

  // Ground hemisphere reflection blend below horizon.
  if (dir.y < 0.0) {
    vec3 groundFog = mix(vec3(0.03, 0.04, 0.06), vec3(0.28, 0.33, 0.35), dayAmount);
    sky = mix(horizonCol * 0.85, groundFog, smoothstep(0.0, -0.25, dir.y));
  }

  gl_FragColor = vec4(sky, 1.0);
}
`;

export function createSkyAtmosphereMaterial(): THREE.ShaderMaterial {
  const uniforms: SkyAtmosphereUniforms = {
    uSunDir: { value: new THREE.Vector3(0.5, 0.65, 0.4).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.5, -0.65, -0.4).normalize() },
    uTime: { value: 0 },
    uNightFactor: { value: 0 },
    uTurbidity: { value: 1.0 },
  };

  return new THREE.ShaderMaterial({
    name: 'SkyAtmosphereShader',
    uniforms,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}
