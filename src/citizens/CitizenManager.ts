import { GridMap } from '../city/GridMap';
import {
  InteriorSlotRegistry,
  localToWorldPoint,
} from '../city/InteriorLayoutBuilder';
import { BUILDING_CATALOG, getCapacityForLevel } from '../city/BuildingCatalog';
import { MarketEngine } from '../economy/MarketEngine';
import { GovernmentSystem } from '../government/GovernmentSystem';
import { PublicServicesSystem } from '../government/PublicServices';
import { SeededRng } from '../core/SeededRng';
import { SpatialHash } from '../core/SpatialHash';
import { OutfitRole } from '../animation/HybridCitizenRig';
import { activityToTargetPosture, BrainWorldContext, evaluateCitizenIntent } from './CitizenBrain';
import { createInitialNeeds, updateCitizenNeeds } from './CitizenNeeds';
import { CitizenPathfinder } from './CitizenPathfinder';
import { CitizenProfile, FIRST_NAMES, LAST_NAMES } from './CitizenProfile';
import { RoadNetwork } from '../city/RoadNetwork';

/**
 * Manages the autonomous citizen population: household/job assignments,
 * unified indoor<->outdoor pathfinding, Utility AI routines, real market
 * purchases, salaries, taxes, clinic visits, and City Hall protests.
 */
export class CitizenManager {
  public readonly citizens: CitizenProfile[] = [];
  public readonly spatialHash = new SpatialHash<CitizenProfile>(10);
  public readonly pathfinder: CitizenPathfinder;

  private readonly grid: GridMap;
  private readonly slots: InteriorSlotRegistry;
  private readonly market: MarketEngine;
  private readonly gov: GovernmentSystem;
  private readonly services: PublicServicesSystem;
  private readonly rng: SeededRng;
  private nextId = 1;

  public constructor(
    grid: GridMap,
    roadNetwork: RoadNetwork,
    slots: InteriorSlotRegistry,
    market: MarketEngine,
    gov: GovernmentSystem,
    services: PublicServicesSystem,
    seed = 5021,
  ) {
    this.grid = grid;
    this.slots = slots;
    this.market = market;
    this.gov = gov;
    this.services = services;
    this.pathfinder = new CitizenPathfinder(grid, roadNetwork, slots);
    this.rng = new SeededRng(seed);
  }

  /** Populates citizens into available residential homes and assigns real jobs. */
  public populateForBuildings(maxCitizens = 30): number {
    let added = 0;
    for (const b of this.grid.buildings.values()) {
      const def = BUILDING_CATALOG[b.typeId];
      if (def.category !== 'residential') continue;
      const cap = getCapacityForLevel(def, b.level).residents;
      const existingHere = this.citizens.filter((c) => c.homeBuildingId === b.id).length;
      for (let i = existingHere; i < cap && this.citizens.length < maxCitizens; i += 1) {
        const created = this.spawnCitizenInHome(b.id);
        if (created) added += 1;
      }
    }
    this.assignJobs();
    return added;
  }

  public spawnCitizenInHome(homeBuildingId: string): CitizenProfile | null {
    const homeMeta = this.grid.buildings.get(homeBuildingId);
    if (!homeMeta) return null;

    const seq = this.nextId++;
    const name = `${this.rng.pick(FIRST_NAMES)} ${this.rng.pick(LAST_NAMES)}`;
    const bp = this.slots.getBlueprint(homeBuildingId);
    const homeSlot = this.slots.findAndReserve(homeBuildingId, ['sleep', 'relax', 'eat'], `cit_${seq}`);
    const origin = { x: homeMeta.worldX, y: homeMeta.worldY, z: homeMeta.worldZ, rotY: homeMeta.rotY };
    const startPos = homeSlot
      ? localToWorldPoint(origin, homeSlot.lx, homeSlot.ly, homeSlot.lz)
      : { x: homeMeta.worldX, y: homeMeta.worldY + 0.16, z: homeMeta.worldZ + (bp ? 1.0 : 0) };

    const citizen: CitizenProfile = {
      id: `cit_${seq}`,
      name,
      age: this.rng.int(21, 64),
      occupation: 'Residente',
      outfitRole: 'civilian',
      colorSeed: seq * 17,
      householdId: `hh_${homeBuildingId}`,
      homeBuildingId,
      workBuildingId: null,
      salaryPerShift: 65,
      balance: this.rng.int(260, 520),
      pantryFood: this.rng.int(2, 4),
      pantryGoods: this.rng.int(1, 2),
      health: this.rng.int(80, 98),
      personalApproval: 72,
      needs: createInitialNeeds(seq),
      activity: 'sleeping',
      posture: 'sleep',
      x: startPos.x,
      y: startPos.y,
      z: startPos.z,
      yaw: homeSlot ? homeMeta.rotY + homeSlot.facingYaw : homeMeta.rotY,
      speed: 0,
      currentBuildingId: homeBuildingId,
      currentFloorIndex: homeSlot?.floorIndex ?? 0,
      reservedSlotId: homeSlot?.slotId ?? null,
      carryingBag: false,
      protesting: false,
      earnedToday: false,
      ateBreakfastToday: false,
      ateDinnerToday: false,
      shoppedToday: false,
      lastDayProcessed: 1,
      protestReason: null,
      path: [],
      pathIndex: 0,
      activityTimer: 0,
      lookAtTarget: null,
    };

    this.market.householdFinance.ensureHousehold(citizen.householdId);
    this.citizens.push(citizen);
    this.spatialHash.upsert(citizen.id, citizen.x, citizen.z, citizen, 0.35);
    return citizen;
  }

