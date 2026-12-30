import { BUILDING_CATALOG, BuildingTypeId, getFloorCountForLevel } from './BuildingCatalog';

export type IkPosture =
  | 'stand'
  | 'sit'
  | 'sleep'
  | 'stand_work'
  | 'eat'
  | 'shop'
  | 'medical_rest'
  | 'social';

export type FurnitureKind =
  | 'bed'
  | 'sofa'
  | 'dining_table'
  | 'chair'
  | 'kitchen_counter'
  | 'fridge'
  | 'bath_unit'
  | 'produce_stall'
  | 'cashier_counter'
  | 'cafe_table'
  | 'office_desk'
  | 'factory_machine'
  | 'pallet_rack'
  | 'podium'
  | 'clinic_bed'
  | 'reception_desk'
  | 'police_desk'
  | 'fire_bay'
  | 'solar_inverter'
  | 'pump_console'
  | 'park_bench'
  | 'fountain'
  | 'rug'
  | 'ceiling_lamp'
  | 'plant_pot'
  | 'staircase'
  | 'door';

export interface InteriorFurniture {
  id: string;
  floorIndex: number;
  kind: FurnitureKind;
  lx: number; // local X relative to building center
  ly: number; // local Y above building base
  lz: number; // local Z relative to building center (+Z is street front door)
  w: number;
  h: number;
  d: number;
  rotY: number;
  color: number;
  accentColor?: number;
  /** Optional link to market inventory visual scaling (e.g. produce stalls). */
  stockDependent?: boolean;
}

export interface InteriorWallSegment {
  id: string;
  floorIndex: number;
  lx: number;
  ly: number;
  lz: number;
  w: number;
  h: number;
  d: number;
}

export interface InteractionSlot {
  slotId: string;
  buildingId: string;
  floorIndex: number;
  kind:
    | 'sleep'
    | 'eat'
    | 'relax'
    | 'work'
    | 'shop'
    | 'cashier'
    | 'social'
    | 'medical'
    | 'protest_stage';
  posture: IkPosture;
  lx: number;
  ly: number;
  lz: number;
  facingYaw: number;
  occupantId: string | null;
}

export interface FloorBlueprint {
  floorIndex: number;
  slabY: number; // top walking surface of floor slab (local Y)
  ceilingY: number;
  floorStyle: 'wood' | 'tile' | 'concrete' | 'grass';
  furniture: InteriorFurniture[];
  partitions: InteriorWallSegment[];
  waypoints: Array<{ id: string; lx: number; ly: number; lz: number }>;
  stairEntry?: { lx: number; ly: number; lz: number };
  stairExit?: { lx: number; ly: number; lz: number };
}

export interface BuildingInteriorBlueprint {
  buildingId: string;
  typeId: BuildingTypeId;
  level: 1 | 2 | 3;
  floorCount: number;
  floorHeight: number;
  innerW: number;
  innerD: number;
  doorLocal: { lx: number; ly: number; lz: number; outerZ: number };
  floors: FloorBlueprint[];
  slots: InteractionSlot[];
}

