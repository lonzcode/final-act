// The player's fighting state. Left click taps a basic attack and holds a heavy one; E and 1 are the role's skills,
// 2 its finisher (three bells), F the shared dash, plus the native jump and double jump. Movement stays native;
// strikes, dashes, hits and hit stop are solved here at the scene tick and drawn by the Warden.
// The Warden's hammer strikes sweep the maul through the targets; the Conductor's and the Follow-spot's strikes fire a
// shot at their open time ('fire' events, player/shots.ts) instead.
import { add, clamp, distance, heading, mix, mul, normalize, point, Point, segmentDistance, segmentsDistance, sub } from '../core/math'
import { Clip, clipLength, weaponPose, WeaponPose } from './pose'
import { idleStance, Stance } from './warden'
import { cast, maxHealth, role, RoleId, SKILLS, SkillId, tier, unlocked } from '../roles'

/** How each role holds its weapon when idle, and while charging a heavy blow or shot (motions.json). */
const CARRY: Record<RoleId, Clip> = { warden: 'carry', conductor: 'carry-baton', spotlight: 'carry-bow' }
const AIM: Record<RoleId, Clip> = { warden: 'charge', conductor: 'aim-baton', spotlight: 'aim-bow' }

/** Everything that can hit the boss. Hammer: light, heavy, plunge, peal (the Toll ring), last (the Last Bell).
 * Shots: note, chord, arrow, beam, volley, finale. echo: a puppet that has turned to your side. The skill casts that
 * deal nothing themselves are 'cast' and 'guard'. */
export type Strike = 'light' | 'heavy' | 'plunge' | 'peal' | 'last' | 'note' | 'chord' | 'arrow' | 'beam' | 'volley' | 'finale' | 'echo' | 'cast' | 'guard'
type StrikeSpec = { clip: Clip; start: number; end: number; open: number; close: number; damage: number; freeze: number; shot?: boolean; cancel?: number }
// Times are clip seconds (30 fps keys). The plunge reuses the second half of the leaping strike: it starts mid-air.
export const STRIKES: Record<Strike, StrikeSpec> = {
  light: { clip: 'light', start: 0, end: 14 / 30, open: 3.8 / 30, close: 8.8 / 30, damage: 11, freeze: 0.07, cancel: 10 / 30 },
  heavy: { clip: 'heavy', start: 0, end: 25 / 30, open: 4.8 / 30, close: 9.7 / 30, damage: 28, freeze: 0.125 },
  plunge: { clip: 'vault', start: 10 / 30, end: 28 / 30, open: 14 / 30, close: 19.2 / 30, damage: 24, freeze: 0.15 },
  // The Toll (the Warden's 1, strike id 'peal'): the hammer rings the boards and a ring of sound goes out ('peal-ring').
  peal: { clip: 'peal', start: 0, end: 22 / 30, open: 9.3 / 30, close: 9.3 / 30, damage: 30, freeze: 0.1 },
  last: { clip: 'peal', start: 0, end: 26 / 30, open: 11 / 30, close: 11 / 30, damage: 150, freeze: 0.2 },
  // the Conductor conducts: a flick of the baton is a note, a full sweep a chord
  note: { clip: 'light', start: 1 / 30, end: 13 / 30, open: 4 / 30, close: 4 / 30, damage: 6, freeze: 0, shot: true, cancel: 8 / 30 },
  chord: { clip: 'heavy', start: 0, end: 20 / 30, open: 5 / 30, close: 5 / 30, damage: 30, freeze: 0, shot: true },
  // the Follow-spot shoots from the shoulder
  arrow: { clip: 'shoot', start: 0, end: 9 / 30, open: 1 / 30, close: 1 / 30, damage: 8, freeze: 0, shot: true, cancel: 6 / 30 },
  beam: { clip: 'shoot', start: 0, end: 14 / 30, open: 1 / 30, close: 1 / 30, damage: 26, freeze: 0, shot: true },
  volley: { clip: 'shoot', start: 0, end: 14 / 30, open: 2 / 30, close: 2 / 30, damage: 9, freeze: 0, shot: true },
  finale: { clip: 'cast', start: 0, end: 18 / 30, open: 6 / 30, close: 6 / 30, damage: 12, freeze: 0, shot: true },
  echo: { clip: 'light', start: 0, end: 14 / 30, open: 3.8 / 30, close: 8.8 / 30, damage: 7, freeze: 0 },
  // a skill cast (Fermata, Take the Strings, Follow-spot, Full Lights): the weapon raised, the effect at `open`
  cast: { clip: 'cast', start: 0, end: 16 / 30, open: 6 / 30, close: 6 / 30, damage: 0, freeze: 0 },
  // the Bell Guard: the hammer across the body; a blow in the first PARRY seconds is parried
  guard: { clip: 'guard', start: 0, end: 18 / 30, open: 1 / 30, close: 15 / 30, damage: 0, freeze: 0 }
}
/** The tap is a chain of three: steps 2 and 3 use their own clips and timing (step 3, the finisher, is a slower,
 * harder blow). A press during a blow is kept and chains at the blow's `cancel` time instead of waiting for its end;
 * the chain resets COMBO_GAP s after a blow without another. */
