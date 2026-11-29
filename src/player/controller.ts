// The player's controller: reads the inputs (keys, mouse and the phone pad), moves the player for dashes, plunges and
// knockback, keeps the native avatar hidden under the role's costume and fires the ranged roles' shots. The fight
// rules stay in Fighter. Left click taps the basic attack and holds the heavy one; E and 1 are the role's skills, 2 its
// finisher; F dashes; Space jumps. There is no auto-aim: shots fly at the point under the crosshair (aim()).
import {
  AvatarLocomotionSettings,
  engine,
  Entity,
  InputAction,
  inputSystem,
  InputModifier,
  PointerEventType,
  PointerLock,
  TouchScreenControls,
  Transform
} from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { getPlatform } from '@dcl/sdk/platform'
import { movePlayerTo, triggerEmote } from '~system/RestrictedActions'
import { add, heading, mul, point, Point, sub } from '../core/math'
import { model, orient, show, carryWithPlayer } from '../core/mesh'
import { Sounds, Sound } from '../core/sound'
import { DASH_TIME, Fighter, FighterEvent, HOLD_FOR_HEAVY, Strike, STRIKES, Target, STEP_POWER } from './fighter'
import { Warden } from './warden'
import { muzzle, Shots, Token } from './shots'
import { clampToArena } from '../theatre/venue'
import { role } from '../roles'
import { hud } from '../hud/state'
import { pad, padRead } from './pad'

const ATTACK = InputAction.IA_POINTER
const DASH = InputAction.IA_SECONDARY
const KEYS = { e: InputAction.IA_PRIMARY, one: InputAction.IA_ACTION_3, two: InputAction.IA_ACTION_4 } as const
/** A note cast within BEAT_WINDOW seconds of a beat of the music is on the beat, but never more than BEAT_SHARE of a
 *  beat either side: on the battle loops (140-168.75 BPM) that keeps the on-beat share of each beat at 40%. */
const BEAT_WINDOW = 0.09
const BEAT_SHARE = 0.2

/** The yaw an entity faces (0 = +z). */
function yawOf(entity: typeof engine.PlayerEntity): number {
  const r = Transform.getOrNull(entity)?.rotation
  if (!r) return 0
  const d = Vector3.rotate(point(0, 0, 1), r)
  return Math.atan2(d.x, d.z)
}

