// The duel with the Stagemaster: one boss, three phases (acts), one loop. It picks a move by distance, cooldown and
// weight (rarely the same one twice), turns toward the player during the wind-up and commits during the active part,
// then recovers: that is the player's window. Two gauges: health falls with every blow; posture fills with heavy
// blows, leg and claw hits, counters after a perfect dodge and returned bolts. Full posture breaks it and opens the
// heart bell to critical blows. Health cannot fall past a phase's threshold; reaching it plays the phase change
// (Act II: a leap onto the turntable; Act III: the mask shattering, the fake GAME OVER and the letters falling).
import { add, clamp, distance, ease, flatDistance, mix, mul, normalize, point, Point, rotated, sub } from '../core/math'
import { Sounds } from '../core/sound'
import { Debris } from '../fx/debris'
import { Controller } from '../player/controller'
import { LAST_RADIUS, PEAL_RADIUS, Strike, Target, swingSpec } from '../player/fighter'
import { tier } from '../roles'
import { LEAP_TIME, Side, SIDES, SERVE_RELEASE, Stagemaster } from '../boss/stagemaster'
import { ARENA, RAIL_Y, rig, STAGE } from '../theatre/venue'
import { Chorus, CHORUS_GUARD, Puppet } from '../acts/chorus'
import { COMBO, GAP, MOVES, MoveSpec, SPEED, TEMPO } from './moves'
import { BATTEN, DISC, Props, SHELLS, Tone } from './props'
import { after, backOut, powOut } from '../core/spring'

/** The Stagemaster's base health; the tier scales it (hpMax). */
export const HP = 850
/** Phase changes at 70% and 40% of the tier's health: the acts take 30 / 30 / 40% of it, so Act III, the climax,
 *  gets the largest share. */
const SPLITS = [0.7, 0.4, 0]
/** What each strike deals (before the part's multiplier) and how much posture it builds per point of that.
 * The hammer is the posture breaker; the ranged roles chip and aim. */
const BASE: Record<Strike, number> = { light: 11, heavy: 28, plunge: 24, peal: 40, last: 150, note: 6, chord: 26, arrow: 8, beam: 26, volley: 9, finale: 12, echo: 7, cast: 0, guard: 0 }
const POSTURE_PER: Record<Strike, number> = { light: 1, heavy: 1, plunge: 1, peal: 1, last: 1, note: 0.5, chord: 1, arrow: 0.45, beam: 0.8, volley: 0.5, finale: 0.6, echo: 0.6, cast: 0, guard: 0 }
/** What each strike deals on the heart bell while the Stagemaster is broken. */
const HEART: Record<Strike, number> = { light: 40, heavy: 90, plunge: 80, peal: 120, last: 220, note: 22, chord: 70, arrow: 20, beam: 85, volley: 18, finale: 26, echo: 20, cast: 0, guard: 0 }
const SHOT = new Set<Strike>(['note', 'chord', 'arrow', 'beam', 'volley', 'finale'])
const ARROWS = new Set<Strike>(['arrow', 'beam', 'volley'])
const MARK_TIME = 6
/** How fast a ring runs out (m/s). Rings run out to the arena's far corner and rushes run on until they meet its
 * edge, so a ring must be jumped and a rush dodged: neither can be outrun. */
const RING_SPEED = 14
/** A swipe's reach: its fan and its hit run this far from the Stagemaster. The claw itself sweeps at SWIPE_CLAW; the
 * slash it throws (the sweep trail) runs out to this edge. */
const SWIPE_R = 8.2
/** Moves that can follow straight on from the last one, and those that can feint. */
const CHAINS = new Set(['swipe', 'stab', 'lunge', 'stomp', 'spin', 'combo', 'charge', 'bolt', 'pounce'])
const FEINTS = new Set(['swipe', 'stab', 'lunge'])
const SWIPE_CLAW = 5.6
/** What each blow takes from the player, in hit points (a role has 80-120 on a Premiere, roles.ts). Heavier,
 * longer-telegraphed blows take more. */
const DAMAGE: Record<string, number> = { swipe: 18, combo: 14, slam: 24, stab: 16, lunge: 22, stomp: 16, spin: 20, charge: 32, barrage: 12, toll: 18, bolt: 16, letter: 14, puppet: 10, pounce: 24, slash: 10, blade: 12 }
/** The pounce's landing mark (dash out of it) and how far its shockwave runs on Closing Night. */
const POUNCE_R = 3.4
const POUNCE_RING = 13
/** Player health given back by a break and by a phase change. */
const HEAL = { break: 20, phase: 40 }
const RUSH_MAX = 40
const POSTURE = 100
/** Moves that play their own wind-up sound (the rest get the servo whirr when they begin). */
const SELF_WINDUP = new Set(['pounce', 'stomp', 'charge', 'toll', 'summon'])
/** How long it lies with its heart open for the finishing blow before it collapses on its own (s). */
const LAST_STAND = 9
const POSTURE_GAIN = 1.25 // scales every posture gain: above 1, breaks come sooner
const STAB_RADIUS = 1.2
const BOMB_R = 1.7 // a firework shell's blast on the boards
const BREAK_TIME = 3.6
export const STARTS = [point(24, STAGE, 30.5), point(DISC.c.x, STAGE, DISC.c.z), point(24, STAGE, 35.5)]
const BOUNDS = { x0: 8, x1: 40, z0: 22.5, z1: 39.2 }
/** The far edge of its bounds: in Act III it roams the whole stage back to the clockwork. */
const BOUNDS_Z1 = { closed: 39.2, open: 57 }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const angleOf = (from: Point, to: Point) => Math.atan2(to.x - from.x, to.z - from.z)

export type DuelEvent =
  | { type: 'prompt'; text: string }
  | { type: 'shake'; strength: number }
  | { type: 'broke'; what: string }
  | { type: 'title'; title: string; subtitle: string }
  | { type: 'fake'; stage: 0 | 1 | 2 }
  | { type: 'break' }
  | { type: 'finale' }
  | { type: 'laststand' } // Act III at 1 HP, its heart open for the finishing blow
  | { type: 'final-minute' } // the last 40% of Act III: the desperation phase (every night)
  | { type: 'shot'; name: 'leap' | 'mask' | 'machine' }
  | { type: 'beat'; id: string } // a story line (story.ts)

type Running = {
  spec: MoveSpec
  t: number
  side: Side
  target: Point
  dir: Point
  hit: boolean
  low: boolean
  prev: number // previous sweep angle (world)
  travelled: number
  struck: boolean // the active moment has happened (one-shot effects)
  /** the wind-up's length times this (0.7 when it flows on from the last move, 1.35 for a feint) */
  ws: number
  /** charges still to come after this one (Act III: it turns and charges again) */
  again: number
  /** a swipe that sweeps back with the other claw; a lunge that has corrected its course; the pounce's ring hit */
  double: boolean
  turned: boolean
  ringHit: boolean
}
type Ctx = { player: Point; me: Controller; pace: number }

export class Duel {
  hp = HP
  posture = 0
  phase = 0
  state: 'off' | 'idle' | 'move' | 'broken' | 'rise' | 'shift' | 'dead' = 'off'
  mv: Running | undefined
  readonly props = new Props()
  /** the Stagemaster's chorus of marionettes (acts/chorus.ts) */
  readonly chorus = new Chorus(4, () => RAIL_Y + rig.lift)
  get puppets(): Puppet[] {
    return this.chorus.puppets
  }
  private readonly cool = new Map<string, number>()
  private last = ''
  private gap = 1
  private clock = 0
  private stateT = 0
  private lastPosture = 0
  private counter = 0
  private spins = 0
  private side: Side = 'left'
  private forceNext: string | undefined
  private me: Controller | undefined
  private swingSeen: unknown
  private plateHits = 0
  private hurtBy = new Set<number>()
  private events: DuelEvent[] = []
  /** Set by index.ts: damage numbers and the impact frame (fx/effects.ts). */
  onDamage?: (at: Point, amount: number, crit: boolean, counter: boolean) => void
  /** A word over a hit instead of a number (CRACK!, BROKEN!, DECOY!). */
  onWord?: (at: Point, text: string, tone: 'hit' | 'break' | 'good') => void
  private told = new Set<string>()
  readonly clawDown: Record<Side, boolean> = { left: false, right: false }
  /** What the current attack is winding up and sweeping, for the effects (glows, smears); rebuilt every tick by run(). */
  cue: { wind?: { at: Side | 'both' | 'mask' | 'heart' | 'body'; k: number; tone: Tone }; sweep?: { center: Point; tip: Point } } = {}

  /** the part the Follow-spot has lit (a zone id) and until when */
  private marked: { zone: string; until: number } | undefined
  /** Full Lights: the break it caused hits harder */
  private spotlit = false
  constructor(
    private readonly boss: Stagemaster,
    private readonly debris: Debris,
    private readonly sounds: Sounds
  ) {
  }
  /** The tier's health for the Stagemaster, and where its phases change. */
  get hpMax(): number {
    return HP * tier().bossHp
  }
  get thresholds(): number[] {
    return SPLITS.map((k) => this.hpMax * k)
  }
  /** On Closing Night, under 30% of its health (in Act III), the Stagemaster rages: a quicker tempo, shorter gaps. */
  get raging(): boolean {
    return tier().rage && this.phase === 2 && this.hp < this.hpMax * 0.3
  }
  /** Wind-ups, recoveries and walking: the phase's tempo, slowed or quickened by the tier. */
  get tempo(): number {
    return (TEMPO[this.phase] / tier().windup) * (this.raging ? 1.2 : this.finalMinute && tier().name === 'Premiere' ? 1.1 : 1)
  }
  private get gapNow(): number {
    return GAP[this.phase] * tier().gap * (this.raging ? 0.6 : 1)
  }
  private tell(key: string, text: string): void {
    if (this.told.has(key)) return
    this.told.add(key)
    this.events.push({ type: 'prompt', text })
  }
  drain(): DuelEvent[] {
    const e = this.events
    this.events = []
    return e
  }
  get threshold(): number {
    return this.thresholds[this.phase]
  }
  get running(): boolean {
    return this.state !== 'off' && this.state !== 'dead'
  }

