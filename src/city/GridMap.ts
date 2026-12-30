import { BUILDING_CATALOG, BuildingTypeId } from './BuildingCatalog';
import { TerrainGenerator } from '../world/TerrainGenerator';

export type TileKind = 'empty' | 'water' | 'road' | 'bridge' | 'building';

export interface GridTile {
  gx: number;
  gz: number;
  worldX: number;
  worldZ: number;
  baseY: number;
  kind: TileKind;
  buildingId: string | null;
  buildingType: BuildingTypeId | null;
  roadMask: number; // bitmask: 1=N(-Z), 2=E(+X), 4=S(+Z), 8=W(-X)
  landValue: number; // [0..1]
  pollution: number; // [0..1]
  noise: number; // [0..1]
  hasPower: boolean;
  hasWater: boolean;
  healthCoverage: number; // [0..1]
  policeCoverage: number; // [0..1]
  fireCoverage: number; // [0..1]
  parkCoverage: number; // [0..1]
}

export interface BuildingPlacementMeta {
  id: string;
  typeId: BuildingTypeId;
  gx: number;
  gz: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  rotY: number;
  level: 1 | 2 | 3;
  daysAtLevel: number;
  constructedDay: number;
}

export const GRID_SIZE = 16;
export const TILE_SIZE = 10;

export const ROAD_DIR = {
  N: 1,
  E: 2,
  S: 4,
  W: 8,
} as const;

/**
 * Pure urban tile grid tracking roads, bridges, buildings, land value,
 * pollution, noise, utilities (power/water), and public service coverages.
 */
export class GridMap {
  public readonly size: number;
  public readonly tileSize: number;
  public readonly tiles: GridTile[] = [];
  public readonly buildings = new Map<string, BuildingPlacementMeta>();
  public readonly terrain: TerrainGenerator;
  private nextBuildingSeq = 1;

  public totalPowerProduced = 0;
  public totalPowerDemand = 0;
  public totalWaterProduced = 0;
  public totalWaterDemand = 0;

  public constructor(terrain: TerrainGenerator, size = GRID_SIZE, tileSize = TILE_SIZE) {
    this.terrain = terrain;
    this.size = size;
    this.tileSize = tileSize;
    const half = (size - 1) * 0.5;

    for (let gz = 0; gz < size; gz += 1) {
      for (let gx = 0; gx < size; gx += 1) {
        const wx = (gx - half) * tileSize;
        const wz = (gz - half) * tileSize;
        const riverDist = terrain.getRiverSignedDistance(wx, wz);
        const h = terrain.sampleHeight(wx, wz);
        const isRiver = riverDist < 2.2 || h < terrain.config.waterLevel + 0.1;

        this.tiles.push({
          gx,
          gz,
          worldX: wx,
          worldZ: wz,
          baseY: isRiver ? 0 : Math.max(0, h),
          kind: isRiver ? 'water' : 'empty',
          buildingId: null,
          buildingType: null,
          roadMask: 0,
          landValue: 0.48,
          pollution: 0,
          noise: 0,
          hasPower: true,
          hasWater: true,
          healthCoverage: 0,
          policeCoverage: 0,
          fireCoverage: 0,
          parkCoverage: 0,
        });
      }
    }
  }

  public inBounds(gx: number, gz: number): boolean {
    return gx >= 0 && gz >= 0 && gx < this.size && gz < this.size;
  }

  public getTile(gx: number, gz: number): GridTile | null {
    if (!this.inBounds(gx, gz)) return null;
    return this.tiles[gz * this.size + gx] ?? null;
  }

  public worldToGrid(wx: number, wz: number): { gx: number; gz: number } {
    const half = (this.size - 1) * 0.5;
    return {
      gx: Math.round(wx / this.tileSize + half),
      gz: Math.round(wz / this.tileSize + half),
    };
  }

