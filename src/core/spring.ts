// Animation tools shared by the Warden and the Stagemaster.
// SecondOrder: second-order dynamics with three intuitive knobs (after t3ssel8r, "Giving Personality to Procedural
// Animations using Math", 2022): f = natural frequency in Hz (how fast it responds),
// z = damping ratio (<1 overshoots and wobbles, 1 settles exactly), r = initial response (0 eases in, 1 follows at
// once, >1 overshoots ahead, <0 winds back first). The k2 floor keeps it stable at the Explorer's 30-40 Hz scene tick.
import { Point, point } from './math'

export class SecondOrder {
  private k1 = 0
  private k2 = 0
  private k3 = 0
  private xp: Point
  y: Point
  private yd = point(0, 0, 0)
  constructor(f: number, z: number, r: number, x0: Point) {
    this.tune(f, z, r)
    this.xp = { ...x0 }
    this.y = { ...x0 }
  }
  tune(f: number, z: number, r: number): void {
    const w = 2 * Math.PI * f
    this.k1 = z / (Math.PI * f)
    this.k2 = 1 / (w * w)
    this.k3 = (r * z) / w
  }
  reset(x: Point): void {
    this.xp = { ...x }
    this.y = { ...x }
    this.yd = point(0, 0, 0)
  }
  /** Moves toward x; pass the target's velocity when it is known, otherwise it is estimated from the last target. */
  update(dt: number, x: Point, xd?: Point): Point {
    if (dt <= 0) return this.y
    if (dt > 0.05) {
      // a long frame (the Explorer hitched): two half steps
      this.update(dt / 2, x, xd)
      return this.update(dt / 2, x, xd)
    }
    const v = xd ?? point((x.x - this.xp.x) / dt, (x.y - this.xp.y) / dt, (x.z - this.xp.z) / dt)
    this.xp = { ...x }
    const k2 = Math.max(this.k2, (dt * dt) / 2 + (dt * this.k1) / 2, dt * this.k1)
    this.y = point(this.y.x + dt * this.yd.x, this.y.y + dt * this.yd.y, this.y.z + dt * this.yd.z)
    this.yd = point(
      this.yd.x + (dt * (x.x + this.k3 * v.x - this.y.x - this.k1 * this.yd.x)) / k2,
      this.yd.y + (dt * (x.y + this.k3 * v.y - this.y.y - this.k1 * this.yd.y)) / k2,
      this.yd.z + (dt * (x.z + this.k3 * v.z - this.y.z - this.k1 * this.yd.z)) / k2
    )
    return this.y
  }
  /** A kick (m/s) into the spring: a landing, a blow. */
  kick(v: Point): void {
    this.yd = point(this.yd.x + v.x, this.yd.y + v.y, this.yd.z + v.z)
  }
}

/** The scalar form (an angle, a height, a weight). */
export class Spring1 {
  private s: SecondOrder
  constructor(f: number, z: number, r: number, x0 = 0) {
    this.s = new SecondOrder(f, z, r, point(x0, 0, 0))
  }
  get value(): number {
    return this.s.y.x
  }
  tune(f: number, z: number, r: number): void {
    this.s.tune(f, z, r)
  }
  reset(x: number): void {
    this.s.reset(point(x, 0, 0))
  }
  update(dt: number, x: number): number {
    return this.s.update(dt, point(x, 0, 0)).x
  }
  kick(v: number): void {
    this.s.kick(point(v, 0, 0))
  }
}

// Easing curves in the style of Robert Penner's easing equations: t in 0..1.
/** Fast start, slow finish (n is the power). */
export const powOut = (t: number, n = 2) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), n)
/** Ends past 1 and settles back: s = 0.9 gives about 4% overshoot, 1.7 about 10%. */
export const backOut = (t: number, s = 0.9) => {
  const u = Math.min(1, Math.max(0, t)) - 1
  return 1 + (s + 1) * u * u * u + s * u * u
}
/** 0 for the first `a` of the span, then 0..1 over the rest. */
export const after = (t: number, a: number) => Math.min(1, Math.max(0, (t - a) / (1 - a)))

/** Smooth noise in -1..1 from three incommensurate sines, for idle motion without a lookup table; seed per part. */
export const noise = (t: number, seed = 0) =>
  (Math.sin(t * 1.0 + seed * 12.9898) * 0.5 + Math.sin(t * 2.31 + seed * 78.233) * 0.3 + Math.sin(t * 4.67 + seed * 37.719) * 0.2)