/** Quicker on the boards than the default avatar, with higher jumps and no stagger after a fall. */
const FREE_PACE = { jogSpeed: 9.5, runSpeed: 13, jumpHeight: 2.0, runJumpHeight: 2.4, doubleJumpHeight: 2.7, hardLandingCooldown: 0 }
/** the pace during a blow or a held charge (the jumps stay) */
const ATTACK_PACE = { ...FREE_PACE, jogSpeed: 5.7, runSpeed: 7.8 } // x0.6 of the free pace
const HEAVY_PACE = { ...FREE_PACE, jogSpeed: 4.3, runSpeed: 5.9 } // x0.45: a heavy blow or the finisher
/** each skill's banner (name, what it does), shown the first time it is used in a session */
const CALLS: Record<string, [string, string]> = {
  guard: ['BELL GUARD', 'Blocks. Raise it just as a blow lands to PARRY it.'],
  peal: ['TOLL', 'A ring that stuns it, smashes puppets and returns bolts.'],
  last: ['THE LAST BELL', 'Its guard breaks at once.'],
  fermata: ['FERMATA', 'Time held: the Stagemaster slows right down.'],
  strings: ['TAKE THE STRINGS', 'A decoy: it turns on your puppet while the puppet strikes it.'],
  finale: ['GRAND FINALE', 'The whole orchestra rains notes on it.'],
  mark: ['FOLLOW-SPOT', 'The lit part takes half as much again for 6 s.'],
  volley: ['FLARE VOLLEY', 'Five arrows: shells burst in the air, puppet strings are cut.'],
  fullspot: ['FULL LIGHTS', 'Blinded by every light, it falls.']
}
export class Controller {
  /** skills whose banner has shown this session: each names itself only the first time */
  private readonly called = new Set<string>()
  readonly fighter = new Fighter()
  /** All three costumes and props exist from the start and a pick only shows another one: swapping the model files
   * would leave the body untextured while the new files load. */
  private readonly bodies: Record<string, Warden> = { warden: new Warden(true), conductor: new Warden(true, 1, undefined, 'conductor'), spot: new Warden(true, 1, undefined, 'spot') }
  private readonly propsByName: Record<string, Entity> = { 'watchsmith-maul': model('watchsmith-maul'), 'conductor-baton': model('conductor-baton'), 'spotlight-bow': model('spotlight-bow') }
  private kitNow = 'warden'
  /** the costume being worn */
  get warden(): Warden {
    return this.bodies[this.kitNow]
  }
  /** the role's prop in hand: the hammer, the baton or the crossbow */
  get hammer(): Entity {
    return this.propsByName[this.prop]
  }
  readonly shots: Shots
  hasHammer = false
  /** 0..1, the curtain-call bow */
  bow = 0
  active = false
  slideUntil = 0
  /** the duel's arena walls are up: dashes and knockbacks stay inside them */
  arena = false
  /** this frame's E already started the show or an Encore (index.ts), so it is not a skill */
  eSpent = false
  /** a scripted camera has the view (game.ts); on a phone a tap on the view then arrives as IA_POINTER */
  cinematic = false
  /** which of the app's own touch buttons show: none with the scene's pad up (armed, no card) or with the programme
   *  open (it has its own buttons, and the app's would cover tonight's best); jump and E otherwise */
  private touchMode: 'pad' | 'none' | 'cards' | undefined
  private get padOn(): boolean {
    return this.touchMode === 'pad'
  }
  /** the camera is inside the costume (veil) */
  private camNear = false
  /** What the crosshair shows: 0 none, 1 aiming, 2 on a target (in reach, for a melee role). */
  crosshair(p: Point): 0 | 1 | 2 {
    if (!this.hasHammer || this.revealed || !this.active) return 0
    const a = this.aim(p)
    if (!a.target) return 1
    return role().ranged || Math.hypot(a.point.x - p.x, a.point.y - p.y - 1, a.point.z - p.z) < 3.4 ? 2 : 1
  }
  /** Set by index.ts: where the music is in its beat (0..1) and the beat's length, for the Conductor's notes. */
  beat: () => { phase: number; period: number } | undefined = () => undefined
  private locked = false
  private lastY = 0
  private mobile = false
  private platformKnown = false
  private prop = 'watchsmith-maul'
  /** notes in a row on the beat; the third is a crit */
  private onBeatRun = 0
  /** the curtain call's reveal: the costume is off, the player's own avatar shows */
  private revealed = false
  /** the Grand Finale's rain of notes still to fall */
  private rain = { left: 0, t: 0 }
  /** seconds to show "the finisher needs three bells" after pressing 2 with too few */
  pealRefused = 0
  /** Seconds since the hammer was wound for a heavy blow (drives the charge glow). */
  charged = 0

