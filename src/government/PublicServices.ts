import { GridMap } from '../city/GridMap';
import { EventBus } from '../core/EventBus';

export interface ActiveEmergency {
  id: string;
  kind: 'fire' | 'crime' | 'medical';
  buildingId: string;
  worldX: number;
  worldZ: number;
  timer: number;
  dispatched: boolean;
  resolved: boolean;
}

export interface DispatchRequest {
  emergencyId: string;
  vehicleKind: 'police' | 'ambulance' | 'fire_truck';
  stationX: number;
  stationZ: number;
  targetX: number;
  targetZ: number;
}

/**
 * Coordinates municipal public service incidents (fire, crime, medical) and
 * dispatches physical emergency vehicles from real city buildings.
 */
export class PublicServicesSystem {
  public readonly emergencies: ActiveEmergency[] = [];
  private readonly eventBus: EventBus | null;
  private nextId = 1;
  private cooldownTimer = 45;

  public constructor(eventBus: EventBus | null = null) {
    this.eventBus = eventBus;
  }

  public triggerEmergency(
    grid: GridMap,
    kind: ActiveEmergency['kind'],
    buildingId?: string,
  ): { emergency: ActiveEmergency; dispatch: DispatchRequest | null } | null {
    const candidates = Array.from(grid.buildings.values()).filter((b) => b.typeId !== 'park');
    const target = buildingId ? grid.buildings.get(buildingId) : candidates[0];
    if (!target) return null;

    const id = `emg_${kind}_${this.nextId++}`;
    const emergency: ActiveEmergency = {
      id,
      kind,
      buildingId: target.id,
      worldX: target.worldX,
      worldZ: target.worldZ,
      timer: 0,
      dispatched: false,
      resolved: false,
    };
    this.emergencies.push(emergency);

    this.eventBus?.emit('emergency:created', {
      id,
      kind,
      buildingId: target.id,
      worldX: target.worldX,
      worldZ: target.worldZ,
    });

    const stationType = kind === 'fire' ? 'fire_station' : kind === 'crime' ? 'police' : 'clinic';
    const vehicleKind = kind === 'fire' ? 'fire_truck' : kind === 'crime' ? 'police' : 'ambulance';
    const station = grid.getBuildingsByType(stationType)[0];
    let dispatch: DispatchRequest | null = null;
    if (station) {
      emergency.dispatched = true;
      dispatch = {
        emergencyId: id,
        vehicleKind,
        stationX: station.worldX,
        stationZ: station.worldZ,
        targetX: target.worldX,
        targetZ: target.worldZ,
      };
    }

    return { emergency, dispatch };
  }

  public resolveEmergency(emergencyId: string): boolean {
    const idx = this.emergencies.findIndex((e) => e.id === emergencyId);
    if (idx === -1) return false;
    const e = this.emergencies[idx];
    if (!e) return false;
    e.resolved = true;
    this.emergencies.splice(idx, 1);
    this.eventBus?.emit('emergency:resolved', {
      id: e.id,
      kind: e.kind,
      buildingId: e.buildingId,
    });
    return true;
  }

  public update(dt: number, grid: GridMap, onDispatch: (req: DispatchRequest) => void): void {
    this.cooldownTimer -= dt;
    for (let i = this.emergencies.length - 1; i >= 0; i -= 1) {
      const e = this.emergencies[i];
      if (!e) continue;
      e.timer += dt;
      // Fallback resolution if no road route reaches incident after timeout.
      if (e.timer > 60) {
        this.resolveEmergency(e.id);
      }
    }

    // Periodically spawn a light civic incident if services exist to showcase live dispatch.
    if (this.cooldownTimer <= 0 && this.emergencies.length === 0) {
      this.cooldownTimer = 95;
      const kinds: ActiveEmergency['kind'][] = ['medical', 'crime', 'fire'];
      const available = Array.from(grid.buildings.values()).filter((b) => b.typeId === 'house' || b.typeId === 'factory' || b.typeId === 'market');
      if (available.length > 0) {
        const pickKind = kinds[this.nextId % kinds.length] ?? 'medical';
        const pickB = available[this.nextId % available.length];
        if (pickB) {
          const created = this.triggerEmergency(grid, pickKind, pickB.id);
          if (created?.dispatch) {
            onDispatch(created.dispatch);
          }
        }
      }
    }
  }

  public getNearestHazard(x: number, z: number, radius = 16): { x: number; z: number } | null {
    for (const e of this.emergencies) {
      if (e.kind === 'fire' && Math.hypot(e.worldX - x, e.worldZ - z) <= radius) {
        return { x: e.worldX, z: e.worldZ };
      }
    }
    return null;
  }
}
