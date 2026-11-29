// The Stagemaster: a brass mechanical spider and the show's puppeteer. Every part is a rigid model posed in code
// about its own pivot, so a wrist can sag, plates can fly off and the whole rig can be blacked out as a shadow puppet.
//   hang    the shadow play: on a carriage in the fly gallery, legs on the rails, two arms on the control bars
//   lower   the reveal: let down on its threads to the boards
//   ground  the fight: six walking legs, two claws free for swipes, stabs, slams and a batten; the brain (fight/duel)
//           sets where it stands, which way it faces, how it crouches, rears or lies broken, and where each claw goes
//   leap    a jump to another spot on the stage (the phase change onto the turntable)
import { hud } from '../hud/state'
import { engine, Entity, GltfNodeModifiers, MaterialTransparencyMode, Transform, VisibilityComponent } from '@dcl/sdk/ecs'
import { noise, SecondOrder, Spring1 } from '../core/spring'
import { Color3, Quaternion, Vector3 } from '@dcl/sdk/math'
import { add, clamp, distance, dot, ease, mix, mul, normalize, point, Point, rotated, segmentDistance, segmentsDistance, sub, yawTo } from '../core/math'
import { block, cylinder, link, model, place, show, tint } from '../core/mesh'
import * as C from '../theatre/palette'
import { RAIL_Y, RAIL_Z, rig, STAGE } from '../theatre/venue'

export type Side = 'left' | 'right'
export const SIDES: Side[] = ['left', 'right']
export type Mode = 'hang' | 'lower' | 'ground' | 'leap'
const sx = (s: Side) => (s === 'left' ? -1 : 1)
export const BODY_Y = 8.4
export const BODY_Z = 30.8
export const PLATES_PER_WRIST = 4
export const SERVE_RELEASE = 0.72
export const GROUND_H = 3.2 // body height above the boards when standing
export const LOWER_TIME = 2.4
export const LEAP_TIME = 1.1

type Paint = { e: Entity; color: Color3; emission: number }
type Leg = { hip: Point; femur: Entity; tibia: Entity; upper: number; lower: number; side: number; foot: Point; knee: Point; top?: Point }
type Gait = { planted: Point; from: Point; to: Point; t: number; group: number }

function solve(a: Point, b: Point, bend: Point, upper: number, lower: number): Point {
  const v = sub(b, a),
    d = Math.max(0.001, Math.hypot(v.x, v.y, v.z))
  const axis = mul(v, 1 / d)
  const along = clamp((upper * upper - lower * lower + d * d) / (2 * d), 0, d)
  const n = normalize(sub(bend, mul(axis, dot(axis, bend))))
  return add(add(a, mul(axis, along)), mul(n, Math.sqrt(Math.max(0.01, upper * upper - along * along))))
}
const rot = (q: Quaternion, v: Point): Point => Vector3.rotate(v, q)
const deg = (r: number) => (r * 180) / Math.PI
/** The see-through look of a part in the camera's way (Stagemaster.ghost): translucent cyan, faintly lit. */
const GHOST = {
  $case: 'pbr' as const,
  pbr: {
    albedoColor: { r: 0.7, g: 0.96, b: 1, a: 0.11 },
    emissiveColor: { r: 0.35, g: 0.82, b: 0.98 },
    emissiveIntensity: 0.4,
    roughness: 1,
    metallic: 0,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND,
    castShadows: false
  }
}
/** Poses a leg bone model (built along +z, with +y on the outside of the bend) from joint a to joint b. */
function bone(e: Entity, a: Point, b: Point, up: Point, length: number): void {
  const d = sub(b, a),
    len = Math.max(0.001, Math.hypot(d.x, d.y, d.z))
  const t = Transform.getMutable(e)
  t.position = a
  t.rotation = Quaternion.lookRotation(mul(d, 1 / len), up)
  t.scale = point(1, 1, len / length)
}
const ONE = point(1, 1, 1)