  constructor(
    private readonly sounds: Sounds,
    private readonly support: (p: Point) => number,
    private readonly room: (p: Point) => Point
  ) {
    for (const e of Object.values(this.propsByName)) show(e, false)
    this.bodies.conductor.oneHanded = true
    // footsteps on the boards as the body runs
    for (const b of Object.values(this.bodies)) b.onStep = () => this.sounds.play('step-run', Transform.getOrNull(engine.PlayerEntity)?.position ?? point(24, 1, 24), 1)
    this.shots = new Shots(this.fighter.targets, support)
  }
  /** Tonight's role (roles.ts cast.role): the costume and the prop (shown, never reloaded). */
  dress(): void {
    const r = role()
    if (r.kit !== this.kitNow) {
      const p = Transform.getOrNull(engine.PlayerEntity)?.position ?? point(24, 0, 10)
      this.warden.setActive(false, p)
      this.kitNow = r.kit
      if (this.active && !this.revealed) this.warden.setActive(true, p)
    }
    if (r.weapon !== this.prop) {
      show(this.hammer, false)
      this.prop = r.weapon
      show(this.hammer, this.hasHammer && !this.revealed)
    }
  }
  private attackKey(a: InputAction): boolean {
    // A free cursor on desktop is clicking UI, not swinging; phones have no cursor lock. On a phone, while a scripted
    // camera holds the view, the app turns a tap on the view into IA_POINTER: that is not a swing either.
    if (a !== InputAction.IA_POINTER) return true
    // With the phone pad up the strike comes from the pad (pad.ts). The SDK also counts every UI press as a global
    // IA_POINTER down (its input system gathers all entities' results), so a tap on E or on the PROGRAMME ticket would
    // otherwise swing as well.
    if (this.mobile) return !this.cinematic && !this.padOn
    return !!PointerLock.getOrNull(engine.CameraEntity)?.isPointerLocked
  }
  /** While armed, the app's own touch buttons are all hidden and the scene's pad takes over (hud/Hud.tsx Pad); the
   * joystick stays. With the programme open none show (it has its own buttons, and the app's would cover tonight's
   * best); on the cards (GAME OVER, the curtain call) jump and E (E is Encore). Nothing in this scene is clicked in the
   * world, so the app's pointer button never shows. */
  private touchButtons(mode: 'pad' | 'none' | 'cards'): void {
    if (mode === this.touchMode) return
    this.touchMode = mode
    const pad = mode === 'pad'
    hud.pad = pad
    if (!pad) padRead(true)
    const all = [
      InputAction.IA_POINTER,
      InputAction.IA_PRIMARY,
      InputAction.IA_SECONDARY,
      InputAction.IA_JUMP,
      InputAction.IA_ACTION_3,
      InputAction.IA_ACTION_4,
      InputAction.IA_ACTION_5,
      InputAction.IA_ACTION_6
    ]
    const shown = mode === 'cards' ? [InputAction.IA_JUMP, InputAction.IA_PRIMARY] : []
    TouchScreenControls.createOrReplace(engine.RootEntity, {
      hideJoystick: false,
      hideCrosshair: true,
      touchInputs: all.map((inputAction) => ({ inputAction, hide: !shown.includes(inputAction) }))
    })
  }
  /** While a blow or a held charge plays, the player keeps walking and jumping, at a slower run. */
  private slowed: 'free' | 'attack' | 'heavy' = 'free'
  private pace(mode: 'free' | 'attack' | 'heavy'): void {
    if (mode === this.slowed || !this.active) return
    this.slowed = mode
    AvatarLocomotionSettings.createOrReplace(engine.PlayerEntity, mode === 'heavy' ? HEAVY_PACE : mode === 'attack' ? ATTACK_PACE : FREE_PACE)
  }
  private lockInput(on: boolean): void {
    if (on === this.locked) return
    this.locked = on
    if (on)
      InputModifier.createOrReplace(engine.PlayerEntity, {
        mode: InputModifier.Mode.Standard({ disableWalk: true, disableJog: true, disableRun: true, disableJump: true, disableDoubleJump: true })
      })
    else InputModifier.deleteFrom(engine.PlayerEntity)
  }
  /** Glides along a dash vector `v` the fighter allowed, with its sound. */
  dashAlong(p: Point, v: Point): void {
    const to = add(p, v)
    to.y = this.fighter.airborne ? p.y + 0.35 : p.y
    this.glide(to, DASH_TIME)
    this.sounds.play('dash', p, 1)
  }
  /** Moves the player to `to` over `duration` seconds, kept inside the arena walls or the room. */
  glide(to: Point, duration: number): void {
    const c = this.arena ? clampToArena(to) : this.room(to)
    this.slideUntil = Date.now() + duration * 1000
    void movePlayerTo({ newRelativePosition: c, duration }).catch((e) => console.error('[FinalAct]', e))
  }
  /** Enters or leaves the scene's control: Warden body, jump heights, touch buttons. */
  setActive(on: boolean, p: Point): void {
    if (this.active === on) return
    this.active = on
    this.fighter.reset()
    this.shots.clear()
    this.warden.setActive(on, p)
    this.lockInput(false)
    if (on) {
      AvatarLocomotionSettings.createOrReplace(engine.PlayerEntity, FREE_PACE)
      this.slowed = 'free'
      // from here the touch buttons follow the pad (touchButtons, every frame in update)
      this.touchMode = undefined
      this.touchButtons('cards')
    } else {
      AvatarLocomotionSettings.deleteFrom(engine.PlayerEntity)
      TouchScreenControls.deleteFrom(engine.RootEntity)
      this.touchMode = undefined
      hud.pad = false
      this.setHammer(false)
    }
  }
  setHammer(on: boolean): void {
    this.hasHammer = on
    show(this.hammer, on && !this.revealed)
  }
  /** The curtain call's reveal: the costume comes off and the player's own avatar takes the bow, hands up;
   * false puts the Warden back on for the next show. */
  reveal(on: boolean): void {
    if (this.revealed === on) return
    this.revealed = on
    const p = Transform.getOrNull(engine.PlayerEntity)?.position ?? point(24, 0, 20)
    this.warden.setActive(!on && this.active, p)
    show(this.hammer, !on && this.hasHammer)
    if (on) void triggerEmote({ predefinedEmote: 'handsair' }).catch(() => undefined)
  }
  /** After a ground slam lands: a small hop back up, so the slam can chain into the next air strike. */
  bounce(p: Point): void {
    if (Date.now() < this.slideUntil) return
    const yaw = yawOf(engine.PlayerEntity)
    this.glide(point(p.x + Math.sin(yaw) * 0.3, p.y + 0.25, p.z + Math.cos(yaw) * 0.3), 0.12)
  }
  private hangs = 0
  private dashBuffer = 0
  /** An air strike that connects holds the Warden in the air for a moment (once per jump). */
  hang(p: Point): void {
    if (!this.fighter.airborne || this.hangs >= 1 || Date.now() < this.slideUntil) return
    this.hangs++
    this.glide(point(p.x, p.y + 0.18, p.z), 0.22)
  }
  /** Pushes the player 0.9 m away from `from` (walking into the Stagemaster's body), unless rooted or mid-glide. */
  shove(p: Point, from: Point): void {
    if (this.fighter.rooted || Date.now() < this.slideUntil) return
    const away = sub(p, from)
    this.glide(add(p, mul(heading(Math.atan2(away.x, away.z)), 0.9)), 0.18)
    this.sounds.play('land', p, 0.8)
  }
  /** The direction the held movement keys point, relative to `yaw`; straight ahead when none is held. */
  private moveDirection(yaw: number): Point {
    const held = (a: InputAction) => Number(inputSystem.isPressed(a))
    const side = held(InputAction.IA_RIGHT) - held(InputAction.IA_LEFT)
    const fwd = held(InputAction.IA_FORWARD) - held(InputAction.IA_BACKWARD)
    return heading(side === 0 && fwd === 0 ? yaw : yaw + Math.atan2(side, fwd))
  }
  /** The crosshair, with no auto-aim: a ray from the camera through the middle of the screen (with no camera, the line
   * the body faces at chest height). Returns the first target the ray meets and the point to shoot at (45 m out when it
   * meets nothing). */
  aim(p: Point): { target?: Target; point: Point } {
    const cam = Transform.getOrNull(engine.CameraEntity)
    let from: Point
    let dir: Point
    if (!cam) {
      from = point(p.x, p.y + 1.4, p.z)
      dir = heading(yawOf(engine.PlayerEntity))
    } else {
      from = cam.position
      dir = Vector3.normalize(Vector3.rotate(point(0, 0, 1), cam.rotation))
    }
    let best: Target | undefined
    let bestC: Point | undefined
    let bestT = 60
    // without a camera the line is read on the floor, so height does not count
    const flat = !cam
    const along = (c: Point) => (c.x - from.x) * dir.x + (flat ? 0 : (c.y - from.y) * dir.y) + (c.z - from.z) * dir.z
    const off = (c: Point, t: number) => Math.hypot(c.x - (from.x + dir.x * t), flat ? 0 : c.y - (from.y + dir.y * t), c.z - (from.z + dir.z * t))
    for (const t of this.fighter.targets.values()) {
      const a = t.a()
      if (!a) continue
      const b = t.kind === 'segment' ? t.b?.() : undefined
      // a segment is checked at five points along it, each as a sphere of its radius
      const pts = b ? [0, 0.25, 0.5, 0.75, 1].map((k) => point(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)) : [a]
      for (const c of pts) {
        const tc = along(c)
        if (tc < 0.5 || tc >= bestT) continue
        if (off(c, tc) <= t.radius) {
          best = t
          bestC = c
          bestT = tc
        }
      }
    }
    if (flat && bestC) return { target: best, point: { ...bestC } }
    return { target: best, point: point(from.x + dir.x * (best ? bestT : 45), from.y + dir.y * (best ? bestT : 45), from.z + dir.z * (best ? bestT : 45)) }
  }
  /** The Conductor: is this note on the music's beat? Three in a row and the third is a crit. */
  private noteToken(): Token {
    const b = this.beat()
    if (!b) return { power: 1, crit: false }
    const off = Math.min(b.phase, 1 - b.phase) * b.period
    if (off > Math.min(BEAT_WINDOW, BEAT_SHARE * b.period)) {
      this.onBeatRun = 0
      return { power: 1, crit: false }
    }
    this.onBeatRun++
    if (this.onBeatRun >= 3) {
      this.onBeatRun = 0
      return { power: 2.2, crit: true }
    }
    return { power: 1.4, crit: false }
  }
  /** A ranged strike's 'fire' event: its shot, fan of shots or rain of notes, aimed at the crosshair. */
  private fire(e: { strike: Strike; yaw: number; step?: number }, p: Point): void {
    const strike = e.strike
    const from = muzzle(p, e.yaw)
    if (strike === 'finale') {
      this.rain = { left: 12, t: 0 }
      this.sounds.play('finale-ult', p, 1)
      return
    }
    const at = this.aim(p).point
    if (strike === 'volley') {
      // five arrows in a fan around the crosshair's line (they burst shells and cut strings along their way)
      const d = sub(at, from)
      const flat = Math.hypot(d.x, d.z)
      const yaw = Math.atan2(d.x, d.z)
      for (let i = -2; i <= 2; i++) {
        const y = yaw + i * 0.16
        this.shots.fireAt('volley', from, point(from.x + Math.sin(y) * flat, at.y, from.z + Math.cos(y) * flat))
      }
      this.sounds.play('volley', p, 1)
      return
    }
    if (strike === 'note') {
      const token = this.noteToken()
      if (e.step === 3) {
        // the chain's third flick is a flourish: three notes in a narrow fan
        const d = sub(at, from)
        const flat = Math.hypot(d.x, d.z)
        const yaw = Math.atan2(d.x, d.z)
        for (const k of [-1, 0, 1]) this.shots.fireAt('note', from, point(from.x + Math.sin(yaw + k * 0.1) * flat, at.y, from.z + Math.cos(yaw + k * 0.1) * flat), token)
      } else this.shots.fireAt('note', from, at, token)
      if (token.power > 1) this.sounds.play('note-beat', p, 1)
    } else if (strike === 'arrow' && e.step === 3) {
      // the third shot is drawn: half as hard again and a little more (its sound is the chain's, at the release)
      this.shots.fireAt('arrow', from, at, { power: STEP_POWER[2], crit: false })
    } else {
      this.shots.fireAt(strike, from, at)
      if (strike !== 'arrow') this.sounds.play(strike === 'chord' ? 'chord-cast' : strike === 'beam' ? 'beam-shot' : 'arrow-shot', p, 1)
    }
  }