  public assignJobs(): void {
    const workplaces = Array.from(this.grid.buildings.values()).filter((b) => {
      const def = BUILDING_CATALOG[b.typeId];
      return def.jobsCapacity > 0;
    });

    for (const c of this.citizens) {
      if (c.workBuildingId && this.grid.buildings.has(c.workBuildingId)) {
        continue;
      }
      c.workBuildingId = null;
      for (const wp of workplaces) {
        const def = BUILDING_CATALOG[wp.typeId];
        const maxJobs = getCapacityForLevel(def, wp.level).jobs;
        const biz = this.market.getBusiness(wp.id);
        const current = biz
          ? biz.employeeIds.length
          : this.citizens.filter((x) => x.workBuildingId === wp.id).length;
        if (current < maxJobs) {
          c.workBuildingId = wp.id;
          if (biz && !biz.employeeIds.includes(c.id)) {
            biz.employeeIds.push(c.id);
          }
          const role = roleForWorkplace(wp.typeId);
          c.outfitRole = role.outfit;
          c.occupation = role.title;
          c.salaryPerShift = biz?.wagePerWorker ?? 60;
          break;
        }
      }
    }
  }

  public onBuildingRemoved(buildingId: string): void {
    for (const c of this.citizens) {
      if (c.workBuildingId === buildingId) {
        c.workBuildingId = null;
        c.occupation = 'Desempleado';
        c.outfitRole = 'civilian';
      }
      if (c.currentBuildingId === buildingId) {
        c.currentBuildingId = null;
        c.currentFloorIndex = 0;
        c.path = [];
      }
      if (c.homeBuildingId === buildingId) {
        const altHome = Array.from(this.grid.buildings.values()).find(
          (b) => BUILDING_CATALOG[b.typeId].category === 'residential',
        );
        if (altHome) {
          c.homeBuildingId = altHome.id;
          c.householdId = `hh_${altHome.id}`;
        }
      }
    }
    this.assignJobs();
  }

  public getTotalCitizenBalance(): number {
    let sum = 0;
    for (const c of this.citizens) {
      sum += c.balance;
    }
    return sum;
  }

  public getEmploymentRate(): number {
    if (this.citizens.length === 0) return 1;
    const employed = this.citizens.filter((c) => c.workBuildingId !== null).length;
    return employed / this.citizens.length;
  }

  public getWorkerCountInBuilding(buildingId: string): number {
    let n = 0;
    for (const c of this.citizens) {
      if (c.activity === 'working' && c.currentBuildingId === buildingId) n += 1;
    }
    return n;
  }

  public getPedestrianHazards(): Array<{ x: number; z: number; radius: number }> {
    const hazards: Array<{ x: number; z: number; radius: number }> = [];
    for (const c of this.citizens) {
      if (c.currentBuildingId === null && c.speed > 0.2) {
        hazards.push({ x: c.x, z: c.z, radius: 0.45 });
      }
    }
    return hazards;
  }

