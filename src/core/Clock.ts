export type SimulationSpeed = 0 | 1 | 2 | 4;

export interface ClockSnapshot {
  totalMinutes: number;
  speed: SimulationSpeed;
  dayCount: number;
  simMinutesPerRealSecond: number;
}

export interface TimeOfDayInfo {
  minute: number;
  hour: number;
  day: number;
  month: number;
  year: number;
  hourFloat: number;
  dayFraction: number;
  formattedTime: string;
  formattedDate: string;
  phase: 'night' | 'dawn' | 'day' | 'dusk';
}

const MINUTES_PER_DAY = 1440;
const DAYS_PER_MONTH = 30;
const MONTHS_PER_YEAR = 12;

/**
 * Simulation clock driving the 24-hour urban cycle, fixed-timestep physics
 * accumulator, speed multiplier (pause/1x/2x/4x), and calendar rollovers.
 */
export class Clock {
  private totalMinutes: number;
  private speed: SimulationSpeed = 1;
  private readonly simMinutesPerRealSecond: number;
  private readonly fixedPhysicsDt: number;
  private accumulator = 0;
  private realElapsedSeconds = 0;
  private lastDayIndex: number;
  private lastHourIndex: number;

  public constructor(options?: {
    initialHourFloat?: number;
    initialDay?: number;
    simMinutesPerRealSecond?: number;
    fixedPhysicsDt?: number;
  }) {
    const startHour = options?.initialHourFloat ?? 8.25;
    const startDay = Math.max(1, options?.initialDay ?? 1);
    this.simMinutesPerRealSecond = options?.simMinutesPerRealSecond ?? 4.0;
    this.fixedPhysicsDt = options?.fixedPhysicsDt ?? 1 / 60;
    this.totalMinutes = (startDay - 1) * MINUTES_PER_DAY + startHour * 60;
    this.lastDayIndex = Math.floor(this.totalMinutes / MINUTES_PER_DAY);
    this.lastHourIndex = Math.floor(this.totalMinutes / 60);
  }

  public getSpeed(): SimulationSpeed {
    return this.speed;
  }

  public setSpeed(speed: SimulationSpeed): void {
    this.speed = speed;
  }

  public isPaused(): boolean {
    return this.speed === 0;
  }

  public getFixedDt(): number {
    return this.fixedPhysicsDt;
  }

  public getRealElapsedSeconds(): number {
    return this.realElapsedSeconds;
  }

  public getTotalMinutes(): number {
    return this.totalMinutes;
  }

