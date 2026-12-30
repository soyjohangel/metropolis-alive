import { BUILDING_CATALOG, BuildingTypeId } from './BuildingCatalog';

export interface EvolutionInput {
  typeId: BuildingTypeId;
  currentLevel: 1 | 2 | 3;
  landValue: number; // [0..1]
  serviceCoverage: number; // [0..1]
  hasPower: boolean;
  hasWater: boolean;
  employmentRate: number; // [0..1]
  approval: number; // [0..100]
  occupancyRatio: number; // [0..1]
  pollution: number; // [0..1]
  daysAtLevel: number;
}

export interface EvolutionDecision {
  shouldUpgrade: boolean;
  nextLevel: 1 | 2 | 3;
  score: number;
  reason: string;
}

/**
 * Evaluates whether a building satisfies urban prosperity criteria to evolve
 * from Level 1 to 2 or 3. Pure logic suitable for deterministic testing.
 */
export function evaluateBuildingEvolution(input: EvolutionInput): EvolutionDecision {
  const def = BUILDING_CATALOG[input.typeId];
  if (input.currentLevel >= def.maxLevel || def.isPublicBuilding) {
    return {
      shouldUpgrade: false,
      nextLevel: input.currentLevel,
      score: 0,
      reason: 'Nivel maximo alcanzado o edificio publico.',
    };
  }

  if (!input.hasPower || !input.hasWater) {
    return {
      shouldUpgrade: false,
      nextLevel: input.currentLevel,
      score: 0.1,
      reason: 'Requiere suministro electrico y agua.',
    };
  }

  const pollutionPenalty = def.category === 'residential' ? input.pollution * 0.45 : input.pollution * 0.08;
  const prosperityScore = Math.max(
    0,
    Math.min(
      1,
      input.landValue * 0.34 +
        input.serviceCoverage * 0.28 +
        input.employmentRate * 0.18 +
        (input.approval / 100) * 0.12 +
        input.occupancyRatio * 0.08 -
        pollutionPenalty,
    ),
  );

  const threshold = input.currentLevel === 1 ? 0.56 : 0.74;
  const minDays = input.currentLevel === 1 ? 2 : 4;

  if (prosperityScore >= threshold && input.daysAtLevel >= minDays) {
    const next = (input.currentLevel + 1) as 2 | 3;
    return {
      shouldUpgrade: true,
      nextLevel: next,
      score: prosperityScore,
      reason: `Prosperidad ${(prosperityScore * 100).toFixed(0)}% supera el umbral para nivel ${next}.`,
    };
  }

  return {
    shouldUpgrade: false,
    nextLevel: input.currentLevel,
    score: prosperityScore,
    reason:
      input.daysAtLevel < minDays
        ? `Consolidacion en curso (${input.daysAtLevel}/${minDays} dias).`
        : `Requiere valor del suelo/servicios superior (${(prosperityScore * 100).toFixed(0)}%/${(threshold * 100).toFixed(0)}%).`,
  };
}
