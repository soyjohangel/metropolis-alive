import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUP, PhysicsWorld } from './PhysicsWorld';

export interface WheelTelemetry {
  name: 'FL' | 'FR' | 'RL' | 'RR';
  localX: number;
  localZ: number;
  compression: number; // [0..restLength]
  hitGround: boolean;
  worldContactY: number;
  wheelCenterY: number;
}

export interface VehiclePhysicsConfig {
  halfWidth: number;
  halfHeight: number;
  halfLength: number;
  wheelRadius: number;
  suspensionRestLength: number;
  springStiffness: number;
  springDamping: number;
  mass: number;
}

/**
 * 4-wheel raycast suspension physics body coupled to Rapier3D colliders.
 * Models spring-damper wheel compression, braking pitch (nose dive), cornering
 * body roll, accurate wheel angular velocity (omega = v / r), and physical
 * collision presence against street props.
 */
export class VehiclePhysicsBody {
  public readonly config: VehiclePhysicsConfig;
  public readonly body: RAPIER.RigidBody;
  public readonly collider: RAPIER.Collider;
  public readonly wheels: WheelTelemetry[];

  public chassisX = 0;
  public chassisY = 0.7;
  public chassisZ = 0;
  public headingYaw = 0;
  public pitch = 0;
  public roll = 0;
  public wheelSpinAngle = 0;
  public steerAngle = 0;

  private pitchVel = 0;
  private rollVel = 0;
  private verticalOffset = 0;
  private verticalVel = 0;
  private prevSpeed = 0;
  private prevYaw = 0;

  public constructor(
    physics: PhysicsWorld,
    x: number,
    y: number,
    z: number,
    headingYaw: number,
    config?: Partial<VehiclePhysicsConfig>,
  ) {
    this.config = {
      halfWidth: config?.halfWidth ?? 0.92,
      halfHeight: config?.halfHeight ?? 0.65,
      halfLength: config?.halfLength ?? 2.1,
      wheelRadius: config?.wheelRadius ?? 0.36,
      suspensionRestLength: config?.suspensionRestLength ?? 0.34,
      springStiffness: config?.springStiffness ?? 42.0,
      springDamping: config?.springDamping ?? 7.5,
      mass: config?.mass ?? 1350,
    };

    this.chassisX = x;
    this.chassisY = y + this.config.wheelRadius + this.config.halfHeight * 0.55;
    this.chassisZ = z;
    this.headingYaw = headingYaw;
    this.prevYaw = headingYaw;

    const created = physics.createDynamicBox(
      this.chassisX,
      this.chassisY,
      this.chassisZ,
      this.config.halfWidth,
      this.config.halfHeight,
      this.config.halfLength,
      {
        kinematic: true,
        mass: this.config.mass,
        group: COLLISION_GROUP.VEHICLE,
        filter: COLLISION_GROUP.PROP | COLLISION_GROUP.VEHICLE | COLLISION_GROUP.GROUND | COLLISION_GROUP.BUILDING,
      },
    );
    this.body = created.body;
    this.collider = created.collider;

    const wx = this.config.halfWidth * 0.92;
    const wz = this.config.halfLength * 0.66;
    this.wheels = [
      { name: 'FL', localX: -wx, localZ: wz, compression: 0.14, hitGround: true, worldContactY: y, wheelCenterY: y + this.config.wheelRadius },
      { name: 'FR', localX: wx, localZ: wz, compression: 0.14, hitGround: true, worldContactY: y, wheelCenterY: y + this.config.wheelRadius },
      { name: 'RL', localX: -wx, localZ: -wz, compression: 0.14, hitGround: true, worldContactY: y, wheelCenterY: y + this.config.wheelRadius },
      { name: 'RR', localX: wx, localZ: -wz, compression: 0.14, hitGround: true, worldContactY: y, wheelCenterY: y + this.config.wheelRadius },
    ];
  }

  /**
   * Advances 4-wheel raycast suspension, pitch/roll spring-dampers, wheel spin,
   * and pushes the updated pose into Rapier so street props react on impact.
   */
  public update(
    physics: PhysicsWorld,
    dt: number,
    targetX: number,
    targetZ: number,
    headingYaw: number,
    linearSpeed: number,
    steerAngle: number,
  ): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    const cos = Math.cos(headingYaw);
    const sin = Math.sin(headingYaw);
    const { wheelRadius, suspensionRestLength } = this.config;

