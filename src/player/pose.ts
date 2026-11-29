// Weapon and body key poses at 30 fps (motions.json), shared by the player's roles and the chorus puppets.
// Each key gives the grip and shaft in the fighter's local frame (x right, z forward); some keys also move the hips and feet.
// Between keys the values follow a cubic Hermite curve whose tangents come from the neighbouring keys, scaled to the
// uneven key spacing: speed carries smoothly through each key instead of jumping, a swing accelerates into its arc and
// decelerates out of it, and the clip eases in and out at its ends. The fighter's hit detection samples the same
// poses, so what hits is what is drawn.
import { add, clamp, length, mix, mul, point, Point } from '../core/math'
import tracks from './motions.json'

export type Clip = keyof typeof tracks
/** from the grip to the hammer head along the shaft (m) */
export const HAMMER_HEAD = 1.18
export const HAMMER_RADIUS = 0.29

type BodyKeys = { hips: number[]; left: number[]; right: number[]; bank: number }
export type BodyPose = { hips: Point; left: Point; right: Point; bank: number }
export type WeaponPose = { grip: Point; axis: Point; head: Point; turn: number; lean: number; body?: BodyPose }
type Key = { frame: number; grip: number[]; shaft: number[]; turn: number; lean: number }

export function clipLength(clip: Clip): number {
  const keys = tracks[clip]
  return keys[keys.length - 1].frame / 30
}

/** The value `get` reads, on a cubic Hermite between keys i-1 and i at s (0..1); tangents from the neighbouring keys
 * (zero at the clip's ends). */
function hermite(keys: Key[], i: number, s: number, get: (k: Key) => number): number {
  const a = keys[i - 1],
    b = keys[i]
  const dt = Math.max(1e-6, b.frame - a.frame)
  const slope = (k: number) => {
    if (k <= 0 || k >= keys.length - 1) return 0
    const p = keys[k - 1],
      n = keys[k + 1]
    return (get(n) - get(p)) / Math.max(1e-6, n.frame - p.frame)
  }
  const m0 = slope(i - 1) * dt,
    m1 = slope(i) * dt
  const s2 = s * s,
    s3 = s2 * s
  return (2 * s3 - 3 * s2 + 1) * get(a) + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * get(b) + (s3 - s2) * m1
}

/** The pose of `clip` at `t` seconds for a body at `origin` facing `yaw`: grip, shaft axis and head in world space,
 * and, where the clip keys the body, the hips and feet as offsets from `origin`. */
export function weaponPose(clip: Clip, t: number, origin: Point, yaw: number): WeaponPose {
  const frames = tracks[clip] as unknown as Key[]
  const frame = clamp(t * 30, 0, frames[frames.length - 1].frame)
  let i = 1
  while (i < frames.length - 1 && frames[i].frame < frame) i++
  const a = frames[i - 1],
    b = frames[i]
  const fraction = b.frame > a.frame ? (frame - a.frame) / (b.frame - a.frame) : 1
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw)
  const toWorld = (x: number, y: number, z: number) => point(x * cos + z * sin, y, -x * sin + z * cos)
  const curve = (field: 'grip' | 'shaft') =>
    toWorld(
      hermite(frames, i, fraction, (k) => k[field][0]),
      hermite(frames, i, fraction, (k) => k[field][1]),
      hermite(frames, i, fraction, (k) => k[field][2])
    )
  // body keys (stumble, knockdown) stay linear: they are few and their poses are planted on the floor
  const rotate = (v: number[], next: number[]) => toWorld(mix(v[0], next[0], fraction), mix(v[1], next[1], fraction), mix(v[2], next[2], fraction))
  const grip = add(origin, curve('grip'))
  const shaft = curve('shaft')
  const axis = mul(shaft, 1 / Math.max(1e-6, length(shaft)))
  let body: BodyPose | undefined
  if ('hips' in a && 'hips' in b) {
    const first = a as unknown as BodyKeys,
      next = b as unknown as BodyKeys
    body = {
      hips: rotate(first.hips, next.hips),
      left: rotate(first.left, next.left),
      right: rotate(first.right, next.right),
      bank: mix(first.bank, next.bank, fraction)
    }
  }
  return {
    body,
    grip,
    axis,
    head: add(grip, mul(axis, HAMMER_HEAD)),
    turn: hermite(frames, i, fraction, (k) => k.turn),
    lean: hermite(frames, i, fraction, (k) => k.lean)
  }
}