export const COMBO: Partial<Record<Strike, [StrikeSpec, StrikeSpec]>> = {
  light: [
    { clip: 'light2', start: 0, end: 15 / 30, open: 4 / 30, close: 8.6 / 30, damage: 12, freeze: 0.085, cancel: 10.5 / 30 },
    { clip: 'light3', start: 0, end: 22 / 30, open: 8.5 / 30, close: 11 / 30, damage: 20, freeze: 0.15, cancel: 16 / 30 }
  ],
  // the Conductor: a backhand flick, then a flourish that throws three notes (controller.ts fire)
  note: [
    { clip: 'light2', start: 1 / 30, end: 13 / 30, open: 4.5 / 30, close: 4.5 / 30, damage: 6, freeze: 0, shot: true, cancel: 8 / 30 },
    { clip: 'light3', start: 2 / 30, end: 18 / 30, open: 9 / 30, close: 9 / 30, damage: 6, freeze: 0, shot: true, cancel: 13 / 30 }
  ],
  // the Follow-spot: a second quick shot, then a drawn, heavier one
  arrow: [
    { clip: 'shoot', start: 0, end: 9 / 30, open: 1 / 30, close: 1 / 30, damage: 8, freeze: 0, shot: true, cancel: 6 / 30 },
    { clip: 'aim-bow', start: 0, end: 14 / 30, open: 6 / 30, close: 6 / 30, damage: 14, freeze: 0, shot: true, cancel: 10 / 30 }
  ]
}
/** how hard each step of the chain lands (the duel multiplies its damage and stagger by it) */
export const STEP_POWER = [1, 1.15, 1.6]
/** a press is kept for the next blow only this close to its cancel time: a buffer of about 150-170 ms feels
 * responsive, while queueing a press for the whole blow makes the fight feel sticky. Rounded up for the scene's ~30 Hz
 * ticks. */
const BUFFER = 0.22
const COMBO_GAP = 0.6 // long enough to carry the chain through a dash (0.27 s)
/** strikes that hold the player still until they land (the rest let them move, slower: controller.ts) */
const ROOTS = new Set<Strike>(['plunge', 'peal', 'last'])
/** The timing of a blow in flight: its strike's, or its chain step's. */
export function swingSpec(s: { strike: Strike; step?: number }): StrikeSpec {
  const c = s.step && s.step > 1 ? COMBO[s.strike] : undefined
  return c ? c[(s.step ?? 2) - 2] : STRIKES[s.strike]
}
export const PEAL_RADIUS = 6.5
export const LAST_RADIUS = 8.5
export const BELLS = 3 // the finisher's charge
/** How much of a bell each of the role's own attacks charges when it hits the Stagemaster or a puppet (charges());
 * quick shots charge less than a hammer blow. Skills charge nothing, so a finisher's own hits (the Grand Finale's
 * twelve notes) cannot charge the next one at once; hitting a shell or a bolt charges nothing either. A perfect dodge
 * or a parry gives BELL_SKILL. The finisher also has its own cooldown (roles.ts). */
