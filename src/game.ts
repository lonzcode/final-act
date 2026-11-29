// The show's running order: the title and the programme, taking the role's prop, the shadow play behind the
// curtain, the last bell, the curtain rising as the Stagemaster is let down onto the boards, the duel (its three acts
// change inside the fight), the final blow, the real curtain, and the curtain call with the results. A real GAME OVER
// offers Encore: the same act again from its start.
import { engine, GltfContainer, Transform } from '@dcl/sdk/ecs'
import { movePlayerTo } from '~system/RestrictedActions'
import { getPlayer } from '@dcl/sdk/players'
import { Cinema } from './theatre/cinema'
import { Story } from './story'
import { ShadowPlay } from './theatre/shadowplay'
import { Cue, Music } from './core/music'
const ACT_CUES: Cue[] = ['act1', 'act2', 'act3']
import { add, clamp, ease, normalize, point, Point } from './core/math'
import { Color3 } from '@dcl/sdk/math'
import type { Effects } from './fx/effects'
import { AMBER, IVORY } from './theatre/palette'
import { model, place, show } from './core/mesh'
import { Sounds } from './core/sound'
import { Debris } from './fx/debris'
import { Controller } from './player/controller'
import { BELLS, HOLD_FOR_HEAVY, Target } from './player/fighter'
import { LOWER_TIME, Stagemaster } from './boss/stagemaster'
import { Duel, STARTS } from './fight/duel'
import { cast, role, RoleId, ROLES, SKILLS, tier, TierId, TIERS, unlocked } from './roles'
import { Audience } from './theatre/audience'
import { BELL, inArena, STAGE, STAND, Venue } from './theatre/venue'
import { hud } from './hud/state'

export type Phase = 'house' | 'armed' | 'reveal' | 'fight' | 'finale' | 'call' | 'down' | 'encore'
/** The opening, in seconds after the last bell: the lights come up (0.5 s), its eyes light in the flies (1.0), it is
 *  let down on its threads (DROP_AT), lands (LAND_AT: dust ring, shake), rears and roars at the player in a close shot
 *  with the act's title (ROAR_AT), and the fight begins at LANDED. */
const DROP_AT = 1.5
const LAND_AT = DROP_AT + LOWER_TIME
const ROAR_AT = LAND_AT + 0.3
const LANDED = LAND_AT + 1.9
const ACTS = [
  ['ACT I', 'The Rehearsal'],
  ['ACT II', 'The Revolving Stage'],
  ['ACT III', 'Curtain Fall']
]
/** this session's best time for each role and performance */
const best = new Map<string, number>()
/** the least time a cue stays up before the next one takes its place (s) */
const PROMPT_HOLD = 2.5
/** Rank targets per performance: [seconds, hits] for S and for A (every two perfect dodges or parries forgive one hit). */
const RANK: Record<string, { s: [number, number]; a: [number, number] }> = {
  matinee: { s: [120, 4], a: [180, 10] },
  premiere: { s: [180, 6], a: [260, 14] },
  closing: { s: [240, 10], a: [330, 22] }
}
const rankGoal = ([t, h]: [number, number]) => `under ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} · ${h} hits max`

/** seconds the opening title is shown alone before the programme */
const INTRO_TITLE = 3.0
/** the shadow-play time at which the real bell rings: the city is relit and the tableau begins (theatre/shadowplay.ts),
 *  held long enough for its confetti to be seen falling */
const SHOW_END = 21.0
/** the camera the shadow play is watched from: the back of the stalls, the whole paper theatre in frame */
const SHOW_CAM = { from: point(24, 5.5, 3.5), look: point(24, 6.6, 20), fov: 56 }
/** seconds the back-to-the-programme question stays open */
const LEAVE_ASK = 15

export class Game {
  phase: Phase = 'house'
  private t = 0
  private clock = 0
  private showStart = 0
  private showTime = 0
  private parts = 0
  /** Encores taken this show (an Encore caps the rank at A) */
  private encores = 0
  private bellsFull = false
  private lit = false
  private lowered = false
  private titled = false
  private toldPeal = false
  private flowerAt = 0
  /** the role's prop waiting on the stand before the show */
  private readonly standHammer = model('watchsmith-maul')
  /** a cue card held back until the duel's own prompts have been read (a skill opening with an act) */
  private later: { text: string; at: number } | undefined
  /** the act whose skill key has been opened */
  private actSeen = 0
  private playerAt = point(24, 0, 10)
  private revealed = false
  /** the opening title card has been shown: later shows of the session go straight to the programme */
  private introSeen = false
  /** when the opening title gives way to the programme */
  private introUntil = 0
  /** the leaderboard on Decentraland's Multiplayer Server (client/leaderboard.ts; index.ts sets it) */
  board?: { start(role: string, tier: string): void; end(hits: number): void; cancel(): void }
  /** when the back-to-the-programme question was put (it closes by itself after LEAVE_ASK s) */
  private leaveAskAt = 0
  private readonly cinema = new Cinema(() => this.boss.bodyCenter)
  /** the effects for the opening and the death (index.ts sets it) */
  fx?: Pick<Effects, 'flash' | 'flare' | 'ring' | 'burst' | 'pillar' | 'pulse'>
  /** the one-shot moments of the opening and the death that have already played (see once) */
  private deathDone = new Set<string>()
  /** the side the death shots are taken from (radians round the boss, from the player's side) */
  private deathAng = 0
  private readonly music = new Music()
  readonly bellTarget: Target
  readonly story = new Story()
  // the opening shadow play behind the curtain (theatre/shadowplay.ts); its strike rings the Stagemaster's heart
  private readonly shadow = new ShadowPlay(this.boss, (at) => {
    this.sounds.play('bell-last', at, 0.35)
    this.boss.flashHeart()
  })