  public gridToWorld(gx: number, gz: number): { x: number; y: number; z: number } {
    const half = (this.size - 1) * 0.5;
    const x = (gx - half) * this.tileSize;
    const z = (gz - half) * this.tileSize;
    const tile = this.getTile(gx, gz);
    const y = tile?.kind === 'bridge' ? 0.0 : (tile?.baseY ?? 0);
    return { x, y, z };
  }

  public canPlaceRoad(gx: number, gz: number): boolean {
    const tile = this.getTile(gx, gz);
    if (!tile) return false;
    return tile.kind === 'empty' || tile.kind === 'water';
  }

  public placeRoad(gx: number, gz: number): GridTile | null {
    const tile = this.getTile(gx, gz);
    if (!tile) return null;
    if (tile.kind === 'road' || tile.kind === 'bridge') return tile;
    if (tile.kind === 'building') return null;

    tile.kind = tile.kind === 'water' ? 'bridge' : 'road';
    tile.baseY = 0;
    this.recomputeRoadMasks();
    return tile;
  }

  public canPlaceBuilding(gx: number, gz: number): boolean {
    const tile = this.getTile(gx, gz);
    if (!tile) return false;
    if (tile.kind !== 'empty') return false;
    // Allow building if not submerged and close to flat terrain.
    return tile.baseY < 4.0 && this.terrain.getRiverSignedDistance(tile.worldX, tile.worldZ) > 1.8;
  }

  /** Determines building rotation so its +Z front door always faces an adjacent road. */
  public computeRoadFacingYaw(gx: number, gz: number): number {
    const s = this.getTile(gx, gz + 1);
    if (s && (s.kind === 'road' || s.kind === 'bridge')) return 0; // faces +Z
    const e = this.getTile(gx + 1, gz);
    if (e && (e.kind === 'road' || e.kind === 'bridge')) return Math.PI * 0.5; // faces +X
    const n = this.getTile(gx, gz - 1);
    if (n && (n.kind === 'road' || n.kind === 'bridge')) return Math.PI; // faces -Z
    const w = this.getTile(gx - 1, gz);
    if (w && (w.kind === 'road' || w.kind === 'bridge')) return -Math.PI * 0.5; // faces -X
    return 0;
  }

  public placeBuilding(
    gx: number,
    gz: number,
    typeId: BuildingTypeId,
    options?: { id?: string; rotY?: number; level?: 1 | 2 | 3; constructedDay?: number },
  ): BuildingPlacementMeta | null {
    const tile = this.getTile(gx, gz);
    if (!tile || !this.canPlaceBuilding(gx, gz)) return null;

    const id = options?.id ?? `b_${typeId}_${this.nextBuildingSeq++}`;
    const rotY = options?.rotY ?? this.computeRoadFacingYaw(gx, gz);
    const meta: BuildingPlacementMeta = {
      id,
      typeId,
      gx,
      gz,
      worldX: tile.worldX,
      worldY: tile.baseY,
      worldZ: tile.worldZ,
      rotY,
      level: options?.level ?? 1,
      daysAtLevel: 0,
      constructedDay: options?.constructedDay ?? 1,
    };

    tile.kind = 'building';
    tile.buildingId = id;
    tile.buildingType = typeId;
    this.buildings.set(id, meta);
    this.recomputeUrbanFields();
    return meta;
  }

  public removeBuilding(buildingId: string): BuildingPlacementMeta | null {
    const meta = this.buildings.get(buildingId);
    if (!meta) return null;
    const tile = this.getTile(meta.gx, meta.gz);
    if (tile) {
      tile.kind = 'empty';
      tile.buildingId = null;
      tile.buildingType = null;
    }
    this.buildings.delete(buildingId);
    this.recomputeUrbanFields();
    return meta;
  }

  public removeRoad(gx: number, gz: number): boolean {
    const tile = this.getTile(gx, gz);
    if (!tile || (tile.kind !== 'road' && tile.kind !== 'bridge')) return false;
    tile.kind = this.terrain.getRiverSignedDistance(tile.worldX, tile.worldZ) < 2.2 ? 'water' : 'empty';
    this.recomputeRoadMasks();
    return true;
  }

