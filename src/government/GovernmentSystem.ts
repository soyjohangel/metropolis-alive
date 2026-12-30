import { BUILDING_CATALOG } from '../city/BuildingCatalog';
import { GridMap } from '../city/GridMap';
import { EventBus } from '../core/EventBus';
import {
  CombinedOrdinanceEffects,
  computeOrdinanceEffects,
  ORDINANCE_CATALOG,
  OrdinanceId,
} from './Ordinances';

export interface TaxRates {
  residential: number; // [0.02..0.35]
  commercial: number;
  industrial: number;
  salesTax: number; // IVA [0.00..0.28]
}

export interface GovernmentSnapshot {
  treasury: number;
  debt: number;
  dailyTaxRevenue: number;
  dailySalesTax: number;
  dailyExpenses: number;
  dailyBalance: number;
  serviceBudgetFactor: number; // [0.5..1.5]
  taxes: TaxRates;
  activeOrdinances: OrdinanceId[];
}

/**
 * Municipal government managing treasury, sector tax rates (Res/Com/Ind/IVA),
 * service upkeep budgets, ordinances, and municipal bond debt.
 */
export class GovernmentSystem {
  public treasury: number;
  public debt = 0;
  public readonly taxes: TaxRates = {
    residential: 0.11,
    commercial: 0.12,
    industrial: 0.14,
    salesTax: 0.08,
  };
  public serviceBudgetFactor = 1.0;
  public readonly activeOrdinances = new Set<OrdinanceId>();

  public dailyIncomeTaxCollected = 0;
  public dailySalesTaxCollected = 0;
  public dailySubsidySpent = 0;
  public dailyLastBalance = 0;
  public dailyLastRevenue = 0;
  public dailyLastExpenses = 0;

  private readonly eventBus: EventBus | null;

  public constructor(initialTreasury = 14500, eventBus: EventBus | null = null) {
    this.treasury = initialTreasury;
    this.eventBus = eventBus;
  }

  public getOrdinanceEffects(): CombinedOrdinanceEffects {
    return computeOrdinanceEffects(this.activeOrdinances);
  }

  public setTaxRate(sector: keyof TaxRates, rate: number): void {
    const maxRate = sector === 'salesTax' ? 0.28 : 0.35;
    const minRate = sector === 'salesTax' ? 0.0 : 0.02;
    this.taxes[sector] = Math.max(minRate, Math.min(maxRate, rate));
  }

  public toggleOrdinance(id: OrdinanceId): boolean {
    const def = ORDINANCE_CATALOG[id];
    let nowActive: boolean;
    if (this.activeOrdinances.has(id)) {
      this.activeOrdinances.delete(id);
      nowActive = false;
    } else {
      this.activeOrdinances.add(id);
      nowActive = true;
    }
    this.eventBus?.emit('ordinance:toggled', {
      ordinanceId: id,
      active: nowActive,
      label: def.label,
    });
    return nowActive;
  }

  public issueBond(amount = 5000): void {
    const clean = Math.max(0, amount);
    this.treasury += clean;
    this.debt += clean;
  }

  public repayDebt(amount = 2500): number {
    const paid = Math.min(Math.max(0, amount), this.debt, Math.max(0, this.treasury));
    this.treasury -= paid;
    this.debt -= paid;
    return paid;
  }

  public canAfford(cost: number): boolean {
    return this.treasury >= cost;
  }

  public spend(cost: number): boolean {
    if (cost <= 0) return true;
    this.treasury -= cost;
    return true;
  }

  public collectIncomeTax(amount: number): void {
    if (amount <= 0) return;
    this.treasury += amount;
    this.dailyIncomeTaxCollected += amount;
  }

  public collectSalesTax(amount: number, subsidyCost = 0): void {
    if (amount > 0) {
      this.treasury += amount;
      this.dailySalesTaxCollected += amount;
    }
    if (subsidyCost > 0) {
      this.treasury -= subsidyCost;
      this.dailySubsidySpent += subsidyCost;
    }
  }

