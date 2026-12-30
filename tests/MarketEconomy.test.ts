import { describe, expect, it } from 'vitest';
import { MarketEngine } from '../src/economy/MarketEngine';

describe('MarketEconomy', () => {
  it('strictly conserves total money across salary, retail purchase, sales tax, and wholesale delivery', () => {
    const market = new MarketEngine();
    const factory = market.registerBusiness('f1', 'factory', 1);
    const shop = market.registerBusiness('m1', 'market', 1);

    let citizenWallet = 400;
    let govTreasury = 1000;

    const initialTotal = citizenWallet + govTreasury + factory.cash + shop.cash;

    // 1) Salary paid from factory to citizen with 10% income tax.
    const sal = market.executeSalaryPayment({
      citizenId: 'c1',
      householdId: 'hh1',
      businessId: 'f1',
      grossWage: 100,
      incomeTaxRate: 0.1,
      onApplyBalances: (citizenDelta, taxDelta) => {
        citizenWallet += citizenDelta;
        govTreasury += taxDelta;
      },
    });
    expect(sal.paid).toBe(true);
    expect(citizenWallet + govTreasury + factory.cash + shop.cash).toBeCloseTo(initialTotal, 5);

    // 2) Retail purchase with 8% IVA and 0% subsidy.
    const buy = market.executeRetailPurchase({
      citizenId: 'c1',
      householdId: 'hh1',
      buyerBalance: citizenWallet,
      marketId: 'm1',
      good: 'food',
      quantity: 3,
      salesTaxRate: 0.08,
      onApplyBalances: (buyerDelta, govTaxDelta, subsidyCost) => {
        citizenWallet += buyerDelta;
        govTreasury += govTaxDelta - subsidyCost;
      },
    });
    expect(buy.ok).toBe(true);
    expect(citizenWallet + govTreasury + factory.cash + shop.cash).toBeCloseTo(initialTotal, 5);

    // 3) Wholesale truck delivery factory -> market conserves money and restocks shelves.
    const beforeStock = shop.foodStock;
    const begun = market.beginTruckShipment('f1', 'm1', 'food', 10);
    expect(begun).toBe(true);
    market.completeTruckDelivery('truck_1', 'f1', 'm1', 'food', 10);
    expect(shop.foodStock).toBe(beforeStock + 10);
    expect(citizenWallet + govTreasury + factory.cash + shop.cash).toBeCloseTo(initialTotal, 5);
  });

  it('raises dynamic prices on scarcity and lowers them on oversupply', () => {
    const market = new MarketEngine();
    const factory = market.registerBusiness('f1', 'factory', 1);
    const shop = market.registerBusiness('m1', 'market', 1);

    // Scarcity scenario
    shop.foodStock = 2;
    factory.foodStock = 0;
    const startPrice = market.prices.food;
    for (let i = 0; i < 6; i += 1) {
      market.updateDynamicPrices(16);
    }
    const scarcePrice = market.prices.food;
    expect(scarcePrice).toBeGreaterThan(startPrice);

    // Oversupply scenario
    shop.foodStock = 160;
    factory.foodStock = 120;
    for (let i = 0; i < 8; i += 1) {
      market.updateDynamicPrices(16);
    }
    expect(market.prices.food).toBeLessThan(scarcePrice);
  });
});
