import * as THREE from 'three';
import { RoadNetwork, RoadRouteWaypoint } from '../city/RoadNetwork';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { VehiclePhysicsBody } from '../physics/VehiclePhysicsBody';
import { buildVehicleModel, BuiltVehicleMesh, VehicleKind } from './VehicleModels';
import { IdmObstacle, stepIdmVehicle } from './TrafficIdmSolver';
import { SeededRng } from '../core/SeededRng';

export interface ActiveVehicle {
  id: string;
  kind: VehicleKind;
  role: 'commuter' | 'bus' | 'delivery' | 'emergency';
  route: RoadRouteWaypoint[];
  waypointIndex: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  maxSpeed: number;
  braking: boolean;
  stoppedFor: IdmObstacle['kind'] | null;
  cargoFactoryId: string | null;
  cargoMarketId: string | null;
  cargoGood: 'food' | 'goods';
  cargoAmount: number;
  emergencyId: string | null;
  visual: BuiltVehicleMesh | null;
  physicsBody: VehiclePhysicsBody | null;
  waitTimer: number;
  completed: boolean;
}

export interface PedestrianHazard {
  x: number;
  z: number;
  radius: number;
}

export interface DeliveryCallbackPayload {
  truckId: string;
  factoryId: string;
  marketId: string;
  good: 'food' | 'goods';
  quantity: number;
}

/**
 * Manages urban traffic (commuters, city buses, factory->market cargo trucks,
 * and emergency response vehicles) using IDM car-following, signal compliance,
 * pedestrian crosswalk yielding, and 4-wheel Rapier3D suspension physics.
 */
export class TrafficManager {
  public readonly group = new THREE.Group();
  public readonly roadNetwork: RoadNetwork;
  public readonly vehicles: ActiveVehicle[] = [];
  private readonly physics: PhysicsWorld | null;
  private readonly scene: THREE.Scene | null;
  private readonly rng: SeededRng;
  private nextId = 1;
  private deliveryCallback: ((payload: DeliveryCallbackPayload) => void) | null = null;
  private emergencyArriveCallback: ((emergencyId: string) => void) | null = null;

  public constructor(
    roadNetwork: RoadNetwork,
    scene: THREE.Scene | null = null,
    physics: PhysicsWorld | null = null,
    seed = 7711,
  ) {
    this.group.name = 'TrafficVehicles';
    this.roadNetwork = roadNetwork;
    this.scene = scene;
    this.physics = physics;
    this.rng = new SeededRng(seed);
    if (scene) {
      scene.add(this.group);
    }
  }

  public onDeliveryCompleted(cb: (payload: DeliveryCallbackPayload) => void): void {
    this.deliveryCallback = cb;
  }

  public onEmergencyArrived(cb: (emergencyId: string) => void): void {
    this.emergencyArriveCallback = cb;
  }

