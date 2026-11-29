// The Stagemaster's chorus: marionettes it summons against the player. They have a mechanic of their own rather than
// copying the player's moves; they attack the player and the player can break them.
//   - Summoned: they come down on glowing strings in a ring round the player (harmless while they are lowered).
//   - A chorus line: they circle the player together, facing in, stepping to the music.
//   - On the Stagemaster's count they strike in unison, in the game's colour language (amber means jump, jade means
//     dash): an AMBER glint is a kick line sweeping the whole ring at ankle height (jump it); a JADE glint is the ring
//     closing on its centre, every blade at once (dash out). One volley hurts once.
//   - While any of them dances its strings feed the Stagemaster: it takes CHORUS_GUARD less damage (fight/duel.ts).
//   - Breaking one: BODY_HP light blows (a heavy blow counts two); a jumping slash or an arrow through its string drops it
//     at once; the Toll, a plunge and the Last Bell shatter them.
//   - The Conductor's Take the Strings turns one to your side for a while: it walks to the Stagemaster and strikes it.
//   - Between volleys each puppet fights on its own, at the night's pace (tier().pup in roles.ts). Its blade glints
//     CORAL and a coral strip on the boards shows where it goes: up close it lunges in and SLASHES (then stands there a
//     moment: hit it); from further off it THROWS its blade along the strip, out and back like a boomerang (dash
//     aside, twice). Its hit body is a capsule from head to foot, an easy target for the hammer.
// They wear their own costume (the chorus models), never the player's.
import { engine, Entity, Transform } from '@dcl/sdk/ecs'
import { Color3 } from '@dcl/sdk/math'
import { add, clamp, mix, point, Point } from '../core/math'
import { block, link, model, orient, place, show, tint } from '../core/mesh'
import { CELADON, CORAL, STRING } from '../theatre/palette'
import { weaponPose } from '../player/pose'
import { idleStance, Warden } from '../player/warden'
import type { Target } from '../player/fighter'

const DESCENT = 1.1 // seconds to lower a puppet onto its mark; harmless and unhittable meanwhile
const BODY_HP = 3
/** the ring they dance on round the player, and how fast it turns (rad/s) */
export const RING_R = 3.4
const ORBIT = 0.45
/** the ring stays open toward the camera (a puppet between the camera and the player would fill the screen): this arc,
 * centred on the camera's side, is left empty and the dancers sway along the rest */
const CAMERA_GAP = (80 * Math.PI) / 180
const SWAY = 0.32
const STEP_SPEED = 4.5 // m/s a puppet moves to keep its place on the ring
/** a volley every VOLLEY_EVERY s (times the tier's gap); the glint lasts GLINT, the blades travel STRIKE, then RECOVER */
const VOLLEY_EVERY = 4.8
export const GLINT = 0.85
const STRIKE = 0.4
const RECOVER = 0.7
/** the kick line reaches past the ring; the closing ring stabs this close to its centre */
const KICK_R = RING_R + 1.6
const STAB_R = 2.2
/** how much less the Stagemaster takes while any of its chorus dances */
export const CHORUS_GUARD = 0.4
/** seconds a puppet plays for you after the Conductor takes it, and when conjured */
export const ALLY = { taken: 10, conjured: 6 }
const ALLY_RANGE = 3.4
const ALLY_EVERY = 1.1
const SWING_HIT = 3.8 / 30
const SWING_END = 14 / 30
const AMBER = Color3.create(1, 0.72, 0.18)
const JADE = Color3.create(0.2, 1, 0.82)
const HOT = Color3.create(1, 0.34, 0.26)
/** a puppet's own attacks: the slash's lunge (at most), how far its blade reaches past the lunge and how wide
 *  it cuts; the thrown blade's range, speed and how close it must pass; how long a puppet stands after a slash */
