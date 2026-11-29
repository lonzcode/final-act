// The Conductor's notes and the Follow-spot's arrows. A shot is a small model that flies, sweeps its path between
// ticks against the same targets the hammer uses (boss zones, the bolt, puppet bodies and strings), and reports
// contacts. There is no auto-aim: a shot flies straight at the point under the crosshair (Controller.aim); only the
// Conductor's Grand Finale picks its own targets.
import { ColliderLayer, engine, Entity, GltfContainer, Transform } from '@dcl/sdk/ecs'
import { Quaternion } from '@dcl/sdk/math'
import { add, heading, mul, normalize, point, Point, segmentDistance, segmentsDistance, sub } from '../core/math'
import type { Strike, Target } from './fighter'

/** Per kind of shot: speed in m/s, turn (how fast it steers after a target, 0 flies straight), hit radius in m,
 * pierce (flies on through what it hits), life in s and model scale. */
type Spec = { model: string; speed: number; turn: number; radius: number; pierce: boolean; life: number; scale: number }
export const SHOTS: Partial<Record<Strike, Spec>> = {
  note: { model: 'shot-note', speed: 26, turn: 0, radius: 0.35, pierce: false, life: 1.6, scale: 1 },
  chord: { model: 'shot-note', speed: 20, turn: 0, radius: 0.75, pierce: true, life: 1.9, scale: 1.9 },
  arrow: { model: 'shot-arrow', speed: 44, turn: 0, radius: 0.22, pierce: false, life: 1.0, scale: 1 },
  beam: { model: 'shot-arrow', speed: 62, turn: 0, radius: 0.42, pierce: true, life: 0.8, scale: 1.7 },
  volley: { model: 'shot-arrow', speed: 40, turn: 0, radius: 0.3, pierce: false, life: 0.9, scale: 0.85 },
  finale: { model: 'shot-note', speed: 15, turn: 10, radius: 0.55, pierce: false, life: 3.0, scale: 1.35 }
}
/** A hit's strength travels with it: on-beat notes, the third on-beat note in a row (a crit) and the drawn third
 * arrow hit harder (controller.ts). */
export type Token = { power: number; crit: boolean }
export type ShotEvent = { type: 'contact'; strike: Strike; at: Point; target: string; crit: boolean } | { type: 'fizzle'; strike: Strike; at: Point }

type Live = { kind: Strike; e: Entity; p: Point; v: Point; spec: Spec; target?: Target; life: number; struck: Set<string>; token: Token }

/** Where a target is, for aiming: a sphere's centre, a segment's middle. */
function centre(t: Target): Point | undefined {
  const a = t.a()
  if (!a) return undefined
  if (t.kind !== 'segment') return a
  const b = t.b?.()
  return b ? mul(add(a, b), 0.5) : a
}

export class Shots {
  private live: Live[] = []
  private pool: Entity[] = []
  private events: ShotEvent[] = []

  constructor(
    private readonly targets: Map<string, Target>,
    private readonly floorAt: (p: Point) => number
  ) {}

  /** The target a shot fired from `from` along `yaw` goes for: the highest priority within the cone (puppet strings
   * only when asked), then the nearest to the line of fire. */
  aim(from: Point, yaw: number, cone = 0.62, strings = false): Target | undefined {
    const fwd = heading(yaw)
    let best: Target | undefined
    let bestScore = -Infinity
    for (const t of this.targets.values()) {
      if (!strings && t.id.endsWith(':string')) continue
      const c = centre(t)
      if (!c) continue
      const d = sub(c, from)
      const flat = Math.hypot(d.x, d.z)
      if (flat < 0.3 || flat > 34) continue
      const off = Math.acos(Math.max(-1, Math.min(1, (d.x * fwd.x + d.z * fwd.z) / flat)))
      if (off > cone) continue
      const prio = t.id === 'last-bell' ? 200 : t.id === 'bolt' ? 150 : (t.priority ?? 10)
      const score = prio * 10 - off * 40 - flat * 0.5
      if (score > bestScore) {
        bestScore = score
        best = t
      }
    }
    return best
  }