  /**
   * Advances Utility AI decisions, indoor/outdoor path movement, salaries,
   * real market grocery purchases, health recovery, and City Hall protests.
   */
  public update(
    realDt: number,
    simDeltaMinutes: number,
    hourFloat: number,
    dayNumber: number,
    cityApproval: number,
    moveScale = 1.0,
    onStepDistance?: (citizen: CitizenProfile, movedDist: number) => void,
  ): void {
    const cityHall = this.grid.getBuildingsByType('city_hall')[0] ?? null;
    const clinic = this.grid.getBuildingsByType('clinic')[0] ?? null;
    const bestMarketBiz = this.market.findBestMarketForPurchase('food');
    const parkOrCafe =
      this.grid.getBuildingsByType('park')[0] ??
      this.grid.getBuildingsByType('cafe')[0] ??
      null;
    const foodShortage = this.market.isFoodShortage();
    const taxBurden = this.gov.computeAverageTaxBurden();

    for (const c of this.citizens) {
      const homeMeta = this.grid.buildings.get(c.homeBuildingId);
      const homeTile = homeMeta ? this.grid.getTile(homeMeta.gx, homeMeta.gz) : null;
      const serviceCov = homeTile
        ? (homeTile.healthCoverage + homeTile.policeCoverage + homeTile.fireCoverage + homeTile.parkCoverage) * 0.25
        : 0.25;
      const pollution = homeTile?.pollution ?? 0;

      // Update continuous need curves.
      updateCitizenNeeds(c.needs, {
        dtSimMinutes: simDeltaMinutes,
        activity: c.activity,
        balance: c.balance,
        policeCoverage: homeTile?.policeCoverage ?? 0.2,
        pollution,
        taxBurden,
      });

      // Health slowly drifts with hunger/pollution and recovers in clinic.
      const simHours = simDeltaMinutes / 60;
      if (c.activity === 'medical_care') {
        c.health = Math.min(100, c.health + 26 * simHours);
      } else if (c.needs.hunger < 18) {
        c.health = Math.max(15, c.health - 6.5 * simHours);
      } else if (c.health < 92) {
        c.health = Math.min(92, c.health + (1.2 - pollution * 1.4) * simHours);
      }

      const ctx: BrainWorldContext = {
        hourFloat,
        dayNumber,
        taxBurden,
        foodPrice: this.market.prices.food,
        baseFoodPrice: this.market.basePrices.food,
        inflationRate: this.market.inflationRate,
        foodShortage,
        cityApproval,
        hasCityHall: cityHall !== null,
        hasClinic: clinic !== null,
        hasMarketWithStock: bestMarketBiz !== null,
        hasParkOrCafe: parkOrCafe !== null,
        serviceCoverage: serviceCov,
        pollutionAtHome: pollution,
        emergencyHazardNear: this.services.getNearestHazard(c.x, c.z),
      };

      const intent = evaluateCitizenIntent(c, ctx);
      this.applyIntent(c, intent, cityHall?.id ?? null, clinic?.id ?? null, bestMarketBiz?.buildingId ?? null, parkOrCafe?.id ?? null);

      // Move citizen along their unified indoor<->outdoor path.
      const moveSpeed = (c.activity === 'fleeing' ? 3.8 : 2.35) * moveScale;
      let moved = 0;
      if (c.pathIndex < c.path.length) {
        const target = c.path[c.pathIndex];
        if (target) {
          const dx = target.x - c.x;
          const dy = target.y - c.y;
          const dz = target.z - c.z;
          const distXZ = Math.hypot(dx, dz);
          const stepDist = moveSpeed * realDt;
          if (distXZ <= Math.max(0.18, stepDist)) {
            moved = distXZ;
            c.x = target.x;
            c.y = target.y;
            c.z = target.z;
            c.currentBuildingId = target.buildingId;
            c.currentFloorIndex = target.floorIndex;
            c.pathIndex += 1;
            if (c.pathIndex >= c.path.length) {
              c.speed = 0;
              this.onArrivedAtDestination(c);
            }
          } else {
            const nx = dx / distXZ;
            const nz = dz / distXZ;
            moved = stepDist;
            c.x += nx * stepDist;
            c.z += nz * stepDist;
            c.y += (dy) * Math.min(1, stepDist / Math.max(0.1, distXZ));
            c.yaw = Math.atan2(nx, nz);
            c.speed = moveSpeed;
            c.posture = 'stand';
          }
        }
      } else {
        c.speed = 0;
        c.posture = activityToTargetPosture(c.activity);
        this.performStationaryActivity(c, simDeltaMinutes);
      }

      onStepDistance?.(c, moved);
      this.spatialHash.upsert(c.id, c.x, c.z, c, 0.35);

      // Look-At target: nearest neighbor within 5m for natural social head tracking.
      if (c.speed < 0.25 && c.activity !== 'sleeping') {
        const neighbor = this.spatialHash.queryNearest(c.x, c.z, 4.5, c.id);
        c.lookAtTarget = neighbor ? { x: neighbor.x, y: neighbor.item.y + 1.5, z: neighbor.z } : null;
      } else {
        c.lookAtTarget = null;
      }
    }
  }