const LUNGE_MAX = 2.4
const SLASH_REACH = 0.8
const SLASH_R = 1.5
const SLASH_TIME = 0.22
const SLASH_REST = 0.8
const THROW_R = 10
const BLADE_SPEED = 16
const BLADE_R = 0.9

export type Tone = 'jump' | 'dash' | 'hit'
export type PuppetEvent = { type: 'chip' | 'cut' | 'broken' | 'turned' | 'spent' | 'ally-strike' | 'wind' | 'slash' | 'throw' | 'catch'; at: Point }
/** a puppet's own attack, from its aim to its end */
type Attack = { kind: 'slash' | 'throw'; t: number; from: Point; dir: Point; lunge: number; hit: boolean; blade?: Point; back: boolean; hitBack: boolean; struck: boolean }

/** One marionette of the chorus on its string. */
export class Puppet {
  readonly body = new Warden(false, 0.96, undefined, 'chorus')
  readonly weapon: Entity = model('chorus-blade')
  readonly string: Entity = block(point(0, -50, 0), point(0.025, 0.025, 1), STRING, 1.1)
  /** a glint on the blade: amber or jade, the volley's colour */
  readonly glint: Entity = block(point(0, -50, 0), point(0.5, 0.5, 0.5), STRING, 3)
  /** a jade halo over a puppet that plays for you */
  readonly halo: Entity = block(point(0, -50, 0), point(0.7, 0.06, 0.7), CELADON, 2.2)
  /** the coral strip on the boards where its own attack goes */
  readonly warn: Entity = block(point(0, -50, 0), point(1, 0.03, 1), CORAL, 2.6)
  /** its blade's streak in flight, and the pips over its head (one per blow it can still take) */
  readonly trail: Entity = block(point(0, -50, 0), point(0.2, 0.05, 1), CORAL, 3.4)
  readonly pips: Entity[] = [0, 1, 2, 3].map(() => block(point(0, -50, 0), point(0.16, 0.16, 0.16), CORAL, 2.4))
  /** seconds of the stagger after a blow (it reels back and its own attack is broken off) */
  reel = 0
  private reelDir = point(0, 0, 0)
  hpMax = BODY_HP
  atk: Attack | undefined
  /** seconds until it may attack on its own again */
  cool = 1
  p: Point | undefined
  head: Point | undefined
  down = true
  lowering = 0
  hp = BODY_HP
  /** seconds left playing on your side; 0 = the Stagemaster's */
  ally = 0
  private allyT = -1
  private allyAt = -9
  private clock = 0
  private glintTone: Tone | undefined
  private events: PuppetEvent[] = []
  constructor(
    readonly id: string,
    readonly railY: () => number
  ) {
    for (const e of [this.weapon, this.string, this.glint, this.halo, this.warn, this.trail, ...this.pips]) show(e, false)
  }
  get standing(): boolean {
    return !this.down && !!this.p && this.lowering <= 0
  }
  get hostile(): boolean {
    return this.standing && this.ally <= 0
  }
  /** where its string is tied: straight above it, at the rails */
  anchor(): Point {
    const p = this.p ?? point(24, 0, 30)
    return point(p.x, this.railY() - 0.4, p.z)
  }
  /** Lifts the puppet out of the show (act change, Encore). */
  putAway(): void {
    this.down = true
    this.ally = 0
    this.allyT = -1
    this.p = this.head = undefined
    this.body.setActive(false, point(0, -20, 0))
    for (const e of [this.weapon, this.string, this.glint, this.halo, this.warn, this.trail, ...this.pips]) show(e, false)
    this.events = []
    this.atk = undefined
  }
  /** Lowered from the flies onto `at`; `hp` light blows (the night's count) break it. */
  drop(at: Point, hp = BODY_HP): void {
    this.down = false
    this.ally = 0
    this.allyT = -1
    this.atk = undefined
    this.cool = 1.2 + Math.random() * 1.5
    this.hp = hp
    this.hpMax = hp
    this.reel = 0
    this.lowering = DESCENT
    this.p = { ...at }
  }
  targets(): Target[] {
    return [
      {
        id: this.id + ':body',
        // a capsule from head to foot: a smaller target at the waist would let the hammer swing past it
        kind: 'segment',
        radius: 0.62,
        a: () => (this.hostile && this.p ? add(this.p, point(0, 0.35, 0)) : undefined),
        b: () => (this.p ? add(this.p, point(0, 1.7, 0)) : undefined),
        hit: (strike, at, push) => {
          this.hp -= strike === 'light' || strike === 'note' || strike === 'arrow' || strike === 'volley' ? 1 : 2
          this.events.push({ type: 'chip', at })
          // so the blow shows, it reels back and its own attack is broken off
          const len = Math.hypot(push.x, push.z) || 1
          this.reelDir = point(push.x / len, 0, push.z / len)
          this.reel = 0.32
          if (this.atk) {
            this.atk = undefined
            show(this.warn, false)
            show(this.trail, false)
            this.cool = Math.max(this.cool, 1.2)
          }
          if (this.hp <= 0) this.fall('broken', at)
          return true
        }
      },
      {
        id: this.id + ':string',
        kind: 'segment',
        radius: 0.42, // generous: a jumping slash anywhere near the glowing string cuts it
        a: () => (this.hostile && this.head ? add(this.head, point(0, 0.55, 0)) : undefined),
        b: () => (this.hostile ? this.anchor() : undefined),
        hit: (strike, at) => {
          // the string only hangs within reach of a jump; an arrow or a beam reaches it from anywhere
          if (strike !== 'arrow' && strike !== 'beam' && strike !== 'volley' && at.y < (this.p?.y ?? 0) + 2.0) return false
          this.events.push({ type: 'cut', at })
          this.fall('broken', at)
          return true
        }
      }
    ]
  }
  /** Taken over (the Conductor): it plays for you for a while. */
  turn(seconds: number): void {
    if (!this.standing) return
    this.ally = seconds
    this.allyT = -1
    show(this.string, false)
    show(this.glint, false)
    this.events.push({ type: 'turned', at: this.p ?? point(0, 0, 0) })
  }
  /** The Conductor with no puppet on stage conjures one at its side. */
  conjure(at: Point, seconds: number): void {
    this.down = false
    this.hp = BODY_HP
    this.lowering = 0
    this.p = { ...at }
    this.body.setActive(true, at)
    this.turn(seconds)
  }
  /** A ring that breaks hostile puppets outright (the Toll, a plunge, the Last Bell). */
  shatter(at: Point): void {
    if (!this.hostile) return
    this.fall('broken', at)
  }
  private fall(type: 'broken' | 'spent', at: Point): void {
    this.down = true
    this.ally = 0
    this.atk = undefined
    this.events.push({ type, at: this.p ?? at })
    this.body.setActive(false, this.p ?? at)
    for (const e of [this.weapon, this.string, this.glint, this.halo, this.warn, this.trail, ...this.pips]) show(e, false)
  }
  reelDirX(): number {
    return this.reelDir.x
  }
  reelDirZ(): number {
    return this.reelDir.z
  }
  /** the stagger's step back, one tick (Chorus.update draws it there) */
  reelStep(dt: number): Point | undefined {
    if (this.reel <= 0 || !this.p) return undefined
    const k = this.reel / 0.32
    this.reel = Math.max(0, this.reel - dt)
    const v = 4.5 * k * dt
    this.p = point(this.p.x + this.reelDir.x * v, this.p.y, this.p.z + this.reelDir.z * v)
    return this.p
  }
  /** an event from the chorus's own fighting (the caller plays its sound) */
  note(type: PuppetEvent['type'], at: Point): void {
    this.events.push({ type, at })
  }
  drain(): PuppetEvent[] {
    const e = this.events
    this.events = []
    return e
  }
  /** Draws it at `at` (feet) facing `yaw`: pose, blade, string, glint. */
  draw(dt: number, at: Point, yaw: number, clip: 'carry' | 'light' | 'heavy' | 'charge', clipT: number, crouch: number, glint: Tone | undefined): void {
    this.clock += dt
    const weapon = weaponPose(clip, clipT, at, yaw)
    this.body.setActive(true, at)
    this.body.update(dt, { ...idleStance(yaw), braced: clip !== 'carry', busy: clip !== 'carry', roll: crouch }, at, weapon)
    show(this.weapon, true)
    orient(this.weapon, weapon.grip, weapon.axis)
    this.head = add(at, point(0, 1.9 - crouch * 0.5, 0))
    if (this.ally <= 0) {
      show(this.string, true)
      link(this.string, add(this.head, point(0, 0.1, 0)), this.anchor(), 0.025, 0.025)
    }
    // the blows it can still take, as pips over its head (hidden while it plays for you)
    for (let i = 0; i < this.pips.length; i++) {
      const on = this.ally <= 0 && i < this.hpMax
      show(this.pips[i], on)
      if (!on) continue
      const lit = i < this.hp
      const x = (i - (this.hpMax - 1) / 2) * 0.24
      const s = lit ? 0.16 : 0.08
      place(this.pips[i], add(this.head, point(Math.cos(yaw) * x, 0.62, -Math.sin(yaw) * x)), 45, this.clock * 120, 45, point(s, s, s))
    }
    show(this.glint, !!glint)
    if (glint) {
      if (glint !== this.glintTone) tint(this.glint, glint === 'jump' ? AMBER : glint === 'hit' ? HOT : JADE, 3.2)
      this.glintTone = glint
      const s = 0.36 + 0.12 * Math.sin(this.clock * 26)
      place(this.glint, weapon.head, 45, 45, 0, point(s, s, s))
    }
  }
  /** On your side: it walks to its own side of the Stagemaster, faces it, and strikes it every ALLY_EVERY s. */
  playForYou(dt: number, boss: Point, side: number): void {
    this.ally -= dt
    if (this.ally <= 0) return this.fall('spent', this.p ?? boss)
    const p = this.p ?? boss
    const away = Math.atan2(p.x - boss.x, p.z - boss.z)
    const spot = point(boss.x + Math.sin(away + side * 0.4) * ALLY_RANGE, p.y, boss.z + Math.cos(away + side * 0.4) * ALLY_RANGE)
    const step = Math.min(1, (6 * dt) / Math.max(0.01, Math.hypot(spot.x - p.x, spot.z - p.z)))
    const at = point(mix(p.x, spot.x, step), p.y, mix(p.z, spot.z, step))
    this.p = at
    const yaw = Math.atan2(boss.x - at.x, boss.z - at.z)
    const near = Math.hypot(spot.x - at.x, spot.z - at.z) < 0.6
    if (this.allyT < 0 && near && this.clock - this.allyAt >= ALLY_EVERY) {
      this.allyT = 0
      this.allyAt = this.clock
    }
    let clipT = 0
    if (this.allyT >= 0) {
      const before = this.allyT
      this.allyT += dt
      clipT = Math.min(this.allyT, SWING_END)
      if (before < SWING_HIT && this.allyT >= SWING_HIT) this.events.push({ type: 'ally-strike', at })
      if (this.allyT >= SWING_END) this.allyT = -1
    }
    this.draw(dt, at, yaw, this.allyT >= 0 ? 'light' : 'carry', clipT, 0, undefined)
    show(this.halo, true)
    place(this.halo, add(this.head ?? at, point(0, 0.35, 0)), 0, (this.ally * 90) % 360, 0, point(0.7, 0.06, 0.7))
  }
}