  public spawnVehicle(options: {
    kind: VehicleKind;
    role: ActiveVehicle['role'];
    startGx: number;
    startGz: number;
    goalGx: number;
    goalGz: number;
    maxSpeed?: number;
    cargoFactoryId?: string;
    cargoMarketId?: string;
    cargoGood?: 'food' | 'goods';
    cargoAmount?: number;
    emergencyId?: string;
  }): ActiveVehicle | null {
    const route = this.roadNetwork.findRoute(
      options.startGx,
      options.startGz,
      options.goalGx,
      options.goalGz,
    );
    if (route.length === 0) return null;
    const first = route[0];
    if (!first) return null;

    const id = `veh_${options.kind}_${this.nextId++}`;
    const yaw = Math.atan2(first.dirX, first.dirZ);

    let visual: BuiltVehicleMesh | null = null;
    if (this.scene) {
      visual = buildVehicleModel(options.kind, this.nextId);
      visual.root.position.set(first.x, first.y, first.z);
      visual.root.rotation.y = yaw;
      visual.root.userData.vehicleId = id;
      visual.root.traverse((obj) => {
        obj.userData.vehicleId = id;
      });
      this.group.add(visual.root);
    }

    let physicsBody: VehiclePhysicsBody | null = null;
    if (this.physics) {
      physicsBody = new VehiclePhysicsBody(this.physics, first.x, first.y, first.z, yaw, {
        halfWidth: visual?.halfWidth ?? 0.95,
        halfLength: visual?.halfLength ?? 2.15,
        wheelRadius: visual?.wheelRadius ?? 0.36,
      });
    }

    const veh: ActiveVehicle = {
      id,
      kind: options.kind,
      role: options.role,
      route,
      waypointIndex: Math.min(1, route.length - 1),
      x: first.x,
      z: first.z,
      yaw,
      speed: 2.0,
      maxSpeed:
        options.maxSpeed ??
        (options.kind === 'bus'
          ? 8.8
          : options.kind === 'truck'
            ? 8.2
            : options.role === 'emergency'
              ? 13.5
              : 10.6),
      braking: false,
      stoppedFor: null,
      cargoFactoryId: options.cargoFactoryId ?? null,
      cargoMarketId: options.cargoMarketId ?? null,
      cargoGood: options.cargoGood ?? 'food',
      cargoAmount: options.cargoAmount ?? 0,
      emergencyId: options.emergencyId ?? null,
      visual,
      physicsBody,
      waitTimer: 0,
      completed: false,
    };

    this.vehicles.push(veh);
    return veh;
  }

  public spawnInitialTraffic(count = 7): void {
    const roads = this.roadNetwork.grid.getRoadTiles();
    if (roads.length < 4) return;

    // Always include one city bus.
    const busStart = roads[0];
    const busEnd = roads[roads.length - 1];
    if (busStart && busEnd) {
      this.spawnVehicle({
        kind: 'bus',
        role: 'bus',
        startGx: busStart.gx,
        startGz: busStart.gz,
        goalGx: busEnd.gx,
        goalGz: busEnd.gz,
      });
    }

    for (let i = 0; i < count; i += 1) {
      const a = this.rng.pick(roads);
      const b = this.rng.pick(roads);
      if (a.gx === b.gx && a.gz === b.gz) continue;
      this.spawnVehicle({
        kind: i % 3 === 0 ? 'suv' : 'sedan',
        role: 'commuter',
        startGx: a.gx,
        startGz: a.gz,
        goalGx: b.gx,
        goalGz: b.gz,
      });
    }
  }

  public dispatchCargoTruck(
    factoryX: number,
    factoryZ: number,
    marketX: number,
    marketZ: number,
    factoryId: string,
    marketId: string,
    good: 'food' | 'goods',
    quantity: number,
  ): ActiveVehicle | null {
    const startRoad = this.roadNetwork.findNearestRoadTile(factoryX, factoryZ);
    const goalRoad = this.roadNetwork.findNearestRoadTile(marketX, marketZ);
    if (!startRoad || !goalRoad) return null;

    return this.spawnVehicle({
      kind: 'truck',
      role: 'delivery',
      startGx: startRoad.gx,
      startGz: startRoad.gz,
      goalGx: goalRoad.gx,
      goalGz: goalRoad.gz,
      cargoFactoryId: factoryId,
      cargoMarketId: marketId,
      cargoGood: good,
      cargoAmount: quantity,
    });
  }

  public dispatchEmergency(
    kind: 'police' | 'ambulance' | 'fire_truck',
    stationX: number,
    stationZ: number,
    targetX: number,
    targetZ: number,
    emergencyId: string,
  ): ActiveVehicle | null {
    const startRoad = this.roadNetwork.findNearestRoadTile(stationX, stationZ);
    const goalRoad = this.roadNetwork.findNearestRoadTile(targetX, targetZ);
    if (!startRoad || !goalRoad) return null;

    return this.spawnVehicle({
      kind,
      role: 'emergency',
      startGx: startRoad.gx,
      startGz: startRoad.gz,
      goalGx: goalRoad.gx,
      goalGz: goalRoad.gz,
      emergencyId,
    });
  }

  public update(
    dt: number,
    elapsedTime: number,
    nightFactor: number,
    pedestrians: readonly PedestrianHazard[],
  ): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    this.roadNetwork.updateSignals(safeDt);

