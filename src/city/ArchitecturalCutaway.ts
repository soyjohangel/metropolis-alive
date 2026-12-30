export type CutawayFloorSelection = 'auto' | 'full' | 0 | 1 | 2;

export interface CutawayTargetInfo {
  buildingId: string;
  baseY: number;
  floorCount: number;
  floorHeight: number;
  worldX: number;
  worldZ: number;
}

export interface CutawayComputedState {
  buildingId: string;
  active: boolean;
  fade: number; // 0 = closed exterior, 1 = fully opened cutaway
  cutHeight: number;
  visibleMaxFloor: number;
  selectedFloorMode: CutawayFloorSelection;
}

const TRANSITION_DURATION_SECONDS = 0.35;

/**
 * Pure simulation controller calculating architectural cutaway slice heights
 * and smooth 0.35s transitions from camera distance, selected building,
 * followed citizen location, and manual floor controls (PB / P1 / P2 / Completo).
 */
export class ArchitecturalCutawayController {
  private readonly targets = new Map<string, CutawayTargetInfo>();
  private readonly fadeProgress = new Map<string, number>();
  private selectedBuildingId: string | null = null;
  private followedBuildingId: string | null = null;
  private followedFloorIndex = 0;
  private manualFloorMode: CutawayFloorSelection = 'auto';
  private readonly autoOpenDistance: number;

  public constructor(autoOpenDistance = 26) {
    this.autoOpenDistance = autoOpenDistance;
  }

  public registerBuilding(info: CutawayTargetInfo): void {
    this.targets.set(info.buildingId, info);
    if (!this.fadeProgress.has(info.buildingId)) {
      this.fadeProgress.set(info.buildingId, 0);
    }
  }

  public unregisterBuilding(buildingId: string): void {
    this.targets.delete(buildingId);
    this.fadeProgress.delete(buildingId);
    if (this.selectedBuildingId === buildingId) {
      this.selectedBuildingId = null;
      this.manualFloorMode = 'auto';
    }
    if (this.followedBuildingId === buildingId) {
      this.followedBuildingId = null;
    }
  }

  public setSelectedBuilding(buildingId: string | null): void {
    if (this.selectedBuildingId !== buildingId) {
      this.selectedBuildingId = buildingId;
      this.manualFloorMode = 'auto';
    }
  }

  public getSelectedBuildingId(): string | null {
    return this.selectedBuildingId;
  }

  public setFollowedCitizenBuilding(buildingId: string | null, floorIndex = 0): void {
    this.followedBuildingId = buildingId;
    this.followedFloorIndex = Math.max(0, floorIndex);
  }

  public getFollowedBuildingId(): string | null {
    return this.followedBuildingId;
  }

  public setFloorSelection(mode: CutawayFloorSelection): void {
    this.manualFloorMode = mode;
  }

  public getFloorSelection(): CutawayFloorSelection {
    return this.manualFloorMode;
  }

  public getFloorLabel(mode: CutawayFloorSelection): string {
    if (mode === 'auto') return 'Auto';
    if (mode === 'full') return 'Completo';
    if (mode === 0) return 'PB';
    return `P${mode}`;
  }

  /**
   * Steps fade curves smoothly toward desired cutaway targets and returns
   * computed slice heights per registered building.
   */
  public update(
    dt: number,
    cameraTargetX: number,
    cameraTargetZ: number,
    cameraDistance: number,
  ): Map<string, CutawayComputedState> {
    const step = dt / TRANSITION_DURATION_SECONDS;
    const out = new Map<string, CutawayComputedState>();

    // Determine closest building within auto-zoom cutaway threshold.
    let nearestId: string | null = null;
    let nearestDistSq = 13.5 * 13.5;
    if (cameraDistance <= this.autoOpenDistance) {
      for (const target of this.targets.values()) {
        const dx = target.worldX - cameraTargetX;
        const dz = target.worldZ - cameraTargetZ;
        const dSq = dx * dx + dz * dz;
        if (dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearestId = target.buildingId;
        }
      }
    }

    for (const target of this.targets.values()) {
      const isSelected = target.buildingId === this.selectedBuildingId;
      const isFollowed = target.buildingId === this.followedBuildingId;
      const isZoomNear = target.buildingId === nearestId;

      let shouldOpen = false;
      let targetFloor = target.floorCount - 1;

      if (isSelected) {
        if (this.manualFloorMode === 'full') {
          shouldOpen = false;
        } else if (this.manualFloorMode === 'auto') {
          shouldOpen = true;
          targetFloor = isFollowed
            ? Math.min(this.followedFloorIndex, target.floorCount - 1)
            : 0;
        } else {
          shouldOpen = true;
          targetFloor = Math.min(this.manualFloorMode, target.floorCount - 1);
        }
      } else if (isFollowed) {
        shouldOpen = true;
        targetFloor = Math.min(this.followedFloorIndex, target.floorCount - 1);
      } else if (isZoomNear) {
        shouldOpen = true;
        targetFloor = 0;
      }

      const prevFade = this.fadeProgress.get(target.buildingId) ?? 0;
      const desired = shouldOpen ? 1 : 0;
      const nextFade =
        desired > prevFade
          ? Math.min(desired, prevFade + step)
          : Math.max(desired, prevFade - step);
      this.fadeProgress.set(target.buildingId, nextFade);

      const closedHeight = target.baseY + target.floorCount * target.floorHeight + 8.0;
      const sliceY = target.baseY + (targetFloor + 1) * target.floorHeight - 0.35;
      const cutHeight = closedHeight + (sliceY - closedHeight) * smoothstep01(nextFade);

      out.set(target.buildingId, {
        buildingId: target.buildingId,
        active: nextFade > 0.01,
        fade: nextFade,
        cutHeight,
        visibleMaxFloor: nextFade > 0.2 ? targetFloor : target.floorCount - 1,
        selectedFloorMode: isSelected ? this.manualFloorMode : 'auto',
      });
    }

    return out;
  }

  public getFade(buildingId: string): number {
    return this.fadeProgress.get(buildingId) ?? 0;
  }
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}