  // ------------------------------------------------------------------ set-up
  /** A fresh show: everything back to the start of phase I (the boss itself is placed by the reveal). */
  resetAll(): void {
    // the cues are taught once a session, not once a show, so `told` is kept
    this.restart(0, false)
    this.state = 'off'
  }
  /** The Stagemaster's look for an act (boss/forms.ts), with or without the transformation; index.ts wires it. */
  onForm?: (act: 0 | 1 | 2, animate: boolean) => void
  /** Start (or Encore) a phase: health at the phase's top, posture empty, the stage dressed for it. */
  restart(phase: number, place = true): void {
    this.calmUntil = 0
    this.lastStand = this.finalMinute = false
    BOUNDS.z1 = phase === 2 ? BOUNDS_Z1.open : BOUNDS_Z1.closed
    this.phase = phase
    this.onForm?.(phase === 2 ? 2 : phase === 1 ? 1 : 0, false)
    this.hp = [this.hpMax, this.thresholds[0], this.thresholds[1]][phase]
    this.posture = 0
    this.marked = undefined
    this.spotlit = false
    this.cancel()
    this.cool.clear()
    this.last = ''
    this.gap = phase === 0 ? 3.0 : 1.2 // Act I waits longer, so its title card clears before the first move
    this.spins = 0
    this.state = 'idle'
    this.stateT = 0
    this.props.reset()
    this.chorus.putAway()
    this.boss.stun = this.boss.collapse = 0
    if (phase >= 1) this.props.spin(phase === 1, 16)
    if (phase >= 2) {
      this.props.dropLetters()
      for (let i = 0; i < 40; i++) this.props.updateLetters(0.1) // already standing
      if (!this.boss.maskBroken) this.boss.breakMask()
    }
    if (place) this.boss.standAt(STARTS[phase], 0)
  }
  private cancel(): void {
    this.mv = undefined
    this.boss.claw.left = this.boss.claw.right = undefined
    this.boss.crouch = this.boss.rear = 0
    this.boss.rushing = false
    this.boss.serve = -1
    this.clawDown.left = this.clawDown.right = false
    this.props.hideBatten()
    for (let i = 0; i < 4; i++) {
      this.props.mark(i, undefined)
      this.props.lane(i, undefined)
    }
    this.props.drawWave(undefined)
    this.props.fan(undefined)
    this.props.clearShells()
    this.bombs = []
    this.cue = {}
    this.boss.clawLive.left = this.boss.clawLive.right = false
  }
  private bombs: { at: Point; from: Point; launch: number; land: number; h: number; slot: number; i: number; flying: boolean; done: boolean; track: boolean }[] = []
  /** Where the barrage's shells land: the player's spot first, then spots on rings around it at least 3.9 m apart
   * (the circles are 1.7 m: there is always a way out between them), in three waves; plus two tracking shells. */
  private planBarrage(p: Point, W: number): void {
    // there are SHELLS marks and models, and the two shells aimed at the player come on top, so the planned ones stop
    // two short of SHELLS (Closing Night's Act III would otherwise ask for 13 x 1.3 = 17)
    const n = Math.min(SHELLS - 2, Math.round((this.phase === 2 ? 13 : 10) * tier().shells))
    const spots: Point[] = [point(p.x, 0, p.z)]
    const turn = Math.random() * Math.PI * 2
    const cand: Point[] = []
    for (let ring = 1; ring <= 3; ring++)
      for (let k = 0; k < 6 * ring; k++) {
        const a = turn + (k / (6 * ring)) * Math.PI * 2 + ring * 0.37
        const r = ring * 4.2 + (Math.random() - 0.5) * 0.8
        cand.push(point(p.x + Math.sin(a) * r, 0, p.z + Math.cos(a) * r))
      }
    for (let i = cand.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const c = cand[i]
      cand[i] = cand[j]
      cand[j] = c
    }
    for (const c of cand) {
      if (spots.length >= n) break
      if (c.x < BOUNDS.x0 - 1 || c.x > BOUNDS.x1 + 1 || c.z < BOUNDS.z0 - 1 || c.z > BOUNDS.z1 + 1) continue
      if (spots.every((s) => flatDistance(s, c) > 3.9)) spots.push(c)
    }
    const from = this.boss.local(point(0, 2.3, 3.3))
    this.bombs = spots.map((s, i) => {
      const wave = i === 0 ? 0 : i % 3
      const land = W + 0.55 + wave * 0.7 + Math.random() * 0.15
      // the floor is looked up from above: support() only counts surfaces at or below the point it is given
      return { at: point(s.x, this.boss.floorAt(point(s.x, 9, s.z)), s.z), from, launch: Math.max(W * 0.6, land - 1.25 - Math.random() * 0.2), land, h: 6 + Math.random() * 3, slot: 4 + i, i, flying: false, done: false, track: false }
    })
    for (const [k, launch] of [W + 0.55, W + 1.2].entries()) {
      const i = this.bombs.length
      if (i >= SHELLS) break
      this.bombs.push({ at: point(p.x, 0, p.z), from, launch, land: launch + 1.05, h: 7, slot: 4 + i, i, flying: false, done: k < 0, track: true })
    }
  }
  /** How far a rush from `from` along `dir` can run before the Stagemaster meets the edge of its bounds. */
  private runway(from: Point, dir: Point): number {
    let d = 0
    while (d < RUSH_MAX) {
      const x = from.x + dir.x * (d + 0.5),
        z = from.z + dir.z * (d + 0.5)
      if (x < BOUNDS.x0 || x > BOUNDS.x1 || z < BOUNDS.z0 || z > BOUNDS.z1) break
      d += 0.5
    }
    return d
  }
  /** How far a ring from `c` must run to cover the whole arena (its farthest corner). */
  private reach(c: Point): number {
    let r = 0
    for (const x of [ARENA.x0, ARENA.x1]) for (const z of [ARENA.z0, ARENA.z1]) r = Math.max(r, Math.hypot(x - c.x, z - c.z))
    return r + 0.5
  }
  /** The world direction a swipe's sweep is centred on (its arc runs side*1.45 -> -side*1.05 rad, centre side*0.2). */
  private fanDir(side: number): Point {
    return rotated(point(Math.sin(side * 0.2), 0, -Math.cos(side * 0.2)), this.boss.yaw)
  }