  private applyIntent(
    c: CitizenProfile,
    intent: ReturnType<typeof evaluateCitizenIntent>,
    cityHallId: string | null,
    clinicId: string | null,
    marketId: string | null,
    socialId: string | null,
  ): void {
    switch (intent.type) {
      case 'flee_hazard': {
        if (c.activity !== 'fleeing') {
          c.activity = 'fleeing';
          c.protesting = false;
          this.slots.releaseCitizen(c.id);
          const dx = c.x - intent.hazardX;
          const dz = c.z - intent.hazardZ;
          const len = Math.hypot(dx, dz) || 1;
          c.path = this.pathfinder.buildPathToWorldPoint(
            c.currentBuildingId,
            c.currentFloorIndex,
            c.x + (dx / len) * 20,
            c.z + (dz / len) * 20,
          );
          c.pathIndex = 0;
        }
        break;
      }
      case 'go_clinic': {
        if (clinicId && c.activity !== 'commuting_clinic' && c.activity !== 'medical_care') {
          c.protesting = false;
          this.dispatchToBuildingSlot(c, clinicId, ['medical'], 'commuting_clinic');
        }
        break;
      }
      case 'protest_city_hall': {
        c.protestReason = intent.reason;
        if (cityHallId && c.activity !== 'protesting') {
          c.protesting = true;
          this.dispatchToBuildingSlot(c, cityHallId, ['protest_stage'], 'protesting');
        }
        break;
      }
      case 'sleep_home': {
        c.protesting = false;
        c.carryingBag = false;
        if (c.activity !== 'sleeping' && c.activity !== 'commuting_home') {
          this.dispatchToBuildingSlot(c, c.homeBuildingId, ['sleep', 'relax'], 'commuting_home');
        } else if (c.activity === 'commuting_home' && c.pathIndex >= c.path.length) {
          c.activity = 'sleeping';
        }
        break;
      }
      case 'breakfast_home': {
        c.protesting = false;
        if (c.activity !== 'breakfast') {
          this.dispatchToBuildingSlot(c, c.homeBuildingId, ['eat', 'relax'], 'breakfast');
        }
        break;
      }
      case 'go_work': {
        c.protesting = false;
        if (c.workBuildingId && c.activity !== 'commuting_work' && c.activity !== 'working') {
          this.dispatchToBuildingSlot(
            c,
            c.workBuildingId,
            ['cashier', 'work'],
            'commuting_work',
          );
        }
        break;
      }
      case 'go_market': {
        c.protesting = false;
        if (marketId && c.activity !== 'commuting_market' && c.activity !== 'shopping') {
          this.dispatchToBuildingSlot(c, marketId, ['shop'], 'commuting_market');
        }
        break;
      }
      case 'go_social': {
        c.protesting = false;
        if (socialId && c.activity !== 'commuting_social' && c.activity !== 'socializing') {
          this.dispatchToBuildingSlot(c, socialId, ['social'], 'commuting_social');
        }
        break;
      }
      case 'dinner_home': {
        c.protesting = false;
        if (c.activity !== 'dinner') {
          this.dispatchToBuildingSlot(c, c.homeBuildingId, ['eat', 'relax'], 'dinner');
        }
        break;
      }
      case 'relax_home': {
        c.protesting = false;
        if (c.activity !== 'relaxing' && c.activity !== 'commuting_home') {
          this.dispatchToBuildingSlot(c, c.homeBuildingId, ['relax', 'eat'], 'relaxing');
        }
        break;
      }
      default:
        break;
    }
  }

  private dispatchToBuildingSlot(
    c: CitizenProfile,
    buildingId: string,
    kinds: Parameters<InteriorSlotRegistry['findAndReserve']>[1],
    nextActivity: CitizenProfile['activity'],
  ): void {
    const slot = this.slots.findAndReserve(buildingId, kinds, c.id);
    c.activity = nextActivity;
    c.activityTimer = 0;

    if (slot) {
      c.reservedSlotId = slot.slotId;
      c.path = this.pathfinder.buildPathToSlot(
        c.x,
        c.y,
        c.z,
        c.currentBuildingId,
        c.currentFloorIndex,
        buildingId,
        slot,
      );
      c.pathIndex = 0;
    } else {
      // Fallback: stand neatly outside building front door.
      const meta = this.grid.buildings.get(buildingId);
      if (meta) {
        c.path = this.pathfinder.buildPathToWorldPoint(
          c.currentBuildingId,
          c.currentFloorIndex,
          meta.worldX + (this.rng.next() - 0.5) * 2.5,
          meta.worldZ + 4.8,
          buildingId,
        );
        c.pathIndex = 0;
      }
    }
  }