  public getBuildingsByType(typeId: BuildingTypeId): BuildingPlacementMeta[] {
    const result: BuildingPlacementMeta[] = [];
    for (const b of this.buildings.values()) {
      if (b.typeId === typeId) result.push(b);
    }
    return result;
  }

  public getRoadTiles(): GridTile[] {
    return this.tiles.filter((t) => t.kind === 'road' || t.kind === 'bridge');
  }

  public recomputeRoadMasks(): void {
    const isRoad = (gx: number, gz: number): boolean => {
      const t = this.getTile(gx, gz);
      return t !== null && (t.kind === 'road' || t.kind === 'bridge');
    };
    for (const tile of this.tiles) {
      if (tile.kind !== 'road' && tile.kind !== 'bridge') {
        tile.roadMask = 0;
        continue;
      }
      let mask = 0;
      if (isRoad(tile.gx, tile.gz - 1)) mask |= ROAD_DIR.N;
      if (isRoad(tile.gx + 1, tile.gz)) mask |= ROAD_DIR.E;
      if (isRoad(tile.gx, tile.gz + 1)) mask |= ROAD_DIR.S;
      if (isRoad(tile.gx - 1, tile.gz)) mask |= ROAD_DIR.W;
      tile.roadMask = mask;
    }
  }

  /** Recomputes power/water balance, pollution, noise, land value, and service coverage. */
  public recomputeUrbanFields(): void {
    let pProd = 0;
    let pDem = 0;
    let wProd = 0;
    let wDem = 0;

    for (const b of this.buildings.values()) {
      const def = BUILDING_CATALOG[b.typeId];
      if (def.powerDemand < 0) pProd += -def.powerDemand;
      else pDem += def.powerDemand;
      if (def.waterDemand < 0) wProd += -def.waterDemand;
      else wDem += def.waterDemand;
    }

    this.totalPowerProduced = pProd;
    this.totalPowerDemand = pDem;
    this.totalWaterProduced = wProd;
    this.totalWaterDemand = wDem;

    const cityHasPower = pProd >= pDem || pDem === 0;
    const cityHasWater = wProd >= wDem || wDem === 0;

    for (const tile of this.tiles) {
      // Riverfront proximity adds natural scenic land value.
      const rDist = Math.abs(this.terrain.getRiverSignedDistance(tile.worldX, tile.worldZ));
      let landVal = 0.42 + (rDist < 22 ? (1 - rDist / 22) * 0.2 : 0);
      let pollution = 0;
      let noise = tile.kind === 'road' || tile.kind === 'bridge' ? 0.14 : 0;
      let health = 0;
      let police = 0;
      let fire = 0;
      let park = 0;

      for (const b of this.buildings.values()) {
        const def = BUILDING_CATALOG[b.typeId];
        const dist = Math.hypot(tile.worldX - b.worldX, tile.worldZ - b.worldZ);
        const effRange = def.serviceRadius > 0 ? def.serviceRadius : 34;
        if (dist > effRange) continue;
        const falloff = 1 - dist / effRange;
        const smooth = falloff * falloff;

        landVal += def.landValueBonus * smooth;
        pollution += def.pollution * smooth;
        noise += def.noise * smooth * 0.7;

        if (b.typeId === 'clinic') health = Math.max(health, smooth);
        else if (b.typeId === 'police') police = Math.max(police, smooth);
        else if (b.typeId === 'fire_station') fire = Math.max(fire, smooth);
        else if (b.typeId === 'park') park = Math.max(park, smooth);
      }

      tile.landValue = clamp01(landVal);
      tile.pollution = clamp01(pollution);
      tile.noise = clamp01(noise);
      tile.healthCoverage = clamp01(health);
      tile.policeCoverage = clamp01(police);
      tile.fireCoverage = clamp01(fire);
      tile.parkCoverage = clamp01(park);
      tile.hasPower = cityHasPower;
      tile.hasWater = cityHasWater;
    }
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