  public computeAverageTaxBurden(): number {
    return (
      this.taxes.residential * 0.4 +
      this.taxes.salesTax * 0.35 +
      this.taxes.commercial * 0.15 +
      this.taxes.industrial * 0.1
    );
  }

  /**
   * Computes daily municipal upkeep across public buildings, ordinances,
   * property taxes by sector, and debt interest; updates treasury balance.
   */
  public closeFiscalDay(grid: GridMap, population: number): {
    revenue: number;
    expenses: number;
    balance: number;
  } {
    let propRes = 0;
    let propCom = 0;
    let propInd = 0;
    let upkeep = 0;

    for (const b of grid.buildings.values()) {
      const def = BUILDING_CATALOG[b.typeId];
      const levelMult = 1 + (b.level - 1) * 0.35;
      if (def.category === 'residential') propRes += 28 * levelMult;
      else if (def.category === 'commercial') propCom += 65 * levelMult;
      else if (def.category === 'industrial') propInd += 82 * levelMult;
      if (def.isPublicBuilding) upkeep += def.dailyUpkeep;
    }

    const resTax = propRes * (this.taxes.residential / 0.1);
    const comTax = propCom * (this.taxes.commercial / 0.1);
    const indTax = propInd * (this.taxes.industrial / 0.1);
    const ordEffects = this.getOrdinanceEffects();
    const ordRevenue = ordEffects.dailyNetFiscal > 0 ? ordEffects.dailyNetFiscal : 0;
    const ordCost = ordEffects.dailyNetFiscal < 0 ? -ordEffects.dailyNetFiscal : 0;
    const debtInterest = this.debt * 0.015;
    const scaledUpkeep = upkeep * this.serviceBudgetFactor;

    const endOfDayPropTaxes = resTax + comTax + indTax + ordRevenue;
    const totalExpenses = scaledUpkeep + ordCost + debtInterest;
    const netDelta = endOfDayPropTaxes - totalExpenses;
    this.treasury += netDelta;

    const totalRevenueReported =
      endOfDayPropTaxes + this.dailyIncomeTaxCollected + this.dailySalesTaxCollected;
    const totalExpensesReported = totalExpenses + this.dailySubsidySpent;
    const balance = totalRevenueReported - totalExpensesReported;

    this.dailyLastRevenue = totalRevenueReported;
    this.dailyLastExpenses = totalExpensesReported;
    this.dailyLastBalance = balance;

    // Slight reset of intraday counters after snapshot.
    this.dailyIncomeTaxCollected = 0;
    this.dailySalesTaxCollected = 0;
    this.dailySubsidySpent = 0;

    void population;
    return { revenue: totalRevenueReported, expenses: totalExpensesReported, balance };
  }

  public snapshot(): GovernmentSnapshot {
    return {
      treasury: this.treasury,
      debt: this.debt,
      dailyTaxRevenue: this.dailyLastRevenue,
      dailySalesTax: this.dailySalesTaxCollected,
      dailyExpenses: this.dailyLastExpenses,
      dailyBalance: this.dailyLastBalance,
      serviceBudgetFactor: this.serviceBudgetFactor,
      taxes: { ...this.taxes },
      activeOrdinances: Array.from(this.activeOrdinances),
    };
  }

  public restore(snap: GovernmentSnapshot): void {
    this.treasury = snap.treasury;
    this.debt = snap.debt;
    this.serviceBudgetFactor = snap.serviceBudgetFactor;
    this.taxes.residential = snap.taxes.residential;
    this.taxes.commercial = snap.taxes.commercial;
    this.taxes.industrial = snap.taxes.industrial;
    this.taxes.salesTax = snap.taxes.salesTax;
    this.activeOrdinances.clear();
    for (const id of snap.activeOrdinances) {
      this.activeOrdinances.add(id);
    }
  }
}
