export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface TwoBoneIkResult {
  mid: Vec3Like; // knee or elbow joint world/local position
  end: Vec3Like; // ankle or hand position after safe clamping
  clamped: boolean;
  reachRatio: number; // [0..0.995]
}

const EPS = 1e-6;

function vecLen(v: Vec3Like): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

function vecSub(a: Vec3Like, b: Vec3Like): Vec3Like {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vecAdd(a: Vec3Like, b: Vec3Like): Vec3Like {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vecScale(v: Vec3Like, s: number): Vec3Like {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function vecDot(a: Vec3Like, b: Vec3Like): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function vecCross(a: Vec3Like, b: Vec3Like): Vec3Like {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function vecNormalize(v: Vec3Like, fallback: Vec3Like): Vec3Like {
  const l = vecLen(v);
  if (!Number.isFinite(l) || l < EPS) {
    return { x: fallback.x, y: fallback.y, z: fallback.z };
  }
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

/**
 * Closed-form analytical Two-Bone Inverse Kinematics solver with pole vector
 * orientation, smooth anti-snap extension clamping (0.995 * (L1 + L2)),
 * collapse protection, and strict anti-NaN safety.
 */
export function solveTwoBoneIk(
  root: Vec3Like,
  target: Vec3Like,
  poleTarget: Vec3Like,
  length1: number,
  length2: number,
  maxExtensionFactor = 0.995,
): TwoBoneIkResult {
  const l1 = Math.max(0.01, Math.abs(length1));
  const l2 = Math.max(0.01, Math.abs(length2));

  const maxReach = (l1 + l2) * Math.min(0.999, Math.max(0.5, maxExtensionFactor));
  const minReach = Math.max(0.02, Math.abs(l1 - l2) + 0.01);

  const rawToTarget = vecSub(target, root);
  const rawDist = vecLen(rawToTarget);
  const dir = vecNormalize(rawToTarget, { x: 0, y: -1, z: 0 });

  let dist = rawDist;
  let clamped = false;
  if (!Number.isFinite(dist) || dist > maxReach) {
    dist = maxReach;
    clamped = true;
  } else if (dist < minReach) {
    dist = minReach;
    clamped = true;
  }

  const end = vecAdd(root, vecScale(dir, dist));

  // Law of cosines: distance along root->end axis to perpendicular projection of mid joint.
  const cosAngle = Math.max(
    -1,
    Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / Math.max(EPS, 2 * l1 * dist)),
  );
  const projDist = l1 * cosAngle;
  const bendHeightSq = Math.max(0, l1 * l1 - projDist * projDist);
  const bendHeight = Math.sqrt(bendHeightSq);

  // Project pole vector orthogonally onto the plane perpendicular to `dir`.
  const toPole = vecSub(poleTarget, root);
  const poleProj = vecDot(toPole, dir);
  const orthoRaw = vecSub(toPole, vecScale(dir, poleProj));
  let fallbackOrtho: Vec3Like = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  // Ensure fallback is perpendicular to dir.
  const crossCheck = vecCross(dir, fallbackOrtho);
  if (vecLen(crossCheck) < EPS) {
    fallbackOrtho = { x: 1, y: 0, z: 0 };
  }
  const bendDir = vecNormalize(
    orthoRaw,
    vecNormalize(vecSub(fallbackOrtho, vecScale(dir, vecDot(fallbackOrtho, dir))), { x: 0, y: 0, z: 1 }),
  );

  const mid = vecAdd(vecAdd(root, vecScale(dir, projDist)), vecScale(bendDir, bendHeight));

  // Final NaN guard.
  const safeMid: Vec3Like =
    Number.isFinite(mid.x) && Number.isFinite(mid.y) && Number.isFinite(mid.z)
      ? mid
      : vecAdd(root, vecScale(dir, l1 * 0.5));
  const safeEnd: Vec3Like =
    Number.isFinite(end.x) && Number.isFinite(end.y) && Number.isFinite(end.z)
      ? end
      : vecAdd(root, vecScale(dir, maxReach));

  return {
    mid: safeMid,
    end: safeEnd,
    clamped,
    reachRatio: Math.min(0.999, dist / (l1 + l2)),
  };
}
