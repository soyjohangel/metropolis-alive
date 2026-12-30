export type UrbanEventMap = {
  'purchase:completed': {
    citizenId: string;
    businessId: string;
    good: 'food' | 'goods';
    quantity: number;
    unitPrice: number;
    totalPaid: number;
    salesTax: number;
  };
  'delivery:completed': {
    truckId: string;
    factoryId: string;
    marketId: string;
    good: 'food' | 'goods';
    quantity: number;
    wholesaleTotal: number;
  };
  'salary:paid': {
    citizenId: string;
    businessId: string;
    grossAmount: number;
    incomeTax: number;
    netAmount: number;
  };
  'building:constructed': {
    buildingId: string;
    typeId: string;
    gridX: number;
    gridZ: number;
    cost: number;
  };
  'building:demolished': {
    buildingId: string;
    typeId: string;
    worldX: number;
    worldY: number;
    worldZ: number;
    width: number;
    height: number;
    depth: number;
  };
  'building:evolved': {
    buildingId: string;
    typeId: string;
    oldLevel: number;
    newLevel: number;
  };
  'emergency:created': {
    id: string;
    kind: 'fire' | 'crime' | 'medical';
    buildingId: string;
    worldX: number;
    worldZ: number;
  };
  'emergency:resolved': {
    id: string;
    kind: 'fire' | 'crime' | 'medical';
    buildingId: string;
  };
  'protest:started': {
    reason: string;
    participants: number;
    approval: number;
  };
  'protest:ended': {
    approval: number;
  };
  'election:completed': {
    day: number;
    approval: number;
    reElected: boolean;
    turnout: number;
  };
  'ordinance:toggled': {
    ordinanceId: string;
    active: boolean;
    label: string;
  };
  'economy:day_closed': {
    day: number;
    treasury: number;
    dailyBalance: number;
    foodPrice: number;
    goodsPrice: number;
    inflationRate: number;
  };
  'citizen:health_crisis': {
    citizenId: string;
    health: number;
  };
  'ui:notify': {
    level: 'info' | 'warning' | 'alert' | 'success';
    title: string;
    message: string;
  };
};

export type UrbanEventKey = keyof UrbanEventMap;
export type UrbanEventListener<K extends UrbanEventKey> = (payload: UrbanEventMap[K]) => void;

/**
 * Typed publish/subscribe event bus decoupling simulation domains, audio,
 * demolition VFX, and HUD notifications.
 */
export class EventBus {
  private readonly listeners = new Map<UrbanEventKey, Set<(payload: unknown) => void>>();
  private readonly recentLog: Array<{ key: UrbanEventKey; payload: unknown; timestamp: number }> = [];
  private readonly maxLogEntries = 120;

  public on<K extends UrbanEventKey>(key: K, listener: UrbanEventListener<K>): () => void {
    let bucket = this.listeners.get(key);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(key, bucket);
    }
    const wrapped = listener as (payload: unknown) => void;
    bucket.add(wrapped);
    return () => {
      bucket?.delete(wrapped);
    };
  }

  public emit<K extends UrbanEventKey>(key: K, payload: UrbanEventMap[K]): void {
    this.recentLog.push({ key, payload, timestamp: Date.now() });
    if (this.recentLog.length > this.maxLogEntries) {
      this.recentLog.shift();
    }
    const bucket = this.listeners.get(key);
    if (!bucket || bucket.size === 0) {
      return;
    }
    for (const listener of bucket) {
      listener(payload);
    }
  }

  public getRecentEvents(): ReadonlyArray<{ key: UrbanEventKey; payload: unknown; timestamp: number }> {
    return this.recentLog;
  }

  public clear(): void {
    this.listeners.clear();
    this.recentLog.length = 0;
  }
}
