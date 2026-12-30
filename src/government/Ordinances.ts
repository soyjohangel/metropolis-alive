export type OrdinanceId = 'free_transit' | 'food_subsidy' | 'green_tax' | 'patrol_boost';

export interface OrdinanceDefinition {
  id: OrdinanceId;
  label: string;
  description: string;
  dailyCost: number;
  dailyRevenue: number;
  approvalBonus: number;
  pollutionMultiplier: number;
  safetyBonus: number;
  foodSubsidyFraction: number;
}

export const ORDINANCE_CATALOG: Readonly<Record<OrdinanceId, OrdinanceDefinition>> = {
  free_transit: {
    id: 'free_transit',
    label: 'Transporte Gratuito',
    description: 'Subsidia el autobus urbano; eleva aprobacion y movilidad.',
    dailyCost: 45,
    dailyRevenue: 0,
    approvalBonus: 7,
    pollutionMultiplier: 0.88,
    safetyBonus: 0,
    foodSubsidyFraction: 0,
  },
  food_subsidy: {
    id: 'food_subsidy',
    label: 'Subsidio Alimentario',
    description: 'Cubre el 25% del costo de alimentos basicos en mercados.',
    dailyCost: 35,
    dailyRevenue: 0,
    approvalBonus: 8,
    pollutionMultiplier: 1.0,
    safetyBonus: 0,
    foodSubsidyFraction: 0.25,
  },
  green_tax: {
    id: 'green_tax',
    label: 'Impuesto Verde',
    description: 'Grava emisiones industriales para financiar parques y reducir polucion.',
    dailyCost: 0,
    dailyRevenue: 55,
    approvalBonus: 2,
    pollutionMultiplier: 0.72,
    safetyBonus: 0,
    foodSubsidyFraction: 0,
  },
  patrol_boost: {
    id: 'patrol_boost',
    label: 'Patrullaje Reforzado',
    description: 'Aumenta presencia policial y respuesta rapida ante incidentes.',
    dailyCost: 50,
    dailyRevenue: 0,
    approvalBonus: 4,
    pollutionMultiplier: 1.0,
    safetyBonus: 14,
    foodSubsidyFraction: 0,
  },
};

export const ORDINANCE_LIST: readonly OrdinanceId[] = [
  'free_transit',
  'food_subsidy',
  'green_tax',
  'patrol_boost',
];

export interface CombinedOrdinanceEffects {
  dailyNetFiscal: number;
  approvalBonus: number;
  pollutionMultiplier: number;
  safetyBonus: number;
  foodSubsidyFraction: number;
}

export function computeOrdinanceEffects(activeIds: ReadonlySet<OrdinanceId>): CombinedOrdinanceEffects {
  let dailyNetFiscal = 0;
  let approvalBonus = 0;
  let pollutionMultiplier = 1.0;
  let safetyBonus = 0;
  let foodSubsidyFraction = 0;

  for (const id of activeIds) {
    const def = ORDINANCE_CATALOG[id];
    dailyNetFiscal += def.dailyRevenue - def.dailyCost;
    approvalBonus += def.approvalBonus;
    pollutionMultiplier *= def.pollutionMultiplier;
    safetyBonus += def.safetyBonus;
    foodSubsidyFraction = Math.max(foodSubsidyFraction, def.foodSubsidyFraction);
  }

  return {
    dailyNetFiscal,
    approvalBonus,
    pollutionMultiplier,
    safetyBonus,
    foodSubsidyFraction,
  };
}