  constructor(
    private readonly venue: Venue,
    private readonly boss: Stagemaster,
    readonly duel: Duel,
    private readonly audience: Audience,
    private readonly player: Controller,
    private readonly debris: Debris,
    private readonly sounds: Sounds
  ) {
    place(this.standHammer, point(STAND.x + 0.15, 1.22, STAND.z - 0.05), 0, 0, 78)
    this.bellTarget = {
      id: 'last-bell',
      kind: 'sphere',
      radius: 1.0,
      a: () => (this.phase === 'armed' ? BELL : undefined),
      hit: () => {
        this.ringBell()
        return true
      }
    }
    hud.encore = () => {
      this.sounds.play('ui-confirm', point(24, 2, 12), 1)
      if (this.phase === 'down') this.encore()
      else if (this.phase === 'call') this.resetShow()
    }
    hud.pick = (kind, id) => this.pick(kind, id)
    hud.start = () => this.startShow()
    hud.leave = () => this.askLeave()
    hud.leaveYes = () => this.leaveShow()
    hud.leaveNo = () => (hud.leaveAsk = false)
  }
  /** The PROGRAMME button in the fight HUD and on the GAME OVER card: a way back to choose another role or performance.
   *  It asks first, since a misclick would throw the show away; while it asks, the duel is paused (index.ts). */
  askLeave(): void {
    if (this.phase !== 'reveal' && this.phase !== 'fight' && this.phase !== 'encore' && this.phase !== 'down') return
    hud.leaveAsk = true
    this.leaveAskAt = this.clock
  }
  /** Yes: the show stops and the next one starts with the programme (the player is shown back to the stalls). */
  leaveShow(): void {
    if (!hud.leaveAsk) return
    this.sounds.play('ui-confirm', point(24, 2, 12), 1)
    hud.leaveAsk = false
    this.cinema.stop()
    this.resetShow()
  }
  /** The opening title gives way to the programme. */
  skipIntro(): void {
    if (!hud.intro) return
    hud.intro = false
    this.prompt('Choose your role and the performance, then raise the curtain.')
    this.sounds.play('ui-pick', this.playerAt, 0.8)
  }
  /** The programme's own button (or E) starts the show: the player takes the role's prop and the shadow play begins;
   *  the bell then rings by itself and the curtain rises. */
  startShow(): void {
    if (this.phase !== 'house') return
    hud.intro = false
    this.takeHammer()
    // the shadow play, from a fixed camera in the stalls that takes in the whole paper theatre (the player is set
    // behind it, out of frame); its tableau rings the real bell (update: 'armed'). E skips it.
    void movePlayerTo({ newRelativePosition: point(24, 0.15, 1.6), cameraTarget: point(24, 4, 20) }).catch(() => undefined)
    this.cinema.custom(SHOW_CAM.from, SHOW_CAM.look, 60, SHOW_CAM.fov)
    this.shadow.start(SHOW_CAM.from) // the cut-outs are laid out for this camera
    this.story.beat('prologue', 3.2)
    this.music.layer('ambience', true)
    this.prompt('Press E to skip the prologue')
  }
  /** The shadow play is skipped: the bell rings at once. */
  skipShow(): void {
    if (this.phase === 'armed') this.ringBell()
  }
  /** Tonight's programme: a role or a performance, picked before the weapon is taken. */
  pick(kind: 'role' | 'tier', id: string): void {
    if (this.phase !== 'house') return
    if (kind === 'role' && id in ROLES) cast.role = id as RoleId
    else if (kind === 'tier' && id in TIERS) cast.tier = id as TierId
    else return
    this.dressStage()
    this.player.fighter.resetAll()
    this.sounds.play('ui-pick', STAND, 1)
  }
  /** The costume, the prop on the stand and the HUD follow the pick. */
  private dressStage(): void {
    this.player.dress()
    GltfContainer.getMutable(this.standHammer).src = 'assets/models/' + role().weapon + '.glb'
    hud.role = cast.role
    hud.tier = cast.tier
    hud.tapIcon = role().icons.tap
    hud.holdIcon = role().icons.hold
  }
  /** A teaching cue is shown once a session; an Encore or the next show does not repeat it (the duel's own cues work
   *  the same way). */
  private readonly taught = new Set<string>()
  private teach(text: string): void {
    if (!text || this.taught.has(text)) return
    this.taught.add(text)
    this.prompt(text)
  }
  /** the controls strip runs in the first show of a session only */
  private controlsShown = false
  private cueLater(text: string, seconds: number): void {
    this.later = { text, at: this.clock + seconds }
  }
  /** The score's beat, for the Conductor's notes (core/music.ts). */
  beat(): { phase: number; period: number } | undefined {
    return this.music.beat()
  }
  get elapsed(): number {
    return this.phase === 'call' || this.phase === 'finale' ? this.showTime : this.showStart > 0 ? this.clock - this.showStart : 0
  }
  private go(phase: Phase): void {
    this.phase = phase
    this.t = 0
    hud.phase = phase
    // no way through the curtain until the last bell rings (title, programme and shadow play)
    this.venue.closeStage(phase === 'house' || phase === 'armed')
  }
  title(text: string, sub: string, seconds: number): void {
    hud.title = text
    hud.subtitle = sub
    hud.titleTime = seconds
    hud.titleLen = seconds
  }
  private prompts: string[] = []
  /** Shows a cue card. Every cue is held at least PROMPT_HOLD seconds, so a tell is never replaced before it can be
   *  read; the next one waits its turn. An empty text clears the card and the queue. */
  prompt(text: string): void {
    if (!text) {
      this.prompts = []
    } else if (hud.prompt && hud.promptAge < PROMPT_HOLD) {
      if (!this.prompts.includes(text) && hud.prompt !== text) this.prompts.push(text)
      return
    }
    hud.prompt = text
    hud.promptAge = 0
  }

