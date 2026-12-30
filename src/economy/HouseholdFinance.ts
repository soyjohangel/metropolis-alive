export interface HouseholdLedger {
  householdId: string;
  incomeToday: number;
  expensesToday: number;
  taxesPaidToday: number;
  foodBoughtToday: number;
  rentCostDaily: number;
}

export class HouseholdFinanceTracker {
  private readonly ledgers = new Map<string, HouseholdLedger>();

  public ensureHousehold(householdId: string, rentCostDaily = 14): HouseholdLedger {
    let ledger = this.ledgers.get(householdId);
    if (!ledger) {
      ledger = {
        householdId,
        incomeToday: 0,
        expensesToday: 0,
        taxesPaidToday: 0,
        foodBoughtToday: 0,
        rentCostDaily,
      };
      this.ledgers.set(householdId, ledger);
    }
    return ledger;
  }

  public recordIncome(householdId: string, netAmount: number, incomeTax: number): void {
    const l = this.ensureHousehold(householdId);
    l.incomeToday += netAmount;
    l.taxesPaidToday += incomeTax;
  }

  public recordPurchase(householdId: string, totalPaid: number, salesTax: number, foodQty: number): void {
    const l = this.ensureHousehold(householdId);
    l.expensesToday += totalPaid;
    l.taxesPaidToday += salesTax;
    l.foodBoughtToday += foodQty;
  }

  public getLedger(householdId: string): HouseholdLedger | undefined {
    return this.ledgers.get(householdId);
  }

  public getSummary(): {
    households: number;
    avgIncome: number;
    avgExpenses: number;
    avgTaxes: number;
  } {
    const count = this.ledgers.size;
    if (count === 0) {
      return { households: 0, avgIncome: 0, avgExpenses: 0, avgTaxes: 0 };
    }
    let inc = 0;
    let exp = 0;
    let tax = 0;
    for (const l of this.ledgers.values()) {
      inc += l.incomeToday;
      exp += l.expensesToday;
      tax += l.taxesPaidToday;
    }
    return {
      households: count,
      avgIncome: inc / count,
      avgExpenses: exp / count,
      avgTaxes: tax / count,
    };
  }

  public resetDaily(): void {
    for (const l of this.ledgers.values()) {
      l.incomeToday = 0;
      l.expensesToday = 0;
      l.taxesPaidToday = 0;
      l.foodBoughtToday = 0;
    }
  }
}
