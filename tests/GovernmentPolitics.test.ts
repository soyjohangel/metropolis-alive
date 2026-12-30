import { describe, expect, it } from 'vitest';
import { TerrainGenerator } from '../src/world/TerrainGenerator';
import { GridMap } from '../src/city/GridMap';
import { GovernmentSystem } from '../src/government/GovernmentSystem';
import { PoliticsAndApproval } from '../src/government/PoliticsAndApproval';
import { EventBus } from '../src/core/EventBus';
import { createInitialNeeds } from '../src/citizens/CitizenNeeds';
import { CitizenProfile } from '../src/citizens/CitizenProfile';

function makeCitizen(id: string, approval: number, protesting = false): CitizenProfile {
  return {
    id,
    name: `Ciudadano ${id}`,
    age: 30,
    occupation: 'Analista',
    outfitRole: 'office',
    colorSeed: 1,
    householdId: `hh_${id}`,
    homeBuildingId: 'h1',
    workBuildingId: 'o1',
    salaryPerShift: 70,
    balance: 300,
    pantryFood: 3,
    pantryGoods: 1,
    health: 88,
    personalApproval: approval,
    needs: createInitialNeeds(1),
    activity: protesting ? 'protesting' : 'working',
    posture: 'stand',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    currentBuildingId: null,
    currentFloorIndex: 0,
    reservedSlotId: null,
    carryingBag: false,
    protesting,
    earnedToday: false,
    ateBreakfastToday: true,
    ateDinnerToday: false,
    shoppedToday: false,
    lastDayProcessed: 1,
    protestReason: protesting ? 'Impuestos excesivos' : null,
    path: [],
    pathIndex: 0,
    activityTimer: 0,
    lookAtTarget: null,
  };
}

describe('GovernmentPolitics', () => {
  it('collects sector property taxes and applies measurable impact of 3 ordinances', () => {
    const terrain = new TerrainGenerator();
    const grid = new GridMap(terrain);
    grid.placeRoad(4, 7);
    grid.placeBuilding(4, 6, 'house');
    grid.placeBuilding(5, 6, 'market');
    grid.placeBuilding(6, 6, 'factory');

    const bus = new EventBus();
    const gov = new GovernmentSystem(5000, bus);
    const baseline = gov.closeFiscalDay(grid, 10);
    expect(baseline.revenue).toBeGreaterThan(0);

    // Toggle 3 distinct ordinances and verify combined measurable fiscal/approval/pollution impacts.
    gov.toggleOrdinance('free_transit');
    gov.toggleOrdinance('food_subsidy');
    gov.toggleOrdinance('green_tax');

    const effects = gov.getOrdinanceEffects();
    expect(effects.approvalBonus).toBeGreaterThanOrEqual(15);
    expect(effects.foodSubsidyFraction).toBeCloseTo(0.25, 4);
    expect(effects.pollutionMultiplier).toBeLessThan(0.75);
    expect(effects.dailyNetFiscal).toBe(-45 - 35 + 55);
  });

  it('aggregates approval, starts protests under low approval, and executes election cycle', () => {
    const bus = new EventBus();
    let electionCount = 0;
    let protestStarted = false;
    bus.on('election:completed', () => {
      electionCount += 1;
    });
    bus.on('protest:started', () => {
      protestStarted = true;
    });

    const politics = new PoliticsAndApproval(bus, 5);
    const unhappy = [makeCitizen('1', 28, true), makeCitizen('2', 32, true), makeCitizen('3', 35, false)];

    for (let i = 0; i < 12; i += 1) {
      politics.update(unhappy, 0, 0, 3);
    }
    expect(politics.approval).toBeLessThan(48);
    expect(politics.protestActive).toBe(true);
    expect(protestStarted).toBe(true);

    // Reaching election day triggers election and logs defeat when approval < 50.
    politics.update(unhappy, 0, 0, 5);
    expect(electionCount).toBe(1);
    expect(politics.electionHistory[0]?.reElected).toBe(false);
    expect(politics.nextElectionDay).toBe(10);
  });
});