const CHARGE: Partial<Record<Strike, number>> = { light: 0.25, heavy: 0.5, plunge: 0.45, note: 0.1, chord: 0.3, arrow: 0.12, beam: 0.35 }
const BELL_SKILL = 0.75
const charges = (target: string) => target.startsWith('boss:') || target.startsWith('chorus-')
export const PARRY = 0.28 // seconds from raising the Bell Guard in which a blow is parried, not just blocked
export const HOLD_FOR_HEAVY = 0.24
export const PLUNGE_HOLD = 0.16
/** how long a hit reaction holds before a dash can roll out of it (s) */
export const WAKE = 0.35
export const DASH_TIME = 0.27
// one dash (about 19 m/s) clears the pounce circle from its middle with 1.8 m to spare, a charge's lane from anywhere
// in it, and the claw's 8.2 m reach from 3 m out
export const DASH_RANGE = 5.2
export const DASH_COOLDOWN = 0.9 // with 0.32 s of invulnerability per dash, a shorter cooldown would keep the player untouchable
export const INVULNERABLE = 0.32
export const PERFECT_WINDOW = 0.16
/** The Warden's health on the premiere; every role and tier has its own (roles.ts maxHealth). */
export const MAX_HEALTH = 120

/** Something the hammer can hit. Returning false means the hammer passed through (already broken, out of reach).
 * `priority`: when one tick of a swing touches several targets, the highest is offered first (the heart before a
 * claw before plain armour), so the blow counts where it matters. */
export type Target = {
  id: string
  kind: 'sphere' | 'segment'
  a: () => Point | undefined
  b?: () => Point | undefined
  radius: number
  priority?: number
  /** token: a shot's own identity and strength (shots.ts); a hammer swing leaves it out */
  hit: (strike: Strike, at: Point, push: Point, token?: { power: number; crit: boolean }) => boolean
}
/** The maul as hit detection sees it, matching the drawn model (as controller.ts orients it): the head is a T across
 * the shaft top -- bell face 0.42 m to one side, the jade back 0.40 m to the other -- plus the upper shaft. */
const HEAD_AT = 1.22
const HEAD_HALF = { face: 0.42, back: 0.4 }
const HEAD_THICK = 0.21
const SHAFT_FROM = 0.55
const SHAFT_THICK = 0.08
/** Sub-steps per tick along the hammer's path: a heavy swing moves the head ~0.5 m per scene tick. */
const SWEEP_STEPS = 5
type Caps = { a: Point; b: Point; base: Point; head: Point }
function capsOf(w: WeaponPose): Caps {
  const ax = w.axis
  // the model is turned by Quaternion.lookRotation(axis, up): its local x (where the bell face points) is cross(up, axis)
  const up = Math.abs(ax.y) > 0.98 ? point(0, 0, -1) : point(0, 1, 0)
  const side = normalize(point(up.y * ax.z - up.z * ax.y, up.z * ax.x - up.x * ax.z, up.x * ax.y - up.y * ax.x))
  const head = add(w.grip, mul(ax, HEAD_AT))
  return { head, a: add(head, mul(side, HEAD_HALF.face)), b: sub(head, mul(side, HEAD_HALF.back)), base: add(w.grip, mul(ax, SHAFT_FROM)) }
}
const lerpP = (a: Point, b: Point, t: number) => point(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))