  public getHourFloat(): number {
    const mod = ((this.totalMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    return mod / 60;
  }

  public getDayFraction(): number {
    return this.getHourFloat() / 24;
  }

  public getDayNumber(): number {
    return Math.floor(this.totalMinutes / MINUTES_PER_DAY) + 1;
  }

  /**
   * Advances wall-clock animations and returns simulation minutes delta plus
   * fixed-step count for physics updates.
   */
  public advanceFrame(rawRealDt: number): {
    realDt: number;
    simDeltaMinutes: number;
    physicsSteps: number;
    crossedHour: boolean;
    crossedDay: boolean;
  } {
    const realDt = Math.min(Math.max(rawRealDt, 0), 0.05);
    this.realElapsedSeconds += realDt;

    if (this.speed === 0) {
      return {
        realDt,
        simDeltaMinutes: 0,
        physicsSteps: 0,
        crossedHour: false,
        crossedDay: false,
      };
    }

    const scaledDt = realDt * this.speed;
    this.accumulator += scaledDt;
    let physicsSteps = 0;
    const maxStepsPerFrame = 8;
    while (this.accumulator >= this.fixedPhysicsDt && physicsSteps < maxStepsPerFrame) {
      this.accumulator -= this.fixedPhysicsDt;
      physicsSteps += 1;
    }
    if (physicsSteps === maxStepsPerFrame) {
      this.accumulator = 0;
    }

    const simDeltaMinutes = realDt * this.speed * this.simMinutesPerRealSecond;
    const { crossedHour, crossedDay } = this.advanceSimMinutes(simDeltaMinutes);

    return {
      realDt,
      simDeltaMinutes,
      physicsSteps,
      crossedHour,
      crossedDay,
    };
  }

  /** Directly advances simulation time (used by deterministic headless tests). */
  public advanceSimMinutes(minutes: number): {
    crossedHour: boolean;
    crossedDay: boolean;
  } {
    if (minutes <= 0) {
      return { crossedHour: false, crossedDay: false };
    }
    this.totalMinutes += minutes;
    const currentHourIndex = Math.floor(this.totalMinutes / 60);
    const currentDayIndex = Math.floor(this.totalMinutes / MINUTES_PER_DAY);
    const crossedHour = currentHourIndex > this.lastHourIndex;
    const crossedDay = currentDayIndex > this.lastDayIndex;
    this.lastHourIndex = currentHourIndex;
    this.lastDayIndex = currentDayIndex;
    return { crossedHour, crossedDay };
  }

  public setTimeOfDay(hourFloat: number): void {
    const clamped = ((hourFloat % 24) + 24) % 24;
    const dayIndex = Math.floor(this.totalMinutes / MINUTES_PER_DAY);
    this.totalMinutes = dayIndex * MINUTES_PER_DAY + clamped * 60;
    this.lastHourIndex = Math.floor(this.totalMinutes / 60);
  }

  public getTimeInfo(): TimeOfDayInfo {
    const totalDayIdx = Math.floor(this.totalMinutes / MINUTES_PER_DAY);
    const minuteInDay = ((this.totalMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const hourFloat = minuteInDay / 60;
    const hour = Math.floor(hourFloat);
    const minute = Math.floor(minuteInDay - hour * 60);

    const day = (totalDayIdx % DAYS_PER_MONTH) + 1;
    const totalMonthIdx = Math.floor(totalDayIdx / DAYS_PER_MONTH);
    const month = (totalMonthIdx % MONTHS_PER_YEAR) + 1;
    const year = Math.floor(totalMonthIdx / MONTHS_PER_YEAR) + 1;

    const hh = hour.toString().padStart(2, '0');
    const mm = minute.toString().padStart(2, '0');

    let phase: TimeOfDayInfo['phase'] = 'day';
    if (hourFloat < 5.5 || hourFloat >= 20.5) {
      phase = 'night';
    } else if (hourFloat < 7.5) {
      phase = 'dawn';
    } else if (hourFloat >= 18.0) {
      phase = 'dusk';
    }

    return {
      minute,
      hour,
      day,
      month,
      year,
      hourFloat,
      dayFraction: hourFloat / 24,
      formattedTime: `${hh}:${mm}`,
      formattedDate: `Dia ${totalDayIdx + 1} · M${month} A${year}`,
      phase,
    };
  }

  /** Normalized sun direction vector components for the current hour. */
  public getSunDirection(): { x: number; y: number; z: number; elevation: number } {
    const hour = this.getHourFloat();
    // Sun rises ~06:00 (angle 0), peaks ~12:00 (PI/2), sets ~18:00 (PI).
    const solarAngle = ((hour - 6) / 12) * Math.PI;
    const elevation = Math.sin(solarAngle);
    const azimuth = Math.cos(solarAngle);
    const x = azimuth * 0.85;
    const y = elevation * 0.92;
    const z = 0.42;
    const len = Math.hypot(x, y, z) || 1;
    return {
      x: x / len,
      y: y / len,
      z: z / len,
      elevation: y / len,
    };
  }

  /** Returns 0 during bright daytime and 1 at deep night for street/interior lights. */
  public getNightFactor(): number {
    const elev = this.getSunDirection().elevation;
    // Smooth transition around twilight [-0.15, 0.20].
    const t = Math.max(0, Math.min(1, (0.20 - elev) / 0.35));
    return t * t * (3 - 2 * t);
  }

  public snapshot(): ClockSnapshot {
    return {
      totalMinutes: this.totalMinutes,
      speed: this.speed,
      dayCount: this.getDayNumber(),
      simMinutesPerRealSecond: this.simMinutesPerRealSecond,
    };
  }

  public restore(snapshot: ClockSnapshot): void {
    this.totalMinutes = Math.max(0, snapshot.totalMinutes);
    this.speed = snapshot.speed;
    this.lastDayIndex = Math.floor(this.totalMinutes / MINUTES_PER_DAY);
    this.lastHourIndex = Math.floor(this.totalMinutes / 60);
  }
}
