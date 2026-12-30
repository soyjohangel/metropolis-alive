import { BuildingTypeId } from '../city/BuildingCatalog';
import { ClockSnapshot } from '../core/Clock';
import { QualityPresetId } from '../core/QualityConfig';
import { GovernmentSnapshot } from '../government/GovernmentSystem';

export interface SavedCityTile {
  gx: number;
  gz: number;
  kind: 'road' | 'bridge';
}

export interface SavedBuilding {
  id: string;
  typeId: BuildingTypeId;
  gx: number;
  gz: number;
  rotY: number;
  level: 1 | 2 | 3;
  daysAtLevel: number;
  constructedDay: number;
}

export interface CitySaveDataV1 {
  version: 1;
  savedAt: string;
  clock: ClockSnapshot;
  qualityPreset: QualityPresetId;
  government: GovernmentSnapshot;
  roads: SavedCityTile[];
  buildings: SavedBuilding[];
}

const STORAGE_KEY = 'metropolis_alive_save_v1';

/**
 * Versioned persistence layer for saving/loading cities in localStorage
 * and exporting/importing portable JSON snapshots.
 */
export class SaveManager {
  public saveToLocalStorage(data: CitySaveDataV1): boolean {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  public loadFromLocalStorage(): CitySaveDataV1 | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return this.parseAndValidate(raw);
    } catch {
      return null;
    }
  }

  public exportToJsonFile(data: CitySaveDataV1): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `metropolis-alive-dia-${data.clock.dayCount}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  public parseAndValidate(jsonText: string): CitySaveDataV1 | null {
    try {
      const parsed = JSON.parse(jsonText) as Partial<CitySaveDataV1>;
      if (parsed.version !== 1 || !parsed.clock || !parsed.government || !Array.isArray(parsed.buildings) || !Array.isArray(parsed.roads)) {
        return null;
      }
      return parsed as CitySaveDataV1;
    } catch {
      return null;
    }
  }

  public hasSave(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) !== null;
    } catch {
      return false;
    }
  }
}