export interface WorldTransform2D {
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export function localToWorldPoint(
  origin: WorldTransform2D,
  lx: number,
  ly: number,
  lz: number,
): { x: number; y: number; z: number } {
  const cos = Math.cos(origin.rotY);
  const sin = Math.sin(origin.rotY);
  return {
    x: origin.x + lx * cos + lz * sin,
    y: origin.y + ly,
    z: origin.z - lx * sin + lz * cos,
  };
}

/**
 * Generates real multi-floor interior blueprints with rooms, furniture, doors,
 * staircases, and reservable IA InteractionSlots with zero overlap.
 */
export function buildInteriorBlueprint(
  buildingId: string,
  typeId: BuildingTypeId,
  level: 1 | 2 | 3 = 1,
): BuildingInteriorBlueprint {
  const def = BUILDING_CATALOG[typeId];
  const floorCount = getFloorCountForLevel(def, level);
  const floorHeight = def.floorHeight;
  const wallThick = 0.24;
  const innerW = Math.max(4.6, def.footprintW - wallThick * 2 - 0.16);
  const innerD = Math.max(4.6, def.footprintD - wallThick * 2 - 0.16);
  const slabThick = 0.16;

  const doorLocal = {
    lx: 0,
    ly: slabThick,
    lz: innerD * 0.5 - 0.5,
    outerZ: def.footprintD * 0.5 + 0.55,
  };

  const floors: FloorBlueprint[] = [];
  const slots: InteractionSlot[] = [];

  let slotCounter = 0;
  const pushSlot = (
    floorIndex: number,
    slabY: number,
    kind: InteractionSlot['kind'],
    posture: IkPosture,
    lx: number,
    lz: number,
    facingYaw: number,
  ): void => {
    slotCounter += 1;
    slots.push({
      slotId: `${buildingId}:slot:${slotCounter}`,
      buildingId,
      floorIndex,
      kind,
      posture,
      lx,
      ly: slabY,
      lz,
      facingYaw,
      occupantId: null,
    });
  };

  for (let f = 0; f < floorCount; f += 1) {
    const slabY = f * floorHeight + slabThick;
    const ceilingY = (f + 1) * floorHeight;
    const furniture: InteriorFurniture[] = [];
    const partitions: InteriorWallSegment[] = [];
    const waypoints: Array<{ id: string; lx: number; ly: number; lz: number }> = [];

    let floorStyle: FloorBlueprint['floorStyle'] = 'wood';
    if (typeId === 'market' || typeId === 'clinic' || typeId === 'city_hall' || typeId === 'police' || typeId === 'office') {
      floorStyle = 'tile';
    } else if (typeId === 'factory' || typeId === 'fire_station' || typeId === 'power_plant' || typeId === 'water_tower') {
      floorStyle = 'concrete';
    } else if (typeId === 'park') {
      floorStyle = 'grass';
    }

    const fid = (name: string): string => `${buildingId}:f${f}:${name}`;

    // Universal door on ground floor and interior lamps.
    if (f === 0 && typeId !== 'park') {
      furniture.push({
        id: fid('front_door'),
        floorIndex: f,
        kind: 'door',
        lx: 0,
        ly: slabY,
        lz: def.footprintD * 0.5 - 0.14,
        w: 1.15,
        h: 2.15,
        d: 0.14,
        rotY: 0,
        color: def.accentColor,
      });
      waypoints.push({ id: fid('wp_foyer'), lx: 0, ly: slabY, lz: innerD * 0.5 - 0.95 });
    }
    if (typeId !== 'park') {
      furniture.push({
        id: fid('lamp_c'),
        floorIndex: f,
        kind: 'ceiling_lamp',
        lx: 0,
        ly: ceilingY - 0.18,
        lz: 0,
        w: 0.6,
        h: 0.12,
        d: 0.6,
        rotY: 0,
        color: 0xffe4b0,
      });
    }

    let stairEntry: { lx: number; ly: number; lz: number } | undefined;
    let stairExit: { lx: number; ly: number; lz: number } | undefined;

    if (floorCount > 1) {
      const sx = -innerW * 0.34;
      const sz = -innerD * 0.25;
      stairEntry = { lx: sx, ly: slabY, lz: sz + 1.15 };
      stairExit = { lx: sx, ly: slabY, lz: sz - 0.8 };
      waypoints.push({ id: fid('wp_stair'), lx: sx, ly: slabY, lz: sz + 1.15 });
      if (f < floorCount - 1) {
        furniture.push({
          id: fid('stairs'),
          floorIndex: f,
          kind: 'staircase',
          lx: sx,
          ly: slabY,
          lz: sz + 0.15,
          w: 1.05,
          h: floorHeight,
          d: 2.1,
          rotY: 0,
          color: 0x8f7458,
        });
      }
    }

    waypoints.push({ id: fid('wp_center'), lx: 0, ly: slabY, lz: 0.1 });

    switch (typeId) {
      case 'house': {
        if (f === 0) {
          // Living room rug + sofa + coffee/dining table
          furniture.push(
            { id: fid('rug'), floorIndex: f, kind: 'rug', lx: 1.1, ly: slabY + 0.01, lz: 0.9, w: 2.5, h: 0.02, d: 2.1, rotY: 0, color: 0x8b6e5b },
            { id: fid('sofa'), floorIndex: f, kind: 'sofa', lx: 1.45, ly: slabY, lz: 0.95, w: 1.9, h: 0.78, d: 0.82, rotY: -Math.PI * 0.5, color: 0x4b6a7c },
            { id: fid('dining_table'), floorIndex: f, kind: 'dining_table', lx: -0.9, ly: slabY, lz: 0.9, w: 1.45, h: 0.75, d: 0.95, rotY: 0, color: 0x8f6644 },
            { id: fid('chair_1'), floorIndex: f, kind: 'chair', lx: -0.9, ly: slabY, lz: 0.25, w: 0.45, h: 0.82, d: 0.45, rotY: 0, color: 0x694c34 },
            { id: fid('chair_2'), floorIndex: f, kind: 'chair', lx: -0.9, ly: slabY, lz: 1.55, w: 0.45, h: 0.82, d: 0.45, rotY: Math.PI, color: 0x694c34 },
            { id: fid('kitchen'), floorIndex: f, kind: 'kitchen_counter', lx: -1.6, ly: slabY, lz: -innerD * 0.36, w: 2.1, h: 0.9, d: 0.72, rotY: 0, color: 0xd9d2c5 },
            { id: fid('fridge'), floorIndex: f, kind: 'fridge', lx: -2.85, ly: slabY, lz: -innerD * 0.36, w: 0.72, h: 1.85, d: 0.72, rotY: 0, color: 0xdbe2e8 },
            { id: fid('bath'), floorIndex: f, kind: 'bath_unit', lx: 2.45, ly: slabY, lz: -innerD * 0.35, w: 1.25, h: 0.65, d: 1.15, rotY: 0, color: 0xedf2f5 },
            { id: fid('plant'), floorIndex: f, kind: 'plant_pot', lx: 2.4, ly: slabY, lz: innerD * 0.34, w: 0.46, h: 0.92, d: 0.46, rotY: 0, color: 0x4b7f52 },
          );
          pushSlot(f, slabY, 'eat', 'eat', -0.9, 0.25, 0);
          pushSlot(f, slabY, 'eat', 'eat', -0.9, 1.55, Math.PI);
          pushSlot(f, slabY, 'relax', 'sit', 1.45, 0.95, -Math.PI * 0.5);

          if (floorCount === 1) {
            // Single-floor house includes partition and twin beds in back-right/back-center.
            partitions.push({
              id: fid('part_bed'),
              floorIndex: f,
              lx: 0.2,
              ly: slabY,
              lz: -0.65,
              w: 0.14,
              h: floorHeight - 0.35,
              d: innerD * 0.44,
            });
            furniture.push(
              { id: fid('bed_1'), floorIndex: f, kind: 'bed', lx: 1.55, ly: slabY, lz: -1.55, w: 1.6, h: 0.62, d: 2.0, rotY: 0, color: 0x4f758e, accentColor: 0xeef1f3 },
            );
            pushSlot(f, slabY, 'sleep', 'sleep', 1.2, -1.55, 0);
            pushSlot(f, slabY, 'sleep', 'sleep', 1.9, -1.55, 0);
          }
        } else {
          // Upper floor master & guest bedrooms for evolved houses.
          furniture.push(
            { id: fid('bed_1'), floorIndex: f, kind: 'bed', lx: 1.4, ly: slabY, lz: -1.4, w: 1.65, h: 0.62, d: 2.05, rotY: 0, color: 0x5c7f71, accentColor: 0xf4f1ec },
            { id: fid('bed_2'), floorIndex: f, kind: 'bed', lx: 1.4, ly: slabY, lz: 1.35, w: 1.15, h: 0.6, d: 1.9, rotY: 0, color: 0x8d6c58, accentColor: 0xf2eee9 },
            { id: fid('desk_up'), floorIndex: f, kind: 'office_desk', lx: -0.5, ly: slabY, lz: 1.55, w: 1.2, h: 0.76, d: 0.65, rotY: Math.PI, color: 0x88674a },
          );
          pushSlot(f, slabY, 'sleep', 'sleep', 1.15, -1.4, 0);
          pushSlot(f, slabY, 'sleep', 'sleep', 1.75, -1.4, 0);
          pushSlot(f, slabY, 'sleep', 'sleep', 1.4, 1.35, 0);
          pushSlot(f, slabY, 'relax', 'sit', -0.5, 1.0, 0);
        }
        break;
      }

      case 'apartment': {
        partitions.push({
          id: fid('part_mid'),
          floorIndex: f,
          lx: 0.35,
          ly: slabY,
          lz: -0.45,
          w: 0.14,
          h: floorHeight - 0.3,
          d: innerD * 0.45,
        });
        furniture.push(
          { id: fid('bed_a'), floorIndex: f, kind: 'bed', lx: 2.15, ly: slabY, lz: -1.65, w: 1.55, h: 0.6, d: 1.95, rotY: 0, color: 0x4b748a, accentColor: 0xf0f2f4 },
          { id: fid('bed_b'), floorIndex: f, kind: 'bed', lx: 2.15, ly: slabY, lz: 1.4, w: 1.3, h: 0.6, d: 1.9, rotY: 0, color: 0x6b8c74, accentColor: 0xf0f2f4 },
          { id: fid('sofa'), floorIndex: f, kind: 'sofa', lx: -0.55, ly: slabY, lz: 1.45, w: 1.75, h: 0.76, d: 0.8, rotY: Math.PI, color: 0x6e5b4e },
          { id: fid('dining'), floorIndex: f, kind: 'dining_table', lx: -0.7, ly: slabY, lz: -1.4, w: 1.35, h: 0.75, d: 0.85, rotY: 0, color: 0x8e6745 },
          { id: fid('kitchen'), floorIndex: f, kind: 'kitchen_counter', lx: 0.0, ly: slabY, lz: -innerD * 0.38, w: 1.9, h: 0.9, d: 0.65, rotY: 0, color: 0xd8d3cb },
        );
        pushSlot(f, slabY, 'sleep', 'sleep', 1.85, -1.65, 0);
        pushSlot(f, slabY, 'sleep', 'sleep', 2.45, -1.65, 0);
        pushSlot(f, slabY, 'sleep', 'sleep', 2.15, 1.4, 0);
        pushSlot(f, slabY, 'eat', 'eat', -0.7, -0.78, Math.PI);
        pushSlot(f, slabY, 'relax', 'sit', -0.55, 1.45, Math.PI);
        break;
      }

      case 'market': {
        furniture.push(
          { id: fid('stall_1'), floorIndex: f, kind: 'produce_stall', lx: -2.05, ly: slabY, lz: -1.55, w: 2.15, h: 0.95, d: 1.25, rotY: 0, color: 0x9b6d43, accentColor: 0xe6653b, stockDependent: true },
          { id: fid('stall_2'), floorIndex: f, kind: 'produce_stall', lx: 2.05, ly: slabY, lz: -1.55, w: 2.15, h: 0.95, d: 1.25, rotY: 0, color: 0x9b6d43, accentColor: 0x52b862, stockDependent: true },
          { id: fid('stall_3'), floorIndex: f, kind: 'produce_stall', lx: -2.05, ly: slabY, lz: 0.45, w: 2.15, h: 0.95, d: 1.15, rotY: 0, color: 0x9b6d43, accentColor: 0xebb13a, stockDependent: true },
          { id: fid('cashier'), floorIndex: f, kind: 'cashier_counter', lx: 2.05, ly: slabY, lz: 1.35, w: 2.2, h: 0.96, d: 0.9, rotY: 0, color: 0x4b5c64, accentColor: 0x34d399 },
          { id: fid('lamp_l'), floorIndex: f, kind: 'ceiling_lamp', lx: -2.0, ly: ceilingY - 0.2, lz: -0.5, w: 0.55, h: 0.12, d: 0.55, rotY: 0, color: 0xffe0a8 },
          { id: fid('lamp_r'), floorIndex: f, kind: 'ceiling_lamp', lx: 2.0, ly: ceilingY - 0.2, lz: -0.5, w: 0.55, h: 0.12, d: 0.55, rotY: 0, color: 0xffe0a8 },
          { id: fid('plant_m'), floorIndex: f, kind: 'plant_pot', lx: -3.0, ly: slabY, lz: 2.2, w: 0.45, h: 0.9, d: 0.45, rotY: 0, color: 0x3f7b4f },
        );
        // Clerks behind cashier counter
        pushSlot(f, slabY, 'cashier', 'stand_work', 1.65, 0.5, 0);
        pushSlot(f, slabY, 'cashier', 'stand_work', 2.45, 0.5, 0);
        pushSlot(f, slabY, 'work', 'stand_work', -2.05, -2.55, 0);
        // Customers browse & queue at stalls and register
        pushSlot(f, slabY, 'shop', 'shop', -2.05, -0.55, Math.PI);
        pushSlot(f, slabY, 'shop', 'shop', 2.05, -0.55, Math.PI);
        pushSlot(f, slabY, 'shop', 'shop', -2.05, 1.35, Math.PI);
        pushSlot(f, slabY, 'shop', 'shop', 1.85, 2.15, Math.PI);
        pushSlot(f, slabY, 'shop', 'shop', 0.2, 0.8, 0);
        break;
      }

      case 'cafe': {
        furniture.push(
          { id: fid('bar'), floorIndex: f, kind: 'cashier_counter', lx: 0.0, ly: slabY, lz: -1.85, w: 3.8, h: 1.0, d: 0.92, rotY: 0, color: 0x6b4b34, accentColor: 0xf59e0b },
          { id: fid('ct_1'), floorIndex: f, kind: 'cafe_table', lx: -1.85, ly: slabY, lz: 0.65, w: 1.15, h: 0.74, d: 1.15, rotY: 0, color: 0x8d6748 },
          { id: fid('ct_2'), floorIndex: f, kind: 'cafe_table', lx: 1.85, ly: slabY, lz: 0.65, w: 1.15, h: 0.74, d: 1.15, rotY: 0, color: 0x8d6748 },
          { id: fid('ct_3'), floorIndex: f, kind: 'cafe_table', lx: 0.0, ly: slabY, lz: 1.35, w: 1.05, h: 0.74, d: 1.05, rotY: 0, color: 0x8d6748 },
          { id: fid('plant_c'), floorIndex: f, kind: 'plant_pot', lx: 2.65, ly: slabY, lz: -1.8, w: 0.45, h: 0.95, d: 0.45, rotY: 0, color: 0x457c4b },
        );
        pushSlot(f, slabY, 'work', 'stand_work', -0.7, -2.55, 0);
        pushSlot(f, slabY, 'work', 'stand_work', 0.7, -2.55, 0);
        pushSlot(f, slabY, 'social', 'sit', -1.85, 1.38, Math.PI);
        pushSlot(f, slabY, 'social', 'sit', -1.85, -0.08, 0);
        pushSlot(f, slabY, 'social', 'sit', 1.85, 1.38, Math.PI);
        pushSlot(f, slabY, 'social', 'sit', 1.85, -0.08, 0);
        pushSlot(f, slabY, 'social', 'sit', 0.0, 2.02, Math.PI);
        break;
      }

      case 'office': {
        const desks = [
          { x: -1.65, z: -1.45, ry: 0 },
          { x: 1.65, z: -1.45, ry: 0 },
          { x: -1.65, z: 1.05, ry: Math.PI },
          { x: 1.65, z: 1.05, ry: Math.PI },
        ];
        desks.forEach((d, idx) => {
          furniture.push({
            id: fid(`desk_${idx}`),
            floorIndex: f,
            kind: 'office_desk',
            lx: d.x,
            ly: slabY,
            lz: d.z,
            w: 1.65,
            h: 0.76,
            d: 0.85,
            rotY: d.ry,
            color: 0xd0d6dd,
            accentColor: 0x3b82f6,
          });
          const seatZ = d.ry === 0 ? d.z - 0.65 : d.z + 0.65;
          pushSlot(f, slabY, 'work', 'sit', d.x, seatZ, d.ry);
        });
        furniture.push({
          id: fid('plant_o'),
          floorIndex: f,
          kind: 'plant_pot',
          lx: 2.9,
          ly: slabY,
          lz: 2.4,
          w: 0.48,
          h: 1.05,
          d: 0.48,
          rotY: 0,
          color: 0x417a51,
        });
        break;
      }

      case 'factory': {
        furniture.push(
          { id: fid('mach_1'), floorIndex: f, kind: 'factory_machine', lx: -2.05, ly: slabY, lz: -1.35, w: 2.2, h: 1.9, d: 1.7, rotY: 0, color: 0x5c6874, accentColor: 0xf59e0b },
          { id: fid('mach_2'), floorIndex: f, kind: 'factory_machine', lx: 1.65, ly: slabY, lz: -1.35, w: 2.4, h: 1.9, d: 1.7, rotY: 0, color: 0x526270, accentColor: 0xd97706 },
          { id: fid('rack_1'), floorIndex: f, kind: 'pallet_rack', lx: -2.4, ly: slabY, lz: 1.65, w: 1.9, h: 2.1, d: 1.0, rotY: 0, color: 0x8f6b43, stockDependent: true },
          { id: fid('rack_2'), floorIndex: f, kind: 'pallet_rack', lx: 2.2, ly: slabY, lz: 1.65, w: 1.9, h: 2.1, d: 1.0, rotY: 0, color: 0x8f6b43, stockDependent: true },
        );
        pushSlot(f, slabY, 'work', 'stand_work', -2.05, -0.05, Math.PI);
        pushSlot(f, slabY, 'work', 'stand_work', 1.65, -0.05, Math.PI);
        pushSlot(f, slabY, 'work', 'stand_work', -0.25, -1.25, -Math.PI * 0.5);
        pushSlot(f, slabY, 'work', 'stand_work', -1.85, 0.85, 0);
        pushSlot(f, slabY, 'work', 'stand_work', 1.85, 0.85, 0);
        break;
      }

      case 'city_hall': {
        if (f === 0) {
          furniture.push(
            { id: fid('podium'), floorIndex: f, kind: 'podium', lx: 0, ly: slabY, lz: -1.9, w: 2.4, h: 1.1, d: 1.05, rotY: 0, color: 0x5c4230, accentColor: 0xd4a348 },
            { id: fid('rec'), floorIndex: f, kind: 'reception_desk', lx: 2.2, ly: slabY, lz: 1.0, w: 1.8, h: 0.92, d: 0.8, rotY: -Math.PI * 0.25, color: 0xc9c2b4 },
            { id: fid('bench_l'), floorIndex: f, kind: 'park_bench', lx: -1.8, ly: slabY, lz: 0.8, w: 1.6, h: 0.72, d: 0.65, rotY: 0, color: 0x714f38 },
            { id: fid('bench_r'), floorIndex: f, kind: 'park_bench', lx: 0.2, ly: slabY, lz: 0.8, w: 1.6, h: 0.72, d: 0.65, rotY: 0, color: 0x714f38 },
          );
          pushSlot(f, slabY, 'work', 'stand_work', 0, -2.55, 0);
          pushSlot(f, slabY, 'work', 'stand_work', 2.45, 0.55, -Math.PI * 0.25);
          pushSlot(f, slabY, 'social', 'sit', -1.8, 0.8, Math.PI);
        } else {
          furniture.push(
            { id: fid('desk_m'), floorIndex: f, kind: 'office_desk', lx: 1.4, ly: slabY, lz: -1.4, w: 1.9, h: 0.78, d: 0.95, rotY: 0, color: 0x624634, accentColor: 0x34d399 },
            { id: fid('desk_a'), floorIndex: f, kind: 'office_desk', lx: 1.4, ly: slabY, lz: 1.25, w: 1.5, h: 0.76, d: 0.82, rotY: Math.PI, color: 0xc8c2b8 },
          );
          pushSlot(f, slabY, 'work', 'sit', 1.4, -2.1, 0);
          pushSlot(f, slabY, 'work', 'sit', 1.4, 1.9, Math.PI);
        }
        // Outdoor protest plaza slots directly in front of City Hall steps.
        if (f === 0) {
          pushSlot(f, 0.02, 'protest_stage', 'stand', -1.6, def.footprintD * 0.5 + 1.25, Math.PI);
          pushSlot(f, 0.02, 'protest_stage', 'stand', 0.0, def.footprintD * 0.5 + 1.55, Math.PI);
          pushSlot(f, 0.02, 'protest_stage', 'stand', 1.6, def.footprintD * 0.5 + 1.25, Math.PI);
        }
        break;
      }

      case 'clinic': {
        furniture.push(
          { id: fid('c_rec'), floorIndex: f, kind: 'reception_desk', lx: -1.6, ly: slabY, lz: 1.55, w: 2.0, h: 0.96, d: 0.82, rotY: 0, color: 0xe6edf2, accentColor: 0x34d399 },
          { id: fid('cb_1'), floorIndex: f, kind: 'clinic_bed', lx: -1.8, ly: slabY, lz: -1.5, w: 1.0, h: 0.75, d: 2.1, rotY: 0, color: 0xeaf4f8, accentColor: 0x34d399 },
          { id: fid('cb_2'), floorIndex: f, kind: 'clinic_bed', lx: 1.8, ly: slabY, lz: -1.5, w: 1.0, h: 0.75, d: 2.1, rotY: 0, color: 0xeaf4f8, accentColor: 0x34d399 },
          { id: fid('cb_3'), floorIndex: f, kind: 'clinic_bed', lx: 1.8, ly: slabY, lz: 1.25, w: 1.0, h: 0.75, d: 2.1, rotY: 0, color: 0xeaf4f8, accentColor: 0x38bdf8 },
        );
        pushSlot(f, slabY, 'work', 'stand_work', -1.6, 0.75, 0);
        pushSlot(f, slabY, 'work', 'stand_work', -0.95, -1.5, -Math.PI * 0.5);
        pushSlot(f, slabY, 'work', 'stand_work', 0.95, -1.5, Math.PI * 0.5);
        pushSlot(f, slabY, 'medical', 'medical_rest', -1.8, -1.5, 0);
        pushSlot(f, slabY, 'medical', 'medical_rest', 1.8, -1.5, 0);
        pushSlot(f, slabY, 'medical', 'medical_rest', 1.8, 1.25, 0);
        break;
      }

      case 'police': {
        furniture.push(
          { id: fid('pd_1'), floorIndex: f, kind: 'police_desk', lx: -1.5, ly: slabY, lz: -1.1, w: 1.7, h: 0.8, d: 0.85, rotY: 0, color: 0x52647a, accentColor: 0x3b82f6 },
          { id: fid('pd_2'), floorIndex: f, kind: 'police_desk', lx: 1.5, ly: slabY, lz: -1.1, w: 1.7, h: 0.8, d: 0.85, rotY: 0, color: 0x52647a, accentColor: 0x3b82f6 },
          { id: fid('rec'), floorIndex: f, kind: 'reception_desk', lx: 0, ly: slabY, lz: 1.4, w: 2.4, h: 0.95, d: 0.8, rotY: 0, color: 0x3c4d63 },
        );
        pushSlot(f, slabY, 'work', 'sit', -1.5, -1.8, 0);
        pushSlot(f, slabY, 'work', 'sit', 1.5, -1.8, 0);
        pushSlot(f, slabY, 'work', 'stand_work', 0, 0.7, 0);
        break;
      }

      case 'fire_station': {
        furniture.push(
          { id: fid('bay_1'), floorIndex: f, kind: 'fire_bay', lx: -1.55, ly: slabY, lz: 0.3, w: 2.7, h: 0.08, d: 4.8, rotY: 0, color: 0xb9382c, accentColor: 0xf59e0b },
          { id: fid('bay_2'), floorIndex: f, kind: 'fire_bay', lx: 1.55, ly: slabY, lz: 0.3, w: 2.7, h: 0.08, d: 4.8, rotY: 0, color: 0xb9382c, accentColor: 0xf59e0b },
          { id: fid('desk_f'), floorIndex: f, kind: 'office_desk', lx: 0, ly: slabY, lz: -2.4, w: 2.1, h: 0.78, d: 0.85, rotY: 0, color: 0x6c727a },
        );
        pushSlot(f, slabY, 'work', 'stand_work', -1.55, -2.1, 0);
        pushSlot(f, slabY, 'work', 'stand_work', 1.55, -2.1, 0);
        pushSlot(f, slabY, 'work', 'sit', 0, -3.05, 0);
        break;
      }

      case 'power_plant': {
        furniture.push(
          { id: fid('inv_1'), floorIndex: f, kind: 'solar_inverter', lx: -1.8, ly: slabY, lz: -1.2, w: 1.6, h: 1.8, d: 1.1, rotY: 0, color: 0x3b4859, accentColor: 0x38bdf8 },
          { id: fid('inv_2'), floorIndex: f, kind: 'solar_inverter', lx: 1.8, ly: slabY, lz: -1.2, w: 1.6, h: 1.8, d: 1.1, rotY: 0, color: 0x3b4859, accentColor: 0x38bdf8 },
        );
        pushSlot(f, slabY, 'work', 'stand_work', -1.8, 0.25, Math.PI);
        pushSlot(f, slabY, 'work', 'stand_work', 1.8, 0.25, Math.PI);
        break;
      }

      case 'water_tower': {
        furniture.push(
          { id: fid('pump'), floorIndex: f, kind: 'pump_console', lx: 0, ly: slabY, lz: -0.9, w: 1.6, h: 1.3, d: 0.9, rotY: 0, color: 0x456982, accentColor: 0x38bdf8 },
        );
        pushSlot(f, slabY, 'work', 'stand_work', 0, 0.35, Math.PI);
        break;
      }

      case 'park': {
        furniture.push(
          { id: fid('fountain'), floorIndex: f, kind: 'fountain', lx: 0, ly: 0.08, lz: 0, w: 2.3, h: 0.85, d: 2.3, rotY: 0, color: 0x9aa4ae, accentColor: 0x38bdf8 },
          { id: fid('pb_1'), floorIndex: f, kind: 'park_bench', lx: -2.4, ly: 0.08, lz: 0.0, w: 1.6, h: 0.72, d: 0.62, rotY: Math.PI * 0.5, color: 0x7d583a },
          { id: fid('pb_2'), floorIndex: f, kind: 'park_bench', lx: 2.4, ly: 0.08, lz: 0.0, w: 1.6, h: 0.72, d: 0.62, rotY: -Math.PI * 0.5, color: 0x7d583a },
          { id: fid('pb_3'), floorIndex: f, kind: 'park_bench', lx: 0.0, ly: 0.08, lz: -2.4, w: 1.6, h: 0.72, d: 0.62, rotY: 0, color: 0x7d583a },
        );
        pushSlot(f, 0.08, 'social', 'sit', -2.4, 0.0, Math.PI * 0.5);
        pushSlot(f, 0.08, 'social', 'sit', 2.4, 0.0, -Math.PI * 0.5);
        pushSlot(f, 0.08, 'social', 'sit', 0.0, -2.4, 0);
        pushSlot(f, 0.08, 'social', 'stand', 0.0, 2.2, Math.PI);
        break;
      }
    }

    const floorEntry: FloorBlueprint = {
      floorIndex: f,
      slabY,
      ceilingY,
      floorStyle,
      furniture,
      partitions,
      waypoints,
    };
    if (stairEntry) floorEntry.stairEntry = stairEntry;
    if (stairExit) floorEntry.stairExit = stairExit;
    floors.push(floorEntry);
  }

  return {
    buildingId,
    typeId,
    level,
    floorCount,
    floorHeight,
    innerW,
    innerD,
    doorLocal,
    floors,
    slots,
  };
}

/**
 * Thread-safe (single-thread JS) reservation registry guaranteeing two citizens
 * never occupy the same bed, chair, desk, or stall slot simultaneously.
 */
export class InteriorSlotRegistry {
  private readonly blueprints = new Map<string, BuildingInteriorBlueprint>();
  private readonly slotIndex = new Map<string, InteractionSlot>();
  private readonly citizenReservations = new Map<string, string>();

