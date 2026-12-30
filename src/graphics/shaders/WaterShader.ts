import * as THREE from 'three';

export interface WaterUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uSkyHorizon: THREE.IUniform<THREE.Color>;
  uSkyZenith: THREE.IUniform<THREE.Color>;
  uNightFactor: THREE.IUniform<number>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogDensity: THREE.IUniform<number>;
}

const WATER_VERTEX_SHADER = /* glsl */ `
attribute float aDepth;

uniform float uTime;

varying vec3 vWorldPos;
varying float vDepth;
varying float vWaveCrest;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  float shallowFactor = clamp(aDepth / 1.4, 0.15, 1.0);

  // Multi-directional wave displacement scaled by local channel depth.
  float w1 = sin(worldPos.x * 0.42 + worldPos.z * 0.28 + uTime * 1.65) * 0.065;
  float w2 = sin(worldPos.x * -0.31 + worldPos.z * 0.56 + uTime * 2.15) * 0.042;
  float w3 = cos(worldPos.x * 0.85 - worldPos.z * 0.62 + uTime * 2.85) * 0.018;
  float disp = (w1 + w2 + w3) * shallowFactor;

  worldPos.y += disp;
  vWorldPos = worldPos.xyz;
  vDepth = aDepth;
  vWaveCrest = smoothstep(0.03, 0.11, disp);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform float uNightFactor;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vWorldPos;
varying float vDepth;
varying float vWaveCrest;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

vec3 computeWaveNormal(vec2 p, float t) {
  vec2 flow = vec2(0.0, t * 0.48);
  vec2 p1 = p * 0.45 + flow;
  vec2 p2 = p * 0.92 - vec2(t * 0.25, -t * 0.35);

  float dx =
    cos(p.x * 0.42 + p.y * 0.28 + t * 1.65) * 0.095 +
    cos(p.x * -0.31 + p.y * 0.56 + t * 2.15) * -0.055 +
    (noise(p1 + vec2(0.12, 0.0)) - noise(p1 - vec2(0.12, 0.0))) * 0.42 +
    (noise(p2 + vec2(0.08, 0.0)) - noise(p2 - vec2(0.08, 0.0))) * 0.25;

  float dz =
    cos(p.x * 0.42 + p.y * 0.28 + t * 1.65) * 0.068 +
    cos(p.x * -0.31 + p.y * 0.56 + t * 2.15) * 0.085 +
    (noise(p1 + vec2(0.0, 0.12)) - noise(p1 - vec2(0.0, 0.12))) * 0.42 +
    (noise(p2 + vec2(0.0, 0.08)) - noise(p2 - vec2(0.0, 0.08))) * 0.25;

  return normalize(vec3(-dx, 1.0, -dz));
}

void main() {
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 normal = computeWaveNormal(vWorldPos.xz, uTime);
  vec3 sunDir = normalize(uSunDir);

  // Schlick Fresnel term.
  float ndotv = max(dot(normal, viewDir), 0.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

  // Depth-based Beer-Lambert water absorption + shallow refraction tint.
  float depth = max(vDepth, 0.0);
  float absorption = 1.0 - exp(-depth * 0.92);
  vec3 bedRefract = vec3(0.46, 0.48, 0.38) * (0.28 + 0.72 * (1.0 - uNightFactor));
  vec3 shallowCol = mix(vec3(0.12, 0.44, 0.46), vec3(0.03, 0.10, 0.15), uNightFactor);
  vec3 deepCol = mix(vec3(0.04, 0.17, 0.27), vec3(0.015, 0.04, 0.08), uNightFactor);
  vec3 waterBody = mix(shallowCol, deepCol, absorption);
  waterBody = mix(bedRefract, waterBody, clamp(depth * 1.45, 0.2, 1.0));

  // Sky reflection driven by current atmospheric colors.
  vec3 reflDir = reflect(-viewDir, normal);
  float skyMix = smoothstep(0.0, 0.65, max(reflDir.y, 0.0));
  vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, skyMix);

  // Subtle city glow shimmer reflected on water at night.
  float cityShimmer = noise(vWorldPos.xz * 0.35 + vec2(0.0, uTime * 0.35)) * uNightFactor;
  skyRefl += vec3(0.95, 0.64, 0.30) * cityShimmer * 0.16 * fresnel;

  vec3 color = mix(waterBody, skyRefl, clamp(fresnel * 0.88, 0.08, 0.90));

  // Specular sun glint with slight HDR peak for selective bloom.
  vec3 halfVec = normalize(sunDir + viewDir);
  float specTight = pow(max(dot(normal, halfVec), 0.0), 192.0);
  float specBroad = pow(max(dot(normal, halfVec), 0.0), 28.0);
  float daySpecMask = smoothstep(-0.08, 0.12, sunDir.y);
  color += uSunColor * (specTight * 2.2 + specBroad * 0.18) * daySpecMask;

  // Animated shoreline foam + wave crest foam.
  float foamNoise = noise(vWorldPos.xz * 1.45 + vec2(uTime * 0.35, uTime * 0.6));
  float bankFoam = (1.0 - smoothstep(0.02, 0.58, depth)) * smoothstep(0.28, 0.72, foamNoise + sin(uTime * 2.4 + depth * 12.0) * 0.18);
  float crestFoam = vWaveCrest * smoothstep(0.45, 0.82, foamNoise) * 0.35;
  float foam = clamp(bankFoam * 0.85 + crestFoam, 0.0, 1.0);
  vec3 foamCol = mix(vec3(0.90, 0.94, 0.96), vec3(0.28, 0.34, 0.42), uNightFactor);
  color = mix(color, foamCol, foam * 0.78);

  // Subtle transparency right at the shoreline edge.
  float alpha = mix(0.62, 0.95, clamp(depth * 1.8 + fresnel * 0.5, 0.0, 1.0));

  // Exponential height/distance fog blend.
  float dist = length(cameraPosition - vWorldPos);
  float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(color, alpha);
}
`;

export function createWaterMaterial(): THREE.ShaderMaterial {
  const uniforms: WaterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.5, 0.65, 0.4).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
    uSkyHorizon: { value: new THREE.Color(0.58, 0.75, 0.94) },
    uSkyZenith: { value: new THREE.Color(0.14, 0.38, 0.74) },
    uNightFactor: { value: 0 },
    uFogColor: { value: new THREE.Color(0.66, 0.77, 0.90) },
    uFogDensity: { value: 0.0028 },
  };

  return new THREE.ShaderMaterial({
    name: 'WaterShader',
    uniforms,
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: true,
  });
}
