import { BuildingTypeId, BUILDING_CATALOG } from '../city/BuildingCatalog';

export interface BusinessState {
  buildingId: string;
  typeId: BuildingTypeId;
  category: 'market' | 'cafe' | 'office' | 'factory' | 'public';
  cash: number;
  foodStock: number;
  goodsStock: number;
  maxFoodStock: number;
  maxGoodsStock: number;
  employeeIds: string[];
  wagePerWorker: number;
  productionProgress: number;
  totalSalesToday: number;
  totalWholesalePaidToday: number;
  totalWagesPaidToday: number;
  truckInTransit: boolean;
}

export function createBusinessAgent(buildingId: string, typeId: BuildingTypeId, level = 1): BusinessState {
  const def = BUILDING_CATALOG[typeId];
  const levelMult = 1 + (level - 1) * 0.45;
  if (typeId === 'market') {
    return {
      buildingId,
      typeId,
      category: 'market',
      cash: 1800,
      foodStock: Math.round(32 * levelMult),
      goodsStock: Math.round(14 * levelMult),
      maxFoodStock: Math.round(48 * levelMult),
      maxGoodsStock: Math.round(24 * levelMult),
      employeeIds: [],
      wagePerWorker: 48,
      productionProgress: 0,
      totalSalesToday: 0,
      totalWholesalePaidToday: 0,
      totalWagesPaidToday: 0,
      truckInTransit: false,
    };
  }
  if (typeId === 'cafe') {
    return {
      buildingId,
      typeId,
      category: 'cafe',
      cash: 1100,
      foodStock: Math.round(18 * levelMult),
      goodsStock: 4,
      maxFoodStock: Math.round(28 * levelMult),
      maxGoodsStock: 10,
      employeeIds: [],
      wagePerWorker: 44,
      productionProgress: 0,
      totalSalesToday: 0,
      totalWholesalePaidToday: 0,
      totalWagesPaidToday: 0,
      truckInTransit: false,
    };
  }
  if (typeId === 'factory') {
    return {
      buildingId,
      typeId,
      category: 'factory',
      cash: 3200,
      foodStock: Math.round(40 * levelMult),
      goodsStock: Math.round(26 * levelMult),
      maxFoodStock: Math.round(70 * levelMult),
      maxGoodsStock: Math.round(48 * levelMult),
      employeeIds: [],
      wagePerWorker: 62,
      productionProgress: 0,
      totalSalesToday: 0,
      totalWholesalePaidToday: 0,
      totalWagesPaidToday: 0,
      truckInTransit: false,
    };
  }
  if (typeId === 'office') {
    return {
      buildingId,
      typeId,
      category: 'office',
      cash: 2800,
      foodStock: 0,
      goodsStock: 0,
      maxFoodStock: 0,
      maxGoodsStock: 0,
      employeeIds: [],
      wagePerWorker: 78,
      productionProgress: 0,
      totalSalesToday: 0,
      totalWholesalePaidToday: 0,
      totalWagesPaidToday: 0,
      truckInTransit: false,
    };
  }
  return {
    buildingId,
    typeId,
    category: 'public',
    cash: 0,
    foodStock: 0,
    goodsStock: 0,
    maxFoodStock: 0,
    maxGoodsStock: 0,
    employeeIds: [],
    wagePerWorker: def.isPublicBuilding ? 56 : 45,
    productionProgress: 0,
    totalSalesToday: 0,
    totalWholesalePaidToday: 0,
    totalWagesPaidToday: 0,
    truckInTransit: false,
  };
}

/** Computes stock fill ratio [0..1] used to scale market crates and factory pallets. */
export function getBusinessStockRatio(b: BusinessState): number {
  const cap = b.maxFoodStock + b.maxGoodsStock;
  if (cap <= 0) return 1;
  return Math.max(0, Math.min(1, (b.foodStock + b.goodsStock) / cap));
}

/**
 * Advances factory goods production proportional to active employees.
 * Offices generate service revenue into their cash reserve.
 */
export function stepBusinessProduction(
  b: BusinessState,
  dtSimMinutes: number,
  activeWorkersCount: number,
): void {
  const hours = dtSimMinutes / 60;
  if (hours <= 0 || activeWorkersCount <= 0) return;

  if (b.category === 'factory') {
    b.productionProgress += activeWorkersCount * 0.95 * hours;
    while (b.productionProgress >= 1) {
      b.productionProgress -= 1;
      if (b.foodStock < b.maxFoodStock) {
        b.foodStock += 2;
      } else if (b.goodsStock < b.maxGoodsStock) {
        b.goodsStock += 1;
      }
    }
  } else if (b.category === 'office') {
    b.cash += activeWorkersCount * 11.5 * hours;
  }
}

export function resetBusinessDailyCounters(b: BusinessState): void {
  b.totalSalesToday = 0;
  b.totalWholesalePaidToday = 0;
  b.totalWagesPaidToday = 0;
}
