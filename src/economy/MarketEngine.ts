import { BusinessState, createBusinessAgent, getBusinessStockRatio, resetBusinessDailyCounters } from './BusinessAgent';
import { BuildingTypeId } from '../city/BuildingCatalog';
import { EventBus } from '../core/EventBus';
import { HouseholdFinanceTracker } from './HouseholdFinance';

export interface MarketPrices {
  food: number;
  goods: number;
  energy: number;
  rent: number;
}

export interface EconomySnapshot {
  prices: MarketPrices;
  basePrices: MarketPrices;
  inflationRate: number;
  totalMarketFood: number;
  totalMarketGoods: number;
  totalFactoryFood: number;
  totalFactoryGoods: number;
  dailySalesVolume: number;
  dailyTransactions: number;
  priceHistoryFood: number[];
  priceHistoryGoods: number[];
  foodShortage: boolean;
}

export interface PurchaseResult {
  ok: boolean;
  unitPrice: number;
  subtotal: number;
  salesTax: number;
  totalCharged: number;
  quantityBought: number;
}

/**
 * Circular market simulation coupling real inventory, supply/demand dynamic
 * prices, inflation rate, factory->market wholesale logistics, sales taxes,
 * and strict monetary conservation across citizens, businesses, and treasury.
 */
export class MarketEngine {
  public readonly businesses = new Map<string, BusinessState>();
  public readonly householdFinance = new HouseholdFinanceTracker();
  public readonly basePrices: MarketPrices = {
    food: 16,
    goods: 28,
    energy: 1.2,
    rent: 14,
  };
  public readonly prices: MarketPrices = { ...this.basePrices };
  public inflationRate = 0; // percentage e.g. 0.04 = +4%
  public dailySalesVolume = 0;
  public dailyTransactions = 0;
  public readonly priceHistoryFood: number[] = [16];
  public readonly priceHistoryGoods: number[] = [28];

  private readonly eventBus: EventBus | null;
  private demandAccumulatorFood = 0;
  private demandAccumulatorGoods = 0;
  private foodSubsidyDiscount = 0; // set by ordinance (0..0.35)

  public constructor(eventBus: EventBus | null = null) {
    this.eventBus = eventBus;
  }

  public setFoodSubsidyDiscount(discountFraction: number): void {
    this.foodSubsidyDiscount = Math.max(0, Math.min(0.45, discountFraction));
  }

  public registerBusiness(buildingId: string, typeId: BuildingTypeId, level = 1): BusinessState {
    const existing = this.businesses.get(buildingId);
    if (existing) return existing;
    const state = createBusinessAgent(buildingId, typeId, level);
    this.businesses.set(buildingId, state);
    return state;
  }

  public unregisterBusiness(buildingId: string): void {
    this.businesses.delete(buildingId);
  }

  public getBusiness(buildingId: string): BusinessState | undefined {
    return this.businesses.get(buildingId);
  }

  public getTotalMarketStock(good: 'food' | 'goods'): number {
    let sum = 0;
    for (const b of this.businesses.values()) {
      if (b.category === 'market' || b.category === 'cafe') {
        sum += good === 'food' ? b.foodStock : b.goodsStock;
      }
    }
    return sum;
  }

  public getTotalFactoryStock(good: 'food' | 'goods'): number {
    let sum = 0;
    for (const b of this.businesses.values()) {
      if (b.category === 'factory') {
        sum += good === 'food' ? b.foodStock : b.goodsStock;
      }
    }
    return sum;
  }

  public isFoodShortage(): boolean {
    const markets = Array.from(this.businesses.values()).filter((b) => b.category === 'market');
    if (markets.length === 0) return true;
    return this.getTotalMarketStock('food') <= 4;
  }

  public findBestMarketForPurchase(good: 'food' | 'goods' = 'food'): BusinessState | null {
    let best: BusinessState | null = null;
    let bestStock = -1;
    for (const b of this.businesses.values()) {
      if (b.category !== 'market' && b.category !== 'cafe') continue;
      const avail = good === 'food' ? b.foodStock : b.goodsStock;
      if (avail > 0 && avail > bestStock) {
        bestStock = avail;
        best = b;
      }
    }
    return best;
  }

