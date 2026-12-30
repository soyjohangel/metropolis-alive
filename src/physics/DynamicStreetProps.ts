import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUP, PhysicsWorld } from './PhysicsWorld';

export type StreetPropKind = 'cone' | 'crate' | 'trash_bin' | 'bollard';

interface StreetPropEntry {
  id: string;
  kind: StreetPropKind;
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
}

/**
 * Manages lightweight dynamic street props (cones, market fruit crates,
 * trash bins, bollards) simulated in Rapier3D so passing vehicles and
 * demolitions physically bump and topple them.
 */
export class DynamicStreetProps {
  public readonly group = new THREE.Group();
  private readonly physics: PhysicsWorld;
  private readonly props: StreetPropEntry[] = [];
  private readonly geometries = new Map<StreetPropKind, THREE.BufferGeometry>();
  private readonly materials = new Map<StreetPropKind, THREE.MeshStandardMaterial>();
  private nextId = 1;

  public constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.group.name = 'DynamicStreetProps';
    this.physics = physics;

    this.geometries.set('cone', new THREE.ConeGeometry(0.18, 0.56, 8));
    this.geometries.set('crate', new THREE.BoxGeometry(0.54, 0.36, 0.44));
    this.geometries.set('trash_bin', new THREE.CylinderGeometry(0.22, 0.19, 0.72, 8));
    this.geometries.set('bollard', new THREE.CylinderGeometry(0.09, 0.1, 0.76, 8));

    this.materials.set('cone', new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 }));
    this.materials.set('crate', new THREE.MeshStandardMaterial({ color: 0xa16c3e, roughness: 0.82 }));
    this.materials.set('trash_bin', new THREE.MeshStandardMaterial({ color: 0x3b5249, roughness: 0.58, metalness: 0.35 }));
    this.materials.set('bollard', new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.4, metalness: 0.7 }));

    scene.add(this.group);
  }

  public spawnProp(kind: StreetPropKind, x: number, y: number, z: number, maxProps = 72): void {
    if (this.props.length >= maxProps) {
      return;
    }
    const geo = this.geometries.get(kind);
    const mat = this.materials.get(kind);
    if (!geo || !mat) return;

    const dims =
      kind === 'cone'
        ? { hx: 0.17, hy: 0.28, hz: 0.17, mass: 2.2 }
        : kind === 'crate'
          ? { hx: 0.27, hy: 0.18, hz: 0.22, mass: 6.5 }
          : kind === 'trash_bin'
            ? { hx: 0.21, hy: 0.36, hz: 0.21, mass: 12.0 }
            : { hx: 0.1, hy: 0.38, hz: 0.1, mass: 16.0 };

    const { body } = this.physics.createDynamicBox(
      x,
      y + dims.hy + 0.02,
      z,
      dims.hx,
      dims.hy,
      dims.hz,
      {
        mass: dims.mass,
        linearDamping: 0.35,
        angularDamping: 0.42,
        friction: 0.82,
        restitution: 0.12,
        group: COLLISION_GROUP.PROP,
        filter:
          COLLISION_GROUP.GROUND |
          COLLISION_GROUP.VEHICLE |
          COLLISION_GROUP.DEBRIS |
          COLLISION_GROUP.PROP |
          COLLISION_GROUP.BUILDING,
      },
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    this.props.push({
      id: `prop_${this.nextId++}`,
      kind,
      body,
      mesh,
    });
  }

  public syncMeshes(): void {
    for (const p of this.props) {
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  public getCount(): number {
    return this.props.length;
  }

  public clear(): void {
    for (const p of this.props) {
      this.physics.removeBody(p.body);
      this.group.remove(p.mesh);
    }
    this.props.length = 0;
  }

  public dispose(): void {
    this.clear();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.group.parent?.remove(this.group);
  }
}