  // ------------------------------------------------------------------ hammer targets
  // Hit zones: every part you can see can be hit, sized to the drawn models and following the drawn rig. What a zone
  // gives depends on the part: the heart (when broken) and a claw stuck in the boards are the weak points, legs and
  // the front wrists build posture, the body takes plain damage, and armour (thighs, a raised claw, the head) takes a
  // reduced blow with a metallic clank -- never nothing. One blow per swing; the most valuable zone touched counts
  // (Target.priority).
  targets(): Target[] {
    const out: Target[] = []
    const live = () => this.state === 'idle' || this.state === 'move' || this.state === 'broken' || this.state === 'rise'
    const zone = (id: string, part: string, priority: number, radius: number, a: () => Point | undefined, b?: () => Point | undefined) =>
      out.push({ id, kind: b ? 'segment' : 'sphere', radius, priority, a: () => (live() ? a() : undefined), b, hit: (s, at, push) => this.blow(part, s, at, push) })
    // like zone, but passing on the zone's id and the shot's token (for Follow-spot marks and shots)
    const zoneT = (id: string, part: string, priority: number, radius: number, a: () => Point | undefined, b?: () => Point | undefined) =>
      out.push({ id, kind: b ? 'segment' : 'sphere', radius, priority, a: () => (live() ? a() : undefined), b, hit: (s, at, push, token) => this.blow(part, s, at, push, token, id) })
    void zone
    zoneT('boss:heart', 'heart', 100, 1.15, () => this.boss.heartAt)
    for (const side of SIDES) {
      const h = this.boss.hands[side]
      zoneT('boss:claw:' + side, 'claw', 80, 0.55, () => (this.clawDown[side] ? this.boss.clawTip(side) : undefined), () => this.boss.clawShin(side))
      zoneT('boss:clawup:' + side, 'armor', 15, 0.45, () => (this.clawDown[side] ? undefined : h.foot), () => h.knee)
      zoneT('boss:clawarm:' + side, 'armor', 12, 0.45, () => h.knee, () => h.top ?? h.knee)
    }
    for (let i = 0; i < 6; i++) {
      const part = i >= 4 ? (i === 4 ? 'front:left' : 'front:right') : 'leg'
      zoneT('boss:shin' + i, part, 50, 0.45, () => this.boss.legs()[i].foot, () => this.boss.legs()[i].knee)
      zoneT('boss:thigh' + i, 'leg', 40, 0.5, () => this.boss.legs()[i].knee, () => this.boss.legs()[i].top)
    }
    // the thorax is long: a capsule along the body; the drum abdomen behind it; the head and mask in front
    zoneT('boss:body', 'body', 30, 1.9, () => add(this.boss.bodyCenter, mul(this.boss.forward, 1.4)), () => sub(this.boss.bodyCenter, mul(this.boss.forward, 1.0)))
    zoneT('boss:abdomen', 'body', 30, 2.0, () => this.boss.local(point(0, 0.35, 3.3)))
    zoneT('boss:head', 'armor', 20, 1.0, () => this.boss.maskAt)
    out.push({
      id: 'bolt',
      kind: 'sphere',
      radius: 0.6,
      a: () => (this.props.bolt.phase === 'incoming' ? this.props.bolt.at : undefined),
      hit: () => {
        this.returnBolt()
        return true
      }
    })
    for (const u of this.puppets) out.push(...u.targets())
    return out
  }
  /** One blow on a part of the boss: a hammer swing (one part per swing), a shot (one part per shot: its token), a
   * ring, or a puppet's echo. Only the first boss part each of them touches counts. */
  private blow(part: string, strike: Strike, at: Point, push: Point, token?: { power: number; crit: boolean }, zone?: string): boolean {
    // Toll and The Last Bell call this directly; during an act change or after the kill they do nothing (a Toll in an
    // act change would otherwise break it again and replay the cut scene)
    if (this.state === 'shift' || this.state === 'dead' || this.state === 'off') return false
    const swing = token ?? (SHOT.has(strike) || strike === 'echo' ? {} : this.me?.fighter.swing)
    if (swing && this.swingSeen === swing) return false
    this.swingSeen = swing
    const heavy = strike !== 'light' && strike !== 'note' && strike !== 'arrow' && strike !== 'volley' && strike !== 'echo' && strike !== 'finale'
    const shot = SHOT.has(strike)
    const broken = this.state === 'broken'
    let hp: number, gain: number
    if (part === 'heart' && broken) {
      hp = HEART[strike] * tier().heart // less on harder nights
      gain = 0
      this.boss.flashHeart()
      this.events.push({ type: 'shake', strength: heavy ? 1 : shot ? 0.3 : 0.6 })
    } else {
      const base = BASE[strike]
      const m = part === 'leg' || part.startsWith('front') ? [0.9, 1.4] : part === 'claw' ? [1, 1.8] : part === 'armor' ? [0.5, 0.4] : [1, 1]
      hp = base * 1.25 * m[0]
      gain = base * 0.62 * m[1] * POSTURE_PER[strike]
      if (strike === 'peal') gain = 45
      gain *= POSTURE_GAIN * tier().posture // its guard holds longer on harder nights
    }
    // the Follow-spot's arrows find weak points: a stuck claw takes 40% more
    if (ARROWS.has(strike) && part === 'claw') hp *= 1.4
    // a part in the Follow-spot's light takes half as much again
    if (zone && this.marked && this.marked.zone === zone && this.clock < this.marked.until) {
      hp *= 1.5
      gain *= 1.5
    }
    if (broken && this.spotlit) hp *= 1.3
    // its chorus's strings feed it; while any puppet dances for it, it takes less (and breaks slower)
    if (this.chorus.dancing > 0 && strike !== 'echo') {
      hp *= 1 - CHORUS_GUARD
      gain *= 1 - CHORUS_GUARD
    }
    // a shot's token, or the chain step of the blow in flight (step 3 lands harder)
    const power = token?.power ?? this.me?.fighter.swing?.power ?? 1
    hp *= power
    gain *= power
    // a slash from the air lands lighter, so jump attacks alone cannot carry the fight
    if (strike === 'light' && this.me?.fighter.airborne) {
      hp *= 0.65
      gain *= 0.65
    }
    const countered = this.counter > 0
    if (this.counter > 0) {
      hp *= 1.5
      gain *= 1.5
      this.counter = 0
    }
    // the finishing blow: in Act III it cannot fall to a stray hit. At 1 HP it goes down with its heart open
    // (startLastStand), and only a blow on the heart or a finisher ends the show
    const finisher = (part === 'heart' && broken) || strike === 'last' || strike === 'finale'
    if (this.lastStand && !finisher) hp = 0
    const floor = this.phase === 2 && !(this.lastStand && finisher) ? 1 : this.threshold
    this.hp = Math.max(floor, this.hp - hp)
    if (!broken && gain > 0) {
      this.posture = Math.min(POSTURE, this.posture + gain)
      this.lastPosture = this.clock
    }
    const dir = normalize(point(push.x, 0, push.z))
    this.boss.recoil('body', heavy ? 0.4 : 0.2, dir)
    const crit = part === 'heart' && broken
    // hit-stop in whole ticks at 40 Hz: light 3, heavy 5, plunge 6, heart 7
    // armour stops the hammer short: a shorter hold, a clank and a shower of sparks, so the blow still reads
    const armor = part === 'armor'
    // shots barely hold the boss (a volley of hit-stops would stutter it); the hammer holds it properly
    this.boss.freeze = shot ? (strike === 'beam' || strike === 'chord' ? 0.06 : 0.025) : crit ? 0.175 : strike === 'plunge' ? 0.15 : heavy ? 0.125 : armor ? 0.05 : 0.075
    this.boss.hitFlash(crit ? 0.12 : heavy ? 0.09 : 0.06)
    this.onDamage?.(at, Math.round(hp), crit || !!token?.crit, countered)
    this.events.push({ type: 'shake', strength: crit ? 1 : heavy ? 0.7 : 0.35 })
    this.debris.sparkBurst(at, dir, heavy ? 9 : 5)
    this.sounds.play(armor ? 'hit-plate' : part === 'heart' && broken ? 'hit-heart' : part === 'leg' || part === 'claw' ? 'hit-leg' : heavy ? 'hit-heavy' : 'hit-light', at, 1)
    if (armor) this.sounds.play('hit-light', at, 0.6)
    // every contact must read, even in a busy moment: a short bright tick under each hit, and the chain's finisher
    // gets its own crunch and bell
    if (strike !== 'echo') this.sounds.play('hit-confirm', at, 1)
    if (this.me?.fighter.swing?.step === 3 && !token) this.sounds.play('hit-combo-finish', at, 1)
    if (part.startsWith('front') && (heavy || ++this.plateHits % 2 === 0)) {
      const side: Side = part.endsWith('left') ? 'left' : 'right'
      const plate = this.boss.popPlate(side)
      if (plate) {
        this.debris.plate(plate.at, dir, plate.rotation)
        this.posture = Math.min(POSTURE, this.posture + 4)
        this.events.push({ type: 'broke', what: 'plate' })
      }
    }
    if (this.phase === 2 && !this.lastStand && this.hp <= 1) {
      this.startLastStand()
      return true
    }
    // the final minute: the last 40% of Act III
    if (this.phase === 2 && !this.finalMinute && this.hp < this.thresholds[1] * 0.4) this.startFinalMinute()
    if (!broken && this.posture >= POSTURE) this.breakNow(this.breakTime)
    if (this.hp <= this.threshold) this.reachThreshold()
    return true
  }
  /** The finishing blow. At 1 HP in Act III it falls with its heart bell open for LAST_STAND seconds; the bells
   *  fill and the finisher is ready, so the show can end on the role's own signature blow (or a heart strike). If the
   *  time runs out it collapses anyway: the show never stalls. */
  lastStand = false
  /** The last stand and the death clear the stage: puppets in the ring break, the ones still coming down or on the
   *  player's side are lifted away, and the shells in the air, the bolt and every mark on the boards go. */
  private clearStage(): void {
    for (const u of this.chorus.puppets) {
      if (u.hostile) u.shatter(u.p ?? this.boss.pos)
      else if (!u.down) u.putAway()
    }
    this.chorus.volley = undefined
    this.decoy = undefined
    this.bombs = []
    for (let i = 0; i < 4 + SHELLS; i++) this.props.mark(i, undefined)
    this.props.endBolt()
  }
  private startLastStand(): void {
    this.lastStand = true
    this.breakNow(LAST_STAND)
    this.clearStage()
    const f = this.me?.fighter
    if (f) {
      f.bells = 3
      f.cooldown.two = 0
    }
    this.events.push({ type: 'laststand' })
    this.tell('finish', 'FINISH IT: press 2, or strike the heart.')
  }
  /** The last 40% of Act III, on every night: it throws everything in (the theatre's clock at its last minute). The
   *  big speed-up stays with Closing Night's rage (raging); Premiere quickens a little. */
  finalMinute = false
  private startFinalMinute(): void {
    this.finalMinute = true
    this.events.push({ type: 'final-minute' })
  }
  /** The share of the current break still to run (1 at its start), for the HUD's draining bar. */
  get breakLeft(): number {
    return this.state === 'broken' && this.breakLen > 0 ? Math.max(0, this.stateT / this.breakLen) : 0
  }
  private breakLen = 0
  /** How long a break lasts tonight. */
  private get breakTime(): number {
    return BREAK_TIME * tier().breakTime
  }
  /** Where a moving player will be in `t` seconds, times the night's lead, kept on the stage. */
  private ahead(p: Point, t: number): Point {
    const k = tier().lead * Math.max(0, t)
    const x = clamp(p.x + this.pv.x * k, BOUNDS.x0 + 1, BOUNDS.x1 - 1),
      z = clamp(p.z + this.pv.z * k, BOUNDS.z0 + 1, BOUNDS.z1 - 1)
    return point(x, this.boss.floorAt(point(x, p.y, z)), z)
  }
  /** A landing spot pushed clear of the letters standing in Act III (it never lands inside one). */
  private clearOfLetters(at: Point): Point {
    let x = at.x,
      z = at.z
    for (const pl of this.props.pillars()) {
      const dx = x - pl.at.x,
        dz = z - pl.at.z
      const need = pl.half + 2.4
      if (Math.abs(dx) < need && Math.abs(dz) < need) {
        if (Math.abs(dx) > Math.abs(dz)) x = pl.at.x + Math.sign(dx || 1) * need
        else z = pl.at.z + Math.sign(dz || 1) * need
      }
    }
    x = clamp(x, BOUNDS.x0 + 1, BOUNDS.x1 - 1)
    z = clamp(z, BOUNDS.z0 + 1, BOUNDS.z1 - 1)
    return point(x, this.boss.floorAt(point(x, at.y, z)), z)
  }
  /** How far a wind-up's pose has gone. A feint (ws > 1) gets there at the usual time and then holds, so the body
   *  says "now" too early; the marks on the boards still fill to the real strike. */
  private poseK(m: Running, u: number, w: number): number {
    return m.ws > 1 ? Math.min(1, (u * m.ws) / w) : u / w
  }
  private breakNow(seconds: number): void {
    this.chained = false // after a break the next move never comes straight on
    this.cancel()
    this.state = 'broken'
    this.stateT = seconds
    this.breakLen = seconds
    this.posture = POSTURE
    this.events.push({ type: 'break' })
    this.events.push({ type: 'broke', what: 'break' })
    this.events.push({ type: 'beat', id: 'break' })
    this.sounds.play('break', this.boss.bodyCenter, 1)
    this.tell('break', 'It is down: strike the heart bell!')
    this.heal(HEAL.break)
  }
  /** Breaks and phase changes give health back. */
  private heal(n: number): void {
    const f = this.me?.fighter
    if (!f || !f.alive) return
    const before = f.health
    f.health = Math.min(f.maxHealth, f.health + n)
    if (f.health > before) this.sounds.play('heal', this.lastP ?? this.boss.bodyCenter, 0.8) // heard at the player
  }
  private returnBolt(): void {
    const b = this.props.bolt
    if (b.phase !== 'incoming') return
    this.props.returnBolt(15)
    this.sounds.play('bolt-return', b.at, 1)
    this.debris.sparkBurst(b.at, normalize(sub(this.boss.maskAt, b.at)), 7)
  }
  private reachThreshold(): void {
    if (this.state === 'shift' || this.state === 'dead') return
    this.cancel()
    // an act can end inside a break (full posture), so the next one starts from empty posture; and no bolt in flight
    // homes through the cut scene
    this.posture = 0
    this.counter = 0
    this.props.endBolt()
    if (this.phase === 2) {
      this.state = 'dead'
      this.boss.stun = 1
      this.clearStage() // every puppet goes, not only the ones standing in the ring
      this.events.push({ type: 'finale' })
      return
    }
    this.state = 'shift'
    // the act change is a cut scene: the chorus is lifted away and the shells in the air are gone
    this.chorus.putAway()
    this.bombs = []
    for (let i = 0; i < 4 + SHELLS; i++) this.props.mark(i, undefined)
    // just below 0, so the act change's first moment, at(0), fires on its first tick: at() needs the time to cross the
    // mark, and from exactly 0 the roar, the mask breaking and the Act III form (onForm(2, true)) would be skipped
    this.stateT = -1e-4
    this.boss.stun = 0
    this.heal(HEAL.phase)
    this.events.push({ type: 'shot', name: this.phase === 0 ? 'leap' : 'mask' })
  }
  /** The final blow: whatever is left of OVER shatters. */
  shatterOver(): void {
    for (const pl of this.props.pillars()) {
      const at = this.props.smash(pl.i)
      this.debris.plate(at, point(0, 0.4, -1))
      this.debris.chips3(at)
      this.debris.sparkBurst(at, point(0, 0.5, -1), 6)
    }
    this.sounds.play('boss-pillar', point(24, 4, 28), 1)
  }

