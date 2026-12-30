import * as THREE from 'three';

export interface FoliageWindUniforms {
  uTime: THREE.IUniform<number>;
  uWindDir: THREE.IUniform<THREE.Vector2>;
  uWindStrength: THREE.IUniform<number>;
}

const sharedWindUniforms: FoliageWindUniforms = {
  uTime: { value: 0 },
  uWindDir: { value: new THREE.Vector2(0.84, 0.54).normalize() },
  uWindStrength: { value: 0.22 },
};

/** Updates the global wind field shared by all trees, shrubs, awnings, and flags. */
export function updateGlobalWindUniforms(time: number, strength = 0.22): void {
  sharedWindUniforms.uTime.value = time;
  const gust = 0.72 + 0.28 * Math.sin(time * 0.43) + 0.14 * Math.sin(time * 1.17);
  sharedWindUniforms.uWindStrength.value = strength * gust;
}

export function getGlobalWindUniforms(): FoliageWindUniforms {
  return sharedWindUniforms;
}

export function createFoliageWindMaterial(options: {
  color: number;
  roughness?: number;
  metalness?: number;
  swayScale?: number;
  heightMask?: number;
  doubleSided?: boolean;
  flatShading?: boolean;
}): THREE.MeshStandardMaterial {
  const swayScale = options.swayScale ?? 1.0;
  const heightMask = options.heightMask ?? 0.5;

  const material = new THREE.MeshStandardMaterial({
    color: options.color,
    roughness: options.roughness ?? 0.88,
    metalness: options.metalness ?? 0.02,
    flatShading: options.flatShading ?? true,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  material.name = 'FoliageWindMat';
  material.customProgramCacheKey = () => `metropolis-wind-v1-${swayScale.toFixed(2)}-${heightMask.toFixed(2)}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = sharedWindUniforms.uTime;
    shader.uniforms.uWindDir = sharedWindUniforms.uWindDir;
    shader.uniforms.uWindStrength = sharedWindUniforms.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWindTime;
uniform vec2 uWindDir;
uniform float uWindStrength;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 windBase = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
#ifdef USE_INSTANCING
  windBase = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
#endif
float windPhase = uWindTime * 1.9 + windBase.x * 0.24 + windBase.z * 0.31 + position.x * 0.7;
float windWave = sin(windPhase) * 0.65 + sin(windPhase * 2.3 + position.z * 0.9) * 0.35;
float flex = clamp((position.y + ${heightMask.toFixed(3)}) * 0.65, 0.0, 1.0);
float disp = windWave * uWindStrength * ${swayScale.toFixed(3)} * flex;
transformed.x += uWindDir.x * disp;
transformed.z += uWindDir.y * disp;
transformed.y += abs(windWave) * 0.04 * flex * uWindStrength;`,
      );
  };

  return material;
}
