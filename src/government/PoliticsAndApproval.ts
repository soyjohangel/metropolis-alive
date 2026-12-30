import { CitizenProfile } from '../citizens/CitizenProfile';
import { EventBus } from '../core/EventBus';

export interface ElectionRecord {
  day: number;
  approval: number;
  reElected: boolean;
  turnout: number;
}

export interface PoliticsSnapshot {
  approval: number;
  protestActive: boolean;
  protestParticipants: number;
  protestReason: string | null;
  nextElectionDay: number;
  electionsHeld: ElectionRecord[];
}

/**
 * Computes democratic approval directly from every citizen's personal state,
 * tracks City Hall protest status, and conducts periodic elections.
 */
export class PoliticsAndApproval {
  public approval = 72;
  public protestActive = false;
  public protestParticipants = 0;
  public protestReason: string | null = null;
  public nextElectionDay = 5;
  public readonly electionHistory: ElectionRecord[] = [];
  private readonly eventBus: EventBus | null;

  public constructor(eventBus: EventBus | null = null, electionPeriodDays = 5) {
    this.eventBus = eventBus;
    this.nextElectionDay = electionPeriodDays;
  }

  public update(
    citizens: readonly CitizenProfile[],
    ordinanceApprovalBonus: number,
    safetyBonus: number,
    dayNumber: number,
  ): void {
    if (citizens.length > 0) {
      let sum = 0;
      let protesters = 0;
      let reason: string | null = null;
      for (const c of citizens) {
        sum += c.personalApproval;
        if (c.protesting) {
          protesters += 1;
          if (!reason && c.protestReason) {
            reason = c.protestReason;
          }
        }
      }
      const mean = sum / citizens.length;
      const target = Math.max(0, Math.min(100, mean + ordinanceApprovalBonus + safetyBonus * 0.15));
      this.approval += (target - this.approval) * 0.15;

      const wasProtesting = this.protestActive;
      this.protestParticipants = protesters;
      this.protestReason = reason;
      this.protestActive = protesters >= 2 || (protesters >= 1 && this.approval < 42);

      if (this.protestActive && !wasProtesting) {
        this.eventBus?.emit('protest:started', {
          reason: reason ?? 'Descontento ciudadano',
          participants: protesters,
          approval: this.approval,
        });
      } else if (!this.protestActive && wasProtesting) {
        this.eventBus?.emit('protest:ended', {
          approval: this.approval,
        });
      }
    }

    if (dayNumber >= this.nextElectionDay) {
      this.runElection(dayNumber, citizens.length);
    }
  }

  public runElection(dayNumber: number, citizenCount: number): ElectionRecord {
    const reElected = this.approval >= 50;
    const turnout = Math.max(40, Math.min(95, Math.round(58 + Math.abs(this.approval - 50) * 0.7)));
    const record: ElectionRecord = {
      day: dayNumber,
      approval: Math.round(this.approval),
      reElected,
      turnout,
    };
    this.electionHistory.push(record);
    this.nextElectionDay = dayNumber + 5;

    this.eventBus?.emit('election:completed', {
      day: dayNumber,
      approval: record.approval,
      reElected,
      turnout: citizenCount > 0 ? turnout : 0,
    });
    return record;
  }

  public snapshot(): PoliticsSnapshot {
    return {
      approval: this.approval,
      protestActive: this.protestActive,
      protestParticipants: this.protestParticipants,
      protestReason: this.protestReason,
      nextElectionDay: this.nextElectionDay,
      electionsHeld: this.electionHistory.slice(),
    };
  }
}
