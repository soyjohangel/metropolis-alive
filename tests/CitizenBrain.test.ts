import { describe, expect, it } from 'vitest';
import { TerrainGenerator } from '../src/world/TerrainGenerator';
import { GridMap } from '../src/city/GridMap';
import { RoadNetwork } from '../src/city/RoadNetwork';
import { buildInteriorBlueprint, InteriorSlotRegistry } from '../src/city/InteriorLayoutBuilder';
import { MarketEngine } from '../src/economy/MarketEngine';
import { GovernmentSystem } from '../src/government/GovernmentSystem';
import { PublicServicesSystem } from '../src/government/PublicServices';
import { CitizenManager } from '../src/citizens/CitizenManager';
import { Clock } from '../src/core/Clock';

function buildMiniCity() {
  const terrain = new TerrainGenerator();
  const grid = new GridMap(terrain);
  grid.placeRoad(4, 7);
  grid.placeRoad(5, 7);
  grid.placeRoad(6, 7);
  grid.placeRoad(7, 7);

  const roadNet = new RoadNetwork(grid);
  const slots = new InteriorSlotRegistry();
  const market = new MarketEngine();
  const gov = new GovernmentSystem(10000);
  const services = new PublicServicesSystem();

  const place = (gx: number, gz: number, type: 'house' | 'factory' | 'market' | 'city_hall') => {
    const b = grid.placeBuilding(gx, gz, type);
    if (!b) throw new Error(`Failed placing ${type}`);
    slots.registerBlueprint(buildInteriorBlueprint(b.id, type, 1));
    market.registerBusiness(b.id, type, 1);
    return b;
  };

  place(4, 6, 'house');
  place(5, 6, 'factory');
  const mkt = place(6, 6, 'market');
  place(7, 6, 'city_hall');

  const citizens = new CitizenManager(grid, roadNet, slots, market, gov, services, 123);
  citizens.populateForBuildings(4);
  return { grid, roadNet, slots, market, gov, services, citizens, marketId: mkt.id };
}

describe('CitizenBrain 48h simulation', () => {
  it('completes circadian routine: sleep -> work/salary -> market purchase -> sleep', () => {
    const { citizens, market } = buildMiniCity();
    const clock = new Clock({ initialHourFloat: 5.5, initialDay: 1 });
    const c = citizens.citizens[0];
    expect(c).toBeDefined();
    if (!c) return;

    c.pantryFood = 1; // Ensure citizen shops during evening window.
    const startSales = market.dailyTransactions;
    const seenActivities = new Set<string>();
    let earnedSalary = false;
    let sleptAtNight = false;

    // Simulate 48 hours in 10-minute increments with crisp real movement ticks.
    for (let step = 0; step < 48 * 6; step += 1) {
      clock.advanceSimMinutes(10);
      const info = clock.getTimeInfo();
      citizens.update(5.0, 10, info.hourFloat, clock.getDayNumber(), 72, 2.5);
      seenActivities.add(c.activity);
      if (c.earnedToday) earnedSalary = true;
      if (info.hourFloat >= 22.0 && c.activity === 'sleeping') sleptAtNight = true;
    }

    expect(seenActivities.has('working') || seenActivities.has('commuting_work')).toBe(true);
    expect(earnedSalary).toBe(true);
    expect(market.dailyTransactions).toBeGreaterThan(startSales);
    expect(sleptAtNight).toBe(true);
  });

  it('triggers protests outside City Hall under severe fiscal crisis and food shortage', () => {
    const { citizens, gov, market, marketId } = buildMiniCity();
    gov.setTaxRate('residential', 0.35);
    gov.setTaxRate('salesTax', 0.28);
    const biz = market.getBusiness(marketId);
    if (biz) biz.foodStock = 0;

    for (const c of citizens.citizens) {
      c.pantryFood = 0;
      c.balance = 20;
    }

    for (let step = 0; step < 12; step += 1) {
      citizens.update(2.0, 15, 13.0, 1, 25, 2.0);
    }

    const protestingCount = citizens.citizens.filter((c) => c.protesting).length;
    expect(protestingCount).toBeGreaterThan(0);
  });
});