export type FighterEvent =
  | { type: 'swing'; strike: Strike }
  | { type: 'contact'; strike: Strike; at: Point; target: string; damage: number }
  | { type: 'whiff'; strike: Strike }
  | { type: 'dash'; from: Point; to: Point }
  | { type: 'perfect'; at: Point }
  | { type: 'hurt'; at: Point; from: Point; heavy: boolean; health: number }
  | { type: 'landed-plunge'; at: Point }
  | { type: 'peal-ring'; at: Point }
  | { type: 'bells'; bells: number }
  | { type: 'down' }
  | { type: 'fire'; strike: Strike; yaw: number; step: number }
  | { type: 'finisher'; at: Point }
  | { type: 'skill'; skill: SkillId; yaw: number }
  | { type: 'parry'; at: Point; from: Point }
  | { type: 'blocked'; at: Point }

export type Swing = { strike: Strike; step: number; power: number; time: number; yaw: number; freeze: number; struck: Set<string>; contact: boolean; from?: Point }
type Reaction = { clip: 'stumble' | 'knockdown'; time: number; yaw: number }

export class Fighter {
  health = MAX_HEALTH
  maxHealth = MAX_HEALTH
  /** seconds left before each skill key can be used again */
  cooldown = { e: 0, one: 0, two: 0 }
  /** the current act (0..2 for Acts I-III); later acts unlock more skills */
  act = 0
  /** the Bell Guard is up (seconds since raised) */
  guard: number | undefined
  /** the skill whose cast is playing (its effect fires at the cast's open time) */
  private casting: SkillId | undefined
  /** read-only view of `casting` (fermata, strings, mark, fullspot), for the skill banners */
  get castSkill(): SkillId | undefined {
    return this.casting
  }
  swing: Swing | undefined
  charge: number | undefined
  dash: { time: number; dir: Point } | undefined
  reaction: Reaction | undefined
  dashCooldown = 0
  airDashUsed = false
  invulnerable = 0
  graceLeft = 0
  airborne = false
  chargeInAir = false
  slowMo = 0
  bells = 0
  hitsTaken = 0
  contacts = 0
  perfects = 0
  private yaw = 0
  private events: FighterEvent[] = []
  private lastCaps: Caps | undefined
  readonly targets = new Map<string, Target>()