    let groundSum = 0;
    let hits = 0;
    let frontH = 0;
    let rearH = 0;
    let leftH = 0;
    let rightH = 0;

    for (const w of this.wheels) {
      const wx = targetX + w.localX * cos + w.localZ * sin;
      const wz = targetZ - w.localX * sin + w.localZ * cos;
      const rayOriginY = this.chassisY + 0.85;
      const hit = physics.raycastGround(wx, rayOriginY, wz, 2.8);
      w.hitGround = hit.hit;
      w.worldContactY = hit.hit ? hit.y : 0;

      const desiredWheelCenter = w.worldContactY + wheelRadius;
      const anchorY = w.worldContactY + wheelRadius + suspensionRestLength;
      const distFromAnchor = Math.max(0, Math.min(suspensionRestLength, anchorY - (this.chassisY - this.config.halfHeight * 0.45)));
      w.compression = suspensionRestLength - distFromAnchor;
      w.wheelCenterY = desiredWheelCenter;

      groundSum += w.worldContactY;
      hits += 1;
      if (w.localZ > 0) frontH += w.worldContactY;
      else rearH += w.worldContactY;
      if (w.localX < 0) leftH += w.worldContactY;
      else rightH += w.worldContactY;
    }

    const avgGround = hits > 0 ? groundSum / hits : 0;

    // Longitudinal acceleration causes braking dive (negative pitch) / launch squat.
    const accel = (linearSpeed - this.prevSpeed) / safeDt;
    this.prevSpeed = linearSpeed;
    const terrainPitch = Math.atan2(rearH * 0.5 - frontH * 0.5, this.config.halfLength * 1.32);
    const dynamicPitchTarget = Math.max(-0.14, Math.min(0.14, accel * 0.014)) + terrainPitch;

    // Cornering yaw rate produces lateral G-force body roll.
    let deltaYaw = headingYaw - this.prevYaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    this.prevYaw = headingYaw;
    const yawRate = deltaYaw / safeDt;
    const lateralG = linearSpeed * yawRate;
    const terrainRoll = Math.atan2(leftH * 0.5 - rightH * 0.5, this.config.halfWidth * 1.84);
    const dynamicRollTarget = Math.max(-0.15, Math.min(0.15, -lateralG * 0.0085)) + terrainRoll;

    // Spring-damper integration for pitch, roll, and vertical heave.
    const k = this.config.springStiffness;
    const c = this.config.springDamping;

    const pitchAccel = (dynamicPitchTarget - this.pitch) * k - this.pitchVel * c;
    this.pitchVel += pitchAccel * safeDt;
    this.pitch += this.pitchVel * safeDt;

    const rollAccel = (dynamicRollTarget - this.roll) * k - this.rollVel * c;
    this.rollVel += rollAccel * safeDt;
    this.roll += this.rollVel * safeDt;

    const heaveTarget = Math.abs(accel) * 0.002;
    const vAccel = (-this.verticalOffset - heaveTarget) * (k * 0.7) - this.verticalVel * c;
    this.verticalVel += vAccel * safeDt;
    this.verticalOffset += this.verticalVel * safeDt;
    this.verticalOffset = Math.max(-0.12, Math.min(0.12, this.verticalOffset));

    this.chassisX = targetX;
    this.chassisZ = targetZ;
    this.headingYaw = headingYaw;
    this.chassisY = avgGround + wheelRadius + 0.28 + this.verticalOffset;

    // Exact non-slip angular velocity omega = v / r.
    this.wheelSpinAngle = (this.wheelSpinAngle + (linearSpeed / wheelRadius) * safeDt) % (Math.PI * 2);
    this.steerAngle = steerAngle;

    // Sync kinematic Rapier body so dynamic street props collide realistically.
    this.body.setNextKinematicTranslation({
      x: this.chassisX,
      y: this.chassisY + this.config.halfHeight * 0.3,
      z: this.chassisZ,
    });
    const hy = headingYaw * 0.5;
    this.body.setNextKinematicRotation({ x: 0, y: Math.sin(hy), z: 0, w: Math.cos(hy) });
  }

  public getAverageCompression(): number {
    let sum = 0;
    for (const w of this.wheels) sum += w.compression;
    return sum / Math.max(1, this.wheels.length);
  }

  public dispose(physics: PhysicsWorld): void {
    physics.removeBody(this.body);
  }
}
