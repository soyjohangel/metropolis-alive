import * as THREE from 'three';
import { HybridCitizenRig, HybridRigPoseInput, OutfitRole } from './HybridCitizenRig';

export interface CitizenLodEntry {
  id: string;
  rig: HybridCitizenRig;
  lodTier: 0 | 1 | 2;
  color: THREE.Color;
  frameOffset: number;
}

/**
 * Automatic citizen animation LOD renderer switching seamlessly between:
 * - LOD0: Full 60 Hz Hybrid IK (legs, arms, Look-At, foot locking)
 * - LOD1: Staggered update rate for mid-distance citizens
 * - LOD2: Lightweight InstancedMesh silhouettes for far skyline crowds
 */
export class CitizenLodRenderer {
  public readonly group = new THREE.Group();
  private readonly rigs = new Map<string, CitizenLodEntry>();
  private readonly instancedGeo: THREE.CapsuleGeometry;
  private readonly instancedMat: THREE.MeshStandardMaterial;
  private readonly instancedMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private frameCounter = 0;

  public constructor(scene: THREE.Scene, maxCitizens = 120) {
    this.group.name = 'CitizensLayer';
    this.instancedGeo = new THREE.CapsuleGeometry(0.22, 1.15, 4, 6);
    this.instancedGeo.translate(0, 0.8, 0);
    this.instancedMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.05,
    });
    this.instancedMesh = new THREE.InstancedMesh(this.instancedGeo, this.instancedMat, maxCitizens);
    this.instancedMesh.name = 'CitizensLOD2Instanced';
    this.instancedMesh.count = 0;
    this.instancedMesh.castShadow = true;
    this.group.add(this.instancedMesh);
    scene.add(this.group);
  }

  public registerCitizen(id: string, role: OutfitRole, colorSeed: number): HybridCitizenRig {
    const existing = this.rigs.get(id);
    if (existing) {
      return existing.rig;
    }
    const rig = new HybridCitizenRig(id, role, colorSeed);
    this.group.add(rig.root);
    const paletteColor =
      role === 'doctor'
        ? 0xeef2f6
        : role === 'factory'
          ? 0xd97706
          : role === 'police'
            ? 0x1e3a5f
            : role === 'firefighter'
              ? 0xb91c1c
              : role === 'clerk'
                ? 0x2f855a
                : 0x3b82f6;
    const entry: CitizenLodEntry = {
      id,
      rig,
      lodTier: 0,
      color: new THREE.Color(paletteColor),
      frameOffset: this.rigs.size % 4,
    };
    this.rigs.set(id, entry);
    return rig;
  }

  public removeCitizen(id: string): void {
    const entry = this.rigs.get(id);
    if (!entry) return;
    this.group.remove(entry.rig.root);
    entry.rig.dispose();
    this.rigs.delete(id);
  }

  public getRig(id: string): HybridCitizenRig | undefined {
    return this.rigs.get(id)?.rig;
  }

  public beginFrame(): number {
    this.frameCounter += 1;
    this.instancedMesh.count = 0;
    return this.frameCounter;
  }

  public updateCitizenVisual(
    id: string,
    pose: HybridRigPoseInput,
    distanceToCamera: number,
    lod0Radius: number,
    lod1Radius: number,
    isFollowed: boolean,
  ): 0 | 1 | 2 {
    const entry = this.rigs.get(id);
    if (!entry) return 2;

    if (isFollowed || distanceToCamera <= lod0Radius) {
      entry.lodTier = 0;
      entry.rig.root.visible = true;
      entry.rig.updatePose(pose);
      return 0;
    }

    if (distanceToCamera <= lod1Radius) {
      entry.lodTier = 1;
      entry.rig.root.visible = true;
      if ((this.frameCounter + entry.frameOffset) % 3 === 0) {
        entry.rig.updatePose({ ...pose, dt: pose.dt * 3, lookAtTarget: null });
      } else {
        entry.rig.root.position.set(pose.x, pose.y, pose.z);
        entry.rig.root.rotation.y = pose.yaw;
      }
      return 1;
    }

    // Far LOD2 instanced capsule silhouette.
    entry.lodTier = 2;
    entry.rig.root.visible = false;
    const idx = this.instancedMesh.count;
    if (idx < this.instancedMesh.instanceMatrix.count) {
      this.dummy.position.set(pose.x, pose.y, pose.z);
      this.dummy.rotation.set(0, pose.yaw, 0);
      this.dummy.scale.set(1, pose.posture === 'sit' ? 0.65 : pose.posture === 'sleep' ? 0.35 : 1, 1);
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(idx, this.dummy.matrix);
      this.instancedMesh.setColorAt(idx, entry.color);
      this.instancedMesh.count = idx + 1;
    }
    return 2;
  }

  public finalizeFrame(): void {
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const entry of this.rigs.values()) {
      this.group.remove(entry.rig.root);
      entry.rig.dispose();
    }
    this.rigs.clear();
    this.instancedGeo.dispose();
    this.instancedMat.dispose();
    this.group.parent?.remove(this.group);
  }
}