  // ------------------------------------------------------------------ every frame
  /** the player's smoothed velocity on the boards (m/s), for blows that lead a moving player */
  private pv = point(0, 0, 0)
  private lastP: Point | undefined
  private seenPerfects = 0
  update(dt: number, ctx: Ctx): void {
    this.me = ctx.me
    const d = dt * ctx.pace
    const p = ctx.player
    const f = ctx.me.fighter
    this.clock += d
    if (this.lastP && dt > 1e-4) {
      const vx = (p.x - this.lastP.x) / dt,
        vz = (p.z - this.lastP.z) / dt
      const sp = Math.hypot(vx, vz)
      const cap = sp > 14 ? 14 / sp : 1 // a teleport is not a run
      const k = 1 - Math.exp(-5 * dt)
      this.pv = point(mix(this.pv.x, vx * cap, k), 0, mix(this.pv.z, vz * cap, k))
    }
    this.lastP = { ...p }
    this.counter = Math.max(0, this.counter - dt)
    // a perfect dodge just happened (counted: the slow motion after it varies by night and may be short)
    if (f.perfects !== this.seenPerfects) {
      this.seenPerfects = f.perfects
      if (f.perfects > 0) this.counter = 1.5
    }
    // Letters falling at the phase III change.
    for (const i of this.props.updateLetters(d)) {
      this.sounds.play('letters-fall', this.boss.bodyCenter, 0.9)
      this.events.push({ type: 'shake', strength: 0.7 })
      void i
    }
    for (const L of this.props.falling())
      // the letters coming down in the act change never hurt the player: Act III's opening is safe
      if (this.state !== 'shift' && this.state !== 'dead' && !this.lastStand && this.clock >= this.calmUntil && L.landing && Math.abs(p.x - L.at.x) < L.half + 0.3 && Math.abs(p.z - L.at.z) < L.half + 0.3 && !this.hurtBy.has(Math.round(L.at.x * 10))) {
        this.hurtBy.add(Math.round(L.at.x * 10))
        f.hurt(L.at, p, false, DAMAGE.letter)
      }
    // The chorus: their ring, their volleys, their telegraph on the boards (mark slot 1 is theirs).
    const chorusEvents = this.chorus.update(d, {
      player: p,
      feet: f.airborne ? 1 : 0,
      gap: tier().gap,
      boss: this.boss.pos,
      hurt: (from, heavy, what) => this.hurt(p, from, heavy, DAMAGE[what ?? 'puppet'] ?? DAMAGE.puppet),
      // their own attacks (a slash up close, a thrown blade from the ring) at the night's pace
      pup: tier().pup,
      velocity: this.pv,
      lead: tier().lead
    })
    for (const e of chorusEvents) {
      // a puppet's own attack: its glint, its slash, its blade leaving and coming back
      if (e.type === 'wind' || e.type === 'slash' || e.type === 'throw' || e.type === 'catch') {
        if (e.type === 'wind') this.sounds.play('glint', e.at, 1.0)
        else if (e.type === 'slash') this.sounds.play('boss-swipe', e.at, 0.5)
        else if (e.type === 'throw') this.sounds.play('arrow-shot', e.at, 0.8)
        else this.sounds.play('hit-light', e.at, 0.4)
        continue
      }
      if (e.type === 'ally-strike') {
        // a puppet on your side strikes the Stagemaster on its own
        this.blow('body', 'echo', add(this.boss.bodyCenter, mul(normalize(sub(e.at, this.boss.bodyCenter)), 1.2)), sub(this.boss.bodyCenter, e.at), { power: 1, crit: false })
        continue
      }
      this.debris.chips3(e.at)
      // a blow on a puppet sounds of wood (plus the hit confirm); its fall, its cut string and its turn have their own
      if (e.type === 'chip') {
        this.sounds.play('hit-wood', e.at, 1)
        this.sounds.play('hit-confirm', e.at, 0.8)
        this.onWord?.(e.at, 'CRACK!', 'hit')
      } else if (e.type === 'broken' || e.type === 'cut') {
        this.sounds.play(e.type === 'broken' ? 'puppet-break' : 'thread-cut', e.at, 1)
        this.sounds.play('hit-heavy', e.at, 0.4)
        this.onWord?.(e.at, e.type === 'broken' ? 'BROKEN!' : 'STRING CUT!', 'break')
      } else this.sounds.play(e.type === 'turned' ? 'puppet-turn' : 'puppet-drop', e.at, 0.9)
    }
    const tg = this.chorus.telegraph()
    if (tg) {
      if (this.chorus.started) this.sounds.play('glint', tg.at, 0.9)
      this.props.mark(1, point(tg.at.x, this.boss.floorAt(tg.at), tg.at.z), tg.radius, this.clock * 50, tg.fill, tg.tone)
    } else this.props.mark(1, undefined)
    this.chorus.started = false
    // Posture drains after three seconds without a posture blow.
    if (this.state !== 'broken' && this.clock - this.lastPosture > 3) this.posture = Math.max(0, this.posture - 8 * d)
    for (const [k, v] of this.cool) this.cool.set(k, v - d)
    switch (this.state) {
      case 'off':
      case 'dead':
        break
      case 'shift':
        this.shift(d)
        break
      case 'broken':
        this.boss.stun = Math.min(1, this.boss.stun + d * 4)
        this.stateT -= d
        if (this.stateT <= 0 && this.lastStand) {
          this.hp = 0
          this.reachThreshold()
        } else if (this.stateT <= 0) {
          this.state = 'rise'
          this.stateT = 0.7
          this.posture = 30
        }
        break
      case 'rise':
        this.boss.stun = Math.max(0, this.boss.stun - d * 1.6)
        this.stateT -= d
        if (this.stateT <= 0) {
          this.boss.stun = 0
          this.state = 'idle'
          this.gap = 0.3
          this.sounds.play('boss-servo', this.boss.bodyCenter, 1)
        }
        break
      case 'idle':
        this.idle(d, this.targetOf(p))
        break
      case 'move':
        this.run(d, this.targetOf(p), ctx)
        break
    }
    this.flyBolt(d, p, f)
    // the Bell Guard sends an incoming bolt back like a parry
    const bolt = this.props.bolt
    if (f.guard !== undefined && bolt.phase === 'incoming' && distance(bolt.at, add(p, point(0, 1.2, 0))) < 2.6) {
      this.returnBolt()
      this.parried(bolt.at)
    }
    // Keep the player out of the spider's body.
    if (this.running && !f.dash && flatDistance(p, this.boss.pos) < 1.8 && p.y < this.boss.bodyCenter.y) ctx.me.shove(p, this.boss.pos)
  }