  public registerBlueprint(bp: BuildingInteriorBlueprint): void {
    this.unregisterBlueprint(bp.buildingId);
    this.blueprints.set(bp.buildingId, bp);
    for (const slot of bp.slots) {
      this.slotIndex.set(slot.slotId, slot);
    }
  }

  public unregisterBlueprint(buildingId: string): void {
    const prev = this.blueprints.get(buildingId);
    if (!prev) return;
    for (const slot of prev.slots) {
      if (slot.occupantId !== null) {
        this.citizenReservations.delete(slot.occupantId);
        slot.occupantId = null;
      }
      this.slotIndex.delete(slot.slotId);
    }
    this.blueprints.delete(buildingId);
  }

  public getBlueprint(buildingId: string): BuildingInteriorBlueprint | undefined {
    return this.blueprints.get(buildingId);
  }

  public getAllBlueprints(): IterableIterator<BuildingInteriorBlueprint> {
    return this.blueprints.values();
  }

  public getSlot(slotId: string): InteractionSlot | undefined {
    return this.slotIndex.get(slotId);
  }

  public findAndReserve(
    buildingId: string,
    kinds: readonly InteractionSlot['kind'][],
    citizenId: string,
  ): InteractionSlot | null {
    const bp = this.blueprints.get(buildingId);
    if (!bp) return null;

    // Release previous reservation held by this citizen first.
    const existingId = this.citizenReservations.get(citizenId);
    if (existingId) {
      const existing = this.slotIndex.get(existingId);
      if (
        existing &&
        existing.buildingId === buildingId &&
        kinds.includes(existing.kind)
      ) {
        return existing;
      }
      this.releaseCitizen(citizenId);
    }

    for (const slot of bp.slots) {
      if (kinds.includes(slot.kind) && slot.occupantId === null) {
        slot.occupantId = citizenId;
        this.citizenReservations.set(citizenId, slot.slotId);
        return slot;
      }
    }
    return null;
  }