export class Stagemaster {
  mode: Mode = 'hang'
  floorAt: (p: Point) => number = () => STAGE
  /** A walking foot has come down (front: one of the two big front legs). */
  onStep?: (at: Point, front: boolean) => void
  /** carriage position along the gallery */
  x = 24
  /** where the body stands on the stage (ground) */
  pos = point(24, STAGE, 30)
  /** facing; 0 looks at the audience (-z) */
  yaw = 0
  freeze = 0
  awake = 0 // 0 = shadow puppet, 1 = lit and fighting
  // stance, all 0..1
  crouch = 0
  rear = 0
  stun = 0
  collapse = 0
  rushing = false
  /** where each claw tip goes this frame; undefined = folded at rest */
  readonly claw: Record<Side, Point | undefined> = { left: undefined, right: undefined }
  serve = -1
  cracks = 0
  maskBroken = false
  private vx = 0
  private clock = 0
  private modeT = 0
  private from = point(24, BODY_Y, BODY_Z)
  private leapFrom = point(24, STAGE, 30)
  private readonly paints: Paint[] = []
  private readonly models: Entity[] = []
  private readonly culled = new Set<Entity>()
  private playerAt = point(24, 1.3, 24)
  private silhouette = false
  private readonly carriage: Entity
  private readonly wheels: Entity[]
  private readonly hangers: Entity[]
  private readonly thorax: Entity
  private readonly abdomen: Entity
  private readonly key: Entity
  private readonly head: Entity
  private readonly mask: Entity
  private readonly slit: Entity
  private readonly chain: Entity
  readonly heart: Entity
  private readonly heartCore: Entity
  private readonly crackLines: Entity[]
  private readonly climbers: Leg[] = []
  /** Read-only handles on part entities, for add-ons that ride on them (boss/forms.ts). */
  get thoraxPart(): Entity {
    return this.thorax
  }
  get abdomenPart(): Entity {
    return this.abdomen
  }
  get headPart(): Entity {
    return this.head
  }
  get maskPart(): Entity {
    return this.mask
  }
  get keyPart(): Entity {
    return this.key
  }
  get climberBones(): readonly { readonly femur: Entity; readonly tibia: Entity }[] {
    return this.climbers
  }
  readonly arms: Record<Side, Leg>
  readonly hands: Record<Side, Leg>
  readonly bars: Record<Side, { main: Entity; at: Point; ends: [Point, Point] }>
  readonly wrists: Record<Side, { hub: Entity; plates: Entity[]; at: Point; lost: number }>
  private readonly railGaits: { planted: number; from: number; to: number; t: number; rail: number; offset: number }[] = []
  private readonly walk: Gait[] = [] // climbers 0..3, then the bar arms as front legs
  private readonly jolt: Record<Side, Point> = { left: point(0, 0, 0), right: point(0, 0, 0) }
  private bodyJolt = point(0, 0, 0)
  private joltV = point(0, 0, 0)
  /** The brain says this claw is striking: the drawn claw follows it exactly (no spring) so the hit matches the eye. */
  readonly clawLive: Record<Side, boolean> = { left: false, right: false }
  private readonly clawSpring: Record<Side, SecondOrder> = { left: new SecondOrder(1.8, 0.55, 0, point(20, 2, 28)), right: new SecondOrder(1.8, 0.55, 0, point(28, 2, 28)) }
  private readonly heightSpring = new Spring1(1.2, 0.45, 0, GROUND_H)
  private readonly placeSpring = new SecondOrder(1.2, 0.6, 2, point(24, 0, 30))
  private grounded = false
  private slamT = 0
  /** A slam or a stomp lands: the body drops fast, sags below its standing height and bounces back. */
  slam(depth = 0.35): void {
    this.slamT = 0.28
    this.heightSpring.kick(-depth * 9)
  }
  private stepLift = 0
  private bodyRoll = 0
  private vyaw = 0
  private yawV = 0
  private headV = 0
  private glance = 0
  private glanceT = 3
  private glanceHold = 0.35
  private bellA = 0
  private bellV = 0
  private lastBody = point(24, 5, 30)
  private lastMove = point(0, 0, 0)
  private body = point(24, BODY_Y, BODY_Z)
  private headYaw = 0
  private heartFlash = 0
  private heartLit = false
  private heartPos = point(24, 5, 34)
  private bodyPitch = 0

  constructor() {
    const P = (e: Entity, color: Color3, emission = 0) => {
      this.paints.push({ e, color, emission })
      return e
    }
    const box = (color: Color3, emission = 0) => P(block(point(0, -50, 0), point(1, 1, 1), color, emission), color, emission)
    const cyl = (color: Color3, emission = 0) => P(cylinder(point(0, -50, 0), point(1, 1, 1), color, emission), color, emission)
    const M = (name: string) => {
      const e = model('sm-' + name, point(0, -50, 0))
      this.models.push(e)
      return e
    }
    this.carriage = M('carriage')
    this.wheels = [0, 1, 2, 3].map(() => M('wheel'))
    this.hangers = [0, 1].map(() => box(C.STRING, 0.6))
    this.thorax = M('thorax')
    this.abdomen = M('abdomen')
    this.key = M('key')
    this.head = M('head')
    this.mask = M('mask')
    this.slit = box(C.AMBER, 0)
    this.chain = M('chain')
    this.heart = M('heart')
    this.heartCore = cyl(C.AMBER, 0.5)
    this.crackLines = [0, 1, 2].map(() => box(C.AMBER, 2.5))
    for (const c of this.crackLines) show(c, false)
    const leg = (side: number, upper: number, lower: number, hip: Point, kind: 'a' | 'b' | 'c'): Leg => ({
      hip,
      femur: M('femur-' + kind),
      tibia: M(kind === 'c' ? 'blade' : 'tibia-' + kind),
      upper,
      lower,
      side,
      foot: point(0, 0, 0),
      knee: point(0, 0, 0)
    })
    for (const [s, front] of [
      [-1, true],
      [1, true],
      [-1, false],
      [1, false]
    ] as const) {
      this.climbers.push(leg(s, 3.8, 4.2, point(s * 1.9, 0.6, front ? -0.9 : 3.9), 'a'))
      const offset = s * (front ? 4.3 : 4.8)
      this.railGaits.push({ planted: 24 + offset, from: 24 + offset, to: 24 + offset, t: 1, rail: front ? RAIL_Z[0] : RAIL_Z[1], offset })
    }
    this.arms = { left: leg(-1, 4.6, 5.2, point(-1.9, -0.6, -1.2), 'b'), right: leg(1, 4.6, 5.2, point(1.9, -0.6, -1.2), 'b') }
    this.hands = { left: leg(-1, 4.0, 4.6, point(-1.2, -0.7, -2.4), 'c'), right: leg(1, 4.0, 4.6, point(1.2, -0.7, -2.4), 'c') }
    for (let i = 0; i < 6; i++) this.walk.push({ planted: point(24, STAGE, 30), from: point(24, STAGE, 30), to: point(24, STAGE, 30), t: 1, group: [0, 1, 1, 0, 1, 0][i] })
    const bar = () => ({ main: M('bar'), at: point(0, 0, 0), ends: [point(0, 0, 0), point(0, 0, 0)] as [Point, Point] })
    this.bars = { left: bar(), right: bar() }
    const wrist = () => ({ hub: M('hub'), plates: Array.from({ length: PLATES_PER_WRIST }, () => M('plate')), at: point(0, 0, 0), lost: 0 })
    this.wrists = { left: wrist(), right: wrist() }
  }

