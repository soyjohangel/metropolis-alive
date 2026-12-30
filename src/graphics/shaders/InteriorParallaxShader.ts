import * as THREE from 'three';

export interface InteriorParallaxUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uRoomsXY: THREE.IUniform<THREE.Vector2>;
  uNightFactor: THREE.IUniform<number>;
  uOccupancy: THREE.IUniform<number>;
  uSeed: THREE.IUniform<number>;
  uLightTint: THREE.IUniform<THREE.Color>;
  uGlassTint: THREE.IUniform<THREE.Color>;
  uOpacity: THREE.IUniform<number>;
}

const PARALLAX_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vObjCamPos;

void main() {
  vUv = uv;
  vObjPos = position;
  vObjNormal = normalize(normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vObjCamPos = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PARALLAX_FRAGMENT_SHADER = /* glsl */ `
uniform vec2 uRoomsXY;
uniform float uNightFactor;
uniform float uOccupancy;
uniform float uSeed;
uniform vec3 uLightTint;
uniform vec3 uGlassTint;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjPos;
varying vec3 vObjNormal;
varying vec3 vObjCamPos;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345) + uSeed * 0.137);
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main() {
  vec2 rooms = max(uRoomsXY, vec2(1.0));
  vec2 scaledUv = vUv * rooms;
  vec2 roomIdx = floor(scaledUv);
  vec2 cellUv = fract(scaledUv);

  // Build tangent basis in world space for the quad.
  vec3 worldN = normalize(vWorldNormal);
  vec3 upRef = abs(worldN.y) > 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 worldT = normalize(cross(upRef, worldN));
  vec3 worldB = normalize(cross(worldN, worldT));
  vec3 viewWorld = normalize(vWorldPos - cameraPosition);

  vec3 viewDir = vec3(dot(viewWorld, worldT), dot(viewWorld, worldB), dot(viewWorld, -worldN));
  viewDir.z = max(viewDir.z, 0.08);

  // Window frame mullions.
  float edgeX = min(cellUv.x, 1.0 - cellUv.x);
  float edgeY = min(cellUv.y, 1.0 - cellUv.y);
  float frameMask = step(edgeX, 0.075) + step(edgeY, 0.09) + step(abs(cellUv.x - 0.5), 0.025);
  if (frameMask > 0.5) {
    vec3 frameCol = mix(vec3(0.18, 0.21, 0.25), vec3(0.06, 0.08, 0.11), uNightFactor);
    gl_FragColor = vec4(frameCol, uOpacity);
    return;
  }

  // Interior mapping ray-box intersection against unit room [0,1]x[0,1]x[0,depth].
  vec2 pos = (cellUv - 0.5) * 2.0; // [-1, 1]
  float roomDepth = 1.45;
  vec3 p = vec3(pos, 0.0);
  vec3 d = normalize(vec3(viewDir.x, viewDir.y, max(viewDir.z, 0.18)));

  float tx = ((d.x > 0.0 ? 1.0 : -1.0) - p.x) / (abs(d.x) > 0.001 ? d.x : 0.001);
  float ty = ((d.y > 0.0 ? 1.0 : -1.0) - p.y) / (abs(d.y) > 0.001 ? d.y : 0.001);
  float tz = roomDepth / max(d.z, 0.001);
  float tHit = min(min(tx, ty), tz);
  vec3 hit = p + d * tHit;

  float roomRand = hash21(roomIdx);
  float litRand = hash21(roomIdx + vec2(7.1, 13.7));
  float litProb = mix(0.28, clamp(uOccupancy * 0.92 + 0.15, 0.18, 0.95), uNightFactor);
  float isLit = step(1.0 - litProb, litRand);

  // Subtle room color palette variation.
  vec3 wallCol = mix(vec3(0.76, 0.72, 0.65), vec3(0.62, 0.70, 0.76), step(0.55, roomRand));
  vec3 floorCol = vec3(0.32, 0.24, 0.18);
  vec3 ceilCol = vec3(0.86, 0.85, 0.82);

  vec3 roomCol = wallCol;
  float ao = 1.0;
  if (tHit == ty) {
    roomCol = d.y > 0.0 ? ceilCol : floorCol;
    ao = 0.82;
  } else if (tHit == tz) {
    // Back wall furniture silhouette (desk / cabinet / shelf).
    float sofaMask = step(hit.y, -0.25) * step(abs(hit.x + (roomRand - 0.5) * 0.4), 0.55);
    float shelfMask = step(0.15, hit.y) * step(hit.y, 0.55) * step(0.25, abs(hit.x));
    roomCol = mix(wallCol, vec3(0.26, 0.22, 0.19), sofaMask * 0.7 + shelfMask * 0.45);
    // Warm wall lamp glow on back wall.
    float lamp = exp(-length(hit.xy - vec2(0.0, 0.55)) * 2.2) * isLit;
    roomCol += uLightTint * lamp * 0.85;
    ao = 0.62 + 0.38 * (1.0 - smoothstep(0.4, 1.0, abs(hit.x)));
  } else {
    // Side walls + soft corner AO.
    ao = 0.72;
  }

  // Curtain / blind hint near top of window.
  float blindMask = smoothstep(0.72, 0.76, cellUv.y) * step(0.58, roomRand);
  roomCol = mix(roomCol, vec3(0.84, 0.82, 0.78), blindMask * 0.55);

  float lightLevel = mix(0.26, 1.15, isLit * (0.35 + 0.85 * uNightFactor));
  vec3 interiorColor = roomCol * ao * lightLevel * mix(vec3(1.0), uLightTint, isLit * uNightFactor * 0.68);

  // Exterior glass Fresnel reflection.
  float ndotv = max(dot(worldN, -viewWorld), 0.0);
  float fresnel = 0.12 + 0.72 * pow(1.0 - ndotv, 3.4);
  vec3 reflTint = mix(uGlassTint, vec3(0.09, 0.14, 0.24), uNightFactor);
  vec3 finalCol = mix(interiorColor, reflTint, clamp(fresnel * 0.62, 0.12, 0.68));

  // Push lit night windows gently past bloom threshold (1.08+) for subtle glow.
  if (isLit > 0.5 && uNightFactor > 0.35) {
    finalCol += uLightTint * (uNightFactor - 0.3) * 0.58;
  }

  gl_FragColor = vec4(finalCol, uOpacity);
}
`;

export function createInteriorParallaxMaterial(options?: {
  roomsX?: number;
  roomsY?: number;
  seed?: number;
  lightTint?: number;
  glassTint?: number;
  opacity?: number;
}): THREE.ShaderMaterial {
  const uniforms: InteriorParallaxUniforms = {
    uRoomsXY: { value: new THREE.Vector2(options?.roomsX ?? 3, options?.roomsY ?? 2) },
    uNightFactor: { value: 0 },
    uOccupancy: { value: 0.7 },
    uSeed: { value: options?.seed ?? 1.0 },
    uLightTint: { value: new THREE.Color(options?.lightTint ?? 0xffd28a) },
    uGlassTint: { value: new THREE.Color(options?.glassTint ?? 0x8db8dc) },
    uOpacity: { value: options?.opacity ?? 1.0 },
  };

  return new THREE.ShaderMaterial({
    name: 'InteriorParallaxShader',
    uniforms,
    vertexShader: PARALLAX_VERTEX_SHADER,
    fragmentShader: PARALLAX_FRAGMENT_SHADER,
    transparent: (options?.opacity ?? 1.0) < 0.99,
    depthWrite: true,
  });
}