  // ------------------------------------------------------------------ between moves
  private face(p: Point, rate: number, d: number): void {
    const want = Math.atan2(-(p.x - this.boss.pos.x), -(p.z - this.boss.pos.z))
    this.boss.yaw += clamp(wrap(want - this.boss.yaw), -rate * d, rate * d)
  }
  private walkTo(p: Point, d: number, keep: number): void {
    const dist = flatDistance(this.boss.pos, p)
    const speed = SPEED.walk * this.tempo
    let step = 0
    if (dist > keep + 0.6) step = Math.min(speed * d, dist - keep)
    else if (dist < keep - 1.5) step = -speed * 0.5 * d
    if (step !== 0) {
      const dir = normalize(point(p.x - this.boss.pos.x, 0, p.z - this.boss.pos.z))
      this.moveBoss(mul(dir, step))
    }
  }
  private moveBoss(v: Point): boolean {
    const next = add(this.boss.pos, v)
    const x = clamp(next.x, BOUNDS.x0, BOUNDS.x1),
      z = clamp(next.z, BOUNDS.z0, BOUNDS.z1)
    this.boss.pos = point(x, STAGE, z)
    return x !== next.x || z !== next.z
  }
  /** the next move follows the last at once, its wind-up cut short (tier().chain) */
  private chained = false
  private idle(d: number, p: Point): void {
    this.face(p, 1.8 * this.tempo * (this.chained ? 2.5 : 1), d)
    this.walkTo(p, d, 4.6)
    this.gap -= d
    if (this.gap > 0) return
    const spec = this.choose(p)
    if (spec) this.begin(spec, p, this.chained)
    else this.gap = 0.2
    this.chained = false
  }
  private choose(p: Point): MoveSpec | undefined {
    const dist = flatDistance(this.boss.pos, p)
    if (this.forceNext) {
      const forced = MOVES.find((m) => m.id === this.forceNext)
      this.forceNext = undefined
      if (forced && dist <= forced.far) return forced
    }
    const ok = MOVES.filter((m) => {
      if (!m.phases.includes(this.phase) || (this.cool.get(m.id) ?? 0) > 0 || dist < m.near || dist > m.far) return false
      if (m.id === 'summon') return this.hp <= this.hpMax * 0.85 && this.chorus.dancing < tier().puppets
      if (m.id === 'barrage') return tier().barrage.includes(this.phase)
      if (m.id === 'pounce') return tier().pounce > 0
      return true
    })
    if (ok.length === 0) return undefined
    // Anti-repeat: skip the last move nine times in ten when anything else is on offer.
    const pool = ok.length > 1 && Math.random() < 0.9 ? ok.filter((m) => m.id !== this.last) : ok
    let total = 0
    // the pounce's weight is the night's (a ranged player far away is pounced on more often on harder nights)
    const weight = (m: MoveSpec) => (m.id === 'pounce' ? m.weight * tier().pounce : m.weight)
    for (const m of pool) total += weight(m)
    let r = Math.random() * total
    for (const m of pool) if ((r -= weight(m)) <= 0) return m
    return pool[pool.length - 1]
  }
  private begin(spec: MoveSpec, p: Point, chained = false): void {
    this.side = this.side === 'left' ? 'right' : 'left'
    const low = spec.id === 'spin' ? this.spins++ % 3 !== 1 : true
    // a chained move winds up quicker; a feint (swipe, stab, lunge) holds its wind-up longer
    const ws = chained ? 0.7 : FEINTS.has(spec.id) && Math.random() < tier().feint ? 1.35 : 1
    const again = spec.id === 'charge' && this.phase === 2 && Math.random() < tier().again ? (this.raging ? 2 : 1) : 0
    const double = spec.id === 'swipe' && Math.random() < tier().swipe2
    this.mv = { spec, t: 0, side: this.side, target: point(p.x, this.boss.floorAt(p), p.z), dir: this.boss.forward, hit: false, low, prev: 0, travelled: 0, struck: false, ws, again, double, turned: false, ringHit: false }
    this.state = 'move'
    this.cool.set(spec.id, spec.cooldown)
    if (spec.id === 'barrage') this.events.push({ type: 'beat', id: 'barrage' })
    // every move is heard coming: the barrage gets the wind-up sound, moves without a wind-up sound of their own the
    // servo whirr
    if (spec.id === 'barrage') this.sounds.play('windup', this.boss.bodyCenter, 0.9)
    else if (!SELF_WINDUP.has(spec.id)) this.sounds.play('boss-servo', this.boss.bodyCenter, 1)
    this.last = spec.id
    // one short line per move, the first time it comes in the session, so text never takes the eye off the fight
    const first: Record<string, string> = {
      swipe: 'Claw sweep: back off, then hit the claw.',
      stab: 'Claw rising: leave the ring, then hit it.',
      lunge: 'Lunge: DASH aside.',
      pounce: 'Leap: DASH out of the circle.',
      stomp: 'Stomp: JUMP the shockwave.',
      summon: 'Puppets: amber glint JUMP, jade glint DASH.',
      spin: this.mv.low ? 'Low hand: JUMP it.' : 'High hand: DASH through it.',
      bolt: 'Bell bolt: hit it back at the mask.',
      combo: 'Three blows: read the rhythm.',
      charge: 'Charge: stand by a letter, DASH late.',
      toll: 'Toll: be in the air when it rings.',
      barrage: 'Fireworks: get out of the red circles.'
    }
    if (spec.id === 'spin' && !this.mv.low) this.tell('spin-high', first.spin)
    else this.tell(spec.id, first[spec.id])
  }
  private end(chain = true): void {
    const id = this.state === 'move' ? this.mv?.spec.id : undefined
    this.cancel()
    this.state = 'idle'
    this.gap = this.gapNow
    // a move can flow straight into the next one, more often in later acts and on harder nights
    if (chain && id && CHAINS.has(id) && Math.random() < (tier().chain[this.phase] ?? 0)) {
      this.gap = 0.08
      this.chained = true
    }
  }
  /** After an error in a move (index.ts catches it), the move is dropped and the Stagemaster stands ready
   * again, so one bug never freezes the fight. */
  recover(): void {
    this.bombs = []
    for (let i = 0; i < 4 + SHELLS; i++) this.props.mark(i, undefined)
    this.end(false)
  }