  // ------------------------------------------------------------------ state changes
  setSilhouette(on: boolean): void {
    if (this.silhouette === on) return
    this.silhouette = on
    for (const p of this.paints) tint(p.e, on ? C.SILHOUETTE : p.color, on ? 0 : p.emission)
    const s = C.SILHOUETTE
    for (const e of this.models) {
      if (on)
        GltfNodeModifiers.createOrReplace(e, {
          modifiers: [{ path: '', material: { material: { $case: 'pbr', pbr: { albedoColor: { r: s.r, g: s.g, b: s.b, a: 1 }, emissiveColor: s, emissiveIntensity: 0, roughness: 1, metallic: 0 } } } }]
        })
      else this.plain(e)
    }
  }
  /** Parts between the camera and the Warden (or around the camera) turn into a see-through cyan ghost instead of
   * vanishing, so the player keeps sight of both. The model's own ink hull turns cyan too and draws as a glowing edge.
   * Ghosting gives way to the silhouette and the hit flash, and wins over a claw's windup heat. */
  private readonly ghosts = new Set<Entity>()
  private readonly ghostly = new Set<Entity>()
  /** Set while a scripted camera is showing (Game): ghosting is for the player's own camera only. */
  cullOff = false
  private ghost(e: Entity, on: boolean): void {
    if (this.ghosts.has(e) === on) return
    if (on) this.ghosts.add(e)
    else this.ghosts.delete(e)
    if (this.silhouette) return // re-applied when it ends
    this.plain(e)
  }
  /** The part's look with no flash or silhouette: ghost, or its own paint (a heated claw is re-heated next tick). */
  private plain(e: Entity): void {
    if (this.ghosts.has(e)) GltfNodeModifiers.createOrReplace(e, { modifiers: [{ path: '', material: { material: GHOST } }] })
    else GltfNodeModifiers.deleteFrom(e)
    for (const s of SIDES) if (this.hands[s].tibia === e) this.heat[s] = 0
  }
  private stowed: Map<Entity, boolean> | undefined
  /** After the final collapse, behind the curtain: the broken machine is cleared off the stage (everything hidden,
   * the rig stops) until the next show's reset brings it back exactly as it was. */
  stow(): void {
    if (this.stowed) return
    this.stowed = new Map()
    for (const e of [...this.models, ...this.paints.map((p) => p.e)]) {
      this.stowed.set(e, VisibilityComponent.getOrNull(e)?.visible !== false)
      show(e, false)
    }
  }
  reset(): void {
    if (this.stowed) {
      for (const [e, v] of this.stowed) show(e, v)
      this.stowed = undefined
    }
    this.mode = 'hang'
    this.x = 24
    this.vx = 0
    this.yaw = 0
    this.modeT = 0
    this.claw.left = this.claw.right = undefined
    this.awake = 0
    this.serve = -1
    this.cracks = 0
    this.maskBroken = false
    this.collapse = this.rear = this.stun = this.crouch = 0
    this.rushing = false
    show(this.mask, true)
    for (const c of this.crackLines) show(c, false)
    for (const h of this.hangers) show(h, true)
    for (const s of SIDES) {
      const w = this.wrists[s]
      w.lost = 0
      for (const p of w.plates) show(p, true)
      show(this.bars[s].main, true)
    }
    for (const g of this.railGaits) {
      g.planted = g.from = g.to = 24 + g.offset
      g.t = 1
    }
  }
  /** The reveal: let down on the threads to `at` on the boards. */
  lowerTo(at: Point): void {
    this.from = { ...this.body }
    this.pos = point(at.x, STAGE, at.z)
    this.yaw = 0
    this.mode = 'lower'
    this.modeT = 0
    for (const s of SIDES) show(this.bars[s].main, false)
    this.plantAll()
  }
  /** Straight onto the boards, skipping the reveal (Encore). */
  standAt(at: Point, yaw = 0): void {
    this.lowerTo(at)
    this.yaw = this.vyaw = yaw
    this.yawV = 0
    this.mode = 'ground'
    this.modeT = 99
    for (const h of this.hangers) show(h, false)
    this.plantAll()
  }
  /** A jump across the stage: arcs over 1.1 s and lands on its feet. */
  leapTo(at: Point): void {
    this.leapFrom = { ...this.pos }
    this.pos = point(at.x, STAGE, at.z)
    this.mode = 'leap'
    this.modeT = 0
  }
  get busy(): boolean {
    return this.mode === 'lower' || this.mode === 'leap'
  }
  recoil(side: Side | 'body', strength: number, dir: Point): void {
    const j = mul(normalize(dir), strength)
    // a blow is an impulse into a sprung body: it lurches, overshoots and settles (not a decaying offset)
    if (side === 'body') this.joltV = add(this.joltV, mul(j, 9))
    else this.jolt[side] = add(this.jolt[side], j)
  }
  popPlate(side: Side): { at: Point; rotation: Quaternion } | undefined {
    const w = this.wrists[side]
    if (w.lost >= PLATES_PER_WRIST) return undefined
    const plate = w.plates[w.lost++]
    const t = Transform.get(plate)
    show(plate, false)
    return { at: { ...t.position }, rotation: t.rotation }
  }
  crack(): number {
    this.cracks = Math.min(3, this.cracks + 1)
    for (let i = 0; i < this.crackLines.length; i++) show(this.crackLines[i], i < this.cracks && !this.maskBroken)
    return this.cracks
  }
  breakMask(): Point {
    this.maskBroken = true
    show(this.mask, false)
    for (const c of this.crackLines) show(c, false)
    return { ...Transform.get(this.mask).position }
  }
  flashHeart(): void {
    this.heartFlash = 1
  }
  get heartAt(): Point {
    return this.heartPos
  }
  get maskAt(): Point {
    return { ...Transform.get(this.mask).position }
  }
  get bodyCenter(): Point {
    return this.body
  }
  /** Forward direction on the ground (where it faces). */
  get forward(): Point {
    return rotated(point(0, 0, -1), this.yaw)
  }
  /** A world point in the body's frame (x right, y up, z toward its tail). */
  local(v: Point): Point {
    return add(point(this.pos.x, this.body.y, this.pos.z), rotated(v, this.yaw))
  }
  clawTip(side: Side): Point {
    return this.hands[side].foot
  }
  /** 1.3 m up a claw's shin: where the hammer can reach a claw stuck in the boards. */
  clawShin(side: Side): Point {
    const h = this.hands[side]
    return add(h.foot, mul(normalize(sub(h.knee, h.foot)), 1.3))
  }
  /** The lower half of each walking leg (knee to foot), for the hammer. */
  legs(): { knee: Point; foot: Point; top: Point }[] {
    const out = this.climbers.map((l) => ({ knee: l.knee, foot: l.foot, top: l.top ?? l.knee }))
    for (const s of SIDES) out.push({ knee: this.arms[s].knee, foot: this.arms[s].foot, top: this.arms[s].top ?? this.arms[s].knee })
    return out
  }
  wristAt(side: Side): Point {
    return this.wrists[side].at
  }
  private plantAll(): void {
    const homes = this.walkHomes(this.pos, this.yaw)
    this.walk.forEach((g, i) => {
      g.planted = g.from = g.to = homes[i]
      g.t = 1
    })
  }
  private walkHomes(c: Point, yaw: number): Point[] {
    const spread = 1 + this.stun * 0.3
    const local = [point(-4.0, 0, -1.2), point(4.0, 0, -1.2), point(-4.3, 0, 4.6), point(4.3, 0, 4.6), point(-3.0, 0, -3.8), point(3.0, 0, -3.8)]
    return local.map((v) => {
      const w = add(c, rotated(point(v.x * spread, 0, v.z * spread), yaw))
      return point(w.x, this.floorAt(w), w.z)
    })
  }

