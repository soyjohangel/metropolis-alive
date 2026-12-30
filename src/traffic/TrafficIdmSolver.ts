export interface IdmParams {
  maxSpeed: number; // m/s
  maxAccel: number; // m/s^2
  comfortDecel: number; // m/s^2 (positive)
  minGap: number; // m (s0)
  timeHeadway: number; // s (T)
  deltaExponent: number;
}

export const DEFAULT_IDM_PARAMS: IdmParams = {
  maxSpeed: 11.5,
  maxAccel: 2.8,
  comfortDecel: 3.4,
  minGap: 2.8,
  timeHeadway: 1.35,
  deltaExponent: 4,
};

export interface IdmObstacle {
  gap: number; // bumper-to-bumper longitudinal gap (meters)
  speed: number; // obstacle longitudinal speed along our lane (m/s, 0 for red light/pedestrian)
  kind: 'vehicle' | 'signal_red' | 'pedestrian';
}

export interface IdmOutput {
  acceleration: number;
  nextSpeed: number;
  braking: boolean;
  stoppedFor: IdmObstacle['kind'] | null;
}

/**
 * Pure Intelligent Driver Model (IDM) longitudinal acceleration solver handling
 * lead vehicles, red/amber traffic lights, and pedestrians on crosswalks.
 */
export function solveIdmAcceleration(
  currentSpeed: number,
  obstacles: readonly IdmObstacle[],
  params: IdmParams = DEFAULT_IDM_PARAMS,
  isEmergencyPriority = false,
): IdmOutput {
  const v = Math.max(0, currentSpeed);
  const v0 = Math.max(0.5, isEmergencyPriority ? params.maxSpeed * 1.25 : params.maxSpeed);
  const freeRoadAccel = params.maxAccel * (1 - Math.pow(v / v0, params.deltaExponent));

  let minAccel = freeRoadAccel;
  let stoppedFor: IdmObstacle['kind'] | null = null;

  for (let i = 0; i < obstacles.length; i += 1) {
    const obs = obstacles[i];
    if (!obs) continue;
    // Emergency vehicles may cautiously proceed through red signals if lane ahead is clear.
    if (isEmergencyPriority && obs.kind === 'signal_red') {
      continue;
    }

    const effectiveMinGap =
      obs.kind === 'pedestrian'
        ? Math.max(params.minGap, 3.2)
        : obs.kind === 'signal_red'
          ? 1.4
          : params.minGap;

    const s = Math.max(0.05, obs.gap);
    const dv = v - Math.max(0, obs.speed);
    const sStar =
      effectiveMinGap +
      Math.max(0, v * params.timeHeadway + (v * dv) / (2 * Math.sqrt(params.maxAccel * params.comfortDecel)));

    const interact = -params.maxAccel * Math.pow(sStar / s, 2);
    const candidate = freeRoadAccel + interact;
    if (candidate < minAccel) {
      minAccel = candidate;
      if (obs.gap < sStar + 2.5) {
        stoppedFor = obs.kind;
      }
    }

    // Hard stop clamp for imminent red light / crosswalk pedestrian / vehicle contact.
    if (s <= effectiveMinGap * 0.85 && v > obs.speed) {
      minAccel = Math.min(minAccel, -7.5);
      stoppedFor = obs.kind;
    }
  }

  const clampedAccel = Math.max(-8.5, Math.min(params.maxAccel * 1.2, minAccel));
  return {
    acceleration: clampedAccel,
    nextSpeed: v,
    braking: clampedAccel < -0.65,
    stoppedFor,
  };
}

/** Integrates IDM speed and distance safely with zero reverse drift. */
export function stepIdmVehicle(
  currentSpeed: number,
  obstacles: readonly IdmObstacle[],
  dt: number,
  params: IdmParams = DEFAULT_IDM_PARAMS,
  isEmergencyPriority = false,
): IdmOutput {
  const res = solveIdmAcceleration(currentSpeed, obstacles, params, isEmergencyPriority);
  const nextSpeed = Math.max(0, Math.min(params.maxSpeed * (isEmergencyPriority ? 1.25 : 1), currentSpeed + res.acceleration * dt));
  return {
    ...res,
    nextSpeed,
  };
}
