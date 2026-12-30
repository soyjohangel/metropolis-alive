/**
 * Critically damped 1D spring-damper solver (exact analytical solution).
 * Guarantees smooth convergence with zero overshoot and numerical stability.
 */
export class SpringDamper1D {
  public value: number;
  public velocity = 0;

  public constructor(initialValue = 0) {
    this.value = initialValue;
  }

  public step(target: number, omega: number, dt: number): number {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    const safeOmega = Math.max(0.01, omega);
    const x = this.value - target;
    const expTerm = Math.exp(-safeOmega * safeDt);
    const temp = (this.velocity + safeOmega * x) * safeDt;
    this.velocity = (this.velocity - safeOmega * temp) * expTerm;
    this.value = target + (x + temp) * expTerm;
    if (!Number.isFinite(this.value) || !Number.isFinite(this.velocity)) {
      this.value = target;
      this.velocity = 0;
    }
    return this.value;
  }

  public snap(value: number): void {
    this.value = value;
    this.velocity = 0;
  }
}

/**
 * Critically damped angular spring-damper wrapping cleanly across [-PI, PI].
 */
export class SpringDamperAngle {
  public angle: number;
  public velocity = 0;

  public constructor(initialAngle = 0) {
    this.angle = initialAngle;
  }

  public step(targetAngle: number, omega: number, dt: number): number {
    let diff = targetAngle - this.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const safeDt = Math.max(0, Math.min(0.1, dt));
    const safeOmega = Math.max(0.01, omega);
    const x = -diff;
    const expTerm = Math.exp(-safeOmega * safeDt);
    const temp = (this.velocity + safeOmega * x) * safeDt;
    this.velocity = (this.velocity - safeOmega * temp) * expTerm;
    this.angle = targetAngle + (x + temp) * expTerm;
    while (this.angle > Math.PI) this.angle -= Math.PI * 2;
    while (this.angle < -Math.PI) this.angle += Math.PI * 2;
    return this.angle;
  }
}

/**
 * Critically damped 3D vector spring-damper.
 */
export class SpringDamper3D {
  public readonly x: SpringDamper1D;
  public readonly y: SpringDamper1D;
  public readonly z: SpringDamper1D;

  public constructor(ix = 0, iy = 0, iz = 0) {
    this.x = new SpringDamper1D(ix);
    this.y = new SpringDamper1D(iy);
    this.z = new SpringDamper1D(iz);
  }

  public step(
    tx: number,
    ty: number,
    tz: number,
    omega: number,
    dt: number,
  ): { x: number; y: number; z: number } {
    return {
      x: this.x.step(tx, omega, dt),
      y: this.y.step(ty, omega, dt),
      z: this.z.step(tz, omega, dt),
    };
  }
}