  /** A new show from the programme; anyone on the boards is shown back to the stalls. */
  resetShow(): void {
    this.board?.cancel()
    this.venue.resetShow()
    this.music.loop('house', 0.8)
    this.music.layer('ambience', true)
    this.music.layer('applause', false)
    this.boss.reset()
    this.boss.setSilhouette(true)
    this.duel.resetAll()
    this.debris.clear()
    this.player.fighter.resetAll()
    this.player.setHammer(false)
    this.player.bow = 0
    this.player.reveal(false)
    this.revealed = false
    this.later = undefined
    this.actSeen = 0
    this.player.shots.clear()
    this.dressStage()
    hud.picker = true
    this.audience.stand = this.audience.lean = 0
    show(this.standHammer, true)
    this.lit = this.lowered = this.titled = this.toldPeal = false
    this.deathDone.clear() // the opening's and the death's one-shot moments
    this.showStart = this.showTime = 0
    this.parts = 0
    this.encores = 0
    Object.assign(hud, { blackout: 0, bossShown: false, gameOver: false, fakeOver: 0, results: undefined, controls: !this.controlsShown, structure: 1, posture: 0, breakFlash: 0 })
    // the title card plays once a session, so a replay does not sit through it again
    const repeat = this.introSeen
    if (!repeat) this.title('FINAL ACT', 'Tonight is the last show', INTRO_TITLE)
    // the title card alone first, then the programme; the shadow play waits for the start (startShow)
    hud.intro = true
    this.introSeen = true
    this.introUntil = this.clock + (repeat ? 0 : INTRO_TITLE)
    this.prompt('')
    this.story.reset()
    this.shadow.stop()
    // a new show starts with the curtain down: anyone still on the stage (an Encore from the curtain call) is shown
    // back to the stalls, facing the curtain, instead of standing behind it inside the shadow play
    const at = Transform.getOrNull(engine.PlayerEntity)?.position
    // on every reset, not only an Encore: before the show the curtain line is closed (Venue.closeStage) and the cloths
    // and their collider come straight back down, so anyone left on the boards would be shut in behind them
    if (at && at.z > 19.0) void movePlayerTo({ newRelativePosition: point(24, 0.6, 9), cameraTarget: point(24, 3, 20) }).catch(() => undefined)
    this.go('house')
  }
  private takeHammer(): void {
    this.player.setHammer(true)
    show(this.standHammer, false)
    hud.picker = false
    this.sounds.play('pickup', point(24, STAGE, 23), 1)
    this.prompt('')
    this.go('armed')
  }
  private ringBell(): void {
    this.shadow.stop()
    // the player goes onto the boards while the camera still watches the curtain rise (the descent shot follows)
    void movePlayerTo({ newRelativePosition: point(24, STAGE + 0.05, 23), cameraTarget: point(24, STAGE + 2.5, 32) }).catch(() => undefined)
    this.story.hush()
    this.venue.ringBell()
    this.music.layer('ambience', false)
    this.music.sting('overture', 'act1', 4.3) // the overture is cut to land with the boss (about 3.9 s in)
    this.sounds.play('bell-last', BELL, 1)
    this.sounds.play('curtain-rise', point(24, 10, 20), 1)
    this.venue.raiseCurtain()
    this.venue.showClock(true) // 23:59 on Decentraland's clock until the final blow
    this.showStart = this.clock
    this.board?.start(cast.role, cast.tier) // the run is timed from the last bell, like the show time
    this.prompt('')
    this.go('reveal')
  }
  private startFight(): void {
    hud.bossShown = true
    this.controlsShown = true // later shows of the session skip the controls strip
    this.audience.lean = 0
    this.go('fight')
  }
  /** Encore: the same act again with full health; the acts already won stay won. */
  encore(): void {
    hud.leaveAsk = false
    this.music.layer('ambience', false) // the house goes quiet again for the fight
    this.encores++
    this.cinema.stop()
    this.duel.restart(this.duel.phase)
    this.venue.showMachine(this.duel.phase === 2, false)
    this.venue.setAct(this.duel.phase)
    this.music.loop(ACT_CUES[this.duel.phase], 0.5)
    this.debris.clear()
    this.boss.setSilhouette(false)
    this.boss.awake = 1
    this.player.fighter.reset()
    hud.gameOver = false
    const [a, b] = ACTS[this.duel.phase]
    this.title(a, b, 2.4)
    this.prompt('')
    this.go('encore')
  }

