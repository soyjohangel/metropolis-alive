export interface CitizenNeeds {
  energy: number; // [0..100]
  hunger: number; // [0..100] (100 = well fed, 0 = starving)
  hygiene: number; // [0..100]
  social: number; // [0..100]
  safety: number; // [0..100]
  finance: number; // [0..100]
  stress: number; // [0..100] (0 = calm, 100 = extreme stress)
}

export function createInitialNeeds(offset = 0): CitizenNeeds {
  const j = (offset % 10) * 1.2;
  return {
    energy: Math.min(100, 78 + j),
    hunger: Math.min(100, 72 + j * 0.8),
    hygiene: Math.min(100, 82 + j * 0.5),
    social: Math.min(100, 68 + j),
    safety: 78,
    finance: 72,
    stress: 18,
  };
}

export interface NeedStepContext {
  dtSimMinutes: number;
  activity: string;
  balance: number;
  policeCoverage: number; // [0..1]
  pollution: number; // [0..1]
  taxBurden: number; // [0..1]
}

/** Updates continuous citizen need curves across simulation minutes. */
export function updateCitizenNeeds(needs: CitizenNeeds, ctx: NeedStepContext): void {
  const hours = ctx.dtSimMinutes / 60;
  if (hours <= 0) return;

  if (ctx.activity === 'sleeping') {
    needs.energy = clamp100(needs.energy + 14.5 * hours);
    needs.stress = clamp100(needs.stress - 9.0 * hours);
    needs.hunger = clamp100(needs.hunger - 2.6 * hours);
  } else if (ctx.activity === 'working') {
    needs.energy = clamp100(needs.energy - 5.8 * hours);
    needs.hunger = clamp100(needs.hunger - 5.2 * hours);
    needs.stress = clamp100(needs.stress + (4.2 + ctx.pollution * 5.0) * hours);
    needs.hygiene = clamp100(needs.hygiene - 2.8 * hours);
  } else if (ctx.activity === 'socializing' || ctx.activity === 'relaxing') {
    needs.social = clamp100(needs.social + 15.0 * hours);
    needs.stress = clamp100(needs.stress - 8.5 * hours);
    needs.energy = clamp100(needs.energy + 3.0 * hours);
  } else if (ctx.activity === 'breakfast' || ctx.activity === 'dinner') {
    needs.hunger = clamp100(needs.hunger + 34.0 * hours);
    needs.hygiene = clamp100(needs.hygiene + 8.0 * hours);
  } else {
    needs.energy = clamp100(needs.energy - 2.6 * hours);
    needs.hunger = clamp100(needs.hunger - 3.6 * hours);
    needs.social = clamp100(needs.social - 2.1 * hours);
    needs.hygiene = clamp100(needs.hygiene - 1.5 * hours);
  }

  // Financial comfort responds directly to personal bank balance & tax burden.
  const targetFinance = clamp100((ctx.balance / 900) * 100 - ctx.taxBurden * 26);
  needs.finance += (targetFinance - needs.finance) * Math.min(1, hours * 0.4);

  // Perceived safety rises under police coverage.
  const targetSafety = clamp100(46 + ctx.policeCoverage * 48 - ctx.pollution * 14);
  needs.safety += (targetSafety - needs.safety) * Math.min(1, hours * 0.35);

  if (ctx.activity === 'protesting') {
    needs.stress = clamp100(needs.stress + 6.0 * hours);
  }
}

export function clamp100(v: number): number {
  return Math.max(0, Math.min(100, v));
}
