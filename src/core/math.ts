// Small vector helpers shared by every system. Positions are in metres, yaw in radians (0 = +z, clockwise from above).
export type Point = { x: number; y: number; z: number }

export const point = (x: number, y: number, z: number): Point => ({ x, y, z })
export const add = (a: Point, b: Point): Point => point(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub = (a: Point, b: Point): Point => point(a.x - b.x, a.y - b.y, a.z - b.z)
export const mul = (v: Point, m: number): Point => point(v.x * m, v.y * m, v.z * m)
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const blend = (a: Point, b: Point, t: number): Point =>
  point(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
export const unit = (x: number) => clamp(x, 0, 1)
export const smooth = (t: number) => t * t * (3 - 2 * t)
export const ease = (x: number) => smooth(unit(x))
export const length = (v: Point) => Math.hypot(v.x, v.y, v.z)
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
export const flatDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const normalize = (v: Point): Point => mul(v, 1 / Math.max(0.0001, length(v)))
export const heading = (yaw: number): Point => point(Math.sin(yaw), 0, Math.cos(yaw))
export const yawTo = (from: Point, to: Point) => Math.atan2(to.x - from.x, to.z - from.z)
/** The signed turn from yaw a to yaw b the short way round, in -π..π. */
export const turn = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))
/** Rotates a local offset (x right, z forward) by a yaw. */
export function rotated(v: Point, yaw: number): Point {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return point(c * v.x + s * v.z, v.y, -s * v.x + c * v.z)
}
/** Distance from p to the nearest point of the segment a-b. */
export function segmentDistance(a: Point, b: Point, p: Point): number {
  const ab = sub(b, a)
  const t = unit(dot(sub(p, a), ab) / Math.max(0.0001, dot(ab, ab)))
  return distance(p, add(a, mul(ab, t)))
}
/** Closest distance between segments p1-q1 and p2-q2: the closest points of the two lines, clamped to the segments
 * (degenerate, zero-length segments handled as points). After Ericson, Real-Time Collision Detection, 5.1.9. */
export function segmentsDistance(p1: Point, q1: Point, p2: Point, q2: Point): number {
  const d1 = sub(q1, p1),
    d2 = sub(q2, p2),
    r = sub(p1, p2)
  const a = dot(d1, d1),
    e = dot(d2, d2),
    f = dot(d2, r)
  let s = 0,
    t = 0
  if (a <= 1e-8 && e <= 1e-8) return length(r)
  if (a <= 1e-8) t = clamp(f / e, 0, 1)
  else {
    const c = dot(d1, r)
    if (e <= 1e-8) s = clamp(-c / a, 0, 1)
    else {
      const b = dot(d1, d2),
        den = a * e - b * b
      s = den > 1e-8 ? clamp((b * f - c * e) / den, 0, 1) : 0
      t = (b * s + f) / e
      if (t < 0) {
        t = 0
        s = clamp(-c / a, 0, 1)
      } else if (t > 1) {
        t = 1
        s = clamp((b - c) / a, 0, 1)
      }
    }
  }
  return distance(add(p1, mul(d1, s)), add(p2, mul(d2, t)))
}