  reset(): void {
    this.maxHealth = maxHealth()
    this.health = this.maxHealth
    this.swing = this.charge = this.dash = this.reaction = this.guard = this.casting = undefined
    this.dashCooldown = this.invulnerable = this.graceLeft = this.slowMo = 0
    this.cooldown = { e: 0, one: 0, two: 0 }
    this.airDashUsed = false
    this.events = []
  }
  /** A new show: also clears the meter and the results counters. */
  resetAll(): void {
    this.reset()
    this.bells = this.hitsTaken = this.contacts = this.perfects = 0
  }
  /** E, 1 or 2: the role's skill on that key. False when it cannot be used now (locked, cooling down, no bells, busy). */
  skill(slot: 'e' | 'one' | 'two', yaw: number): boolean {
    if (!this.alive || this.reaction || !unlocked(slot, this.act)) return false
    const id = role()[slot]
    const spec = SKILLS[id]
    if (this.cooldown[slot] > 0) return false
    if (spec.bells && this.bells < spec.bells) return false
    // a skill cuts a swing short once it has landed or missed (after its window), like the dash
    if (this.swing && this.swing.time < swingSpec(this.swing).close) return false
    this.comboStep = 0
    this.swing = undefined
    this.charge = undefined
    this.yaw = yaw
    this.cooldown[slot] = spec.cooldown
    if (spec.bells) {
      this.bells -= spec.bells
      this.events.push({ type: 'bells', bells: Math.floor(this.bells) })
    }
    switch (id) {
      case 'guard':
        this.guard = 0
        this.begin('guard', yaw)
        break
      case 'toll':
        this.begin('peal', yaw)
        this.invulnerable = Math.max(this.invulnerable, STRIKES.peal.open + 0.1)
        break
      case 'lastbell':
        this.begin('last', yaw)
        this.invulnerable = Math.max(this.invulnerable, STRIKES.last.end)
        break
      case 'volley':
        this.begin('volley', yaw)
        break
      case 'finale':
        this.begin('finale', yaw)
        this.invulnerable = Math.max(this.invulnerable, STRIKES.finale.open + 0.2)
        break
      default:
        // fermata, strings, mark, fullspot: a cast whose effect the game applies at its open time
        this.casting = id
        this.begin('cast', yaw)
    }
    return true
  }
  /** A shot of ours struck something (shots.ts): it counts like a hammer contact for the finisher's bells. */
  shotContact(target: string, strike: Strike): void {
    if (target === 'last-bell') return
    this.contacts++
    if (charges(target)) this.gain(CHARGE[strike] ?? 0)
  }
  private gain(n: number): void {
    const before = Math.floor(this.bells)
    this.bells = Math.min(BELLS, this.bells + n)
    if (Math.floor(this.bells) !== before) this.events.push({ type: 'bells', bells: Math.floor(this.bells) })
  }
  get alive(): boolean {
    return this.health > 0
  }
  /** Walking and the native jump are switched off while true. */
  get rooted(): boolean {
    if (this.dash || this.reaction) return true
    const s = this.swing
    return !!s && ROOTS.has(s.strike) && s.time < swingSpec(s).close + 0.05
  }
  /** a blow or a held charge: the player moves slower (controller.ts) but is not held still */
  get attacking(): boolean {
    return !!this.swing || this.charge !== undefined
  }
  /** a heavy blow or the chain's finisher: slower still while it plays (x0.45 of the free pace) */
  get heavyBlow(): boolean {
    const s = this.swing
    return !!s && (s.strike === 'heavy' || s.strike === 'chord' || s.step === 3)
  }
  get busy(): boolean {
    return this.rooted
  }

