import * as THREE from 'three';

export interface StreetLampEntry {
  x: number;
  y: number;
  z: number;
  bulbMesh: THREE.Mesh;
}

/**
 * Manages city streetlights, HDR emissive glow bulbs, dynamic warm interior
 * light pool for the currently opened cutaway building, and night dimming.
 */
export class CityLightingManager {
  public readonly group = new THREE.Group();
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly bulbMat: THREE.MeshStandardMaterial;
  private readonly lamps: StreetLampEntry[] = [];
  private readonly localLightPool: THREE.PointLight[] = [];
  private readonly cutawayInteriorLight: THREE.PointLight;
  private readonly poleGeo: THREE.CylinderGeometry;
  private readonly armGeo: THREE.BoxGeometry;
  private readonly bulbGeo: THREE.BoxGeometry;

  public constructor(scene: THREE.Scene) {
    this.group.name = 'CityLighting';
    this.poleMat = new THREE.MeshStandardMaterial({
      color: 0x2c343e,
      roughness: 0.45,
      metalness: 0.72,
    });
    this.bulbMat = new THREE.MeshStandardMaterial({
      color: 0xffe4b8,
      emissive: 0xffc76e,
      emissiveIntensity: 0.1,
      roughness: 0.2,
    });

    this.poleGeo = new THREE.CylinderGeometry(0.06, 0.09, 4.4, 6);
    this.armGeo = new THREE.BoxGeometry(0.95, 0.08, 0.12);
    this.bulbGeo = new THREE.BoxGeometry(0.32, 0.1, 0.18);

    // Budgeted pool of real dynamic PointLights near camera focus at night.
    for (let i = 0; i < 6; i += 1) {
      const light = new THREE.PointLight(0xffcb78, 0, 22, 1.8);
      light.castShadow = false;
      this.localLightPool.push(light);
      this.group.add(light);
    }

    // Dedicated warm interior key light moved into the inspected cutaway building.
    this.cutawayInteriorLight = new THREE.PointLight(0xffe1ae, 0, 18, 1.4);
    this.cutawayInteriorLight.castShadow = false;
    this.group.add(this.cutawayInteriorLight);

    scene.add(this.group);
  }

  public addStreetLamp(x: number, y: number, z: number, facingYaw: number): void {
    const lampGroup = new THREE.Group();
    lampGroup.position.set(x, y, z);
    lampGroup.rotation.y = facingYaw;

    const pole = new THREE.Mesh(this.poleGeo, this.poleMat);
    pole.position.y = 2.2;
    pole.castShadow = false;
    lampGroup.add(pole);

    const arm = new THREE.Mesh(this.armGeo, this.poleMat);
    arm.position.set(0.42, 4.35, 0);
    lampGroup.add(arm);

    const bulb = new THREE.Mesh(this.bulbGeo, this.bulbMat);
    bulb.position.set(0.75, 4.26, 0);
    lampGroup.add(bulb);

    this.group.add(lampGroup);
    this.lamps.push({
      x: x + Math.cos(-facingYaw) * 0.75,
      y: y + 4.15,
      z: z + Math.sin(-facingYaw) * 0.75,
      bulbMesh: bulb,
    });
  }

  public clearLamps(): void {
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      if (!child) break;
      if (child instanceof THREE.PointLight) {
        this.group.remove(child);
      } else {
        this.group.remove(child);
      }
    }
    this.lamps.length = 0;
    for (const light of this.localLightPool) {
      this.group.add(light);
    }
    this.group.add(this.cutawayInteriorLight);
  }

  public update(
    nightFactor: number,
    cameraTarget: THREE.Vector3,
    cutawayTarget: { x: number; y: number; z: number; active: boolean } | null,
  ): void {
    // Push emissive bulbs past Bloom threshold (1.08+) only during dusk/night.
    this.bulbMat.emissiveIntensity = nightFactor > 0.12 ? 0.3 + nightFactor * 2.1 : 0.0;

    // Assign pooled PointLights to the 6 nearest street lamps to camera target.
    if (nightFactor > 0.08 && this.lamps.length > 0) {
      const sorted = this.lamps
        .map((lamp) => ({
          lamp,
          distSq:
            (lamp.x - cameraTarget.x) * (lamp.x - cameraTarget.x) +
            (lamp.z - cameraTarget.z) * (lamp.z - cameraTarget.z),
        }))
        .sort((a, b) => a.distSq - b.distSq);

      for (let i = 0; i < this.localLightPool.length; i += 1) {
        const light = this.localLightPool[i];
        const entry = sorted[i];
        if (!light) continue;
        if (entry) {
          light.position.set(entry.lamp.x, entry.lamp.y - 0.15, entry.lamp.z);
          light.intensity = nightFactor * 14.0;
        } else {
          light.intensity = 0;
        }
      }
    } else {
      for (const light of this.localLightPool) {
        light.intensity = 0;
      }
    }

    if (cutawayTarget?.active) {
      this.cutawayInteriorLight.position.set(cutawayTarget.x, cutawayTarget.y + 2.3, cutawayTarget.z);
      this.cutawayInteriorLight.intensity = 6.5 + nightFactor * 9.5;
    } else {
      this.cutawayInteriorLight.intensity = 0;
    }
  }

  public dispose(): void {
    this.poleGeo.dispose();
    this.armGeo.dispose();
    this.bulbGeo.dispose();
    this.poleMat.dispose();
    this.bulbMat.dispose();
  }
}
