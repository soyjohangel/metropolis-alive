export type BuildingCategory = 'residential' | 'commercial' | 'industrial' | 'government' | 'service' | 'civic';

export type BuildingTypeId =
  | 'house'
  | 'apartment'
  | 'market'
  | 'cafe'
  | 'office'
  | 'factory'
  | 'city_hall'
  | 'clinic'
  | 'police'
  | 'fire_station'
  | 'power_plant'
  | 'water_tower'
  | 'park';

export type RoofStyle = 'gable' | 'hip' | 'flat_parapet' | 'sawtooth' | 'civic_dome' | 'pergola';

export interface BuildingDefinition {
  id: BuildingTypeId;
  name: string;
  shortLabel: string;
  category: BuildingCategory;
  cost: number;
  dailyUpkeep: number;
  footprintW: number; // world meters
  footprintD: number; // world meters
  baseFloors: number;
  maxLevel: 1 | 2 | 3;
  floorHeight: number;
  residentsCapacity: number;
  jobsCapacity: number;
  powerDemand: number; // negative = produces power
  waterDemand: number; // negative = produces water
  pollution: number;
  noise: number;
  landValueBonus: number;
  serviceRadius: number;
  roofStyle: RoofStyle;
  wallPalettes: readonly number[];
  roofColor: number;
  accentColor: number;
  emissiveSignColor?: number;
  hasChimney?: boolean;
  isPublicBuilding: boolean;
}