  // ------------------------------------------------------------------ every frame
  update(dt: number, player: Point): void {
    if (this.stowed) return
    const rawDt = dt
    this.playerAt = player
    if (this.freeze > 0) {
      this.freeze = Math.max(0, this.freeze - dt)
      dt *= 0.08 // hit stop: the rig all but halts at the contact frame
      // and shivers a few centimetres while it is held (the struck machine trembles)
      this.bodyJolt = add(this.bodyJolt, point((Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.07, (Math.random() - 0.5) * 0.12))
    }
    this.clock += dt
    this.modeT += dt
    const t = this.clock
    // The carriage drifts back to centre once the spider has left it.
    const want = this.mode === 'hang' ? clamp((clamp(player.x, 16, 32) - this.x) * 0.6, -1.2, 1.2) : clamp((24 - this.x) * 1.5, -3, 3)
    this.vx = mix(this.vx, want, 1 - Math.exp(-dt * 2.4))
    this.x += this.vx * dt
    // the body's sprung offset: stiffness 170, damping 11 (about 2 Hz, two visible wobbles)
    this.joltV = add(this.joltV, mul(add(mul(this.bodyJolt, -170), mul(this.joltV, -11)), dt))
    this.bodyJolt = add(this.bodyJolt, mul(this.joltV, dt))
    // walking: the body rides the legs, lifting as feet push off and leaning toward the side that steps
    let lift = 0,
      lean = 0
    this.walk.forEach((g, i) => {
      if (g.t < 1 && this.mode === 'ground') {
        const s = Math.sin(Math.PI * g.t)
        lift += s
        lean += (i % 2 === 0 ? -1 : 1) * s
      }
    })
    this.stepLift = mix(this.stepLift, lift, 1 - Math.exp(-dt * 12))
    this.bodyRoll = mix(this.bodyRoll, clamp(lean, -2, 2) * 2.6 + this.joltV.x * 1.5, 1 - Math.exp(-dt * 8))
    const fold = ease(this.collapse)
    const floor = this.floorAt(this.pos)
    let B: Point
    if (this.mode === 'hang') B = point(this.x, BODY_Y + Math.sin(t * 1.1) * 0.12, BODY_Z)
    else if (this.mode === 'lower') {
      const k = ease(this.modeT / LOWER_TIME)
      B = point(mix(this.from.x, this.pos.x, k), mix(this.from.y, floor + GROUND_H, k), mix(this.from.z, this.pos.z, k))
      if (this.modeT >= LOWER_TIME) {
        this.mode = 'ground'
        for (const h of this.hangers) show(h, false) // it cuts its own strings
      }
    } else if (this.mode === 'leap') {
      const k = Math.min(1, this.modeT / LEAP_TIME)
      const fx = mix(this.leapFrom.x, this.pos.x, ease(k)),
        fz = mix(this.leapFrom.z, this.pos.z, ease(k))
      B = point(fx, mix(this.floorAt(this.leapFrom), floor, k) + GROUND_H + Math.sin(k * Math.PI) * 4.5, fz)
      if (k >= 1) {
        this.mode = 'ground'
        this.plantAll()
      }
    } else {
      // never lower than its own belly on the boards, so a collapse cannot sink it through the stage
      // uneven bellows breathing (4-6 s a breath) rather than a metronome sine
      const breath = this.rushing ? -0.3 : 0.06 * Math.sin(t * 1.25 + noise(t * 0.25, 5) * 0.8)
      const target = Math.max(1.3 - fold * 0.15, GROUND_H + this.rear * 1.5 - this.crouch * 1.0 - this.stun * 1.9 - fold * 2.4 + breath + this.stepLift * 0.07)
      // height and place ride springs: a ton of brass settles, sags and comes back instead of jumping; a slam drops it
      // fast (slamT) and bounces
      this.slamT = Math.max(0, this.slamT - dt)
      if (this.slamT > 0) this.heightSpring.tune(3.2, 0.35, 0)
      else this.heightSpring.tune(1.2, 0.45, 0)
      const hNow = Math.max(1.0, this.grounded ? this.heightSpring.update(dt, target) : (this.heightSpring.reset(target), target))
      const flat = this.grounded ? this.placeSpring.update(dt, point(this.pos.x, 0, this.pos.z)) : (this.placeSpring.reset(point(this.pos.x, 0, this.pos.z)), point(this.pos.x, 0, this.pos.z))
      // never more than half a metre away from where the brain has it (hits on the Warden use the brain's place)
      const off = point(flat.x - this.pos.x, 0, flat.z - this.pos.z)
      const ol = Math.hypot(off.x, off.z)
      const o = ol > 0.5 ? mul(off, 0.5 / ol) : off
      this.grounded = true
      B = point(this.pos.x + o.x, floor + hNow, this.pos.z + o.z)
    }
    if (this.mode !== 'ground') this.grounded = false
    this.body = add(B, this.bodyJolt)
    // turning has weight: a stiff angular spring chases the brain's heading with a little overshoot
    if (this.mode === 'hang') {
      this.vyaw = 0
      this.yawV = 0
    } else {
      const dy = Math.atan2(Math.sin(this.yaw - this.vyaw), Math.cos(this.yaw - this.vyaw))
      this.yawV += (dy * 90 - this.yawV * 13) * dt
      this.vyaw += this.yawV * dt
      if (Math.abs(dy) > 1.4) this.vyaw = this.yaw - Math.sign(dy) * 1.4 // never lag a quarter turn behind
    }
    const yaw = this.vyaw
    this.bodyPitch = mix(this.bodyPitch, this.mode === 'hang' ? 0 : -this.rear * 20 + this.crouch * 10 + this.stun * 10 + fold * 10, 1 - Math.exp(-dt * 6))
    const q = Quaternion.fromEulerDegrees(this.bodyPitch, deg(yaw), this.mode === 'hang' ? 0 : this.bodyRoll)
    const at = (v: Point) => add(this.body, rot(q, v))
    // Carriage, and the threads while it still hangs on them. The carriage rides the rails wherever they are (they fly
    // out for Act III: rig in theatre/venue.ts).
    const ry = RAIL_Y + rig.lift
    place(this.carriage, point(this.x, ry + 0.75, BODY_Z), 0, 0, 0, ONE)
    this.wheels.forEach((w, i) => place(w, point(this.x + (i % 2 ? 1.9 : -1.9), ry + 0.4, i < 2 ? RAIL_Z[0] : RAIL_Z[1]), ((this.x / 0.4) * 57.3) % 360, 90, 0, ONE))
    this.hangers.forEach((h, i) => link(h, point(this.x + (i ? 0.9 : -0.9), ry + 0.5, BODY_Z), at(point(i ? 0.9 : -0.9, 0.9, 0.2)), 0.08, 0.08))
    const P = (e: Entity, v: Point, pitch: number, scale: Point) => {
      const tr = Transform.getMutable(e)
      tr.position = at(v)
      tr.rotation = Quaternion.multiply(q, Quaternion.fromEulerDegrees(pitch, 0, 0))
      tr.scale = scale
    }
    P(this.thorax, point(0, 0, 0), 0, ONE)
    const sway = -6 + Math.sin(t * 1.1) * 2
    P(this.abdomen, point(0, 0.35, 3.3), sway, ONE)
    // the wind-up key turns while the show runs, slower when it is stunned, stopped when it has collapsed
    P(this.key, point(1.75, 0.35, 3.3), sway + ((t * (this.rushing ? 260 : 80) * (1 - this.stun * 0.8) * (1 - fold)) % 360), ONE)
    // Head: tracks the player within its neck's reach.
    const headAt = at(point(0, -0.45, -2.25))
    const toward = yawTo(headAt, player) - Math.PI - yaw
    // the head snaps to the player with a sprung overshoot, and now and then darts a glance aside
    this.glanceT -= dt
    if (this.glanceT <= 0) {
      this.glanceT = 2.5 + Math.random() * 3
      this.glance = (Math.random() - 0.5) * 0.9
    }
    const glance = this.glanceT > this.glanceHold ? 0 : this.glance
    this.glanceHold = 0.35
    const look = clamp(Math.atan2(Math.sin(toward), Math.cos(toward)) + (this.glanceT < 0.35 ? glance : 0), -0.85, 0.85)
    this.headV += ((look - this.headYaw) * 120 - this.headV * 14) * dt
    this.headYaw += this.headV * dt
    const hq = Quaternion.multiply(q, Quaternion.fromEulerDegrees(14 + fold * 30 - this.rear * 12 + this.stun * 18, deg(this.headYaw), 0))
    const face = (v: Point) => add(headAt, rot(hq, v))
    const F = (e: Entity, v: Point, scale: Point, roll = 0) => {
      const tr = Transform.getMutable(e)
      tr.position = face(v)
      tr.rotation = Quaternion.multiply(hq, Quaternion.fromEulerDegrees(0, 0, roll))
      tr.scale = scale
    }
    F(this.head, point(0, 0, 0), ONE)
    F(this.mask, point(0, 0, -0.8), ONE)
    this.crackLines.forEach((c, i) => F(c, point(-0.45 + i * 0.42, -0.05 + (i % 2) * 0.2, -0.87), point(0.05, 0.7, 0.03), 35 - i * 40))
    const open = this.silhouette ? 0 : ease(this.awake) * (1 - fold) * (1 - this.stun * 0.7)
    const core = this.maskBroken ? 1 : 0
    F(this.slit, point(0, 0.1, this.maskBroken ? -0.76 : -0.88), point(1.2 + core * 0.3, 0.04 + 0.1 * open + core * 0.5 * open, 0.05))
    if (!this.silhouette) tint(this.slit, this.rear > 0.3 || this.crouch > 0.3 ? C.CORAL : C.AMBER, 0.2 + (3.6 + core * 2 + this.rear * 2) * open)
    // The heart: the counterweight bell on its chain; it swings to serve, and hangs low when the spider is broken.
    // the heart bell is a real pendulum on its chain: the body's acceleration throws it, gravity brings it back
    const acc = sub(sub(this.body, this.lastBody), this.lastMove)
    this.lastMove = sub(this.body, this.lastBody)
    this.lastBody = { ...this.body }
    const side = dot(acc, point(Math.cos(yaw), 0, -Math.sin(yaw))) / Math.max(0.0001, dt * dt)
    this.bellV += (-Math.sin(this.bellA) * 5.5 - this.bellV * 1.1 - clamp(side, -40, 40) * 0.05) * dt
    this.bellA = clamp(this.bellA + this.bellV * dt, -0.9, 0.9)
    let swing = this.bellA + Math.sin(t * 0.9) * 0.06
    let fling = 0
    if (this.serve >= 0) {
      fling = this.serve < SERVE_RELEASE ? -ease(this.serve / SERVE_RELEASE) * 1.6 : -1.6 + ease((this.serve - SERVE_RELEASE) / (1 - SERVE_RELEASE)) * 3.2
      swing *= 0.3
    }
    const drop = this.mode === 'hang' ? 3.7 : mix(1.4, 2.6, this.stun)
    const top = at(point(0, -1.0, 3.4))
    let bell = add(top, rotated(point(swing, -drop + Math.abs(fling) * 0.35, fling), yaw))
    const lowest = this.floorAt(bell) + 0.85
    if (bell.y < lowest) bell = point(bell.x, lowest, bell.z)
    this.heartPos = bell
    this.heartFlash = Math.max(0, this.heartFlash - dt * 2.5)
    const lit = this.heartFlash > 0 || this.stun > 0.5
    if (!this.silhouette && (lit || this.heartLit)) tint(this.heartCore, C.AMBER, lit ? 1.2 + this.heartFlash * 5 + (this.stun > 0.5 ? 2.4 : 0) : 0.5)
    this.heartLit = lit
    link(this.chain, top, add(bell, point(0, 0.8, 0)), 1, 1)
    place(this.heart, bell, 0, deg(yaw), swing * 12, ONE)
    place(this.heartCore, add(bell, point(0, -0.66, 0)), 0, deg(yaw), swing * 12, point(1.5, 0.1, 1.5))
    // Legs, arms, claws.
    if (this.mode === 'hang') this.hangLegs(dt, at, t)
    else this.groundLegs(dt, at, q)
    this.drawWrists()
    this.cullNearCamera()
    this.endFlash(rawDt)
    for (const s of SIDES) {
      const k = sx(s)
      const rest =
        this.mode === 'hang'
          ? at(point(k * 2.4, -2.6 + Math.sin(t * 1.4 + k * 2) * 0.2, -4.0))
          : at(point(k * 1.9 + noise(t * 0.7, k) * 0.12, -1.4 + noise(t * 0.9, k + 3) * 0.15, -3.8 + noise(t * 0.6, k + 7) * 0.12))
      const want2 = this.claw[s]
      const hip = at(this.hands[s].hip)
      // between key poses the drawn claw rides a spring (anticipation, overshoot, a heavy return home); while the brain
      // says it strikes (clawLive) it follows exactly, so what hits the Warden is what you see
      const raw = want2 ?? rest
      const sp = this.clawSpring[s]
      let tip: Point
      if (this.clawLive[s] || this.mode !== 'ground') {
        sp.reset(raw)
        tip = raw
      } else {
        sp.tune(want2 ? 1.8 : 1.2, want2 ? 0.55 : 0.5, 0)
        tip = sp.update(dt, raw)
      }
      const v = sub(tip, hip),
        len = Math.hypot(v.x, v.y, v.z)
      if (len > 8.4) tip = add(hip, mul(v, 8.4 / len))
      this.pose(this.hands[s], tip, rot(q, point(k * 0.6, 1, -0.4)), hip)
    }
  }
  /** A hit: the whole machine flashes hot ivory for a few frames (the classic hit flash). */
  hitFlash(seconds: number): void {
    if (this.silhouette) return
    // on a phone the same ivory reads as a white shape over much of the screen (the mobile app's emissive runs hotter,
    // and its camera, held close by the arena walls, often has the machine filling the view): there the glow is softer
    // and a flash comes at most every 0.25 s (each flash re-makes every part's material)
    const phone = hud.mobile === true
    if (phone && this.flashT <= 0 && this.clockT - this.flashEndAt < 0.25) return
    if (this.flashT <= 0) {
      // a warm ivory, not pure white: it reads as a flash without blowing the whole machine out to a white shape
      const w = { r: 1, g: 0.9, b: 0.76 }
      const glow = phone ? 0.35 : 1.1
      // ghosted parts (in the camera's way) keep their glass look: a solid white shape over the screen on every hit helps no one
      for (const e of this.models)
        if (!this.ghosts.has(e))
          GltfNodeModifiers.createOrReplace(e, { modifiers: [{ path: '', material: { material: { $case: 'pbr', pbr: { albedoColor: { ...w, a: 1 }, emissiveColor: w, emissiveIntensity: glow, roughness: 1, metallic: 0 } } } }] })
    }
    this.flashT = Math.max(this.flashT, seconds)
  }
  private flashT = 0
  /** the flash clock, and when the last flash ended on it (for the phone's rate limit) */
  private clockT = 0
  private flashEndAt = -9
  private endFlash(dt: number): void {
    this.clockT += dt
    if (this.flashT <= 0) return
    this.flashT -= dt
    if (this.flashT <= 0) this.flashEndAt = this.clockT
    if (this.flashT <= 0 && !this.silhouette) {
      for (const e of this.models) this.plain(e)
      this.heat.left = this.heat.right = 0
    }
  }
  private readonly heat: Record<Side, number> = { left: 0, right: 0 }
  /** The windup glint on a claw: its blade burns from coral to white-hot over the last half of the windup
   * (`k` 0..1, 0 = its own paint). The flat glowing colour is the classic "it is about to hit" flash. */
  glowClaw(side: Side, k: number): void {
    if (this.silhouette || this.flashT > 0) return
    const e = this.hands[side].tibia
    if (this.ghosts.has(e)) return
    if (k <= 0.03) {
      if (this.heat[side] > 0) GltfNodeModifiers.deleteFrom(e)
      this.heat[side] = 0
      return
    }
    if (Math.abs(k - this.heat[side]) < 0.04) return
    this.heat[side] = k
    const c = { r: 1, g: 0.38 + 0.5 * k * k, b: 0.24 + 0.5 * k * k }
    GltfNodeModifiers.createOrReplace(e, {
      modifiers: [{ path: '', material: { material: { $case: 'pbr', pbr: { albedoColor: { ...c, a: 1 }, emissiveColor: c, emissiveIntensity: 0.8 + 2.6 * k, roughness: 1, metallic: 0 } } } }]
    })
  }
  /** Parts in the third-person camera's way. Two states, each with hysteresis so nothing flickers at the edge:
   * - inside: the camera is in the part or right against it -> hidden (a shell that fills the screen helps no one);
   * - blocking: the part crosses the line from the camera to the Warden, further out -> a faint glass ghost, so you
   *   see through it and still see the machine. The sight line stops 1.6 m short of the chest, so the leg
   *   the Warden is hammering stays solid. The heart always stays visible. */
  private cullNearCamera(): void {
    const cam = Transform.getOrNull(engine.CameraEntity)?.position
    const off = this.silhouette || this.mode === 'hang' || !cam || this.cullOff
    const flag = (set: Set<Entity>, e: Entity, enter: boolean, leave: boolean): boolean => {
      if (off) set.delete(e)
      else if (enter) set.add(e)
      else if (leave) set.delete(e)
      return set.has(e)
    }
    const chest = point(this.playerAt.x, this.playerAt.y + 1.2, this.playerAt.z)
    const span = off ? 0 : distance(cam!, chest)
    const sight = off || span < 1.7 ? undefined : add(cam!, mul(sub(chest, cam!), (span - 1.6) / span))
    /** One part: `near` is how close the camera may come (to the centre, or to the bone a-b); `cross` how close the
     * sight line may pass. Returns whether it is drawn solid (for parts that carry other pieces with them). */
    const judge = (e: Entity, a: Point, b: Point | undefined, near: number, cross: number, visible = true, hideK = 0.4): boolean => {
      const dc = off ? 999 : b ? segmentDistance(a, b, cam!) : distance(cam!, a)
      // hidden only with the camera really inside (40% of near); ghosted when close (near) or on the sight line
      const inside = flag(this.culled, e, dc < near * hideK, dc > near * hideK + 0.3)
      const ds = off || !sight ? 999 : b ? segmentsDistance(a, b, cam!, sight) : segmentDistance(cam!, sight, a)
      const blocking = flag(this.ghostly, e, ds < cross || dc < near, ds > cross + 0.3 && dc > near + 0.4)
      show(e, visible && !inside)
      this.ghost(e, blocking && !inside)
      return !inside && !blocking
    }
    // the body is big enough that its ghost would wash the whole screen cyan from close up, so it hides sooner
    judge(this.thorax, this.body, undefined, 4.4, 2.3, true, 0.75)
    const abAt = Transform.get(this.abdomen).position
    judge(this.abdomen, abAt, undefined, 3.5, 2.2, true, 0.75)
    judge(this.key, abAt, undefined, 3.5, 2.2, true, 0.75)
    const headAt = Transform.get(this.head).position
    judge(this.head, headAt, undefined, 2.2, 1.2)
    judge(this.mask, headAt, undefined, 2.2, 1.2, !this.maskBroken)
    for (const l of [...this.climbers, this.arms.left, this.arms.right, this.hands.left, this.hands.right]) {
      if (l.top) judge(l.femur, l.top, l.knee, 2.7, 0.8)
      judge(l.tibia, l.knee, l.foot, 2.1, 0.6)
    }
    // the gold wrist hubs at the front feet (with their plates; broken plates stay hidden)
    for (const s of SIDES) {
      const w = this.wrists[s]
      const hub = Transform.get(w.hub).position
      judge(w.hub, hub, undefined, 2.0, 1.0)
      w.plates.forEach((p, i) => judge(p, hub, undefined, 2.0, 1.0, i >= w.lost))
    }
  }
  private hangLegs(dt: number, at: (v: Point) => Point, t: number): void {
    this.railGaits.forEach((g, i) => {
      const desired = this.x + g.offset
      if (g.t >= 1 && Math.abs(g.planted - desired) > 1.4 && !this.railGaits.some((o, j) => j !== i && o.t < 1 && j % 2 === i % 2)) {
        g.from = g.planted
        g.to = desired + Math.sign(desired - g.planted) * 0.6
        g.t = 0
      }
      if (g.t < 1) {
        g.t = Math.min(1, g.t + dt / 0.34)
        g.planted = mix(g.from, g.to, ease(g.t))
      }
      const lift = Math.sin(Math.PI * g.t) * 0.9
      const foot = point(g.planted, RAIL_Y - 0.15 - lift, g.rail + (g.rail < BODY_Z ? lift * 0.4 : -lift * 0.4))
      this.pose(this.climbers[i], foot, point(this.climbers[i].side * 0.8, 1, 0), at(this.climbers[i].hip))
    })
    // The bar arms work the control crosses (the shadow play shows them).
    for (const s of SIDES) {
      const k = sx(s)
      const wristAt = at(point(k * 5.0 + Math.sin(t * 1.6 + k) * 0.25, -3.4 + Math.sin(t * 2.1 + k) * 0.18, -2.4))
      this.pose(this.arms[s], wristAt, point(k * 0.7, 1, -0.2), at(this.arms[s].hip))
      const b = this.bars[s]
      b.at = add(wristAt, point(0, -1.0, 0))
      const tilt = Math.sin(t * 1.3 + k) * 4
      place(b.main, b.at, 0, 0, tilt, ONE)
      b.ends = [add(b.at, point(-1.55, 0, 0)), add(b.at, point(1.55, 0, 0))]
    }
  }
  /** where the body stood last frame, for the gait's lead (groundLegs) */
  private lastFlat = point(24, 0, 30)
  private groundLegs(dt: number, at: (v: Point) => Point, q: Quaternion): void {
    const homes = this.walkHomes(this.pos, this.yaw)
    const reach = this.rushing ? 1.0 : 1.5
    const stepT = this.rushing ? 0.17 : 0.34
    // At a rush's 11 to 12 m/s the body would outrun feet that land where it has been, so a step lands ahead by the
    // distance the body covers while the foot is in the air, a foot at the end of its leg steps whatever the other group
    // is doing, and a leg is never drawn longer than its bones (the foot slides instead).
    const vel = mul(sub(point(this.pos.x, 0, this.pos.z), this.lastFlat), 1 / Math.max(0.001, dt))
    this.lastFlat = point(this.pos.x, 0, this.pos.z)
    const lead = Math.hypot(vel.x, vel.z) > 25 ? point(0, 0, 0) : mul(vel, stepT * 1.1) // a teleport is not a walk
    this.walk.forEach((g, i) => {
      const home = homes[i]
      const leg = i < 4 ? this.climbers[i] : this.arms[i === 4 ? 'left' : 'right']
      const hip = at(leg.hip)
      const maxLen = (leg.upper + leg.lower) * 0.97
      const strained = distance(hip, g.planted) > maxLen * 0.92
      const busy = this.walk.some((o) => o.t < 1 && o.group !== g.group)
      if (g.t >= 1 && (strained || (distance(g.planted, home) > reach && !busy)) && this.mode === 'ground') {
        g.from = g.planted
        const ahead = add(home, lead)
        g.to = add(ahead, mul(normalize(sub(point(ahead.x, 0, ahead.z), point(g.planted.x, 0, g.planted.z))), reach * 0.45))
        g.to.y = this.floorAt(g.to)
        g.t = 0
      }
      if (g.t < 1) {
        g.t = Math.min(1, g.t + dt / stepT)
        if (g.t >= 1 && this.mode === 'ground') {
          this.onStep?.(g.to, i >= 4)
          this.joltV = add(this.joltV, point(0, i >= 4 ? -0.55 : -0.3, 0)) // the body settles onto the planted foot
        }
      }
      let foot = this.stepFoot(g)
      const toFoot = sub(foot, hip)
      const len = Math.hypot(toFoot.x, toFoot.y, toFoot.z)
      if (len > maxLen) foot = add(hip, mul(toFoot, maxLen / len))
      const jolt = i >= 4 ? this.jolt[i === 4 ? 'left' : 'right'] : point(0, 0, 0)
      if (i >= 4) this.jolt[i === 4 ? 'left' : 'right'] = mul(jolt, Math.exp(-dt * 8))
      const flail = this.mode === 'leap' ? point(0, 1.5 + Math.sin(this.clock * 14 + i) * 0.5, 0) : point(0, 0, 0)
      this.pose(leg, add(add(foot, jolt), flail), rot(q, point(leg.side * 0.9, 1, i >= 4 ? -0.3 : 0)), hip)
    })
  }
  private drawWrists(): void {
    for (const s of SIDES) {
      const w = this.wrists[s]
      const l = this.arms[s]
      w.at = l.foot
      const armDir = normalize(sub(l.foot, l.knee))
      const hubYaw = deg(Math.atan2(armDir.x, armDir.z))
      const hubAt = add(l.foot, mul(armDir, -0.6))
      place(w.hub, hubAt, 0, hubYaw, 0, ONE)
      w.plates.forEach((p, i) => {
        const a = (i / PLATES_PER_WRIST) * Math.PI * 2 + 0.4
        const off = rot(Quaternion.fromEulerDegrees(0, hubYaw, 0), point(Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0))
        place(p, add(hubAt, off), 0, hubYaw, deg(a), ONE)
      })
    }
  }
  private stepFoot(g: Gait): Point {
    if (g.t >= 1) {
      g.planted = g.to
      return g.to
    }
    const k = ease(g.t)
    // a heavy step: the foot snaps up high, travels, then drives down hard at the end
    const arc = Math.pow(Math.sin(Math.PI * Math.min(1, g.t * 1.08)), 0.55) * (this.rushing ? 0.7 : 1.05)
    const p = point(mix(g.from.x, g.to.x, k), mix(g.from.y, g.to.y, k) + arc, mix(g.from.z, g.to.z, k))
    g.planted = p
    return p
  }
  private pose(l: Leg, foot: Point, bend: Point, hip: Point): void {
    const knee = solve(hip, foot, bend, l.upper, l.lower)
    l.top = hip
    bone(l.femur, hip, knee, bend, l.upper)
    bone(l.tibia, knee, foot, bend, l.lower)
    l.foot = foot
    l.knee = knee
  }
}
