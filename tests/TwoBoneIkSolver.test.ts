import { describe, expect, it } from 'vitest';
import { solveTwoBoneIk } from '../src/animation/TwoBoneIkSolver';

function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

describe('TwoBoneIkSolver', () => {
  it('reaches reachable targets with precision < 0.002 m and preserves bone lengths', () => {
    const root = { x: 0, y: 0.84, z: 0 };
    const target = { x: 0.05, y: 0.14, z: 0.22 };
    const pole = { x: 0, y: 0.5, z: 1.0 };
    const l1 = 0.42;
    const l2 = 0.42;

    const res = solveTwoBoneIk(root, target, pole, l1, l2);

    expect(res.clamped).toBe(false);
    expect(dist(res.end, target)).toBeLessThan(0.002);
    expect(Math.abs(dist(root, res.mid) - l1)).toBeLessThan(0.002);
    expect(Math.abs(dist(res.mid, res.end) - l2)).toBeLessThan(0.002);
  });

  it('clamps smoothly on hyperextension to <= 0.995 * (L1 + L2) with zero NaN', () => {
    const root = { x: 0, y: 1.0, z: 0 };
    const farTarget = { x: 0, y: -4.0, z: 2.0 };
    const pole = { x: 0, y: 0.5, z: 1.0 };
    const l1 = 0.42;
    const l2 = 0.42;

    const res = solveTwoBoneIk(root, farTarget, pole, l1, l2);

    expect(res.clamped).toBe(true);
    expect(dist(root, res.end)).toBeLessThanOrEqual((l1 + l2) * 0.995 + 1e-5);
    expect(Number.isFinite(res.mid.x)).toBe(true);
    expect(Number.isFinite(res.mid.y)).toBe(true);
    expect(Number.isFinite(res.mid.z)).toBe(true);
    expect(Number.isFinite(res.end.x)).toBe(true);
  });

  it('handles collapsed zero-distance targets safely without NaN/Infinity', () => {
    const root = { x: 0, y: 0.8, z: 0 };
    const res = solveTwoBoneIk(root, root, { x: 0, y: 0.5, z: 1 }, 0.42, 0.42);
    expect(res.clamped).toBe(true);
    expect(Number.isFinite(res.mid.y)).toBe(true);
    expect(Number.isFinite(res.end.y)).toBe(true);
    expect(dist(root, res.end)).toBeGreaterThan(0.01);
  });

  it('bends knee toward the pole vector direction', () => {
    const root = { x: 0, y: 0.84, z: 0 };
    const target = { x: 0, y: 0.12, z: 0 };
    const kneeForward = solveTwoBoneIk(root, target, { x: 0, y: 0.45, z: 1 }, 0.42, 0.42);
    const kneeBack = solveTwoBoneIk(root, target, { x: 0, y: 0.45, z: -1 }, 0.42, 0.42);

    expect(kneeForward.mid.z).toBeGreaterThan(0.1);
    expect(kneeBack.mid.z).toBeLessThan(-0.1);
  });
});