  /** One frame. Returns the fighter's events after the controller has acted on the movement ones. */
  update(dt: number, p: Point): FighterEvent[] {
    if (!this.active) return []
    if (!this.platformKnown) {
      const pl = getPlatform() // null for the first frames
      if (pl) {
        this.platformKnown = true
        this.mobile = pl === 'mobile'
        hud.mobile = this.mobile
      }
    }
    // the phone pad is up while armed and no card covers the fight; no buttons at all under the picker or the
    // "back to the programme?" card (the duel holds still while it asks)
    this.touchButtons(this.hasHammer && !this.revealed && !hud.results && !hud.gameOver && !hud.picker && !hud.leaveAsk ? 'pad' : hud.picker || hud.leaveAsk ? 'none' : 'cards')
    const f = this.fighter
    const camYaw = yawOf(engine.CameraEntity)
    const bodyYaw = yawOf(engine.PlayerEntity)
    // strikes go where the camera looks
    const aimYaw = camYaw
    const vy = (p.y - this.lastY) / Math.max(0.001, dt)
    this.lastY = p.y
    const wasAirborne = f.airborne
    f.airborne = p.y - this.support(p) > 0.28 || Math.abs(vy) > 1.2
    // the take-off of a jump (a dash glide is not one)
    if (!wasAirborne && f.airborne && vy > 2 && !f.dash) {
      this.sounds.play('jump-takeoff', p, 1)
    }
    if (!f.airborne) this.hangs = 0
    if (this.hasHammer) {
      // the attack key or the phone pad's STRIKE (pad.ts): down, held and up alike
      if ((this.attackKey(ATTACK) && inputSystem.isTriggered(ATTACK, PointerEventType.PET_DOWN)) || pad.down.has('strike')) f.press(aimYaw)
      const up = inputSystem.isTriggered(ATTACK, PointerEventType.PET_UP) || pad.up.has('strike')
      const held = (this.attackKey(ATTACK) && inputSystem.isPressed(ATTACK)) || pad.held.has('strike')
      if (up || (f.charge !== undefined && !held)) f.release(aimYaw)
      for (const slot of ['e', 'one', 'two'] as const) {
        if (!inputSystem.isTriggered(KEYS[slot], PointerEventType.PET_DOWN) && !pad.down.has(slot)) continue
        if (slot === 'e' && this.eSpent) continue
        if (!f.skill(slot, aimYaw) && slot === 'two') this.pealRefused = 1.2
      }
    }
    this.eSpent = false
    this.pealRefused = Math.max(0, this.pealRefused - dt)
    // a dash pressed while it cannot happen (mid-swing, cooling down) is kept for 0.2 s and fires as soon as it can
    if (inputSystem.isTriggered(DASH, PointerEventType.PET_DOWN) || pad.down.has('dash')) this.dashBuffer = 0.2
    this.dashBuffer = Math.max(0, this.dashBuffer - dt)
    padRead() // this frame's pad presses are used up (index.ts reads its E before this)
    if (this.dashBuffer > 0) {
      const v = f.tryDash(this.moveDirection(camYaw))
      if (v) this.dashBuffer = 0
      if (v) this.dashAlong(p, v)
    }
    const charging = f.charge !== undefined && !f.chargeInAir
    const chargeBefore = f.charge ?? 0
    f.update(dt, p, bodyYaw)
    if (charging && f.charge !== undefined && chargeBefore < HOLD_FOR_HEAVY && f.charge >= HOLD_FOR_HEAVY) {
      this.sounds.play('charge', p, 1) // wound for a heavy blow
      this.charged = 0.3
    }
    this.charged = Math.max(0, this.charged - dt)
    this.lockInput(f.rooted)
    this.pace(f.rooted ? 'free' : f.heavyBlow ? 'heavy' : f.attacking ? 'attack' : 'free')
    const events = f.drain()
    for (const e of events) {
      if (e.type === 'swing') {
        // the first time a skill is used this session, a banner over the cue card names it and says what it does
        const callKey = e.strike === 'cast' ? f.castSkill ?? '' : e.strike
        const call = CALLS[callKey]
        if (call && !this.called.has(callKey)) {
          this.called.add(callKey)
          hud.skillCall = { name: call[0], text: call[1], n: hud.skillCall.n + 1 }
        }
        if (e.strike === 'peal') this.sounds.play('peal', p, 1)
        else if (e.strike === 'last') this.sounds.play('lastbell-ult', p, 1)
        else if (e.strike === 'guard') this.sounds.play('guard-raise', p, 1)
        else if (e.strike === 'light' || e.strike === 'heavy' || e.strike === 'plunge') {
          // each step of the chain has its own swing sound
          const step = this.fighter.swing?.step ?? 1
          if (e.strike === 'light') this.sounds.play(step === 3 ? 'combo-warden-3' : step === 2 ? 'combo-warden-2' : 'combo-warden-1', p, 1)
          else this.sounds.play(e.strike === 'plunge' ? 'plunge' : 'swing-heavy', p, 1)
        } else if (e.strike === 'note' || e.strike === 'arrow') {
          // the baton's flick and the bow's release, one sound per chain step (an on-beat note adds its own sound
          // at the shot, in fire())
          const step = this.fighter.swing?.step ?? 1
          const who = e.strike === 'note' ? 'combo-conductor-' : 'combo-spot-'
          this.sounds.play((who + Math.min(3, Math.max(1, step))) as Sound, p, 1)
        }
        if (e.strike === 'light' && this.fighter.swing?.step === 3) {
          // the finisher steps in 0.6 m as it is raised
          const to = add(p, mul(heading(aimYaw), 0.6))
          to.y = p.y
          this.glide(to, 0.2)
        }
        if (e.strike === 'plunge') {
          // the ground slam: a short hang, then down hard 2.4 m ahead (the landing bounces you back up, see index.ts)
          const land = add(p, mul(heading(aimYaw), 2.4))
          land.y = this.support(land) + 0.02
          this.glide(land, (STRIKES.plunge.open - STRIKES.plunge.start) * 0.9)
        } else if (e.strike === 'light' && f.airborne) {
          // the air slash lunges you forward at the target
          const to = add(p, mul(heading(aimYaw), 2.0))
          to.y = p.y + 0.25
          this.glide(to, 0.18)
        }
      } else if (e.type === 'fire') {
        this.fire(e, p)
      }
      else if (e.type === 'hurt') {
        this.sounds.play('hurt', p, 1)
        const away = sub(p, e.from)
        if (!f.airborne) this.glide(add(p, mul(heading(Math.atan2(away.x, away.z)), e.heavy ? 2.2 : 1.1)), 0.3)
      } else if (e.type === 'perfect') {
        this.sounds.play('perfect', p, 1)
      } else if (e.type === 'parry') {
        this.sounds.play('parry', p, 1)
      } else if (e.type === 'blocked') this.sounds.play('hit-plate', p, 1.0) // full level: any quieter and it is lost under the hits
    }
    // the Grand Finale: twelve notes fall on the Stagemaster from above, one every 0.2 s
    if (this.rain.left > 0 && (this.rain.t -= dt) <= 0) {
      this.rain.t = 0.2
      this.rain.left--
      const from = point(p.x + (Math.random() - 0.5) * 6, p.y + 6 + Math.random() * 2, p.z + (Math.random() - 0.5) * 6)
      this.shots.fire('finale', from, aimYaw, this.shots.aim(from, aimYaw, Math.PI), { power: 1, crit: false })
    }
    // shots in flight; their contacts count like hammer contacts (they charge the finisher's bells)
    this.shots.update(dt)
    for (const s of this.shots.drain()) {
      if (s.type !== 'contact') continue
      f.shotContact(s.target, s.strike)
      this.sounds.play(s.strike === 'note' || s.strike === 'chord' || s.strike === 'finale' ? 'note-hit' : 'arrow-hit', s.at, 0.9)
      events.push({ type: 'contact', strike: s.strike, at: s.at, target: s.target, damage: 0 })
    }
    // Drawing the body and the prop.
    const stance = f.stance(bodyYaw, false)
    stance.bow = this.bow
    stance.air = f.airborne && !f.swing ? 1 : 0
    const weapon = f.weapon(p, bodyYaw)
    // The mobile app's camera stops at physics colliders, the arena's invisible walls included, so with the Warden
    // knocked back against one the camera can end up inside the costume. While the camera is that close (or in first
    // person) the costume and its prop are hidden; the native avatar stays hidden too.
    const cam = Transform.getOrNull(engine.CameraEntity)?.position
    if (cam && !this.revealed) {
      const d = Math.hypot(cam.x - p.x, cam.y - (p.y + 1.3), cam.z - p.z)
      const near = this.camNear ? d < 1.5 : d < 1.1
      if (near !== this.camNear) {
        this.camNear = near
        this.warden.veil(near)
        show(this.hammer, !near && this.hasHammer)
      }
    }
    if (!this.revealed) {
      this.warden.update(dt, stance, p, this.hasHammer ? weapon : undefined)
      if (this.hasHammer) {
        orient(this.hammer, weapon.grip, weapon.axis)
        carryWithPlayer([this.hammer]) // rides on the avatar between ticks, like the body
      }
    }
    return events
  }
}