export const BUILDING_CATALOG: Readonly<Record<BuildingTypeId, BuildingDefinition>> = {
  house: {
    id: 'house',
    name: 'Residencia Unifamiliar',
    shortLabel: 'Casa',
    category: 'residential',
    cost: 420,
    dailyUpkeep: 0,
    footprintW: 7.4,
    footprintD: 7.4,
    baseFloors: 1,
    maxLevel: 3,
    floorHeight: 2.95,
    residentsCapacity: 2,
    jobsCapacity: 0,
    powerDemand: 4,
    waterDemand: 4,
    pollution: 0,
    noise: 0.05,
    landValueBonus: 0.05,
    serviceRadius: 0,
    roofStyle: 'gable',
    wallPalettes: [0xe6dfd3, 0xdce3e8, 0xe8d9cb, 0xdde3d7, 0xe5dfd8],
    roofColor: 0x9b5442,
    accentColor: 0x4b6478,
    isPublicBuilding: false,
  },
  apartment: {
    id: 'apartment',
    name: 'Edificio Residencial',
    shortLabel: 'Depto',
    category: 'residential',
    cost: 980,
    dailyUpkeep: 0,
    footprintW: 8.2,
    footprintD: 8.2,
    baseFloors: 2,
    maxLevel: 3,
    floorHeight: 2.85,
    residentsCapacity: 5,
    jobsCapacity: 0,
    powerDemand: 9,
    waterDemand: 8,
    pollution: 0,
    noise: 0.14,
    landValueBonus: 0.08,
    serviceRadius: 0,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xd9d3c7, 0xcad3dc, 0xdccfc4, 0xcfd6cf],
    roofColor: 0x5c646c,
    accentColor: 0x3b8276,
    isPublicBuilding: false,
  },
  market: {
    id: 'market',
    name: 'Mercado Urbano',
    shortLabel: 'Mercado',
    category: 'commercial',
    cost: 1150,
    dailyUpkeep: 0,
    footprintW: 8.4,
    footprintD: 8.0,
    baseFloors: 1,
    maxLevel: 3,
    floorHeight: 3.35,
    residentsCapacity: 0,
    jobsCapacity: 3,
    powerDemand: 10,
    waterDemand: 7,
    pollution: 0.03,
    noise: 0.25,
    landValueBonus: 0.24,
    serviceRadius: 42,
    roofStyle: 'hip',
    wallPalettes: [0xebe5da, 0xe6ddd0],
    roofColor: 0x4d6b64,
    accentColor: 0x34d399,
    emissiveSignColor: 0x34d399,
    isPublicBuilding: false,
  },
  cafe: {
    id: 'cafe',
    name: 'Cafe y Bistro',
    shortLabel: 'Cafe',
    category: 'commercial',
    cost: 760,
    dailyUpkeep: 0,
    footprintW: 7.4,
    footprintD: 7.2,
    baseFloors: 1,
    maxLevel: 2,
    floorHeight: 3.1,
    residentsCapacity: 0,
    jobsCapacity: 2,
    powerDemand: 7,
    waterDemand: 6,
    pollution: 0,
    noise: 0.2,
    landValueBonus: 0.28,
    serviceRadius: 34,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xebe2d5, 0xdcd2c7],
    roofColor: 0x464c54,
    accentColor: 0xd98a4c,
    emissiveSignColor: 0xf59e0b,
    isPublicBuilding: false,
  },
  office: {
    id: 'office',
    name: 'Oficinas Corporativas',
    shortLabel: 'Oficina',
    category: 'commercial',
    cost: 1680,
    dailyUpkeep: 0,
    footprintW: 8.4,
    footprintD: 8.4,
    baseFloors: 2,
    maxLevel: 3,
    floorHeight: 3.0,
    residentsCapacity: 0,
    jobsCapacity: 5,
    powerDemand: 14,
    waterDemand: 7,
    pollution: 0.02,
    noise: 0.16,
    landValueBonus: 0.30,
    serviceRadius: 0,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xb9c7d6, 0xc3cbd4],
    roofColor: 0x3e4854,
    accentColor: 0x5da9e9,
    emissiveSignColor: 0x60a5fa,
    isPublicBuilding: false,
  },
  factory: {
    id: 'factory',
    name: 'Fabrica de Bienes',
    shortLabel: 'Fabrica',
    category: 'industrial',
    cost: 1850,
    dailyUpkeep: 0,
    footprintW: 8.6,
    footprintD: 8.4,
    baseFloors: 1,
    maxLevel: 3,
    floorHeight: 3.9,
    residentsCapacity: 0,
    jobsCapacity: 5,
    powerDemand: 20,
    waterDemand: 12,
    pollution: 0.58,
    noise: 0.55,
    landValueBonus: -0.22,
    serviceRadius: 0,
    roofStyle: 'sawtooth',
    wallPalettes: [0x9e7d70, 0x8f949a],
    roofColor: 0x58616a,
    accentColor: 0xd97706,
    emissiveSignColor: 0xf59e0b,
    hasChimney: true,
    isPublicBuilding: false,
  },
  city_hall: {
    id: 'city_hall',
    name: 'Ayuntamiento Municipal',
    shortLabel: 'Alcaldia',
    category: 'government',
    cost: 3200,
    dailyUpkeep: 65,
    footprintW: 8.8,
    footprintD: 8.4,
    baseFloors: 2,
    maxLevel: 1,
    floorHeight: 3.3,
    residentsCapacity: 0,
    jobsCapacity: 4,
    powerDemand: 12,
    waterDemand: 8,
    pollution: 0,
    noise: 0.1,
    landValueBonus: 0.48,
    serviceRadius: 85,
    roofStyle: 'civic_dome',
    wallPalettes: [0xe9e4da],
    roofColor: 0x45626a,
    accentColor: 0x34d399,
    emissiveSignColor: 0xffe4b3,
    isPublicBuilding: true,
  },
  clinic: {
    id: 'clinic',
    name: 'Clinica de Salud',
    shortLabel: 'Clinica',
    category: 'service',
    cost: 2100,
    dailyUpkeep: 55,
    footprintW: 8.4,
    footprintD: 7.8,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 3.2,
    residentsCapacity: 0,
    jobsCapacity: 3,
    powerDemand: 10,
    waterDemand: 10,
    pollution: 0,
    noise: 0.15,
    landValueBonus: 0.36,
    serviceRadius: 68,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xf1f4f7],
    roofColor: 0x5c6874,
    accentColor: 0x34d399,
    emissiveSignColor: 0x34d399,
    isPublicBuilding: true,
  },
  police: {
    id: 'police',
    name: 'Comisaria Central',
    shortLabel: 'Policia',
    category: 'service',
    cost: 1950,
    dailyUpkeep: 48,
    footprintW: 8.0,
    footprintD: 7.8,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 3.15,
    residentsCapacity: 0,
    jobsCapacity: 3,
    powerDemand: 9,
    waterDemand: 6,
    pollution: 0,
    noise: 0.18,
    landValueBonus: 0.28,
    serviceRadius: 72,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xd6dde5],
    roofColor: 0x3c4a5c,
    accentColor: 0x3b82f6,
    emissiveSignColor: 0x3b82f6,
    isPublicBuilding: true,
  },
  fire_station: {
    id: 'fire_station',
    name: 'Estacion de Bomberos',
    shortLabel: 'Bomberos',
    category: 'service',
    cost: 2050,
    dailyUpkeep: 52,
    footprintW: 8.2,
    footprintD: 8.0,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 3.6,
    residentsCapacity: 0,
    jobsCapacity: 3,
    powerDemand: 9,
    waterDemand: 10,
    pollution: 0,
    noise: 0.24,
    landValueBonus: 0.24,
    serviceRadius: 76,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xd8cec8],
    roofColor: 0x525860,
    accentColor: 0xd9483b,
    emissiveSignColor: 0xef4444,
    isPublicBuilding: true,
  },
  power_plant: {
    id: 'power_plant',
    name: 'Planta Energetica Solar',
    shortLabel: 'Energia',
    category: 'service',
    cost: 1500,
    dailyUpkeep: 42,
    footprintW: 8.4,
    footprintD: 8.4,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 3.1,
    residentsCapacity: 0,
    jobsCapacity: 2,
    powerDemand: -160,
    waterDemand: 4,
    pollution: 0.08,
    noise: 0.14,
    landValueBonus: -0.04,
    serviceRadius: 90,
    roofStyle: 'flat_parapet',
    wallPalettes: [0xbfc7cf],
    roofColor: 0x26384d,
    accentColor: 0x38bdf8,
    emissiveSignColor: 0x38bdf8,
    isPublicBuilding: true,
  },
  water_tower: {
    id: 'water_tower',
    name: 'Torre de Agua',
    shortLabel: 'Agua',
    category: 'service',
    cost: 1100,
    dailyUpkeep: 26,
    footprintW: 6.2,
    footprintD: 6.2,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 5.0,
    residentsCapacity: 0,
    jobsCapacity: 1,
    powerDemand: 4,
    waterDemand: -140,
    pollution: 0,
    noise: 0.08,
    landValueBonus: 0.02,
    serviceRadius: 90,
    roofStyle: 'hip',
    wallPalettes: [0xdbe3ea],
    roofColor: 0x45708a,
    accentColor: 0x38bdf8,
    isPublicBuilding: true,
  },
  park: {
    id: 'park',
    name: 'Parque Urbano',
    shortLabel: 'Parque',
    category: 'civic',
    cost: 360,
    dailyUpkeep: 10,
    footprintW: 8.6,
    footprintD: 8.6,
    baseFloors: 1,
    maxLevel: 1,
    floorHeight: 2.2,
    residentsCapacity: 0,
    jobsCapacity: 0,
    powerDemand: 1,
    waterDemand: 3,
    pollution: -0.25,
    noise: -0.15,
    landValueBonus: 0.42,
    serviceRadius: 48,
    roofStyle: 'pergola',
    wallPalettes: [0x829b6c],
    roofColor: 0x7b5b40,
    accentColor: 0x34d399,
    isPublicBuilding: true,
  },
};

export const BUILDABLE_LIST: readonly BuildingTypeId[] = [
  'house',
  'apartment',
  'market',
  'cafe',
  'office',
  'factory',
  'clinic',
  'police',
  'fire_station',
  'power_plant',
  'water_tower',
  'park',
  'city_hall',
];

export function getFloorCountForLevel(def: BuildingDefinition, level: number): number {
  if (def.id === 'house') {
    return level >= 2 ? 2 : 1;
  }
  if (def.id === 'apartment') {
    return Math.min(3, def.baseFloors + (level >= 3 ? 1 : 0));
  }
  if (def.id === 'office') {
    return Math.min(3, def.baseFloors + (level >= 2 ? 1 : 0));
  }
  return def.baseFloors;
}

export function getCapacityForLevel(def: BuildingDefinition, level: number): {
  residents: number;
  jobs: number;
} {
  const mult = 1 + (Math.max(1, level) - 1) * 0.45;
  return {
    residents: Math.round(def.residentsCapacity * mult),
    jobs: Math.round(def.jobsCapacity * mult),
  };
}