export type ChorusCtx = {
  player: Point
  /** the player's feet above the floor under them */
  feet: number
  /** the tier's gap multiplier (roles.ts): volleys come this much further apart */
  gap: number
  boss: Point
  /** a volley, or a puppet's slash or blade (`what`), lands on the player (the Duel deals the damage) */
  hurt: (from: Point, heavy: boolean, what?: string) => void
  /** the night's pace for their own attacks, the player's velocity and how far aimed blades lead it */
  pup: { every: number; windup: number; most: number; hp: number }
  velocity: Point
  lead: number
}

/** The chorus as one: their ring, their count, their volleys. */
export class Chorus {
  readonly puppets: Puppet[]
  /** the ring's centre: it follows the player, a little late; it stands still while a volley plays */
  private center = point(24, 0, 30)
  private orbit = 0
  private count = VOLLEY_EVERY
  private next: 'jump' | 'dash' = 'jump'
  volley: { tone: 'jump' | 'dash'; t: number; hit: boolean } | undefined
  /** a volley's glint began this frame (the Duel plays the glint sound) */
  started = false
  constructor(n: number, railY: () => number) {
    this.puppets = Array.from({ length: n }, (_, i) => new Puppet('chorus-' + i, railY))
  }
  /** puppets dancing for the Stagemaster now (standing or being lowered) */
  get dancing(): number {
    return this.puppets.filter((u) => !u.down && u.ally <= 0).length
  }
  putAway(): void {
    for (const u of this.puppets) u.putAway()
    this.volley = undefined
  }
  /** The angle round the centre of dancer i of n: spread over the ring except the arc on the camera's side. */
  private slotAngle(i: number, n: number): number {
    const cam = Transform.getOrNull(engine.CameraEntity)?.position
    const toCam = cam ? Math.atan2(cam.x - this.center.x, cam.z - this.center.z) : Math.PI
    const span = Math.PI * 2 - CAMERA_GAP
    return toCam + CAMERA_GAP / 2 + span * ((i + 0.5) / Math.max(1, n)) + Math.sin(this.orbit) * SWAY * (span / (Math.PI * 2))
  }
  /** Lowers up to `n` puppets onto the ring round the player (each takes `hp` light blows); returns how many came down. */
  summon(n: number, player: Point, hp = BODY_HP): number {
    this.center = { ...player }
    this.count = VOLLEY_EVERY
    this.volley = undefined
    const free = this.puppets.filter((u) => u.down)
    const already = this.dancing // (a getter: it grows as they drop)
    const k = Math.min(n - already, free.length)
    const total = already + k
    for (let i = 0; i < k; i++) {
      const a = this.slotAngle(already + i, total)
      free[i].drop(point(player.x + Math.sin(a) * RING_R, player.y, player.z + Math.cos(a) * RING_R), hp)
    }
    return Math.max(0, k)
  }
  /** What to draw on the boards for the volley: the whole danger area, filling with the glint. */
  telegraph(): { at: Point; radius: number; fill: number; tone: 'jump' | 'dash' } | undefined {
    const v = this.volley
    if (!v || v.t > GLINT + STRIKE) return undefined
    return { at: this.center, radius: v.tone === 'jump' ? KICK_R : STAB_R, fill: Math.min(1, v.t / GLINT), tone: v.tone }
  }
  update(dt: number, c: ChorusCtx): PuppetEvent[] {
    const events: PuppetEvent[] = []
    const line = this.puppets.filter((u) => !u.down && u.ally <= 0)
    // allies first: they are not in the line
    this.puppets.forEach((u, i) => {
      if (!u.down && u.ally > 0) u.playForYou(dt, c.boss, i % 2 ? 1 : -1)
    })
    if (line.length === 0) this.volley = undefined
    const v = this.volley
    if (!v) {
      // the ring drifts after the player and turns; the count runs while anyone dances
      const k = 1 - Math.exp(-1.6 * dt)
      this.center = point(mix(this.center.x, c.player.x, k), c.player.y, mix(this.center.z, c.player.z, k))
      this.orbit += ORBIT * dt
      // a volley waits until no puppet is in the middle of its own attack
      if (line.some((u) => u.lowering <= 0) && (this.count -= dt) <= 0 && line.every((u) => !u.atk)) {
        this.volley = { tone: this.next, t: 0, hit: false }
        this.started = true
        this.next = this.next === 'jump' ? 'dash' : 'jump'
      }
    }
    const vol = this.volley
    if (vol) {
      const before = vol.t
      vol.t += dt
      const at = GLINT + STRIKE * 0.6
      if (before < at && vol.t >= at && !vol.hit) {
        vol.hit = true
        const d = Math.hypot(c.player.x - this.center.x, c.player.z - this.center.z)
        if (vol.tone === 'jump' ? d < KICK_R && c.feet < 0.45 : d < STAB_R) c.hurt(this.center, vol.tone === 'dash')
      }
      if (vol.t >= GLINT + STRIKE + RECOVER) {
        this.volley = undefined
        this.count = VOLLEY_EVERY * c.gap
      }
    }
    // between volleys a puppet may attack on its own (the night's pace, never more than `most` at once)
    if (!vol) {
      let busy = line.filter((u) => u.atk).length
      for (const u of line) {
        if (u.atk || u.lowering > 0 || !u.p) continue
        u.cool -= dt
        if (u.cool > 0 || busy >= c.pup.most || this.count < 1.2) continue
        const d = Math.hypot(c.player.x - u.p.x, c.player.z - u.p.z)
        const kind = d > 5.5 || (d > 2.4 && Math.random() < 0.4) ? 'throw' : 'slash'
        u.atk = { kind, t: 0, from: { ...u.p }, dir: point(0, 0, 1), lunge: 0, hit: false, back: false, hitBack: false, struck: false }
        u.note('wind', u.p)
        busy++
      }
    } else for (const u of line) if (u.atk) this.endAttack(u, c)
    // each dancer: its place on the ring, then how far in the volley has drawn it
    line.forEach((u, i) => {
      // a puppet reeling from a blow staggers back and does nothing else for a moment
      const reeled = u.reelStep(dt)
      if (reeled) return u.draw(dt, reeled, Math.atan2(-u.reelDirX(), -u.reelDirZ()), 'carry', 0, 0.35, undefined)
      if (u.atk && u.lowering <= 0 && u.p) return this.fight(u, dt, c)
      const a = this.slotAngle(i, line.length)
      let r = RING_R
      let clip: 'carry' | 'light' | 'heavy' | 'charge' = 'carry'
      let clipT = 0
      let crouch = 0
      let glint: Tone | undefined
      if (vol) {
        const t = vol.t
        if (t < GLINT) {
          glint = vol.tone
          clip = vol.tone === 'jump' ? 'heavy' : 'charge'
          clipT = Math.min(t, 0.25)
          crouch = vol.tone === 'jump' ? 0.6 * Math.min(1, t / 0.3) : 0
        } else if (t < GLINT + STRIKE) {
          const k = (t - GLINT) / STRIKE
          r = mix(RING_R, vol.tone === 'jump' ? RING_R * 0.35 : 0.55, k * k * (3 - 2 * k))
          clip = 'light'
          clipT = Math.min(SWING_END, k * SWING_END)
          crouch = vol.tone === 'jump' ? 0.6 : 0
        } else {
          const k = Math.min(1, (t - GLINT - STRIKE) / RECOVER)
          r = mix(vol.tone === 'jump' ? RING_R * 0.35 : 0.55, RING_R, k)
        }
      }
      const spot = point(this.center.x + Math.sin(a) * r, c.player.y, this.center.z + Math.cos(a) * r)
      const p = u.p ?? spot
      // lowering: straight down from the flies onto its mark
      if (u.lowering > 0) {
        u.lowering = Math.max(0, u.lowering - dt)
        const drop = Math.pow(u.lowering / DESCENT, 2)
        const at = point(p.x, mix(p.y, u.railY() - 2.8, drop), p.z)
        u.draw(dt, at, Math.atan2(this.center.x - p.x, this.center.z - p.z), 'carry', 0, 0, undefined)
        return
      }
      // a volley's lunge is fast; dancing places are kept at a walk
      const speed = vol && vol.t >= GLINT ? 14 : STEP_SPEED
      const dx = spot.x - p.x
      const dz = spot.z - p.z
      const dist = Math.hypot(dx, dz)
      const step = dist > 1e-3 ? Math.min(1, (speed * dt) / dist) : 1
      const bob = vol ? 0 : Math.abs(Math.sin(u.p ? this.orbit * 9 + i * 1.3 : 0)) * 0.12
      u.p = point(p.x + dx * step, c.player.y, p.z + dz * step)
      const yaw = Math.atan2(this.center.x - u.p.x, this.center.z - u.p.z)
      u.draw(dt, point(u.p.x, u.p.y + bob, u.p.z), yaw, clip, clipT, crouch, glint)
    })
    for (const u of this.puppets) events.push(...u.drain())
    return events
  }
  /** A puppet's own attack, one tick. A slash: it aims (coral glint, a coral strip to where it will cut),
   * lunges in and cuts, then stands there a moment. A throw: it aims along a strip and throws its blade, which flies
   * out THROW_R and comes back to its hand; either pass can cut the player. */
  private fight(u: Puppet, dt: number, c: ChorusCtx): void {
    const k = u.atk!
    const before = k.t
    k.t += dt
    const W = c.pup.windup * (k.kind === 'throw' ? 1.15 : 1)
    const p = u.p!
    const chest = point(c.player.x, c.player.y + 1.0, c.player.z)
    const floor = p.y + 0.05
    if (k.t < W) {
      // aim: it follows the player (leading a runner on harder nights), then holds the last quarter
      if (k.t < W * 0.75) {
        const ahead = k.kind === 'throw' ? Math.hypot(c.player.x - p.x, c.player.z - p.z) / BLADE_SPEED + (W - k.t) : W - k.t
        const tx = c.player.x + c.velocity.x * c.lead * ahead,
          tz = c.player.z + c.velocity.z * c.lead * ahead
        const dx = tx - p.x,
          dz = tz - p.z
        const len = Math.max(0.01, Math.hypot(dx, dz))
        k.dir = point(dx / len, 0, dz / len)
        k.lunge = k.kind === 'slash' ? clamp(len - 1.0, 0, LUNGE_MAX) : 0
      }
      const reach = k.kind === 'slash' ? k.lunge + SLASH_REACH + SLASH_R : THROW_R
      const fill = Math.min(1, k.t / W)
      show(u.warn, true)
      link(u.warn, point(p.x, floor, p.z), point(p.x + k.dir.x * reach * fill, floor, p.z + k.dir.z * reach * fill), k.kind === 'slash' ? SLASH_R * 1.6 : BLADE_R * 1.6, 0.03)
      u.draw(dt, p, Math.atan2(k.dir.x, k.dir.z), k.kind === 'slash' ? 'heavy' : 'charge', Math.min(k.t, 0.25), k.kind === 'slash' ? 0.3 : 0, 'hit')
      return
    }
    show(u.warn, false)
    if (k.kind === 'slash') {
      const s = Math.min(1, (k.t - W) / SLASH_TIME)
      const at = point(k.from.x + k.dir.x * k.lunge * s * s * (3 - 2 * s), p.y, k.from.z + k.dir.z * k.lunge * s * s * (3 - 2 * s))
      u.p = at
      if (!k.struck) {
        k.struck = true
        u.note('slash', at)
      }
      if (!k.hit && before < W + SLASH_TIME * 0.6 && k.t >= W + SLASH_TIME * 0.6) {
        k.hit = true
        const bx = at.x + k.dir.x * SLASH_REACH,
          bz = at.z + k.dir.z * SLASH_REACH
        if (Math.hypot(c.player.x - bx, c.player.z - bz) < SLASH_R && c.feet < 0.6) c.hurt(at, false, 'slash')
      }
      u.draw(dt, at, Math.atan2(k.dir.x, k.dir.z), k.t < W + SLASH_TIME ? 'light' : 'carry', Math.min(SWING_END, ((k.t - W) / SLASH_TIME) * SWING_END), 0, undefined)
      if (k.t >= W + SLASH_TIME + SLASH_REST) this.endAttack(u, c)
      return
    }
    // the throw: out along the strip, then back to its hand
    if (!k.blade) {
      k.blade = point(p.x, p.y + 1.1, p.z)
      u.note('throw', p)
    }
    const b = k.blade
    const step = BLADE_SPEED * dt
    if (!k.back) {
      k.blade = point(b.x + k.dir.x * step, b.y, b.z + k.dir.z * step)
      if (Math.hypot(k.blade.x - p.x, k.blade.z - p.z) >= THROW_R) k.back = true
    } else {
      const hand = point(p.x, p.y + 1.1, p.z)
      const dx = hand.x - b.x,
        dz = hand.z - b.z
      const len = Math.hypot(dx, dz)
      if (len <= step + 0.2) {
        u.note('catch', p)
        return this.endAttack(u, c)
      }
      k.blade = point(b.x + (dx / len) * step, b.y, b.z + (dz / len) * step)
    }
    const near = Math.hypot(chest.x - k.blade.x, chest.z - k.blade.z) < BLADE_R && c.feet < 1.2
    if (near && !(k.back ? k.hitBack : k.hit)) {
      if (k.back) k.hitBack = true
      else k.hit = true
      c.hurt(k.blade, false, 'blade')
    }
    u.draw(dt, p, Math.atan2(k.dir.x, k.dir.z), 'carry', 0, 0, undefined)
    // the blade flies flat and spinning, a little larger than in the hand, with a coral streak behind it along its path
    // and a hot glint at its centre
    const spin = (k.t * 1500) % 360
    place(u.weapon, k.blade, 90, spin, 0, point(1.35, 1.35, 1.35))
    const back = k.back ? -1 : 1
    const tail = point(k.blade.x - k.dir.x * 1.8 * back, k.blade.y, k.blade.z - k.dir.z * 1.8 * back)
    show(u.trail, true)
    link(u.trail, tail, k.blade, 0.32, 0.05)
    show(u.glint, true)
    if (this.glintSeen !== u) tint(u.glint, HOT, 3.4)
    this.glintSeen = u
    const g = 0.42 + 0.14 * Math.sin(k.t * 40)
    place(u.glint, k.blade, 45, spin, 45, point(g, g, g))
  }
  private glintSeen: Puppet | undefined
  private endAttack(u: Puppet, c: ChorusCtx): void {
    u.atk = undefined
    show(u.warn, false)
    show(u.trail, false)
    u.cool = c.pup.every * (0.8 + 0.4 * Math.random())
  }
  /** Take the Strings: the nearest hostile puppet plays for you; with none on stage, one is conjured at your side. */
  take(p: Point): boolean {
    let best: Puppet | undefined
    let dist = 16
    for (const u of this.puppets)
      if (u.hostile && u.p && Math.hypot(u.p.x - p.x, u.p.z - p.z) < dist) {
        best = u
        dist = Math.hypot(u.p.x - p.x, u.p.z - p.z)
      }
    if (best) {
      best.turn(ALLY.taken)
      return true
    }
    const free = this.puppets.find((u) => u.down)
    if (!free) return false
    free.conjure(point(p.x + 1.2, p.y, p.z), ALLY.conjured)
    return true
  }
  /** A ring (the Toll, a plunge, the Last Bell) shatters the hostile puppets within `radius` of `at`. */
  shatter(at: Point, radius: number): void {
    for (const u of this.puppets) if (u.hostile && u.p && Math.hypot(u.p.x - at.x, u.p.z - at.z) < radius && Math.abs(u.p.y - at.y) < 1.8) u.shatter(u.p)
  }
}