  public reserveSlotById(slotId: string, citizenId: string): boolean {
    const slot = this.slotIndex.get(slotId);
    if (!slot) return false;
    if (slot.occupantId !== null && slot.occupantId !== citizenId) {
      return false;
    }
    this.releaseCitizen(citizenId);
    slot.occupantId = citizenId;
    this.citizenReservations.set(citizenId, slotId);
    return true;
  }

  public releaseSlot(slotId: string, citizenId?: string): void {
    const slot = this.slotIndex.get(slotId);
    if (!slot) return;
    if (citizenId !== undefined && slot.occupantId !== citizenId) {
      return;
    }
    if (slot.occupantId !== null) {
      this.citizenReservations.delete(slot.occupantId);
    }
    slot.occupantId = null;
  }

  public releaseCitizen(citizenId: string): void {
    const slotId = this.citizenReservations.get(citizenId);
    if (!slotId) return;
    const slot = this.slotIndex.get(slotId);
    if (slot && slot.occupantId === citizenId) {
      slot.occupantId = null;
    }
    this.citizenReservations.delete(citizenId);
  }

  public getOccupiedRatio(buildingId: string): number {
    const bp = this.blueprints.get(buildingId);
    if (!bp || bp.slots.length === 0) return 0;
    let occ = 0;
    for (const s of bp.slots) {
      if (s.occupantId !== null) occ += 1;
    }
    return occ / bp.slots.length;
  }

  public getCitizenReservedSlot(citizenId: string): InteractionSlot | null {
    const slotId = this.citizenReservations.get(citizenId);
    return slotId ? (this.slotIndex.get(slotId) ?? null) : null;
  }
}
