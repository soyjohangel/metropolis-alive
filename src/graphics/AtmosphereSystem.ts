import * as THREE from 'three';
import { Clock } from '../core/Clock';
import { createSkyAtmosphereMaterial } from './shaders/SkyAtmosphereShader';

/**
 * Coordinates the 24h solar/lunar sky cycle, Rayleigh/Mie SkyAtmosphereShader,
 * directional PCF shadows, hemisphere bounce lighting, height-tinted fog,
 * and throttled PMREM environment reflections.
 */
export class AtmosphereSystem {
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMaterial: THREE.ShaderMaterial;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly moonLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;

  public readonly sunColor = new THREE.Color(0xfff4df);
  public readonly skyHorizon = new THREE.Color(0x9bc4f0);
  public readonly skyZenith = new THREE.Color(0x1f5ec2);

  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envScene: THREE.Scene;
  private readonly envSkyMesh: THREE.Mesh;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private lastPmremHour = -999;

  private readonly sunDir = new THREE.Vector3(0.5, 0.7, 0.4).normalize();
  private readonly moonDir = new THREE.Vector3(-0.5, -0.7, -0.4).normalize();

  public constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, shadowMapSize: 1024 | 2048 = 2048) {
    this.skyMaterial = createSkyAtmosphereMaterial();
    const skyGeo = new THREE.SphereGeometry(520, 32, 20);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMaterial);
    this.skyMesh.name = 'SkyAtmosphereDome';
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    scene.add(this.skyMesh);

    this.fog = new THREE.FogExp2(0xa4c0dc, 0.0028);
    scene.fog = this.fog;

    this.sunLight = new THREE.DirectionalLight(0xfff4de, 2.75);
    this.sunLight.name = 'SunLight';
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    const frustum = 115;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.04;
    this.sunLight.shadow.radius = 2.5;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x88a8dc, 0.35);
    this.moonLight.name = 'MoonLight';
    this.moonLight.castShadow = false;
    scene.add(this.moonLight);

    this.hemiLight = new THREE.HemisphereLight(0x9bc4f0, 0x3b4836, 0.92);
    this.hemiLight.name = 'SkyGroundHemi';
    scene.add(this.hemiLight);

    // Lightweight scene clone for PMREM environment generation.
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();
    this.envScene = new THREE.Scene();
    const envGeo = new THREE.SphereGeometry(50, 24, 16);
    this.envSkyMesh = new THREE.Mesh(envGeo, this.skyMaterial);
    this.envScene.add(this.envSkyMesh);
  }

  public setShadowQuality(shadowMapSize: 1024 | 2048, enabled: boolean): void {
    this.sunLight.castShadow = enabled;
    if (this.sunLight.shadow.mapSize.width !== shadowMapSize) {
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.sunLight.shadow.needsUpdate = true;
    }
  }

  public update(clock: Clock, scene: THREE.Scene, cameraTarget: THREE.Vector3, realTimeSeconds: number): void {
    const dir = clock.getSunDirection();
    const night = clock.getNightFactor();
    this.sunDir.set(dir.x, dir.y, dir.z).normalize();
    this.moonDir.copy(this.sunDir).multiplyScalar(-1);

    const dayAmount = smoothstep(-0.18, 0.28, this.sunDir.y);
    const sunsetAmount = Math.exp(-Math.pow((this.sunDir.y - 0.05) * 5.0, 2));

    // Sun color & intensity smoothly sweep dawn -> noon -> sunset -> night.
    const daySun = new THREE.Color(0xfff6e5);
    const duskSun = new THREE.Color(0xff924f);
    this.sunColor.copy(daySun).lerp(duskSun, sunsetAmount * 0.85);
    this.sunLight.color.copy(this.sunColor);
    this.sunLight.intensity = Math.max(0.0, dayAmount * 2.85 + sunsetAmount * 0.55);

    // Anchor shadow frustum near camera focus for crisp shadows on interiors and streets.
    this.sunLight.target.position.set(cameraTarget.x, 0, cameraTarget.z);
    this.sunLight.position
      .copy(this.sunDir)
      .multiplyScalar(145)
      .add(this.sunLight.target.position);
    this.sunLight.target.updateMatrixWorld();

    // Moon fills night scenes softly in cool blue.
    this.moonLight.position.copy(this.moonDir).multiplyScalar(120);
    this.moonLight.intensity = 0.08 + night * 0.62;

    // Sky horizon/zenith palette used by fog, water reflections, and hemisphere light.
    this.skyHorizon
      .setHex(0x0c1322)
      .lerp(new THREE.Color(0x9ec5ea), dayAmount)
      .lerp(new THREE.Color(0xef8854), sunsetAmount * 0.72);
    this.skyZenith
      .setHex(0x050916)
      .lerp(new THREE.Color(0x215ec0), dayAmount)
      .lerp(new THREE.Color(0x2b3668), sunsetAmount * 0.55);

    this.hemiLight.color.copy(this.skyHorizon);
    this.hemiLight.groundColor.setHex(0x161b22).lerp(new THREE.Color(0x4c5840), dayAmount);
    this.hemiLight.intensity = 0.24 + dayAmount * 0.74;

    this.fog.color.copy(this.skyHorizon);
    this.fog.density = 0.0024 + night * 0.0014 + sunsetAmount * 0.0008;

    // Sync sky dome shader uniforms and keep dome centered on camera focus.
    const u = this.skyMaterial.uniforms;
    if (u.uSunDir) (u.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    if (u.uMoonDir) (u.uMoonDir.value as THREE.Vector3).copy(this.moonDir);
    if (u.uTime) u.uTime.value = realTimeSeconds;
    if (u.uNightFactor) u.uNightFactor.value = night;
    if (u.uTurbidity) u.uTurbidity.value = 0.9 + sunsetAmount * 0.85;

    this.skyMesh.position.set(cameraTarget.x, 0, cameraTarget.z);

    // Refresh PMREM environment cubemap periodically (every ~0.35 sim hour).
    const hour = clock.getHourFloat();
    if (Math.abs(hour - this.lastPmremHour) > 0.35) {
      this.lastPmremHour = hour;
      const nextTarget = this.pmremGenerator.fromScene(this.envScene, 0.04);
      this.envRenderTarget?.dispose();
      this.envRenderTarget = nextTarget;
      scene.environment = nextTarget.texture;
      scene.environmentIntensity = 0.42 + dayAmount * 0.38;
    }
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sunDir;
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.envSkyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.envRenderTarget?.dispose();
    this.pmremGenerator.dispose();
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1)));
  return t * t * (3 - 2 * t);
}