  /** A press late in a swing is kept and starts the next strike at this one's cancel time, or its end (a combo). */
  queued = false
  press(yaw: number): void {
    if (!this.alive || this.reaction) return
    if (this.swing) {
      const k = this.swing.strike
      // kept if pressed within BUFFER of the blow's cancel time (or after it), used at that time
      const spec = swingSpec(this.swing)
      const cancelAt = spec.cancel ?? spec.end
      if (k !== 'peal' && k !== 'last' && k !== 'guard' && k !== 'cast' && k !== 'finale' && k !== 'volley' && this.swing.time >= cancelAt - BUFFER) {
        this.queued = true
        this.yaw = yaw
      }
      return
    }
    // Tap: a slash (in the air it reaches strings and high joints). Hold: a heavy blow, or in the air a plunge.
    // The ranged roles have no plunge: in the air a hold is their charged shot too.
    this.charge = 0
    this.chargeInAir = this.airborne && !role().ranged
    this.yaw = yaw
  }
  /** One air strike per jump: chained air slashes would make fighting from the air too safe. */
  airStrikeUsed = false
  release(yaw: number): void {
    if (this.charge === undefined) return
    const held = this.charge
    this.charge = undefined
    const r = role()
    if (this.airborne && !r.ranged) {
      if (this.airStrikeUsed) return
      this.airStrikeUsed = true
    }
    const strike = held >= HOLD_FOR_HEAVY ? r.hold : r.tap
    // the chain: the next step if this tap follows a step of the same strike closely enough
    const step = strike === r.tap && COMBO[strike] && this.comboStrike === strike && this.sinceSwing < COMBO_GAP && this.comboStep < 3 ? this.comboStep + 1 : 1
    this.comboStep = COMBO[strike] ? step : 0
    this.comboStrike = strike
    this.begin(strike, yaw, step)
  }
  /** the chain's last step (0: none) and how long since a blow ended */
  comboStep = 0
  private comboStrike: Strike | undefined
  private sinceSwing = 9
  /** Returns the dash vector to glide along, or undefined if the dash is not allowed now. */
  tryDash(dir: Point): Point | undefined {
    // a knockdown lasts 1.23 s but on the harder nights the protection after a hit is only 0.55-0.85 s, so after WAKE
    // seconds of a hit reaction the player can roll out of it with a dash; otherwise a follow-up could land with no way out
    if (!this.alive || (this.reaction && this.reaction.time < WAKE) || this.dashCooldown > 0) return undefined
    if (this.airborne && this.airDashUsed) return undefined
    // light blows can be dodged out of before they land, strong ones commit: the chain's first two steps and quick
    // shots cancel into a dash at any time, a heavy blow or the finisher at any time but around its hit window.
    // The dash does not reset the chain: the next tap carries on.
    const s = this.swing
    const quick = !!s && (s.strike === 'light' || s.strike === 'note' || s.strike === 'arrow') && s.step < 3
    if (s && !quick && s.time >= swingSpec(s).open - 0.03 && s.time < swingSpec(s).close) return undefined
    if (s) this.sinceSwing = 0 // the chain's gap counts from here
    this.queued = false
    this.swing = undefined
    this.charge = undefined
    this.guard = undefined
    if (this.airborne) this.airDashUsed = true
    this.reaction = undefined // the wake-up roll
    this.dash = { time: 0, dir }
    // the night (difficulty tier) sets the cooldown and the invulnerability; DASH_COOLDOWN and INVULNERABLE are the
    // matinee's values
    this.dashCooldown = tier().dashCd
    this.invulnerable = tier().iframes
    return mul(dir, DASH_RANGE)
  }
  private begin(strike: Strike, yaw: number, step = 1): void {
    const spec = swingSpec({ strike, step })
    this.swing = { strike, step, power: COMBO[strike] ? STEP_POWER[step - 1] : 1, time: spec.start, yaw, freeze: 0, struck: new Set(), contact: false }
    this.lastCaps = undefined
    this.events.push({ type: 'swing', strike })
  }

  /** A hazard reached the fighter. Returns 'perfect', 'dodged' or 'hit'. */
  hurt(from: Point, p: Point, heavy: boolean, damage = heavy ? 26 : 18): 'perfect' | 'dodged' | 'hit' {
    // the Bell Guard: a blow in its first moment is parried (it costs nothing and gives a bell), later only blocked
    if (this.guard !== undefined && this.alive) {
      if (this.guard <= tier().parry) { // PARRY on the matinee, shorter on harder nights
        if (this.slowMo <= 0) {
          this.gain(BELL_SKILL)
          this.events.push({ type: 'parry', at: p, from })
        }
        this.slowMo = Math.max(this.slowMo, 0.45)
        return 'perfect'
      }
      this.events.push({ type: 'blocked', at: p })
      this.graceLeft = Math.max(this.graceLeft, 0.4)
      return 'dodged'
    }
    // the perfect-dodge window and its slow motion are the night's (PERFECT_WINDOW and 0.7 s on the matinee)
    if (this.dash && this.dash.time <= tier().perfect) {
      if (this.slowMo <= 0) {
        this.perfects++
        this.gain(BELL_SKILL)
        this.events.push({ type: 'perfect', at: p })
      }
      this.slowMo = Math.max(this.slowMo, tier().slow)
      return 'perfect'
    }
    if (this.invulnerable > 0 || this.graceLeft > 0 || !this.alive) return 'dodged'
    this.health = Math.max(0, this.health - damage)
    this.hitsTaken++
    this.graceLeft = tier().grace // the night's grace after a hit: shorter on harder nights, so a follow-up can land sooner
    this.swing = this.charge = this.dash = this.guard = this.casting = undefined
    const away = sub(p, from)
    this.reaction = { clip: heavy ? 'knockdown' : 'stumble', time: 0, yaw: Math.atan2(-away.x, -away.z) }
    this.events.push({ type: 'hurt', at: p, from, heavy, health: this.health })
    if (!this.alive) this.events.push({ type: 'down' })
    return 'hit'
  }