    const obstacles: IdmObstacle[] = [];
    for (let i = this.vehicles.length - 1; i >= 0; i -= 1) {
      const v = this.vehicles[i];
      if (!v) continue;

      const target = v.route[v.waypointIndex];
      if (!target) {
        this.handleRouteCompletion(v, i);
        continue;
      }

      const dx = target.x - v.x;
      const dz = target.z - v.z;
      const distToWp = Math.hypot(dx, dz);
      const fwdX = Math.sin(v.yaw);
      const fwdZ = Math.cos(v.yaw);
      const desiredYaw = Math.atan2(dx, dz);

      let steerErr = desiredYaw - v.yaw;
      while (steerErr > Math.PI) steerErr -= Math.PI * 2;
      while (steerErr < -Math.PI) steerErr += Math.PI * 2;

      obstacles.length = 0;

      // 1) Lead vehicles in same travel direction within corridor.
      const myHalfL = v.visual?.halfLength ?? 2.15;
      for (let j = 0; j < this.vehicles.length; j += 1) {
        if (i === j) continue;
        const other = this.vehicles[j];
        if (!other) continue;
        const ox = other.x - v.x;
        const oz = other.z - v.z;
        const forwardDist = ox * fwdX + oz * fwdZ;
        if (forwardDist <= 0.2 || forwardDist > 24) continue;
        const lateralDist = Math.abs(-ox * fwdZ + oz * fwdX);
        if (lateralDist > 2.2) continue;
        const headingDot = Math.sin(other.yaw) * fwdX + Math.cos(other.yaw) * fwdZ;
        if (headingDot < 0.35) continue;

        const otherHalfL = other.visual?.halfLength ?? 2.15;
        const gap = Math.max(0.1, forwardDist - myHalfL - otherHalfL);
        obstacles.push({
          gap,
          speed: other.speed * Math.max(0, headingDot),
          kind: 'vehicle',
        });
      }

      // 2) Upcoming red or amber traffic light before entering an intersection.
      if (target.intersectionId !== null && v.role !== 'emergency') {
        const phase = this.roadNetwork.getPhaseForDirection(target.intersectionId, fwdX, fwdZ);
        if (phase === 'red' || phase === 'yellow') {
          const stopLineGap = distToWp - myHalfL - 2.6;
          if (stopLineGap > -0.6 && stopLineGap < 16) {
            obstacles.push({
              gap: Math.max(0.1, stopLineGap),
              speed: 0,
              kind: 'signal_red',
            });
          }
        }
      }

      // 3) Pedestrians crossing the lane ahead.
      for (let p = 0; p < pedestrians.length; p += 1) {
        const ped = pedestrians[p];
        if (!ped) continue;
        const px = ped.x - v.x;
        const pz = ped.z - v.z;
        const fDist = px * fwdX + pz * fwdZ;
        if (fDist <= 0 || fDist > 14) continue;
        const lDist = Math.abs(-px * fwdZ + pz * fwdX);
        if (lDist <= 1.8 + ped.radius) {
          obstacles.push({
            gap: Math.max(0.1, fDist - myHalfL - ped.radius),
            speed: 0,
            kind: 'pedestrian',
          });
        }
      }

      // Gentle speed moderation when turning tightly.
      const cornerFactor = 1 - Math.min(0.42, Math.abs(steerErr) * 0.45);
      const res = stepIdmVehicle(
        v.speed,
        obstacles,
        safeDt,
        {
          maxSpeed: v.maxSpeed * cornerFactor,
          maxAccel: 2.7,
          comfortDecel: 3.6,
          minGap: 2.8,
          timeHeadway: 1.3,
          deltaExponent: 4,
        },
        v.role === 'emergency',
      );
      v.speed = res.nextSpeed;
      v.braking = res.braking;
      v.stoppedFor = res.stoppedFor;

      // Smooth steering rotation proportional to speed.
      const turnRate = Math.min(1, safeDt * (3.5 + v.speed * 0.4));
      v.yaw += steerErr * turnRate;
      const move = v.speed * safeDt;
      v.x += Math.sin(v.yaw) * move;
      v.z += Math.cos(v.yaw) * move;

      if (distToWp < 2.15) {
        v.waypointIndex += 1;
        if (v.waypointIndex >= v.route.length) {
          this.handleRouteCompletion(v, i);
          continue;
        }
      }

      // Update 4-wheel raycast suspension body + visual rig.
      const steerAngle = Math.max(-0.48, Math.min(0.48, steerErr * 1.1));
      if (v.physicsBody && this.physics) {
        v.physicsBody.update(this.physics, safeDt, v.x, v.z, v.yaw, v.speed, steerAngle);
      }
      if (v.visual) {
        const py = v.physicsBody ? v.physicsBody.chassisY - v.visual.wheelRadius - 0.28 : 0.06;
        v.visual.root.position.set(v.x, py, v.z);
        v.visual.root.rotation.y = v.yaw;
        if (v.physicsBody) {
          v.visual.bodyGroup.rotation.x = v.physicsBody.pitch;
          v.visual.bodyGroup.rotation.z = v.physicsBody.roll;
          const spin = v.physicsBody.wheelSpinAngle;
          for (const rotor of v.visual.wheelRotors) {
            rotor.rotation.x = spin;
          }
          for (const pivot of v.visual.frontSteerPivots) {
            pivot.rotation.y = v.physicsBody.steerAngle;
          }
        }
        v.visual.headlightMat.emissiveIntensity = 0.25 + nightFactor * 2.2;
        v.visual.brakeLightMat.emissiveIntensity = v.braking || v.speed < 0.35 ? 2.1 : 0.25 + nightFactor * 0.55;

        if (v.visual.sirenLeftMat && v.visual.sirenRightMat) {
          const strobe = Math.sin(elapsedTime * 14) > 0;
          v.visual.sirenLeftMat.emissiveIntensity = strobe ? 2.6 : 0.2;
          v.visual.sirenRightMat.emissiveIntensity = strobe ? 0.2 : 2.6;
        }
      }
    }
  }

  private handleRouteCompletion(v: ActiveVehicle, index: number): void {
    if (v.role === 'delivery' && v.cargoFactoryId && v.cargoMarketId) {
      this.deliveryCallback?.({
        truckId: v.id,
        factoryId: v.cargoFactoryId,
        marketId: v.cargoMarketId,
        good: v.cargoGood,
        quantity: v.cargoAmount,
      });
      this.removeVehicleAt(index);
      return;
    }

    if (v.role === 'emergency' && v.emergencyId) {
      this.emergencyArriveCallback?.(v.emergencyId);
      this.removeVehicleAt(index);
      return;
    }

    // Commuters and buses continuously loop to a new road destination.
    const roads = this.roadNetwork.grid.getRoadTiles();
    const curRoad = this.roadNetwork.findNearestRoadTile(v.x, v.z);
    if (curRoad && roads.length > 2) {
      const nextGoal = this.rng.pick(roads);
      const nextRoute = this.roadNetwork.findRoute(curRoad.gx, curRoad.gz, nextGoal.gx, nextGoal.gz);
      if (nextRoute.length > 1) {
        v.route = nextRoute;
        v.waypointIndex = 1;
        return;
      }
    }
    this.removeVehicleAt(index);
  }

  private removeVehicleAt(index: number): void {
    const v = this.vehicles[index];
    if (!v) return;
    if (v.visual) {
      this.group.remove(v.visual.root);
      v.visual.dispose();
    }
    if (v.physicsBody && this.physics) {
      v.physicsBody.dispose(this.physics);
    }
    this.vehicles.splice(index, 1);
  }

  public getVehicleById(id: string): ActiveVehicle | undefined {
    return this.vehicles.find((v) => v.id === id);
  }

  public getActiveTruckCount(): number {
    return this.vehicles.filter((v) => v.role === 'delivery').length;
  }

  public dispose(): void {
    for (let i = this.vehicles.length - 1; i >= 0; i -= 1) {
      this.removeVehicleAt(i);
    }
    this.group.parent?.remove(this.group);
  }
}