  private onArrivedAtDestination(c: CitizenProfile): void {
    const slot = c.reservedSlotId ? this.slots.getSlot(c.reservedSlotId) : undefined;
    if (slot) {
      const meta = this.grid.buildings.get(slot.buildingId);
      if (meta) {
        c.yaw = meta.rotY + slot.facingYaw;
      }
      c.posture = slot.posture;
    }

    switch (c.activity) {
      case 'commuting_work':
        c.activity = 'working';
        c.posture = slot?.posture ?? 'stand_work';
        break;
      case 'commuting_market':
        c.activity = 'shopping';
        c.posture = 'shop';
        break;
      case 'commuting_social':
        c.activity = 'socializing';
        c.posture = slot?.posture ?? 'sit';
        break;
      case 'commuting_clinic':
        c.activity = 'medical_care';
        c.posture = 'medical_rest';
        break;
      case 'commuting_home':
        c.activity = 'sleeping';
        c.carryingBag = false;
        c.posture = 'sleep';
        break;
      case 'breakfast':
        c.ateBreakfastToday = true;
        if (c.pantryFood > 0) c.pantryFood -= 1;
        c.needs.hunger = Math.min(100, c.needs.hunger + 26);
        break;
      case 'dinner':
        c.ateDinnerToday = true;
        c.carryingBag = false;
        if (c.pantryFood > 0) c.pantryFood -= 1;
        c.needs.hunger = Math.min(100, c.needs.hunger + 28);
        break;
      default:
        break;
    }
  }

  private performStationaryActivity(c: CitizenProfile, simDeltaMinutes: number): void {
    c.activityTimer += simDeltaMinutes;

    // Pay real salary once a citizen works at least 60 sim minutes in their building.
    if (c.activity === 'working' && !c.earnedToday && c.workBuildingId && c.activityTimer >= 60) {
      const taxRate = this.gov.taxes.residential;
      const result = this.market.executeSalaryPayment({
        citizenId: c.id,
        householdId: c.householdId,
        businessId: c.workBuildingId,
        grossWage: c.salaryPerShift,
        incomeTaxRate: taxRate,
        onApplyBalances: (netDelta, taxDelta, isPublic) => {
          c.balance += netDelta;
          this.gov.collectIncomeTax(taxDelta);
          if (isPublic) {
            this.gov.spend(c.salaryPerShift);
          }
        },
      });
      if (result.paid) {
        c.earnedToday = true;
      }
    }

    // Complete real grocery purchase inside market once citizen browses stall.
    if (c.activity === 'shopping' && !c.shoppedToday && c.currentBuildingId && c.activityTimer >= 12) {
      const purchase = this.market.executeRetailPurchase({
        citizenId: c.id,
        householdId: c.householdId,
        buyerBalance: c.balance,
        marketId: c.currentBuildingId,
        good: 'food',
        quantity: 2,
        salesTaxRate: this.gov.taxes.salesTax,
        onApplyBalances: (buyerDelta, govTaxDelta, subsidyCost) => {
          c.balance += buyerDelta;
          this.gov.collectSalesTax(govTaxDelta, subsidyCost);
        },
      });
      if (purchase.ok) {
        c.pantryFood += purchase.quantityBought;
        c.carryingBag = true;
        c.shoppedToday = true;
      } else {
        c.shoppedToday = true; // prevent spamming empty shelves this cycle
      }
    }
  }
}

function roleForWorkplace(typeId: string): { outfit: OutfitRole; title: string } {
  switch (typeId) {
    case 'market':
    case 'cafe':
      return { outfit: 'clerk', title: 'Dependiente' };
    case 'factory':
      return { outfit: 'factory', title: 'Operario Industrial' };
    case 'office':
      return { outfit: 'office', title: 'Analista' };
    case 'clinic':
      return { outfit: 'doctor', title: 'Medico' };
    case 'police':
      return { outfit: 'police', title: 'Oficial de Policia' };
    case 'fire_station':
      return { outfit: 'firefighter', title: 'Bombero' };
    case 'city_hall':
      return { outfit: 'official', title: 'Funcionario Municipal' };
    default:
      return { outfit: 'civilian', title: 'Tecnico' };
  }
}