  /** The current weapon and body clip, for drawing. */
  clipAt(): { clip: Clip; time: number; yaw: number } {
    if (this.reaction) return { clip: this.reaction.clip, time: this.reaction.time, yaw: this.reaction.yaw }
    if (this.swing) return { clip: swingSpec(this.swing).clip, time: this.swing.time, yaw: this.swing.yaw }
    const aim = AIM[cast.role]
    if (this.charge !== undefined) return { clip: aim, time: Math.min(this.charge, clipLength(aim)), yaw: this.yaw }
    if (this.dash) return { clip: cast.role === 'warden' ? 'dodge' : CARRY[cast.role], time: this.dash.time, yaw: Math.atan2(this.dash.dir.x, this.dash.dir.z) }
    return { clip: CARRY[cast.role], time: 0, yaw: this.yaw }
  }
  stance(bodyYaw: number, sprinting: boolean): Stance {
    const s = idleStance(this.reaction?.yaw ?? this.swing?.yaw ?? (this.charge !== undefined ? this.yaw : bodyYaw))
    s.braced = !!this.swing || this.charge !== undefined
    s.busy = this.busy
    // the dash crouch drops fast, holds, then rises slowly, instead of a symmetric arc
    const du = this.dash ? clamp(this.dash.time / DASH_TIME, 0, 1) : 0
    s.roll = !this.dash ? 0 : du < 0.3 ? 1 - Math.pow(1 - du / 0.3, 2) : du < 0.6 ? 1 : 1 - Math.pow((du - 0.6) / 0.4, 1.6)
    s.drive = this.swing?.strike === 'plunge' ? 0.6 : 0
    s.sprinting = sprinting
    return s
  }
  weapon(p: Point, bodyYaw: number): WeaponPose {
    const c = this.clipAt()
    return weaponPose(c.clip, c.time, p, this.swing || this.reaction || this.charge !== undefined || this.dash ? c.yaw : bodyYaw)
  }

