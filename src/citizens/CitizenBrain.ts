import { CitizenActivity, CitizenProfile } from './CitizenProfile';
import { clamp100 } from './CitizenNeeds';

export interface BrainWorldContext {
  hourFloat: number;
  dayNumber: number;
  taxBurden: number; // [0..1] effective tax stress
  foodPrice: number;
  baseFoodPrice: number;
  inflationRate: number;
  foodShortage: boolean;
  cityApproval: number; // [0..100]
  hasCityHall: boolean;
  hasClinic: boolean;
  hasMarketWithStock: boolean;
  hasParkOrCafe: boolean;
  serviceCoverage: number; // [0..1] at citizen's home
  pollutionAtHome: number; // [0..1]
  emergencyHazardNear: { x: number; z: number } | null;
}

export type BrainIntent =
  | { type: 'sleep_home' }
  | { type: 'breakfast_home' }
  | { type: 'go_work' }
  | { type: 'go_market' }
  | { type: 'go_social' }
  | { type: 'dinner_home' }
  | { type: 'relax_home' }
  | { type: 'go_clinic' }
  | { type: 'protest_city_hall'; reason: string }
  | { type: 'flee_hazard'; hazardX: number; hazardZ: number }
  | { type: 'hold' };

/**
 * Computes a citizen's personal approval rating [0..100] grounded directly
 * in their real needs, wallet, taxes, food prices, services, and pollution.
 */
export function computeCitizenApproval(citizen: CitizenProfile, ctx: BrainWorldContext): number {
  let score = 68;
  score -= Math.max(0, ctx.taxBurden - 0.14) * 95;
  if (ctx.foodShortage) score -= 24;
  if (ctx.foodPrice > ctx.baseFoodPrice * 1.35) {
    score -= Math.min(20, ((ctx.foodPrice / ctx.baseFoodPrice) - 1.35) * 32);
  }
  score += (ctx.serviceCoverage - 0.4) * 24;
  score -= ctx.pollutionAtHome * 18;
  score += (citizen.needs.hunger - 50) * 0.22;
  score += (citizen.needs.energy - 50) * 0.12;
  score += (citizen.needs.safety - 50) * 0.22;
  score += (citizen.health - 65) * 0.18;
  if (citizen.workBuildingId === null) score -= 18;
  if (citizen.balance < 80) score -= 14;
  if (citizen.balance > 450) score += 6;
  return clamp100(score);
}

/**
 * Pure Utility AI + 24-hour circadian planner driving autonomous citizen
 * routines using real interior beds, tables, desks, market stalls, clinics,
 * parks, and emergent City Hall protests during economic or fiscal crises.
 */
export function evaluateCitizenIntent(
  citizen: CitizenProfile,
  ctx: BrainWorldContext,
): BrainIntent {
  // Reset daily flags when the calendar day rolls over.
  if (ctx.dayNumber > citizen.lastDayProcessed) {
    citizen.lastDayProcessed = ctx.dayNumber;
    citizen.earnedToday = false;
    citizen.ateBreakfastToday = false;
    citizen.ateDinnerToday = false;
    citizen.shoppedToday = false;
  }

  citizen.personalApproval = computeCitizenApproval(citizen, ctx);

  // 1) Immediate physical survival: evade active fire/demolition hazard.
  if (ctx.emergencyHazardNear) {
    return {
      type: 'flee_hazard',
      hazardX: ctx.emergencyHazardNear.x,
      hazardZ: ctx.emergencyHazardNear.z,
    };
  }

  // 2) Health crisis: visit clinic for real medical care.
  if (citizen.health < 45 && ctx.hasClinic) {
    return { type: 'go_clinic' };
  }

  const h = ctx.hourFloat;

  // 3) Civic unrest: citizens protest physically at City Hall if approval collapses.
  const severeCrisis =
    citizen.personalApproval < 40 ||
    (ctx.taxBurden > 0.34 && ctx.cityApproval < 48) ||
    (ctx.foodShortage && citizen.pantryFood <= 1 && citizen.personalApproval < 52);

  if (severeCrisis && ctx.hasCityHall && h >= 9.0 && h < 20.5) {
    let reason = 'Descontento ciudadano general';
    if (ctx.foodShortage) reason = 'Desabastecimiento de alimentos';
    else if (ctx.taxBurden > 0.30) reason = 'Impuestos excesivos';
    else if (ctx.serviceCoverage < 0.25) reason = 'Falta de servicios publicos';
    return { type: 'protest_city_hall', reason };
  }

  // 4) Utility-weighted 24h circadian schedule:
  //    21:30 - 06:00 -> sleep in bed inside home
  if (h >= 21.5 || h < 6.0) {
    return { type: 'sleep_home' };
  }

  //    06:00 - 08:30 -> wake up, eat breakfast at home table, prepare for work
  if (h >= 6.0 && h < 8.5) {
    if (!citizen.ateBreakfastToday && (citizen.pantryFood > 0 || citizen.needs.hunger < 85)) {
      return { type: 'breakfast_home' };
    }
    if (citizen.workBuildingId && h >= 7.75) {
      return { type: 'go_work' };
    }
    return { type: 'relax_home' };
  }

  //    08:30 - 17:00 -> workday inside assigned factory/office/market/clinic/city hall
  if (h >= 8.5 && h < 17.0) {
    if (citizen.workBuildingId) {
      return { type: 'go_work' };
    }
    if ((citizen.pantryFood < 2 || citizen.needs.hunger < 45) && ctx.hasMarketWithStock) {
      return { type: 'go_market' };
    }
    if (ctx.hasParkOrCafe) {
      return { type: 'go_social' };
    }
    return { type: 'relax_home' };
  }

  //    17:00 - 21:30 -> market grocery run -> park/cafe socialization -> dinner at home
  if (h >= 17.0 && h < 21.5) {
    const needsGroceries = citizen.pantryFood < 3 || citizen.needs.hunger < 58;
    if (!citizen.shoppedToday && needsGroceries && ctx.hasMarketWithStock && citizen.balance >= ctx.foodPrice) {
      return { type: 'go_market' };
    }
    if (h >= 19.2 && !citizen.ateDinnerToday) {
      return { type: 'dinner_home' };
    }
    if (h < 19.5 && ctx.hasParkOrCafe && citizen.needs.social < 86) {
      return { type: 'go_social' };
    }
    if (h >= 20.5) {
      return { type: 'sleep_home' };
    }
    return { type: 'relax_home' };
  }

  return { type: 'hold' };
}

export function activityToTargetPosture(activity: CitizenActivity): CitizenProfile['posture'] {
  switch (activity) {
    case 'sleeping':
      return 'sleep';
    case 'medical_care':
      return 'medical_rest';
    case 'breakfast':
    case 'dinner':
      return 'eat';
    case 'socializing':
    case 'relaxing':
      return 'sit';
    case 'working':
      return 'stand_work';
    case 'shopping':
      return 'shop';
    default:
      return 'stand';
  }
}