  update(dt: number, p: Point): void {
    this.clock += dt
    // the question closes by itself, and whenever the show has moved on to a moment it does not apply to
    if (hud.leaveAsk && (this.clock - this.leaveAskAt > LEAVE_ASK || !['reveal', 'fight', 'encore', 'down'].includes(this.phase))) hud.leaveAsk = false
    this.t += dt
    this.cinema.update(dt)
    this.story.update(dt)
    this.shadow.update(dt)
    this.boss.cullOff = this.cinema.active // a scripted camera sees the boss whole: no ghosting
    this.music.update(dt)
    this.venue.update(dt)
    this.audience.update(dt)
    const f = this.player.fighter
    this.playerAt = p
    f.act = this.duel.phase
    const r = role()
    const skill = (slot: 'e' | 'one') => ({ icon: SKILLS[r[slot]].icon, left: f.cooldown[slot], of: SKILLS[r[slot]].cooldown, locked: !unlocked(slot, f.act) })
    hud.skillE = skill('e')
    hud.skillOne = skill('one')
    hud.skillTwo = { icon: SKILLS[r.two].icon, left: f.cooldown.two, of: SKILLS[r.two].cooldown, locked: !unlocked('two', f.act) }
    hud.unlockAge += dt
    hud.beat = cast.role === 'conductor' && this.phase === 'fight' ? (this.music.beat()?.phase ?? -1) : -1
    // a new act opens a new skill key (1 in Act II, 2 in Act III), taught on a cue card once the act's own cue is read
    if (this.phase === 'fight' && this.duel.phase > this.actSeen) {
      this.actSeen = this.duel.phase
      const next = this.duel.phase === 1 ? r.one : r.two
      this.cueLater(SKILLS[next].cue, 5)
      this.sounds.play('skill-unlock', p, 1)
      hud.unlockAge = 0
    }
    if (this.later && this.clock >= this.later.at && this.phase === 'fight') {
      this.teach(this.later.text)
      this.later = undefined
    }
    // the arena's walls stand while the duel runs; someone outside when they rise is set inside first
    const arena = this.phase === 'reveal' || this.phase === 'fight' || this.phase === 'encore' || this.phase === 'down'
    if (arena && !this.venue.arenaUp && !inArena(p)) void movePlayerTo({ newRelativePosition: point(24, STAGE + 0.05, 23), cameraTarget: point(24, STAGE + 2.5, 32) }).catch(() => undefined)
    this.venue.setArena(arena)
    this.player.arena = arena
    // the crosshair while the player has the camera (aiming is manual: there is no auto-aim)
    hud.crosshair = (this.phase === 'fight' || this.phase === 'encore') && !this.cinema.active ? this.player.crosshair(p) : 0
    this.player.cinematic = this.cinema.active // during a shot, a tap on a phone's view is not a swing
    // the three bells chime once when they fill
    const full = f.bells >= BELLS
    if (full && !this.bellsFull && this.phase === 'fight') this.sounds.play('bells-full', p, 1)
    this.bellsFull = full
    Object.assign(hud, {
      health: f.health,
      maxHealth: f.maxHealth,
      bells: f.bells,
      maxBells: BELLS,
      time: this.elapsed,
      slow: f.slowMo > 0,
      pealRefused: this.player.pealRefused > 0,
      structure: this.duel.hp / this.duel.hpMax,
      // while its guard is broken the bar drains as the break's countdown
      posture: this.duel.state === 'broken' ? this.duel.breakLeft : this.duel.posture / 100,
      broken: this.duel.state === 'broken',
      dashCd: f.dashCooldown / tier().dashCd, // as a share of the performance's cooldown
      dashLeft: f.dashCooldown,
      airDash: f.airborne && f.airDashUsed,
      charge: f.charge !== undefined && !f.chargeInAir ? Math.min(1, f.charge / HOLD_FOR_HEAVY) : 0,
      airborne: f.airborne,
      swing: f.swing?.strike ?? ''
    })
    hud.readyAt.dash = f.dashCooldown > 0 ? 0 : hud.readyAt.dash + dt
    hud.readyAt.peal = f.bells < BELLS ? 0 : hud.readyAt.peal + dt
    if (this.duel.state !== 'shift') hud.actLabel = ACTS[this.duel.phase][0]
    hud.titleTime = Math.max(0, hud.titleTime - dt)
    hud.promptAge += dt
    if (this.prompts.length && hud.promptAge >= PROMPT_HOLD) {
      hud.prompt = this.prompts.shift() ?? ''
      hud.promptAge = 0
    }
    hud.shake = Math.max(0, hud.shake - dt * 2.2)
    hud.breakFlash = Math.max(0, hud.breakFlash - dt)
    if (hud.fakeOver > 0) hud.fakeOverT += dt
    if (!this.toldPeal && f.bells >= BELLS && this.phase === 'fight' && unlocked('two', f.act)) {
      this.toldPeal = true
      this.teach(`Three bells! Press 2: ${SKILLS[r.two].name}.`)
    }
    switch (this.phase) {
      case 'house':
        // the title gives way to the programme (or E: skipIntro)
        if (hud.intro && this.clock >= this.introUntil) this.skipIntro()
        break
      case 'armed':
        // the shadow play runs to its tableau (or E: skipShow), then the real bell rings
        if (this.shadow.time >= SHOW_END) this.ringBell()
        break
      case 'reveal':
        if (!this.lit && this.t > 0.5) {
          this.lit = true
          this.story.beat('reveal', 1.0)
          this.boss.setSilhouette(false)
          this.venue.dimForPerformance()
          this.sounds.play('gasp', point(24, 3, 9), 1)
          this.audience.lean = 1
        }
        if (this.t > 0.5) this.boss.awake = Math.min(1, (this.t - 0.5) / 2)
        // a shot from the front of the stage, up at the thing hanging in the flies
        if (this.once('open-look', this.t > 0.25))
          this.cinema.move(point(24, 2.1, 20.6), point(24, 2.5, 21.6), () => add(this.boss.bodyCenter, point(0, 0.6, 0)), DROP_AT - 0.25 + 0.2, 56, 0.9)
        if (this.once('open-eyes', this.t > 1.0)) {
          // its eyes light up in the dark
          this.fx?.flare(add(this.boss.maskAt, point(-0.35, 0.1, -0.3)), 2.6, Color3.create(1, 0.35, 0.2), 0.7)
          this.fx?.flare(add(this.boss.maskAt, point(0.35, 0.1, -0.3)), 2.6, Color3.create(1, 0.35, 0.2), 0.7)
          this.sounds.play('boss-servo', this.boss.bodyCenter, 1)
          this.sounds.play('windup', this.boss.bodyCenter, 0.6)
        }
        if (!this.lowered && this.t > DROP_AT) {
          this.lowered = true
          this.boss.lowerTo(STARTS[0]) // let down on its threads onto the boards
          this.cinema.play('descent')
        }
        if (this.t > 2.9) this.venue.hideCurtain()
        if (this.once('open-land', this.t >= LAND_AT)) {
          // it lands: the boards jump, a ring of dust runs out, the house gasps
          const c = point(this.boss.pos.x, STAGE + 0.05, this.boss.pos.z)
          this.sounds.play('boss-land', c, 1)
          this.sounds.play('shockwave', c, 0.8)
          hud.shake = 1.2
          this.fx?.ring(c, 7.5, IVORY, 0.7)
          this.fx?.burst('bigdust', c, 1.3)
          this.sounds.play('gasp', point(24, 3, 9), 0.8)
        }
        if (this.once('open-roar', this.t >= ROAR_AT)) {
          // it rears and roars at you, close and low; the act's title
          this.boss.rear = 1
          this.sounds.play('boss-roar', this.boss.bodyCenter, 1)
          this.sounds.play('title-hit', this.boss.bodyCenter, 0.7)
          hud.shake = 0.8
          this.fx?.pulse(this.boss.maskAt, Color3.create(1, 0.4, 0.25), 6, 16, 0.6)
          const b = this.boss.pos
          const me = Transform.getOrNull(engine.PlayerEntity)?.position ?? point(24, STAGE, 23)
          const dir = normalize(point(me.x - b.x, 0, me.z - b.z))
          this.cinema.move(
            point(b.x + dir.x * 8.5 + dir.z * 1.5, STAGE + 1.3, b.z + dir.z * 8.5 - dir.x * 1.5),
            point(b.x + dir.x * 7.2 + dir.z * 0.8, STAGE + 1.7, b.z + dir.z * 7.2 - dir.x * 0.8),
            () => add(this.boss.maskAt, point(0, 0.3, 0)),
            LANDED - ROAR_AT,
            46,
            0.35
          )
        }
        if (!this.titled && this.t > ROAR_AT + 0.2) {
          this.titled = true
          this.title('ACT I', 'The Rehearsal', 3)
        }
        if (this.t > ROAR_AT + 0.8) this.boss.rear = Math.max(0, 1 - (this.t - ROAR_AT - 0.8) / 0.6)
        if (this.t >= LANDED) {
          this.boss.rear = 0
          this.cinema.stop()
          this.duel.restart(0, false)
          this.startFight()
          this.teach('Watch its wind-up, get clear, then strike.')
          this.cueLater(SKILLS[r.e].cue, 7)
        }
        break
      case 'fight':
        if (!f.alive) {
          hud.gameOver = true
          this.prompt('')
          this.music.sting('defeat')
          this.music.layer('ambience', true) // the house murmurs on under GAME OVER
          this.story.beat('down', 0.8)
        this.go('down')
        }
        break
      case 'encore':
        if (this.t > 1.4) this.startFight()
        break
      case 'finale':
        if (this.t > 1.4) hud.bossShown = false // the boss bar has drained by then
        // The final blow: OVER shatters, the spider folds, the real curtain comes down. death() stages it with shots
        // built round where it fell, on the side clear of the letters: the heart flashes, its joints burst one by one,
        // the heart bell cracks, it slams down, then the house sees the curtain fall.
        this.death(dt)
        if (this.t > 0.8 && this.t - dt <= 0.8) {
          this.duel.shatterOver()
          this.venue.strikeMidnight()
        }
        this.boss.collapse = ease((this.t - 0.6) / 2.6)
        if (this.t > 2.0 && this.t - dt <= 2.0) this.title('THE END', 'of the last show?', 2.6)
        if (this.t > 4.0 && this.t - dt <= 4.0) {
          this.venue.lowerCurtain(2.4)
          this.sounds.play('curtain-fall', point(24, 10, 20), 1)
        }
        // while the curtain is down the stage goes black: stagehands clear the broken machine away and
        // the Warden is placed on the bow spot facing the house (free to walk off at once)
        hud.blackout = this.t < 5.6 ? 0 : this.t < 6.3 ? (this.t - 5.6) / 0.7 : this.t < 7.2 ? 1 : Math.max(0, 1 - (this.t - 7.2) / 0.9)
        if (this.t > 6.4 && this.t - dt <= 6.4) {
          this.cinema.stop()
          this.boss.stow()
          void movePlayerTo({ newRelativePosition: point(24, 1.6, 22.6), cameraTarget: point(24, 2.6, 6), avatarTarget: point(24, 1.6, 6) }).catch(() => undefined)
        }
        if (this.t > 7.4) {
          this.venue.raiseCurtain()
          this.venue.curtainCall()
          this.sounds.play('cheer', point(24, 3, 9), 1)
          this.results()
          this.music.layer('applause', true)
          this.story.beat('call', 2.5)
          this.go('call')
        }
        break
      case 'call':
        hud.blackout = Math.max(0, 1 - (this.t + 0.2) / 0.9)
        // the ovation dies down rather than looping on under the results card
        if (this.t > 12 && this.t - dt <= 12) this.music.layer('applause', false)
        // the curtain call's reveal: the costume comes off and it was you all along (your own avatar)
        if (!this.revealed && this.t > 2.4) {
          this.revealed = true
          this.player.reveal(true)
          this.sounds.play('cheer', point(24, 3, 9), 0.8)
        }
        this.audience.stand = Math.min(1, this.audience.stand + dt * 1.5)
        this.player.bow = this.t < 3.2 ? Math.sin(Math.min(1, this.t / 3.2) * Math.PI) : 0
        if (this.t > 3.2) this.venue.hideCurtain()
        this.flowerAt -= dt
        if (this.flowerAt <= 0) {
          this.flowerAt = 0.35
          const from = this.audience.thrower(Math.floor(Math.random() * 99))
          this.debris.flower(from, point(14 + Math.random() * 20, 1.4, 21 + Math.random() * 6))
          if (Math.random() < 0.3) this.sounds.play('ui-tick', from, 0.6)
        }
        break
      default:
        break
    }
    for (const e of this.duel.drain()) {
      if (e.type === 'prompt') this.prompt(e.text)
      else if (e.type === 'beat') this.story.beat(e.id)
      else if (e.type === 'broke') this.parts++
      else if (e.type === 'shake') hud.shake = Math.max(hud.shake, e.strength)
      else if (e.type === 'title') {
        this.title(e.title, e.subtitle, 3)
        hud.actLabel = e.title
        this.sounds.play('title-hit', p, 1)
        this.venue.setAct(this.duel.phase)
        if (e.title === 'ACT II') this.story.beat('act2', 1.2)
        else if (e.title === 'ACT III') this.story.beat('act3', 1.2)
      }
      else if (e.type === 'break') hud.breakFlash = 1.2
      else if (e.type === 'final-minute') {
        // the desperation phase every performance has: the clock's last minute, a red haze, its line
        hud.banner = { text: 'THE FINAL MINUTE', n: (hud.banner?.n ?? 0) + 1 }
        hud.shake = Math.max(hud.shake, 0.8)
        this.venue.finalMinute(true)
        this.sounds.play('boss-roar', this.boss.bodyCenter, 0.8)
        this.sounds.play('bell-last', point(24, 15, 60), 0.7)
        this.audience.lean = 1
        this.story.beat('final', 0.4)
      } else if (e.type === 'laststand') {
        // the finishing blow: a held breath, the house gasps, the bells are full
        hud.banner = { text: 'FINISH IT!', n: (hud.banner?.n ?? 0) + 1 }
        hud.shake = Math.max(hud.shake, 1)
        this.player.fighter.slowMo = Math.max(this.player.fighter.slowMo, 0.8)
        this.sounds.play('bell-last', this.boss.heartAt, 1)
        this.sounds.play('gasp', point(24, 3, 9), 1)
        this.audience.lean = 1
        this.story.beat('laststand', 0.2)
      }
      else if (e.type === 'fake') {
        hud.fakeOver = e.stage
        if (e.stage === 1) {
          this.story.beat('fake', 0.5)
          hud.fakeOverT = 0
          this.prompt('')
          this.audience.lean = 1
          this.sounds.play('fake-over', this.boss.bodyCenter, 1)
        } else if (e.stage === 2) {
          hud.fakeOverT = 2.4
          this.venue.showMachine(true)
          this.venue.setAct(2)
          this.sounds.play('gasp', point(24, 3, 9), 1)
        } else this.audience.lean = 0
      } else if (e.type === 'shot') {
        this.cinema.play(e.name)
        if (e.name === 'leap') this.music.sting('shift1', 'act2', 3.6)
        else if (e.name === 'mask') this.music.sting('shift2', 'act3', 6.2)
      }
      else if (e.type === 'finale' && this.phase === 'fight') {
        this.showTime = this.clock - this.showStart
        this.board?.end(f.hitsTaken)
        this.prompt('')
        // the boss bar stays a moment to drain to nothing, then goes (update: 'finale')
        this.player.fighter.slowMo = 1.4
        this.music.sting('finale', 'curtaincall', 7.4)
        this.sounds.play('boss-collapse', this.boss.bodyCenter, 1)
        this.story.beat('finale', 1.0)
        this.go('finale')
      }
    }
    if (this.duel.phase > 0) hud.controls = false
  }
  /** True once, the first frame `cond` holds (for one-shot moments of a scene). */
  private once(key: string, cond: boolean): boolean {
    if (!cond || this.deathDone.has(key)) return false
    this.deathDone.add(key)
    return true
  }
  /** A camera spot round the boss: `ang` rad from the player's side, `dist` m out, `up` m above the boards. */
  private aroundBoss(ang: number, dist: number, up: number): Point {
    const b = this.boss.pos
    const me = Transform.getOrNull(engine.PlayerEntity)?.position ?? point(24, STAGE, 23)
    const base = Math.atan2(me.x - b.x, me.z - b.z) + ang
    return point(clamp(b.x + Math.sin(base) * dist, 3, 45), STAGE + up, clamp(b.z + Math.cos(base) * dist, 4, 60))
  }
  /** How clear a camera spot is (the nearest standing letter, in m; 99 with none). */
  private clearance(at: Point): number {
    let best = 99
    for (const pl of this.duel.props.pillars()) best = Math.min(best, Math.hypot(at.x - pl.at.x, at.z - pl.at.z) - pl.half)
    return best
  }
  /** The staged death of the Stagemaster (finale phase, `this.t` from the final blow). */
  private death(dt: number): void {
    const b = this.boss
    const heart = b.heartAt
    if (this.once('d-blow', this.t >= 0)) {
      // the side for the shots: the clearer of two, either side of the player's line
      const a = this.clearance(this.aroundBoss(0.6, 7.5, 1.4)) >= this.clearance(this.aroundBoss(-0.6, 7.5, 1.4)) ? 0.6 : -0.6
      this.deathAng = a
      this.fx?.flash(heart, 10, IVORY, 0.3)
      this.fx?.burst('heavy', heart, 1.5)
      this.sounds.play('hit-heart', heart, 1)
      hud.impact = 1
      hud.shake = 1.3
      // the first shot: a little above and off to the side, the whole body in frame as the light bursts from it
      this.cinema.move(this.aroundBoss(a, 10.5, 3.4), this.aroundBoss(a * 0.8, 9.0, 2.6), () => add(b.bodyCenter, point(0, -0.2, 0)), 1.6, 48, 0.25)
    }
    // its joints burst one after another, plates spring off
    for (let i = 0; i < 8; i++) {
      if (!this.once('d-joint' + i, this.t >= 0.2 + i * 0.16)) continue
      const legs = b.legs()
      const L = legs[i % legs.length]
      const at = L ? L.knee : b.bodyCenter
      this.fx?.burst('spark', at, 0.9)
      this.debris.sparkBurst(at, point(Math.sin(i * 2.1), 0.6, Math.cos(i * 2.1)), 8)
      this.sounds.play(i % 2 ? 'hit-plate' : 'hit-leg', at, 0.8)
      const plate = b.popPlate(i % 2 ? 'left' : 'right')
      if (plate) this.debris.plate(plate.at, point(Math.sin(i * 1.7), 0.8, Math.cos(i * 1.7)), plate.rotation)
    }
    if (this.once('d-crack', this.t >= 1.0)) {
      // the heart bell cracks: a column of light and its last note
      this.fx?.pillar(point(heart.x, STAGE, heart.z), AMBER, 11, 0.9)
      this.fx?.burst('shards', heart, 1.3)
      this.sounds.play('bell-last', heart, 0.9)
      hud.shake = 1
    }
    if (this.once('d-pull', this.t >= 1.6)) {
      // pull back and round as it folds
      const a = this.deathAng
      this.cinema.move(this.aroundBoss(a + Math.sign(a) * 0.7, 10.5, 4), this.aroundBoss(a + Math.sign(a) * 1.25, 14, 7), () => add(b.bodyCenter, point(0, -0.6, 0)), 2.4, 52, 0.6)
    }
    if (this.once('d-slam', this.t >= 2.9)) {
      // it slams down on the boards for the last time
      const c = point(b.pos.x, STAGE + 0.05, b.pos.z)
      this.fx?.ring(c, 9.5, IVORY, 0.8)
      this.fx?.burst('bigdust', c, 1.7)
      this.fx?.burst('chips', b.bodyCenter, 1.4)
      this.sounds.play('boss-land', c, 1)
      this.sounds.play('shockwave', c, 0.9)
      hud.shake = 1.2
    }
    if (this.once('d-house', this.t >= 4.0)) {
      // from the stalls: the curtain comes down on it
      this.cinema.move(point(24, 3.0, 8.0), point(24, 3.6, 11.0), () => point(24, 7.0, 20), 2.6, 56, 0.8)
    }
    void dt
  }
  private results(): void {
    const f = this.player.fighter
    const time = this.showTime
    // each performance has its own targets (one bar for all would make the Matinee always S and Closing Night never);
    // every two perfect dodges or parries forgive one hit, and an Encore caps the rank at A
    const bar = RANK[cast.tier] ?? RANK.premiere
    const hits = Math.max(0, f.hitsTaken - Math.floor(f.perfects / 2))
    const s = time <= bar.s[0] && hits <= bar.s[1] && this.encores === 0
    const rank = s ? 'S' : time <= bar.a[0] && hits <= bar.a[1] ? 'A' : 'B'
    const goal =
      rank === 'S' ? '' : rank === 'A' ? 'S: ' + rankGoal(bar.s) + (this.encores ? ' · no Encore' : '') : 'A: ' + rankGoal(bar.a)
    const key = cast.role + ':' + cast.tier
    const before = best.get(key)
    const newBest = before === undefined || time < before
    if (newBest) best.set(key, time)
    const star = (getPlayer()?.name ?? '').replace(/#[0-9a-f]{4}$/i, '').slice(0, 24)
    hud.results = { time, hits: f.hitsTaken, parts: this.parts, perfects: f.perfects, rank, best: best.get(key) ?? time, newBest, role: cast.role, tier: cast.tier, star, goal, encores: this.encores }
  }
}