  /**
   * Executes a real retail purchase conserving total money:
   *   buyer -= (subtotal + salesTax)
   *   business.cash += subtotal (plus subsidy reimbursement from government)
   *   government receives salesTax - subsidyCost
   */
  public executeRetailPurchase(params: {
    citizenId: string;
    householdId: string;
    buyerBalance: number;
    marketId: string;
    good: 'food' | 'goods';
    quantity: number;
    salesTaxRate: number;
    onApplyBalances: (buyerDelta: number, govTaxDelta: number, subsidyCost: number) => void;
  }): PurchaseResult {
    const market = this.businesses.get(params.marketId);
    if (!market || (market.category !== 'market' && market.category !== 'cafe')) {
      return { ok: false, unitPrice: this.prices[params.good], subtotal: 0, salesTax: 0, totalCharged: 0, quantityBought: 0 };
    }
    const available = params.good === 'food' ? market.foodStock : market.goodsStock;
    const qty = Math.min(Math.max(1, Math.floor(params.quantity)), available);
    if (qty <= 0) {
      if (params.good === 'food') this.demandAccumulatorFood += params.quantity;
      else this.demandAccumulatorGoods += params.quantity;
      return { ok: false, unitPrice: this.prices[params.good], subtotal: 0, salesTax: 0, totalCharged: 0, quantityBought: 0 };
    }

    const baseUnit = this.prices[params.good];
    const subtotal = baseUnit * qty;
    const subsidyAmount = params.good === 'food' ? subtotal * this.foodSubsidyDiscount : 0;
    const buyerSubtotal = subtotal - subsidyAmount;
    const salesTax = buyerSubtotal * Math.max(0, params.salesTaxRate);
    const totalCharged = buyerSubtotal + salesTax;

    if (params.buyerBalance < totalCharged) {
      return { ok: false, unitPrice: baseUnit, subtotal: 0, salesTax: 0, totalCharged: 0, quantityBought: 0 };
    }

    // Strict monetary conservation:
    // Citizen pays (subtotal - subsidy + salesTax), business gets full subtotal,
    // government gets (salesTax - subsidy).
    if (params.good === 'food') {
      market.foodStock -= qty;
      this.demandAccumulatorFood += qty;
    } else {
      market.goodsStock -= qty;
      this.demandAccumulatorGoods += qty;
    }
    market.cash += subtotal;
    market.totalSalesToday += subtotal;

    params.onApplyBalances(-totalCharged, salesTax, subsidyAmount);
    this.householdFinance.recordPurchase(params.householdId, totalCharged, salesTax, params.good === 'food' ? qty : 0);

    this.dailySalesVolume += totalCharged;
    this.dailyTransactions += 1;

    this.eventBus?.emit('purchase:completed', {
      citizenId: params.citizenId,
      businessId: market.buildingId,
      good: params.good,
      quantity: qty,
      unitPrice: baseUnit,
      totalPaid: totalCharged,
      salesTax,
    });

    return {
      ok: true,
      unitPrice: baseUnit,
      subtotal,
      salesTax,
      totalCharged,
      quantityBought: qty,
    };
  }

  /**
   * Pays a worker salary from business cash (or government treasury if public).
   * Strictly conserves money: gross = net + incomeTax.
   */
  public executeSalaryPayment(params: {
    citizenId: string;
    householdId: string;
    businessId: string;
    grossWage: number;
    incomeTaxRate: number;
    onApplyBalances: (citizenNetDelta: number, govTaxDelta: number, isPublicEmployer: boolean) => void;
  }): { paid: boolean; netAmount: number; incomeTax: number } {
    const biz = this.businesses.get(params.businessId);
    const isPublic = !biz || biz.category === 'public';
    let gross = Math.max(0, params.grossWage);

    if (biz && !isPublic) {
      gross = Math.min(gross, biz.cash);
      if (gross < 1) {
        return { paid: false, netAmount: 0, incomeTax: 0 };
      }
      biz.cash -= gross;
      biz.totalWagesPaidToday += gross;
    }

    const incomeTax = gross * Math.max(0, Math.min(0.65, params.incomeTaxRate));
    const netAmount = gross - incomeTax;
    params.onApplyBalances(netAmount, incomeTax, isPublic);
    this.householdFinance.recordIncome(params.householdId, netAmount, incomeTax);

    this.eventBus?.emit('salary:paid', {
      citizenId: params.citizenId,
      businessId: params.businessId,
      grossAmount: gross,
      incomeTax,
      netAmount,
    });

    return { paid: true, netAmount, incomeTax };
  }

  /**
   * Identifies markets needing restock and pairs them with a factory that has
   * wholesale inventory available to dispatch via a physical cargo truck.
   */
  public findPendingRestockOrder(): {
    factoryId: string;
    marketId: string;
    good: 'food' | 'goods';
    quantity: number;
  } | null {
    const markets = Array.from(this.businesses.values()).filter(
      (b) => b.category === 'market' && !b.truckInTransit,
    );
    const factories = Array.from(this.businesses.values()).filter((b) => b.category === 'factory');
    if (markets.length === 0 || factories.length === 0) return null;

    for (const m of markets) {
      const wantFood = m.foodStock < m.maxFoodStock * 0.55;
      const wantGoods = m.goodsStock < m.maxGoodsStock * 0.45;
      if (!wantFood && !wantGoods) continue;
      const good: 'food' | 'goods' = wantFood ? 'food' : 'goods';
      const batch = good === 'food' ? Math.min(18, m.maxFoodStock - m.foodStock) : Math.min(10, m.maxGoodsStock - m.goodsStock);
      if (batch < 4) continue;

      for (const f of factories) {
        const fAvail = good === 'food' ? f.foodStock : f.goodsStock;
        if (fAvail >= 4) {
          const qty = Math.min(batch, fAvail);
          const wholesaleUnit = this.prices[good] * 0.52;
          if (m.cash >= wholesaleUnit * qty) {
            return { factoryId: f.buildingId, marketId: m.buildingId, good, quantity: qty };
          }
        }
      }
    }
    return null;
  }