  update(dt: number, p: Point, bodyYaw: number): void {
    this.dashCooldown = Math.max(0, this.dashCooldown - dt)
    this.cooldown.e = Math.max(0, this.cooldown.e - dt)
    this.cooldown.one = Math.max(0, this.cooldown.one - dt)
    this.cooldown.two = Math.max(0, this.cooldown.two - dt)
    if (this.guard !== undefined && (this.guard += dt) >= STRIKES.guard.close) this.guard = undefined
    this.invulnerable = Math.max(0, this.invulnerable - dt)
    this.graceLeft = Math.max(0, this.graceLeft - dt)
    this.slowMo = Math.max(0, this.slowMo - dt)
    if (!this.airborne) this.airDashUsed = this.airStrikeUsed = false
    if (this.charge !== undefined) {
      this.charge += dt
      if (this.chargeInAir && this.charge >= PLUNGE_HOLD) {
        this.charge = undefined
        this.airStrikeUsed = true
        this.begin('plunge', this.yaw)
      }
    }
    if (this.dash && (this.dash.time += dt) >= DASH_TIME) this.dash = undefined
    if (this.reaction && (this.reaction.time += dt) >= clipLength(this.reaction.clip)) this.reaction = undefined
    const s = this.swing
    if (!s) {
      this.sinceSwing += dt
      return
    }
    if (s.freeze > 0) {
      s.freeze = Math.max(0, s.freeze - dt) // hit stop: the hammer holds at the contact point
      return
    }
    const spec = swingSpec(s)
    const before = s.time
    s.time += dt
    if (s.strike === 'plunge' && before < spec.open && s.time >= spec.open) this.events.push({ type: 'landed-plunge', at: p })
    const opened = before < spec.open && s.time >= spec.open
    if (s.strike === 'peal' || s.strike === 'last') {
      if (opened) this.events.push({ type: 'peal-ring', at: p })
    } else if (s.strike === 'cast') {
      if (opened && this.casting) this.events.push({ type: 'skill', skill: this.casting, yaw: s.yaw })
    } else if (spec.shot) {
      if (opened) this.events.push({ type: 'fire', strike: s.strike, yaw: s.yaw, step: s.step })
    } else if (s.strike === 'guard') {
      // nothing to sweep: the guard is a stance
    } else if (s.time >= spec.open && s.time <= spec.close + dt) this.sweep(s, p, bodyYaw)
    else this.lastCaps = capsOf(this.weapon(p, bodyYaw)) // the path into the window is swept from the tick before it
    // the step-3 hammer blow hits the boards: a small ring (puppets near it break; index.ts)
    if (s.strike === 'light' && s.step === 3 && before < spec.open && s.time >= spec.open) this.events.push({ type: 'finisher', at: p })
    // a kept press chains at the cancel time; otherwise the blow plays out
    if (s.time >= spec.end || (this.queued && spec.cancel !== undefined && s.time >= spec.cancel)) {
      if (!s.contact && !spec.shot && spec.damage > 0) this.events.push({ type: 'whiff', strike: s.strike })
      if (s.strike === 'cast') this.casting = undefined
      this.swing = undefined
      this.sinceSwing = 0
      if (this.queued) {
        this.queued = false
        this.charge = 0 // the controller releases it next frame unless the button is still held (then it is a heavy)
        this.chargeInAir = this.airborne
      }
    }
  }
  /** Checks the maul's path since the last tick against every target, once per target per swing: the head (a T-shaped
   * capsule) and the upper shaft, at SWEEP_STEPS positions between the last tick and this one, so a fast swing cannot
   * pass through a leg between two ticks. A target is struck at the nearest sub-step. */
  private sweep(s: Swing, p: Point, bodyYaw: number): void {
    const now = capsOf(this.weapon(p, bodyYaw))
    const was = this.lastCaps ?? now
    this.lastCaps = now
    const spec = swingSpec(s)
    const list = [...this.targets.values()].sort((x, y) => (y.priority ?? 0) - (x.priority ?? 0))
    for (const t of list) {
      if (s.struck.has(t.id)) continue
      const a = t.a()
      if (!a) continue
      const b = t.kind === 'segment' ? t.b?.() : undefined
      if (t.kind === 'segment' && !b) continue
      let at: Point | undefined
      for (let k = 1; k <= SWEEP_STEPS && !at; k++) {
        const f = k / SWEEP_STEPS
        const ha = lerpP(was.a, now.a, f),
          hb = lerpP(was.b, now.b, f),
          hc = lerpP(was.head, now.head, f),
          base = lerpP(was.base, now.base, f)
        const dHead = b ? segmentsDistance(ha, hb, a, b) : segmentDistance(ha, hb, a)
        const dShaft = b ? segmentsDistance(base, hc, a, b) : segmentDistance(base, hc, a)
        if (dHead <= t.radius + HEAD_THICK || dShaft <= t.radius + SHAFT_THICK) at = hc
      }
      if (!at) continue
      const head = at
      const from = was.head
      const push = sub(now.head, from)
      if (!t.hit(s.strike, head, distance(now.head, from) > 0.01 ? push : heading(s.yaw))) continue
      s.struck.add(t.id)
      if (!s.contact) s.freeze = spec.freeze
      s.contact = true
      if (t.id !== 'last-bell') {
        this.contacts++
        if (charges(t.id)) this.gain(CHARGE[s.strike] ?? 0)
      }
      this.events.push({ type: 'contact', strike: s.strike, at: head, target: t.id, damage: spec.damage })
    }
  }
  drain(): FighterEvent[] {
    const out = this.events
    this.events = []
    return out
  }
}
