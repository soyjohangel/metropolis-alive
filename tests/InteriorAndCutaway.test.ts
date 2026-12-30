import { describe, expect, it } from 'vitest';
import { TerrainGenerator } from '../src/world/TerrainGenerator';
import { GridMap } from '../src/city/GridMap';
import { RoadNetwork } from '../src/city/RoadNetwork';
import { buildInteriorBlueprint, InteriorSlotRegistry } from '../src/city/InteriorLayoutBuilder';
import { CitizenPathfinder } from '../src/citizens/CitizenPathfinder';
import { ArchitecturalCutawayController } from '../src/city/ArchitecturalCutaway';

describe('InteriorAndCutaway', () => {
  it('navigates cleanly from exterior road through door into upper-floor bed slot', () => {
    const terrain = new TerrainGenerator();
    const grid = new GridMap(terrain);
    grid.placeRoad(4, 7);
    grid.placeRoad(5, 7);
    const house = grid.placeBuilding(4, 6, 'house', { level: 2 });
    expect(house).not.toBeNull();
    if (!house) return;

    const roadNet = new RoadNetwork(grid);
    const slots = new InteriorSlotRegistry();
    const bp = buildInteriorBlueprint(house.id, 'house', 2);
    expect(bp.floorCount).toBe(2);
    slots.registerBlueprint(bp);

    const bedSlot = slots.findAndReserve(house.id, ['sleep'], 'cit_1');
    expect(bedSlot).not.toBeNull();
    if (!bedSlot) return;
    expect(bedSlot.floorIndex).toBe(1);

    const pf = new CitizenPathfinder(grid, roadNet, slots);
    const path = pf.buildPathToSlot(house.worldX, 0.16, house.worldZ + 9, null, 0, house.id, bedSlot);
    expect(path.length).toBeGreaterThanOrEqual(4);
    expect(path.some((p) => p.buildingId === house.id && p.floorIndex === 0)).toBe(true);
    const last = path[path.length - 1];
    expect(last?.floorIndex).toBe(1);
    expect(last?.buildingId).toBe(house.id);
  });

  it('prevents two citizens from occupying the same InteractionSlot simultaneously', () => {
    const slots = new InteriorSlotRegistry();
    const bp = buildInteriorBlueprint('house_test', 'house', 1);
    slots.registerBlueprint(bp);

    const relaxSlots = bp.slots.filter((s) => s.kind === 'relax');
    expect(relaxSlots.length).toBe(1);

    const first = slots.findAndReserve('house_test', ['relax'], 'cit_a');
    const second = slots.findAndReserve('house_test', ['relax'], 'cit_b');
    expect(first).not.toBeNull();
    expect(second).toBeNull();

    // Once released, another citizen can reserve it cleanly.
    if (first) {
      slots.releaseSlot(first.slotId, 'cit_a');
    }
    const afterRelease = slots.findAndReserve('house_test', ['relax'], 'cit_b');
    expect(afterRelease?.slotId).toBe(first?.slotId);
  });

  it('smoothly opens cutaway and respects manual PB/P1/Completo floor selectors', () => {
    const cutaway = new ArchitecturalCutawayController(28);
    cutaway.registerBuilding({
      buildingId: 'apt_1',
      baseY: 0,
      floorCount: 3,
      floorHeight: 2.85,
      worldX: 0,
      worldZ: 0,
    });

    cutaway.setSelectedBuilding('apt_1');
    cutaway.setFloorSelection(1);

    let state = cutaway.update(0.2, 0, 0, 50).get('apt_1');
    expect(state?.active).toBe(true);
    expect(state?.fade).toBeGreaterThan(0.5);

    state = cutaway.update(0.3, 0, 0, 50).get('apt_1');
    expect(state?.fade).toBeCloseTo(1.0, 2);
    expect(state?.visibleMaxFloor).toBe(1);
    expect(state?.cutHeight).toBeLessThan(6.0);

    cutaway.setFloorSelection('full');
    state = cutaway.update(0.5, 0, 0, 50).get('apt_1');
    expect(state?.active).toBe(false);
    expect(state?.fade).toBe(0);
    expect(state?.visibleMaxFloor).toBe(2);
  });
});