  /** Fires a shot straight from `from` at the point `to` (the crosshair's point). */
  fireAt(kind: Strike, from: Point, to: Point, token: Token = { power: 1, crit: false }): void {
    const spec = SHOTS[kind]
    if (!spec) return
    const e = this.pool.pop() ?? this.make()
    GltfContainer.getMutable(e).src = 'assets/models/' + spec.model + '.glb'
    const s: Live = { kind, e, p: { ...from }, v: mul(normalize(sub(to, from)), spec.speed), spec, life: spec.life, struck: new Set(), token }
    this.live.push(s)
    this.draw(s)
  }
  /** Fires one shot. `target` steers it (the Grand Finale's notes curve after it). */
  fire(kind: Strike, from: Point, yaw: number, target?: Target, token: Token = { power: 1, crit: false }): void {
    const spec = SHOTS[kind]
    if (!spec) return
    const c = target ? centre(target) : undefined
    const dir = c ? normalize(sub(c, from)) : heading(yaw)
    const e = this.pool.pop() ?? this.make()
    GltfContainer.getMutable(e).src = 'assets/models/' + spec.model + '.glb'
    const s: Live = { kind, e, p: { ...from }, v: mul(dir, spec.speed), spec, target, life: spec.life, struck: new Set(), token }
    this.live.push(s)
    this.draw(s)
  }

  private make(): Entity {
    const e = engine.addEntity()
    Transform.create(e, { position: point(0, -50, 0) })
    GltfContainer.create(e, { src: 'assets/models/shot-note.glb', visibleMeshesCollisionMask: ColliderLayer.CL_NONE, invisibleMeshesCollisionMask: ColliderLayer.CL_NONE })
    return e
  }
  private draw(s: Live): void {
    const t = Transform.getMutable(s.e)
    t.position = s.p
    const sc = s.spec.scale
    t.scale = point(sc, sc, sc)
    // notes are flat: they stay upright and turn their face to the camera; arrows point along their path
    const v = s.v
    if (s.spec.model === 'shot-note') {
      const cam = Transform.getOrNull(engine.CameraEntity)?.position ?? s.p
      t.rotation = Quaternion.fromEulerDegrees(0, (Math.atan2(cam.x - s.p.x, cam.z - s.p.z) * 180) / Math.PI, 0)
    } else t.rotation = Quaternion.lookRotation(normalize(v), Math.abs(normalize(v).y) > 0.98 ? point(0, 0, -1) : point(0, 1, 0))
  }
  private retire(s: Live): void {
    Transform.getMutable(s.e).position = point(0, -50, 0)
    this.pool.push(s.e)
  }

  /** Removes every shot in flight (a new act, an Encore). */
  clear(): void {
    for (const s of this.live) this.retire(s)
    this.live = []
  }

  /** Moves every shot, checks its path since the last tick against the targets and retires the spent ones. */
  update(dt: number): void {
    const keep: Live[] = []
    const list = [...this.targets.values()].sort((x, y) => (y.priority ?? 0) - (x.priority ?? 0))
    for (const s of this.live) {
      s.life -= dt
      // steering shots (the Grand Finale's notes) curve after their target
      if (s.spec.turn > 0 && s.target) {
        const c = centre(s.target)
        if (c) {
          const want = mul(normalize(sub(c, s.p)), s.spec.speed)
          const k = Math.min(1, s.spec.turn * dt)
          s.v = mul(normalize(add(mul(s.v, 1 - k), mul(want, k))), s.spec.speed)
        }
      }
      const from = s.p
      const to = add(s.p, mul(s.v, dt))
      let done = false
      for (const t of list) {
        if (s.struck.has(t.id)) continue
        if (t.id.endsWith(':string') && s.kind !== 'volley' && s.kind !== 'arrow' && s.kind !== 'beam') continue // notes pass through strings
        const a = t.a()
        if (!a) continue
        const b = t.kind === 'segment' ? t.b?.() : undefined
        if (t.kind === 'segment' && !b) continue
        const d = b ? segmentsDistance(from, to, a, b) : segmentDistance(from, to, a)
        if (d > t.radius + s.spec.radius) continue
        const at = b ? mul(add(from, to), 0.5) : a
        if (!t.hit(s.kind, at, s.v, s.token)) continue
        s.struck.add(t.id)
        this.events.push({ type: 'contact', strike: s.kind, at, target: t.id, crit: s.token.crit })
        if (!s.spec.pierce) {
          done = true
          break
        }
      }
      s.p = to
      if (!done && (s.life <= 0 || to.y < this.floorAt(to) + 0.05 || to.y > 30)) {
        this.events.push({ type: 'fizzle', strike: s.kind, at: to })
        done = true
      }
      if (done) this.retire(s)
      else {
        this.draw(s)
        keep.push(s)
      }
    }
    this.live = keep
  }
  drain(): ShotEvent[] {
    const e = this.events
    this.events = []
    return e
  }
}

/** The muzzle: chest height, a little ahead of the body. */
export function muzzle(p: Point, yaw: number): Point {
  const f = heading(yaw)
  return point(p.x + f.x * 0.55, p.y + 1.4, p.z + f.z * 0.55)
}