  /** Reserves inventory on the factory when a cargo truck departs. */
  public beginTruckShipment(factoryId: string, marketId: string, good: 'food' | 'goods', quantity: number): boolean {
    const f = this.businesses.get(factoryId);
    const m = this.businesses.get(marketId);
    if (!f || !m || m.truckInTransit) return false;
    const avail = good === 'food' ? f.foodStock : f.goodsStock;
    if (avail < quantity) return false;
    if (good === 'food') f.foodStock -= quantity;
    else f.goodsStock -= quantity;
    m.truckInTransit = true;
    return true;
  }

  /** Completes delivery on truck arrival: market pays wholesale to factory & stocks shelves! */
  public completeTruckDelivery(
    truckId: string,
    factoryId: string,
    marketId: string,
    good: 'food' | 'goods',
    quantity: number,
  ): void {
    const f = this.businesses.get(factoryId);
    const m = this.businesses.get(marketId);
    if (m) {
      m.truckInTransit = false;
      if (good === 'food') m.foodStock = Math.min(m.maxFoodStock, m.foodStock + quantity);
      else m.goodsStock = Math.min(m.maxGoodsStock, m.goodsStock + quantity);
    }
    const wholesaleTotal = this.prices[good] * 0.52 * quantity;
    if (f && m) {
      const paid = Math.min(wholesaleTotal, m.cash);
      m.cash -= paid;
      m.totalWholesalePaidToday += paid;
      f.cash += paid;
      f.totalSalesToday += paid;
      this.eventBus?.emit('delivery:completed', {
        truckId,
        factoryId,
        marketId,
        good,
        quantity,
        wholesaleTotal: paid,
      });
    }
  }

  /**
   * Recomputes dynamic equilibrium prices from real supply/demand balance.
   * Scarcity drives prices up; oversupply pulls prices back down smoothly.
   */
  public updateDynamicPrices(population: number, recordHistory = false): void {
    const pop = Math.max(4, population);

    const foodSupply = this.getTotalMarketStock('food') + this.getTotalFactoryStock('food') * 0.25;
    const targetFoodSupply = pop * 2.2;
    const foodRatio = targetFoodSupply / Math.max(1, foodSupply);
    const foodDemandBoost = this.demandAccumulatorFood / pop;
    const desiredFood = this.basePrices.food * Math.max(0.68, Math.min(2.15, 0.72 + foodRatio * 0.34 + foodDemandBoost * 0.08));
    this.prices.food = round2(this.prices.food + (desiredFood - this.prices.food) * 0.28);

    const goodsSupply = this.getTotalMarketStock('goods') + this.getTotalFactoryStock('goods') * 0.25;
    const targetGoodsSupply = pop * 1.4;
    const goodsRatio = targetGoodsSupply / Math.max(1, goodsSupply);
    const desiredGoods = this.basePrices.goods * Math.max(0.72, Math.min(2.0, 0.76 + goodsRatio * 0.3 + this.demandAccumulatorGoods * 0.04));
    this.prices.goods = round2(this.prices.goods + (desiredGoods - this.prices.goods) * 0.28);

    this.inflationRate =
      ((this.prices.food / this.basePrices.food + this.prices.goods / this.basePrices.goods) * 0.5) - 1;

    this.demandAccumulatorFood *= 0.65;
    this.demandAccumulatorGoods *= 0.65;

    if (recordHistory) {
      this.priceHistoryFood.push(this.prices.food);
      this.priceHistoryGoods.push(this.prices.goods);
      if (this.priceHistoryFood.length > 24) this.priceHistoryFood.shift();
      if (this.priceHistoryGoods.length > 24) this.priceHistoryGoods.shift();
    }
  }

  public getTotalBusinessCash(): number {
    let sum = 0;
    for (const b of this.businesses.values()) {
      sum += b.cash;
    }
    return sum;
  }

  public getStockRatioForBuilding(buildingId: string): number {
    const b = this.businesses.get(buildingId);
    return b ? getBusinessStockRatio(b) : 1;
  }

  public closeDay(): void {
    this.dailySalesVolume = 0;
    this.dailyTransactions = 0;
    for (const b of this.businesses.values()) {
      resetBusinessDailyCounters(b);
    }
    this.householdFinance.resetDaily();
  }

  public snapshot(): EconomySnapshot {
    return {
      prices: { ...this.prices },
      basePrices: { ...this.basePrices },
      inflationRate: this.inflationRate,
      totalMarketFood: this.getTotalMarketStock('food'),
      totalMarketGoods: this.getTotalMarketStock('goods'),
      totalFactoryFood: this.getTotalFactoryStock('food'),
      totalFactoryGoods: this.getTotalFactoryStock('goods'),
      dailySalesVolume: this.dailySalesVolume,
      dailyTransactions: this.dailyTransactions,
      priceHistoryFood: this.priceHistoryFood.slice(),
      priceHistoryGoods: this.priceHistoryGoods.slice(),
      foodShortage: this.isFoodShortage(),
    };
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