  // ------------------------------------------------------------------ the moves
  /** A point at local offset (xl, zl) from the Stagemaster, `h` above the floor there. */
  private ground(xl: number, zl: number, h: number): Point {
    const w = add(this.boss.pos, rotated(point(xl, 0, zl), this.boss.yaw))
    return point(w.x, this.boss.floorAt(w) + h, w.z)
  }
  /** no blow lands on the player until this clock (the act changes and the breath after them) */
  private calmUntil = 0
  /** A puppet playing for the player is a decoy: the Stagemaster aims its moves at that puppet (a fresh point each
   *  frame, so a blow aimed at it is known by identity in hurt()); a blow that lands on it costs it 3.5 s. */
  private decoy: Point | undefined
  private targetOf(p: Point): Point {
    const ally = this.chorus.puppets.find((u) => !u.down && u.ally > 0 && u.p)
    this.decoy = ally?.p ? point(ally.p.x, ally.p.y, ally.p.z) : undefined
    return this.decoy ?? p
  }
  /** A blow lands: it takes the move's DAMAGE unless a call names its own. */
  private hurt(p: Point, from: Point, heavy: boolean, damage = DAMAGE[this.mv?.spec.id ?? ''] ?? 18): void {
    // nothing hurts the player during an act change (the cut scene) or the breath right after it, nor once the
    // Stagemaster lies open for the last blow or is dead
    if (this.state === 'shift' || this.state === 'dead' || this.state === 'off' || this.lastStand || this.clock < this.calmUntil) return
    if (this.decoy && p === this.decoy) {
      // the blow was aimed at the decoy and found it
      const ally = this.chorus.puppets.find((u) => !u.down && u.ally > 0)
      if (ally) {
        ally.ally = Math.max(0.05, ally.ally - 3.5)
        this.onWord?.(add(p, point(0, 2.2, 0)), 'DECOY HIT', 'good')
        this.sounds.play('hit-wood', p, 1)
      }
      return
    }
    const r = this.me?.fighter.hurt(from, p, heavy, Math.round(damage * tier().damage)) // scaled by the night
    if (r === 'hit') this.events.push({ type: 'beat', id: 'hurt' })
  }
  private run(d: number, p: Point, ctx: Ctx): void {
    const m = this.mv
    if (!m) return this.end()
    const T = this.tempo
    const W = (m.spec.windup / T) * m.ws,
      A = m.spec.active,
      R = m.spec.recovery / T
    const before = m.t
    m.t += d
    const t = m.t
    const k = m.side === 'left' ? -1 : 1
    const f = ctx.me.fighter
    const feet = p.y - this.boss.floorAt(p)
    this.cue = {}
    this.boss.clawLive.left = this.boss.clawLive.right = false
    switch (m.spec.id) {
      case 'swipe':
      case 'combo': {
        // combo = swipe, swipe back, two-claw slam; a swipe is its first third
        const steps =
          m.spec.id === 'swipe'
            ? m.double
              ? [
                  // the other claw sweeps straight back (dash once, then again: the dash's cooldown only just
                  // allows it). The move hurts once (m.hit): once the first claw has reached the player, hit or
                  // dodged, the second cannot hurt; it only catches a player the first claw missed
                  { kind: 'swipe', side: k, w: W, a: A },
                  { kind: 'swipe', side: -k, w: COMBO.second / T, a: A }
                ]
              : [{ kind: 'swipe', side: k, w: W, a: A }]
            : [
                { kind: 'swipe', side: k, w: W, a: 0.2 },
                { kind: 'swipe', side: -k, w: COMBO.second / T, a: 0.2 },
                { kind: 'slam', side: 0, w: COMBO.slam / T, a: 0.15 }
              ]
        let t0 = 0
        let done = true
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i]
          const end = t0 + s.w + s.a
          if (t < end) {
            done = false
            const u = t - t0
            const sd: Side = s.side < 0 ? 'left' : 'right'
            if (s.kind === 'swipe') {
              if (u < s.w) {
                this.face(p, 2.4 * tier().track, d) // it turns faster on harder nights
                // wind-up: snap most of the way back, keep creeping further, tremble at the top (a feint reaches the
                // top at the usual time and holds it; the fan still fills to the real strike)
                const wk = i === 0 ? this.poseK(m, u, s.w) : u / s.w
                const shake = after(wk, 0.8) * 0.05 * Math.sin(this.clock * 70)
                this.boss.claw[sd] = this.ground(s.side * (5.0 + 0.6 * powOut(wk, 2)), 0.6 + 0.5 * powOut(wk, 2), 2.6 + 0.3 * wk + shake)
                this.boss.crouch = 0.25 * ease(u / s.w)
                m.prev = angleOf(this.boss.pos, this.ground(s.side * 4.4, 0.6, 0))
                this.cue.wind = { at: sd, k: u / s.w, tone: 'out' }
                this.props.fan(this.ground(0, 0, 0), this.fanDir(s.side), SWIPE_R, u / s.w)
              } else {
                // the strike leaves fast and runs a little past its end (no slow start: it is thrown, not pushed)
                const th = mix(s.side * 1.45, -s.side * 1.05, backOut((u - s.w) / s.a))
                const tip = this.ground(Math.sin(th) * SWIPE_CLAW, -Math.cos(th) * SWIPE_CLAW, 0.7)
                this.boss.claw[sd] = tip
                // the slash the claw throws reaches the fan's edge
                this.cue.sweep = { center: this.ground(0, 0, 0.7), tip: this.ground(Math.sin(th) * SWIPE_R, -Math.cos(th) * SWIPE_R, 0.7) }
                this.boss.clawLive[sd] = true
                this.props.fan(this.ground(0, 0, 0), this.fanDir(s.side), SWIPE_R, 1, 1 - (u - s.w) / s.a)
                const a = angleOf(this.boss.pos, tip)
                const pa = angleOf(this.boss.pos, p)
                const r = flatDistance(this.boss.pos, p)
                const lo = Math.min(wrap(m.prev - pa), wrap(a - pa)),
                  hi = Math.max(wrap(m.prev - pa), wrap(a - pa))
                if (!m.hit && r > 1.2 && r < SWIPE_R && lo <= 0.12 && hi >= -0.12 && feet < 2.6) {
                  m.hit = true
                  this.hurt(p, this.boss.pos, false)
                }
                if (Math.abs(a - m.prev) < Math.PI) m.prev = a
                if (u - d < s.w) this.sounds.play('boss-swipe', tip, 0.9)
              }
            } else {
              // slam: both claws up, then down in front
              this.props.fan(undefined)
              if (u < s.w) {
                this.boss.claw.left = this.ground(-2.2, -2.6, 5.4)
                this.boss.claw.right = this.ground(2.2, -2.6, 5.4)
                this.boss.rear = 0.4 * ease(u / s.w)
                this.props.mark(0, this.ground(0, -3.4, 0), 2.4, t * 120, u / s.w)
                this.cue.wind = { at: 'both', k: u / s.w, tone: 'out' }
              } else {
                this.boss.claw.left = this.ground(-1.3, -3.4, 0.2)
                this.boss.claw.right = this.ground(1.3, -3.4, 0.2)
                this.boss.clawLive.left = this.boss.clawLive.right = true
                this.boss.rear = 0
                this.props.mark(0, undefined)
                if (!m.struck) {
                  m.struck = true
                  this.boss.slam(0.35)
                  const c = this.ground(0, -3.4, 0)
                  this.sounds.play('boss-slam', c, 1)
                  this.debris.chips3(c)
                  this.events.push({ type: 'shake', strength: 0.8 })
                  if (flatDistance(p, c) < 2.4 && feet < 2.4) this.hurt(p, c, true, DAMAGE.slam)
                }
              }
            }
            break
          }
          t0 = end
        }
        if (done) {
          // recovery: claws resting on the boards, open to the hammer
          const total = t0
          this.props.fan(undefined)
          if (m.spec.id === 'swipe') {
            const sd: Side = k < 0 ? 'left' : 'right'
            this.boss.claw[sd] = this.ground(Math.sin(-k * 1.05) * 4.6, -Math.cos(-k * 1.05) * 4.6, 0.25)
            this.clawDown[sd] = true
          } else {
            this.boss.claw.left = this.ground(-1.3, -3.4, 0.2)
            this.boss.claw.right = this.ground(1.3, -3.4, 0.2)
            this.clawDown.left = this.clawDown.right = true
          }
          this.boss.crouch = 0.3
          if (t >= total + R) this.end()
        }
        return
      }
      case 'stab': {
        const sd = m.side
        if (t < W) {
          // tracks, then locks on where the player is heading (the night's lead): locked for the last 60% of the
          // wind-up on Matinee, the last 25% on Closing Night
          if (t < W * tier().lock) m.target = this.ahead(p, W - t + A)
          this.face(p, 2.4 * tier().track, d)
          // the claw rises a little higher as it aims, and trembles before it drops (a feint holds up there)
          const sk = this.poseK(m, t, W)
          const over = add(m.target, point(after(sk, 0.8) * 0.05 * Math.sin(this.clock * 70), 4.4 + 0.8 * powOut(sk, 2), 0))
          this.boss.claw[sd] = over
          this.props.mark(sd === 'left' ? 0 : 1, m.target, STAB_RADIUS + 0.1, t * 120, t / W)
          this.cue.wind = { at: sd, k: t / W, tone: 'out' }
        } else if (t < W + A) {
          const u = (t - W) / A
          this.boss.claw[sd] = add(m.target, point(0, 5.2 * (1 - u * u) + 0.15, 0)) // drops like a weight, faster and faster
          this.boss.clawLive[sd] = true
          this.props.mark(sd === 'left' ? 0 : 1, m.target, STAB_RADIUS + 0.1, 0, 1)
        } else {
          // stuck: now and then it heaves to pull the claw out of the boards
          this.boss.claw[sd] = add(m.target, point(0, 0.15 + 0.07 * Math.pow(Math.max(0, Math.sin(this.clock * 9)), 12), 0))
          this.boss.clawLive[sd] = true
          this.props.mark(sd === 'left' ? 0 : 1, undefined)
          this.clawDown[sd] = true
          if (!m.struck) {
            m.struck = true
            this.sounds.play('boss-stab', m.target, 1)
            this.debris.chips3(m.target)
            this.events.push({ type: 'shake', strength: 0.4 })
            if (flatDistance(p, m.target) < STAB_RADIUS && feet < 2.4) this.hurt(p, m.target, false)
          }
          if (t >= W + A + R) this.end()
        }
        return
      }
      case 'lunge': {
        if (t < W) {
          this.face(p, 2.4 * tier().track, d)
          this.boss.crouch = ease(this.poseK(m, t, W)) // a feint crouches at the usual speed, then waits
          m.dir = this.boss.forward
          this.props.lane(1, this.ground(0, -1.5, 0), m.dir, this.runway(this.boss.pos, m.dir) + 2, 4.8, t / W)
          this.cue.wind = { at: 'mask', k: t / W, tone: 'out' }
        } else if (t < W + A && m.travelled < RUSH_MAX) {
          this.props.lane(1, undefined)
          this.boss.crouch = 0.2
          this.boss.rushing = true
          const step = SPEED.lunge * d
          m.travelled += step
          // 4 m into the rush it turns once toward the player (up to 12 degrees on Premiere, 25 on Closing Night): a
          // dash made too early is followed
          if (!m.turned && m.travelled > 4 && tier().track > 1) {
            m.turned = true
            const want = angleOf(this.boss.pos, p),
              now = Math.atan2(m.dir.x, m.dir.z)
            const most = ((tier().track - 1) / 0.9) * 0.44
            const a = now + clamp(wrap(want - now), -most, most)
            m.dir = point(Math.sin(a), 0, Math.cos(a))
          }
          if (this.moveBoss(mul(m.dir, step))) m.travelled = 99
          if (!m.hit && flatDistance(p, this.boss.pos) < 2.4 && feet < 2.6) {
            m.hit = true
            this.hurt(p, this.boss.pos, true)
          }
          if (before < W) this.sounds.play('boss-swipe', this.boss.bodyCenter, 1)
        } else {
          if (!m.struck) {
            m.struck = true
            m.t = W + A
            this.sounds.play('boss-slam', this.boss.bodyCenter, 0.8)
            this.boss.slam(0.25)
          }
          this.boss.rushing = false
          this.boss.crouch = 0.45
          this.boss.claw.left = this.ground(-1.6, -3.6, 0.2)
          this.boss.claw.right = this.ground(1.6, -3.6, 0.2)
          this.clawDown.left = this.clawDown.right = true
          if (m.t >= W + A + R) this.end()
        }
        return
      }
      case 'pounce': {
        // A player who keeps away (the ranged roles) is pounced on. The landing mark follows the player (leading them
        // on harder nights), locks, and it leaps there: dash out of the mark. On Closing Night the landing also sends a
        // ring across the boards: jump it. Then its claws are down.
        const land = W + LEAP_TIME
        if (t < W) {
          this.face(p, 2.6 * tier().track, d)
          this.boss.crouch = ease(this.poseK(m, t, W))
          if (t < W * tier().lock) m.target = this.clearOfLetters(this.ahead(p, W - t + LEAP_TIME))
          this.props.mark(0, m.target, POUNCE_R, t * 90, t / W)
          this.cue.wind = { at: 'body', k: t / W, tone: 'out' }
          if (before === 0) this.sounds.play('windup', this.boss.bodyCenter, 1)
        } else if (!m.struck) {
          m.struck = true
          this.boss.crouch = 0
          this.boss.leapTo(m.target)
          this.props.mark(0, m.target, POUNCE_R, t * 160, 1)
          this.sounds.play('boss-leap', this.boss.bodyCenter, 1)
        } else if (t < land) {
          this.props.mark(0, m.target, POUNCE_R, t * 160, 1)
        } else if (t < land + A) {
          const c = m.target
          if (before < land) {
            this.props.mark(0, undefined)
            this.boss.slam(0.5)
            this.sounds.play('boss-land', c, 1)
            this.sounds.play('shockwave', c, 0.8)
            this.events.push({ type: 'shake', strength: 1.2 })
            if (!m.hit && flatDistance(p, c) < POUNCE_R && feet < 3.0) { // a jump at its peak does not clear it
              m.hit = true
              this.hurt(p, c, true, DAMAGE.pounce)
            }
          }
          this.boss.claw.left = this.ground(-1.8, -3.0, 0.2)
          this.boss.claw.right = this.ground(1.8, -3.0, 0.2)
          this.clawDown.left = this.clawDown.right = true
          if (tier().pounceRing) {
            const r = Math.min(POUNCE_RING, (t - land) * RING_SPEED)
            const r0 = Math.max(0, Math.min(POUNCE_RING, (before - land) * RING_SPEED))
            this.props.drawWave(c, r)
            const pd = flatDistance(p, c)
            if (!m.ringHit && !m.hit && r0 - 0.9 <= pd && r + 0.9 >= pd && feet < 0.55) {
              m.ringHit = true
              this.hurt(p, c, false, DAMAGE.stomp)
            }
          }
        } else {
          this.props.drawWave(undefined)
          this.boss.crouch = 0.4
          this.boss.claw.left = this.ground(-1.8, -3.0, 0.2)
          this.boss.claw.right = this.ground(1.8, -3.0, 0.2)
          this.clawDown.left = this.clawDown.right = true
          if (t >= land + A + R) this.end()
        }
        return
      }
      case 'stomp': {
        const c = this.ground(0, 0, 0)
        if (t < W) {
          this.face(p, 1.0, d)
          this.boss.rear = ease(t / W)
          if (before === 0) this.sounds.play('windup', this.boss.bodyCenter, 1)
          this.props.mark(2, c, this.reach(c), t * 60, t / W, 'jump')
          this.cue.wind = { at: 'body', k: t / W, tone: 'jump' }
        } else if (t < W + A) {
          this.boss.rear = 0
          this.props.mark(2, undefined)
          if (!m.struck) {
            m.struck = true
            this.boss.slam(0.5)
            this.sounds.play('boss-slam', c, 1)
            this.sounds.play('shockwave', c, 0.8)
            this.events.push({ type: 'shake', strength: 1 })
          }
          const R = this.reach(c)
          const r = Math.min(R, (t - W) * RING_SPEED)
          const r0 = Math.max(0, Math.min(R, (before - W) * RING_SPEED))
          this.props.drawWave(c, r)
          // while a decoy draws the aim, the ring is checked against the player too: its prompt says it hits anyone
          // on the stage
          for (const q of this.decoy && p === this.decoy ? [p, ctx.player] : [p]) {
            const pd = flatDistance(q, c)
            const up = q.y - this.boss.floorAt(q)
            // the ring front crossed them this frame (works at any tick rate): anywhere on the stage, jump it
            if (!m.hit && r0 - 0.9 <= pd && r + 0.9 >= pd && up < 0.55) {
              m.hit = true
              this.hurt(q, c, false)
            }
          }
        } else {
          this.props.drawWave(undefined)
          if (t >= W + A + R) {
            // a player who stays close after the stomp is swiped next
            if (flatDistance(p, this.boss.pos) < 4.5) this.forceNext = 'swipe'
            this.end()
          }
        }
        return
      }
      case 'summon': {
        this.boss.claw.left = this.ground(-2.4, -2.0, 6)
        this.boss.claw.right = this.ground(2.4, -2.0, 6)
        if (t >= W && !m.struck) {
          m.struck = true
          if (this.chorus.summon(tier().puppets, p, tier().pup.hp) > 0) this.sounds.play('puppet-drop', p, 1)
        }
        if (t >= W + A + R) this.end()
        return
      }
      case 'spin': {
        const right = this.boss.local(point(1, 0, 0))
        const baseAngle = angleOf(this.boss.pos, right)
        const y = this.boss.floorAt(this.boss.pos) + (m.low ? BATTEN.low : BATTEN.high)
        if (t < W) {
          this.face(p, 1.2, d)
          const lift = ease(t / W)
          this.props.drawBatten(this.boss.pos, baseAngle, mix(this.boss.floorAt(this.boss.pos) + 4, y, lift), m.low, lift, this.boss.bodyCenter.y - 0.6)
          m.prev = baseAngle
          this.props.mark(2, this.ground(0, 0, 0), BATTEN.outer, -t * 90, t / W, m.low ? 'jump' : 'dash')
          this.cue.wind = { at: 'right', k: t / W, tone: m.low ? 'jump' : 'dash' }
        } else if (t < W + A) {
          this.props.mark(2, undefined)
          this.boss.yaw -= ((Math.PI * 2) / A) * d
          const a = angleOf(this.boss.pos, this.boss.local(point(1, 0, 0)))
          this.props.drawBatten(this.boss.pos, a, y, m.low, 1, this.boss.bodyCenter.y - 0.6)
          this.cue.sweep = { center: point(this.boss.pos.x, y, this.boss.pos.z), tip: point(this.boss.pos.x + Math.sin(a) * BATTEN.outer, y, this.boss.pos.z + Math.cos(a) * BATTEN.outer) }
          if (before < W) this.sounds.play('boss-spin', this.boss.bodyCenter, 1)
          const r = flatDistance(p, this.boss.pos)
          const pa = angleOf(this.boss.pos, p)
          const swept = wrap(a - m.prev)
          const off = wrap(pa - m.prev)
          const width = 0.5 / Math.max(1, r)
          const inSweep = swept <= 0 ? off <= width && off >= swept - width : off >= -width && off <= swept + width
          const above = feet
          const touches = m.low ? above < BATTEN.low + 0.3 : above < BATTEN.high + 0.25 && above + 1.8 > BATTEN.high - 0.2
          if (!m.hit && r > BATTEN.inner && r < BATTEN.outer + 0.3 && inSweep && touches && !f.dash) {
            m.hit = true
            this.hurt(p, this.boss.pos, !m.low)
          }
          m.prev = a
          this.boss.claw.right = point(this.boss.pos.x + Math.sin(a) * 3.2, y, this.boss.pos.z + Math.cos(a) * 3.2)
        } else {
          // dizzy: the batten drags on the boards, the spider sways
          this.boss.yaw += Math.sin(t * 9) * 0.6 * d
          const a = angleOf(this.boss.pos, this.boss.local(point(1, 0, 0)))
          this.props.drawBatten(this.boss.pos, a, this.boss.floorAt(this.boss.pos) + 0.2, m.low, 1, this.boss.bodyCenter.y - 0.6)
          this.boss.crouch = 0.35
          if (t >= W + A + R) this.end()
        }
        return
      }
      case 'bolt': {
        if (t < W + A) {
          this.face(p, 1.6, d)
          this.boss.serve = Math.min(1, t / (W + A))
          if (!m.struck) this.cue.wind = { at: 'heart', k: Math.min(1, this.boss.serve / SERVE_RELEASE), tone: 'jump' }
          if (this.boss.serve >= SERVE_RELEASE && !m.struck) {
            m.struck = true
            this.props.launchBolt(this.boss.heartAt, add(p, point(0, 1.1, 0)), SPEED.bolt * T)
            this.sounds.play('bolt-launch', this.boss.heartAt, 1)
          }
        } else {
          this.boss.serve = -1
          if (t >= W + A + R) this.end()
        }
        return
      }
      case 'charge': {
        if (t < W) {
          this.face(p, 2.6, d)
          this.boss.rear = 0.6 * ease(t / W)
          m.dir = this.boss.forward
          this.props.lane(0, this.ground(0, -2.5, 0), m.dir, this.runway(this.boss.pos, m.dir) + 2, 4.8, t / W)
          this.cue.wind = { at: 'mask', k: t / W, tone: 'out' }
          if (before === 0) this.sounds.play('windup', this.boss.bodyCenter, 1)
        } else if (t < W + A && m.travelled < RUSH_MAX && !m.struck) {
          this.props.lane(0, undefined)
          this.boss.rear = 0
          this.boss.rushing = true
          const step = SPEED.charge * d
          m.travelled += step
          const stopped = this.moveBoss(mul(m.dir, step))
          if (before < W) this.sounds.play('boss-charge', this.boss.bodyCenter, 1)
          if (!m.hit && flatDistance(p, this.boss.pos) < 2.4 && feet < 2.6) {
            m.hit = true
            this.hurt(p, this.boss.pos, true)
          }
          for (const pl of this.props.pillars())
            if (Math.abs(this.boss.pos.x - pl.at.x) < pl.half + 2.0 && Math.abs(this.boss.pos.z - pl.at.z) < pl.half + 2.0) {
              const at = this.props.smash(pl.i)
              this.debris.plate(at, m.dir)
              this.debris.plate(add(at, point(0, 1, 0)), point(-m.dir.x, 0.3, -m.dir.z))
              this.debris.chips3(at)
              this.debris.sparkBurst(at, m.dir, 12)
              this.sounds.play('boss-pillar', at, 1)
              this.events.push({ type: 'shake', strength: 1.3 })
              this.events.push({ type: 'broke', what: 'letter' })
              this.tell('pillar', 'Stunned by the letter: strike the heart!')
              this.breakNow(tier().stun) // shorter on harder nights
              return
            }
          if (stopped) m.struck = true
        } else {
          if (!m.struck || m.t < W + A) {
            m.struck = true
            m.t = Math.max(m.t, W + A)
            this.sounds.play('boss-slam', this.boss.bodyCenter, 0.9)
            this.boss.slam(0.3)
          }
          this.boss.rushing = false
          this.boss.crouch = 0.55 // skids and pants: the long window
          this.boss.claw.left = this.ground(-1.6, -3.4, 0.2)
          this.boss.claw.right = this.ground(1.6, -3.4, 0.2)
          this.clawDown.left = this.clawDown.right = true
          // in Act III it may turn on the player and charge again at once (the long window only after the last)
          if (m.again > 0 && m.t >= W + A + 0.35) {
            const left = m.again - 1
            this.begin(m.spec, p, true)
            if (this.mv) this.mv.again = left
            return
          }
          if (m.t >= W + A + R) this.end()
        }
        return
      }
      case 'barrage': {
        // The firework finale: the drum fires shells high over the stage; every landing spot gets a red circle that
        // fills until its shell lands. Three waves, the first on the player's own spot, plus two shells aimed where the
        // player stands when they are fired. Jumping does not help: get out of the circles.
        if (before === 0) this.planBarrage(p, W)
        if (t < W) {
          this.face(p, 1.4, d)
          this.boss.rear = 0.75 * ease(t / W)
          this.cue.wind = { at: 'body', k: t / W, tone: 'out' }
        } else this.boss.rear = 0.75 * (1 - ease((t - W) / 0.5))
        for (const b of this.bombs) {
          if (b.done) continue
          if (b.track && !b.flying && t >= b.launch) b.at = point(p.x, this.boss.floorAt(p), p.z)
          if (!b.track || t >= b.launch) {
            const from = b.track ? b.launch : 0
            this.props.mark(b.slot, b.at, BOMB_R, t * 90 + b.i * 20, clamp((t - from) / (b.land - from), 0, 1), 'out')
          }
          if (!b.flying && t >= b.launch) {
            b.flying = true
            b.from = this.boss.local(point(0, 2.3, 3.3))
            if (b.i % 2 === 0) this.sounds.play('shell-launch', b.from, 0.5)
          }
          if (b.flying) {
            const k = clamp((t - b.launch) / (b.land - b.launch), 0, 1)
            const at = point(mix(b.from.x, b.at.x, k), mix(b.from.y, b.at.y, k) + b.h * 4 * k * (1 - k), mix(b.from.z, b.at.z, k))
            this.props.shell(b.i, at, t * 300 + b.i * 40)
          }
          if (t >= b.land) {
            b.done = true
            this.props.mark(b.slot, undefined)
            this.props.shell(b.i, undefined)
            this.sounds.play('shell-burst', b.at, 0.65)
            this.events.push({ type: 'shake', strength: 0.22 })
            if (flatDistance(p, b.at) < BOMB_R && feet < 3.0) this.hurt(p, b.at, false)
          }
        }
        if (t >= W + A + R) this.end()
        return
      }
      case 'toll': {
        const heart = this.boss.heartAt
        if (t < W) {
          this.boss.serve = 0.6 * ease(t / W)
          this.props.drawWave(heart, 0.6 + 0.7 * ease(t / W), false)
          if (before === 0) this.sounds.play('windup', heart, 1)
          this.props.mark(3, this.ground(0, 0, 0), this.reach(this.boss.pos), t * 40, t / W, 'jump')
          this.cue.wind = { at: 'heart', k: t / W, tone: 'jump' }
        } else {
          if (!m.struck) {
            m.struck = true
            this.props.mark(3, undefined)
            this.boss.flashHeart()
            this.sounds.play('toll', heart, 1)
            this.sounds.play('shockwave', heart, 0.9)
            this.events.push({ type: 'shake', strength: 0.9 })
            // the toll rings through the whole stage: anyone on the boards is hit, the player too even while a decoy
            // draws the aim
            if (!f.airborne) this.hurt(ctx.player, this.boss.pos, false)
          }
          this.boss.serve = -1
          this.props.drawWave(heart, Math.min(this.reach(this.boss.pos), 1.3 + (t - W) * 40), false)
          if (t - W > 0.6) this.props.drawWave(undefined)
          if (t >= W + A + R) this.end()
        }
        return
      }
    }
  }

  // ------------------------------------------------------------------ the bolt (flies on its own)
  private flyBolt(d: number, p: Point, f: Controller['fighter']): void {
    const b = this.props.bolt
    if (b.phase === 'idle') return
    // Return assist: a live swing returns a bolt that has come within reach, even if the arc missed it.
    const s = f.swing
    if (b.phase === 'incoming' && s && s.strike !== 'peal') {
      const spec = swingSpec(s)
      if (s.time >= spec.open - 0.06 && s.time <= spec.close + 0.1 && distance(b.at, add(p, point(0, 1.1, 0))) < 2.6) this.returnBolt()
    }
    const r = this.props.flyBolt(d, add(p, point(0, 1.1, 0)), this.boss.maskAt)
    if (r === 'reach-player') {
      // the bolt bypasses hurt(), so it checks the calm itself
      if (this.state === 'shift' || this.state === 'dead' || this.lastStand || this.clock < this.calmUntil) {
        this.props.bolt.phase = 'fizzle'
        return
      }
      const res = f.hurt(b.at, p, false, DAMAGE.bolt)
      if (res === 'hit') {
        this.debris.sparkBurst(b.at, normalize(b.v), 6)
        this.props.endBolt()
      } else this.props.bolt.phase = 'fizzle'
    } else if (r === 'reach-mask') {
      const at = this.boss.maskAt
      this.props.endBolt()
      if (this.boss.cracks < 2) this.boss.crack()
      this.hp = Math.max(this.threshold, this.hp - 40)
      this.sounds.play('bolt-hit', at, 1)
      this.sounds.play('mask-crack', at, 0.9)
      this.debris.sparkBurst(at, point(0, 0.2, -1), 12)
      this.events.push({ type: 'broke', what: 'crack' })
      this.events.push({ type: 'shake', strength: 1 })
      if (this.state !== 'broken' && this.state !== 'shift') this.breakNow(this.breakTime)
      if (this.hp <= this.threshold) this.reachThreshold()
    } else if (r === 'lost') this.props.endBolt()
  }

  // ------------------------------------------------------------------ phase changes
  private shift(d: number): void {
    const before = this.stateT
    this.stateT += d
    const at = (s: number) => before < s && this.stateT >= s
    if (this.phase === 0) {
      if (at(0)) {
        this.boss.rear = 1
        this.sounds.play('boss-roar', this.boss.bodyCenter, 1)
        this.chorus.putAway()
      }
      if (at(0.9)) {
        this.boss.rear = 0
        this.boss.leapTo(point(DISC.c.x, STAGE, DISC.c.z))
        this.sounds.play('boss-leap', this.boss.bodyCenter, 1)
      }
      if (at(0.9 + LEAP_TIME)) {
        this.sounds.play('boss-land', this.boss.bodyCenter, 1)
        this.events.push({ type: 'shake', strength: 1.2 })
        this.props.spin(true, 16)
        this.events.push({ type: 'title', title: 'ACT II', subtitle: 'The Revolving Stage' })
        this.onForm?.(1, true) // it arms itself for the second act
      }
      if (this.stateT >= 3.6) {
        this.phase = 1
        this.state = 'idle'
        this.gap = 2.0 // a breath before the act's first move
        this.calmUntil = this.clock + 2.2
        this.forceNext = 'spin' // the act opens with its signature move, the clock hand its prompt names
        this.tell('turns', 'The stage turns: amber JUMP, jade DASH.')
      }
    } else if (this.phase === 1) {
      if (at(0)) {
        while (this.boss.cracks < 3) this.boss.crack()
        const m = this.boss.breakMask()
        for (let i = 0; i < 4; i++) this.debris.plate(add(m, point((i - 1.5) * 0.4, 0, 0)), point((i - 1.5) * 0.4, 0.2, -1))
        this.debris.chips3(m)
        this.sounds.play('mask-shatter', m, 1)
        this.sounds.play('boss-roar', m, 0.8)
        this.onForm?.(2, true) // the mask is gone: it runs hot for the last act
        this.boss.rear = 1
        this.events.push({ type: 'shake', strength: 1.4 })
        this.events.push({ type: 'broke', what: 'mask' })
      }
      // the black iron slams onto it (boss/forms.ts); one heavy clank, before the fake GAME OVER
      if (at(0.3)) this.sounds.play('boss-land', this.boss.bodyCenter, 0.75)
      if (at(0.7)) {
        this.props.spin(false)
        this.events.push({ type: 'fake', stage: 1 })
      }
      if (at(3.0)) {
        this.events.push({ type: 'fake', stage: 2 })
        this.events.push({ type: 'shot', name: 'machine' })
        this.props.dropLetters()
        this.hurtBy.clear()
        this.boss.rear = 0
        this.boss.leapTo(STARTS[2])
      }
      if (at(4.1)) {
        this.events.push({ type: 'fake', stage: 0 })
        this.events.push({ type: 'title', title: 'ACT III', subtitle: 'Curtain Fall' })
      }
      if (this.stateT >= 6.2) {
        this.phase = 2
        BOUNDS.z1 = BOUNDS_Z1.open // the stage behind joins the arena
        this.state = 'idle'
        this.gap = 2.2 // a breath before Act III's first move
        this.calmUntil = this.clock + 2.4
        this.forceNext = 'charge' // Act III opens with the charge the letters are there for
        this.tell('loose', 'Lure its charge into a letter.')
      }
    }
  }

  // ------------------------------------------------------------------ the roles' skills
  /** The Bell Guard parried a blow (or a bolt): the Stagemaster staggers. */
  parried(at: Point): void {
    if (!this.running || this.state === 'shift') return
    this.boss.recoil('body', 0.5, normalize(sub(this.boss.bodyCenter, at)))
    this.boss.freeze = 0.12
    this.counter = 1.5
    if (this.state === 'broken') return
    this.posture = Math.min(POSTURE, this.posture + 22 * POSTURE_GAIN)
    this.lastPosture = this.clock
    if (this.posture >= POSTURE) this.breakNow(this.breakTime)
  }
  /** The Last Bell: a huge ring. It smashes hostile puppets, sends bolts back, and if it reaches the Stagemaster it
   * breaks its guard outright (or, broken already, rings the heart). */
  lastBell(at: Point): void {
    for (const u of this.puppets) if (u.hostile && u.p && flatDistance(u.p, at) < LAST_RADIUS) u.shatter(u.p)
    const b = this.props.bolt
    if (b.phase === 'incoming' && distance(b.at, at) < LAST_RADIUS + 1) this.returnBolt()
    if (!this.running || flatDistance(this.boss.pos, at) > LAST_RADIUS + 2.5) return
    const broken = this.state === 'broken'
    this.swingSeen = undefined
    this.blow(broken ? 'heart' : 'body', 'last', broken ? this.boss.heartAt : this.boss.bodyCenter, sub(this.boss.pos, at), { power: 1, crit: true })
    if (this.state !== 'broken' && this.state !== 'shift' && this.state !== 'dead') this.breakNow(this.breakTime)
  }
  /** Full Lights: every light on the Stagemaster; blinded, it falls (a break that also hits harder). */
  fullLights(): void {
    if (!this.running || this.state === 'shift' || this.state === 'dead') return
    if (this.lastStand) {
      // the Follow-spot's finishing blow: every light on its open heart
      this.hp = 0
      this.onDamage?.(this.boss.heartAt, 999, true, false)
      this.reachThreshold()
      return
    }
    this.spotlit = true
    if (this.state === 'broken') this.stateT += 2
    else this.breakNow(this.breakTime + 1)
  }
  /** The Follow-spot lights the part it aims at (a zone id). */
  mark(zone: string): void {
    this.marked = { zone, until: this.clock + MARK_TIME }
  }
  /** Where the Follow-spot's light is, for the effect (undefined when none). */
  get markedZone(): string | undefined {
    return this.marked && this.clock < this.marked.until ? this.marked.zone : undefined
  }
  /** Take the Strings: the nearest hostile puppet plays for you; with none on stage, one is conjured at your side. */
  takeStrings(p: Point): boolean {
    const ok = this.chorus.take(p)
    // say what it is for, over the puppet
    const ally = this.chorus.puppets.find((u) => !u.down && u.ally > 0 && u.p)
    if (ok && ally?.p) this.onWord?.(add(ally.p, point(0, 2.4, 0)), 'DECOY!', 'good')
    return ok
  }

  // ------------------------------------------------------------------ Bell Peal and plunge rings
  shockwave(at: Point, radius: number, peal: boolean): void {
    for (const u of this.puppets) if (u.hostile && u.p && flatDistance(u.p, at) < radius && Math.abs(u.p.y - at.y) < 1.8) u.shatter(u.p)
    if (!peal) return
    const b = this.props.bolt
    if (b.phase === 'incoming' && distance(b.at, at) < Math.max(radius, PEAL_RADIUS) + 1) this.returnBolt()
    if (flatDistance(this.boss.pos, at) < radius + 2.5) {
      this.swingSeen = undefined
      const part = this.state === 'broken' ? 'heart' : 'body'
      this.blow(part, 'peal', this.state === 'broken' ? this.boss.heartAt : this.boss.bodyCenter, sub(this.boss.pos, at))
    }
  }

}
