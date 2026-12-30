import * as THREE from 'three';

export interface CutawayUniformHandle {
  uCutHeight: THREE.IUniform<number>;
  uCutFade: THREE.IUniform<number>;
  uCutEnabled: THREE.IUniform<number>;
  uSectionColor: THREE.IUniform<THREE.Color>;
  uBuildingCenter: THREE.IUniform<THREE.Vector3>;
  uFrontWallFade: THREE.IUniform<number>;
}

export interface CutawayMaterialOptions {
  color: number;
  roughness?: number;
  metalness?: number;
  map?: THREE.Texture | null;
  bumpMap?: THREE.Texture | null;
  bumpScale?: number;
  isRoof?: boolean;
  isFrontWall?: boolean;
  doubleSided?: boolean;
  emissive?: number;
  emissiveIntensity?: number;
  sectionColor?: number;
}

const BAYER_HELPER = /* glsl */ `
float bayer4x4(vec2 fragCoord) {
  int x = int(mod(fragCoord.x, 4.0));
  int y = int(mod(fragCoord.y, 4.0));
  int index = x + y * 4;
  float threshold = 0.0;
  if (index == 0) threshold = 0.0 / 16.0;
  else if (index == 1) threshold = 8.0 / 16.0;
  else if (index == 2) threshold = 2.0 / 16.0;
  else if (index == 3) threshold = 10.0 / 16.0;
  else if (index == 4) threshold = 12.0 / 16.0;
  else if (index == 5) threshold = 4.0 / 16.0;
  else if (index == 6) threshold = 14.0 / 16.0;
  else if (index == 7) threshold = 6.0 / 16.0;
  else if (index == 8) threshold = 3.0 / 16.0;
  else if (index == 9) threshold = 11.0 / 16.0;
  else if (index == 10) threshold = 1.0 / 16.0;
  else if (index == 11) threshold = 9.0 / 16.0;
  else if (index == 12) threshold = 15.0 / 16.0;
  else if (index == 13) threshold = 7.0 / 16.0;
  else if (index == 14) threshold = 13.0 / 16.0;
  else threshold = 5.0 / 16.0;
  return threshold;
}
`;

/**
 * Patches a MeshStandardMaterial with world-space architectural cutaway slicing,
 * camera-facing wall dither dissolve, and clean section-edge highlighting.
 */
export function createCutawayMaterial(options: CutawayMaterialOptions): {
  material: THREE.MeshStandardMaterial;
  uniforms: CutawayUniformHandle;
} {
  const uniforms: CutawayUniformHandle = {
    uCutHeight: { value: 120.0 },
    uCutFade: { value: 0.0 },
    uCutEnabled: { value: 0.0 },
    uSectionColor: { value: new THREE.Color(options.sectionColor ?? 0x34d399) },
    uBuildingCenter: { value: new THREE.Vector3(0, 0, 0) },
    uFrontWallFade: { value: options.isFrontWall ? 1.0 : 0.0 },
  };

  const params: THREE.MeshStandardMaterialParameters = {
    color: options.color,
    roughness: options.roughness ?? 0.78,
    metalness: options.metalness ?? 0.05,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0.0,
  };
  if (options.map) {
    params.map = options.map;
  }
  if (options.bumpMap) {
    params.bumpMap = options.bumpMap;
    params.bumpScale = options.bumpScale ?? 0.04;
  }

  const material = new THREE.MeshStandardMaterial(params);
  material.name = options.isRoof ? 'CutawayRoofMat' : 'CutawayArchMat';
  const roofFlag = options.isRoof ? '1.0' : '0.0';

  material.customProgramCacheKey = () =>
    `metropolis-cutaway-v1-${roofFlag}-${options.isFrontWall ? 'fw' : 'st'}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCutHeight = uniforms.uCutHeight;
    shader.uniforms.uCutFade = uniforms.uCutFade;
    shader.uniforms.uCutEnabled = uniforms.uCutEnabled;
    shader.uniforms.uSectionColor = uniforms.uSectionColor;
    shader.uniforms.uBuildingCenter = uniforms.uBuildingCenter;
    shader.uniforms.uFrontWallFade = uniforms.uFrontWallFade;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vCutWorldPos;
varying vec3 vCutWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 cutWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  cutWp = instanceMatrix * cutWp;
#endif
cutWp = modelMatrix * cutWp;
vCutWorldPos = cutWp.xyz;
vCutWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uCutHeight;
uniform float uCutFade;
uniform float uCutEnabled;
uniform vec3 uSectionColor;
uniform vec3 uBuildingCenter;
uniform float uFrontWallFade;
varying vec3 vCutWorldPos;
varying vec3 vCutWorldNormal;
${BAYER_HELPER}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float cutSectionBand = 0.0;
if (uCutEnabled > 0.01) {
  float dither = bayer4x4(gl_FragCoord.xy);
  float distAbove = vCutWorldPos.y - uCutHeight;

  // Hard dissolve above slice height with soft transition band.
  if (distAbove > 0.08) {
    float upperFade = clamp((distAbove - 0.08) * 1.4, 0.0, 1.0);
    if (dither < max(uCutEnabled, upperFade)) {
      discard;
    }
  } else if (distAbove > -0.14) {
    cutSectionBand = 1.0 - smoothstep(-0.14, 0.08, distAbove);
  }

  // Smooth roof fade when interior view opens.
  if (${roofFlag} > 0.5 && uCutFade > 0.01) {
    if (dither < uCutFade) {
      discard;
    }
  }

  // Camera-facing outer wall dissolve so the camera always sees unobstructed rooms.
  if (uFrontWallFade > 0.5 && uCutFade > 0.05) {
    vec3 toCam = normalize(cameraPosition - uBuildingCenter);
    vec3 wallOut = normalize(vCutWorldPos - uBuildingCenter);
    vec2 camXZ = normalize(toCam.xz + vec2(0.0001));
    vec2 wallXZ = normalize(wallOut.xz + vec2(0.0001));
    float facing = dot(camXZ, wallXZ);
    float wallMask = smoothstep(0.18, 0.65, facing);
    float wallYKeep = smoothstep(uCutHeight - 2.6, uCutHeight - 1.9, vCutWorldPos.y);
    float dissolveAmount = uCutFade * wallMask * wallYKeep * 0.94;
    if (dissolveAmount > 0.05 && dither < dissolveAmount) {
      discard;
    }
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (cutSectionBand > 0.01) {
  totalEmissiveRadiance += uSectionColor * cutSectionBand * 0.85 * uCutEnabled;
}`,
      );
  };

  material.userData.cutawayUniforms = uniforms;
  return { material, uniforms };
}
