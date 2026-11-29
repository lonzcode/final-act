// The Bell Warden body: 15 rigid armour parts posed every frame from a stance and a weapon pose. The same rig, in other
// costumes (kits), draws the player in every role and the Stagemaster's chorus puppets.
import { carryWithPlayer } from '../core/mesh'
import {
  AvatarModifierArea,
  AvatarModifierType,
  ColliderLayer,
  engine,
  Entity,
  GltfContainer,
  GltfNodeModifiers,
  PlayerIdentityData,
  Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { getPlayer } from '@dcl/sdk/players'
import { Color3, Quaternion, Vector3 } from '@dcl/sdk/math'
import { add, clamp, dot, flatDistance, mix, mul, normalize, point, Point, rotated, sub } from '../core/math'
import { WeaponPose } from './pose'
import { noise, Spring1 } from '../core/spring'

const up = point(0, 1, 0)
const degrees = 180 / Math.PI

/** What the body is doing this frame: the fighter fills it for the player, each chorus puppet for itself. */
export type Stance = {
  yaw: number
  /** a swing or a held charge: feet spread, no walk cycle */
  braced: boolean
  /** any committed action: no walk cycle */
  busy: boolean
  /** 0..1 crouch of a dash or dodge */
  roll: number
  /** 0..1 forward drive of a leaping strike */
  drive: number
  /** extra lift of the body above the feet position (m) */
  airborne: number
  /** 1 while in the air: legs tuck, the body leans into the jump */
  air: number
  sprinting: boolean
  /** 0..1 a stage bow (the curtain call) */
  bow: number
}

export const idleStance = (yaw = 0): Stance => ({
  yaw,
  braced: false,
  busy: false,
  roll: 0,
  drive: 0,
  airborne: 0,
  air: 0,
  sprinting: false,
  bow: 0
})

/** An optional whole-body material override (colour, glow, roughness) applied to every piece. */
export type Finish = { color: Color3; glow?: Color3; glowIntensity?: number; roughness?: number }

function part(name: string, scale: number, finish?: Finish, kit = 'warden'): Entity {
  const e = engine.addEntity()
  Transform.create(e, { scale: point(scale, scale, scale) })
  GltfContainer.create(e, {
    src: 'assets/models/' + kit + '-' + name + '.glb',
    visibleMeshesCollisionMask: ColliderLayer.CL_NONE,
    invisibleMeshesCollisionMask: ColliderLayer.CL_NONE
  })
  if (finish)
    GltfNodeModifiers.create(e, {
      modifiers: [
        {
          path: '',
          material: {
            material: {
              $case: 'pbr',
              pbr: {
                albedoColor: { r: finish.color.r, g: finish.color.g, b: finish.color.b, a: 1 },
                emissiveColor: finish.glow ?? finish.color,
                emissiveIntensity: finish.glowIntensity ?? 0,
                roughness: finish.roughness ?? 0.55,
                metallic: 0
              }
            }
          }
        }
      ]
    })
  VisibilityComponent.create(e, { visible: false })
  return e
}
function pose(e: Entity, p: Point, yaw: number, pitch = 0, roll = 0): void {
  const t = Transform.getMutable(e)
  t.position = p
  t.rotation = Quaternion.fromEulerDegrees(pitch, yaw * degrees, roll)
}
// Two-bone IK: the middle joint (knee or elbow) between a and b for bones of length upper and lower, bent toward
// `bend`. The limb is drawn on to b, so the cuff meets the glove at the sampled hammer grip even during a frozen impact frame.
function joint(a: Point, b: Point, bend: Point, upper: number, lower: number): Point {
  const vec = sub(b, a),
    dist = Math.max(0.001, Math.hypot(vec.x, vec.y, vec.z))
  const axis = mul(vec, 1 / dist)
  const along = clamp((upper * upper - lower * lower + dist * dist) / (2 * dist), 0, dist)
  const normal = normalize(sub(bend, mul(axis, dot(axis, bend))))
  return add(add(a, mul(axis, along)), mul(normal, Math.sqrt(Math.max(0.002, upper * upper - along * along))))
}
// Stretches a limb piece (modelled along +z) from a to b.
function segment(e: Entity, a: Point, b: Point, width: number, scale: number): void {
  const d = sub(b, a),
    t = Transform.getMutable(e)
  const n = normalize(d)
  t.position = a
  t.rotation = Quaternion.lookRotation(n, Math.abs(n.y) > 0.96 ? point(0, 0, 1) : up)
  t.scale = point(width * scale, width * scale, Math.max(0.01, Math.hypot(d.x, d.y, d.z)))
}

export class Warden {
  private readonly s: number
  private readonly chest: Entity
  private readonly head: Entity
  private readonly cloak: Entity
  private readonly limbs: { side: number; upper: Entity; lower: Entity; glove: Entity; thigh: Entity; shin: Entity; boot: Entity }[]
  private readonly pieces: Entity[]
  private readonly mask: Entity | undefined
  private enabled = false
  private previous: Point | undefined
  private stride = 0
  private phase = 0
  private speedS = 0
  private gaitW = 0
  private clock = 0
  private shiftT = 2
  private shiftWant = 0
  private readonly shift = new Spring1(0.7, 0.8, 0)
  private readonly cape = new Spring1(1.5, 0.3, 0, 10)
  private readonly land = new Spring1(3, 0.4, 0)
  // the kinetic chain of a swing: the hips lead the hammer's turn, the head trails it
  private readonly hipTurn = new Spring1(4, 0.6, 2.5)
  private readonly headTurn = new Spring1(3.5, 0.7, 0)
  // inertia of the whole body: lean into acceleration, bank into turns, the head looks into a turn
  private readonly accLean = new Spring1(2, 0.7, 0)
  private readonly turnBank = new Spring1(2, 0.7, 0)
  private readonly lookAhead = new Spring1(2.5, 0.7, 0)
  private lastYaw: number | undefined
  private accS = 0
  private lastSpeed = 0
  private stretch = 0
  private airK = 0
  private prevAir = 0
  private motion = 0
  private rosterAge = 1

  /** one-handed props (the Conductor's baton): the left hand stays free */
  oneHanded = false
  /** called when a foot comes down at a run (for footstep sounds) */
  onStep?: () => void
  /** each piece's part name, to swap the costume (setKit) */
  private readonly names: string[]
  private kitNow = 'warden'
  /** hidesAvatar: the player's own Warden hides the native avatar under it. */
  constructor(readonly hidesAvatar: boolean, scale = 1, finish?: Finish, kit = 'warden') {
    this.s = scale
    this.kitNow = kit
    this.chest = part('cuirass', scale, finish, kit)
    this.head = part('sallet', scale, finish, kit)
    this.cloak = part('mantle', scale, finish, kit)
    this.limbs = [-1, 1].map((side) => ({
      side,
      upper: part('vambrace', scale, finish, kit),
      lower: part('vambrace', scale, finish, kit),
      glove: part('gauntlet', scale, finish, kit),
      thigh: part('greave', scale, finish, kit),
      shin: part('greave', scale, finish, kit),
      boot: part('boot', scale, finish, kit)
    }))
    this.pieces = [this.chest, this.head, this.cloak, ...this.limbs.flatMap((l) => [l.upper, l.lower, l.glove, l.thigh, l.shin, l.boot])]
    this.names = ['cuirass', 'sallet', 'mantle', ...this.limbs.flatMap(() => ['vambrace', 'vambrace', 'gauntlet', 'greave', 'greave', 'boot'])]
    if (hidesAvatar) this.mask = engine.addEntity()
  }
  /** Swaps the costume (assets/models/<kit>-<part>.glb, built to the Warden's pivots). */
  setKit(kit: string): void {
    if (kit === this.kitNow) return
    this.kitNow = kit
    this.pieces.forEach((e, i) => (GltfContainer.getMutable(e).src = 'assets/models/' + kit + '-' + this.names[i] + '.glb'))
  }
  get active(): boolean {
    return this.enabled
  }
  get parts(): readonly Entity[] {
    return this.pieces
  }
  /** While the camera is inside the costume its pieces are hidden (veil); the native avatar stays hidden too. */
  private veiled = false
  veil(on: boolean): void {
    if (on === this.veiled || !this.enabled) return
    this.veiled = on
    for (const piece of this.pieces) VisibilityComponent.getMutable(piece).visible = !on
  }
  setActive(value: boolean, p: Point): void {
    if (this.enabled === value) return
    this.enabled = value
    this.veiled = false
    this.previous = undefined
    this.motion = 0
    this.rosterAge = 1
    for (const piece of this.pieces) VisibilityComponent.getMutable(piece).visible = value
    if (!this.mask) return
    if (!value) AvatarModifierArea.deleteFrom(this.mask)
    else {
      Transform.createOrReplace(this.mask, { position: add(p, point(0, 1, 0)) })
      AvatarModifierArea.createOrReplace(this.mask, {
        // wide: a dash (5.2 m in 0.27 s) outruns a tight box, which would show the native avatar for a frame;
        // other players are excluded, so only the local avatar is ever hidden
        area: point(9, 7, 9),
        modifiers: [AvatarModifierType.AMT_HIDE_AVATARS],
        excludeIds: this.otherPlayers()
      })
    }
  }
  private otherPlayers(): string[] {
    const skip: string[] = []
    const self = getPlayer()?.userId.toLowerCase()
    for (const [entity, id] of engine.getEntitiesWith(PlayerIdentityData))
      if (entity !== engine.PlayerEntity && id.address.toLowerCase() !== self) skip.push(id.address)
    return skip
  }
  /** Poses the body with its feet at p. */
  update(dt: number, st: Stance, p: Point, held?: WeaponPose): void {
    this.poseBody(dt, st, p, held)
    // the player's own body rides on the avatar between scene ticks (core/mesh.ts carryWithPlayer); puppets do not
    if (this.hidesAvatar && this.enabled) carryWithPlayer(this.pieces)
  }
  private poseBody(dt: number, st: Stance, p: Point, held?: WeaponPose): void {
    if (!this.enabled) return
    // Empty hands (before the hammer is taken): arms hang at the sides.
    const weapon: WeaponPose = held ?? { grip: p, axis: point(0, -1, 0), head: p, turn: 0, lean: 0 }
    const k = this.s
    if (this.mask) {
      // the hiding area follows the body; once a second it refreshes which other players it leaves alone
      this.rosterAge += dt
      Transform.getMutable(this.mask).position = add(p, point(0, 1, 0))
      if (this.rosterAge >= 1) {
        this.rosterAge = 0
        const excluded = this.otherPlayers()
        if (excluded.join('/') !== AvatarModifierArea.get(this.mask).excludeIds.join('/'))
          AvatarModifierArea.getMutable(this.mask).excludeIds = excluded
      }
    }
    const dist = this.previous ? flatDistance(this.previous, p) : 0
    const step = dist < 2 ? dist : 0
    // Distance wheel: one stride cycle per C(v) metres travelled (about 1.2 Hz walking, 1.7 Hz jogging), so the feet
    // can be planted: each foot bears weight for 0.9 m of travel (its stance), sliding back under the body at exactly
    // ground speed, then swings forward on an arc.
    const speed = step / Math.max(0.008, dt)
    this.speedS = mix(this.speedS, speed, 1 - Math.exp(-dt * 8))
    const pace = clamp(speed / 3.2, 0, 1)
    this.motion = mix(this.motion, pace, 1 - Math.exp(-dt * 10))
    const C = 1.2 + 0.46 * this.speedS
    // in the air the stride stops, so the legs do not run mid-jump
    const half = Math.floor(this.phase * 2)
    if (st.air < 0.5) this.phase = (this.phase + step / C) % 1
    // a foot comes down every half stride; at a run that calls onStep
    if (st.air < 0.5 && Math.floor(this.phase * 2) !== half && this.speedS > 3.5) this.onStep?.()
    this.stride = this.phase * Math.PI * 2
    const duty = clamp(0.9 / C, 0.12, 0.62)
    const stanceM = duty * C
    const feet = [-1, 1].map((side) => {
      const ph = (this.phase + (side > 0 ? 0.5 : 0)) % 1
      if (ph < duty) return { fz: stanceM / 2 - stanceM * (ph / duty), lift: 0, load: Math.sin((Math.PI * ph) / duty) }
      const u = (ph - duty) / (1 - duty)
      return { fz: -stanceM / 2 + stanceM * (u * u * (3 - 2 * u)), lift: Math.sin(Math.PI * u), load: 0 }
    })
    this.previous = { ...p }
    const body = weapon.body
    const yaw = st.yaw
    // the gait fades over ~2 ticks when a swing starts instead of popping to the attack pose
    this.gaitW = mix(this.gaitW, body || st.busy ? 0 : this.motion, 1 - Math.pow(2, -dt / 0.05))
    // the walk and run motion fades out in the air; the leap pose below takes over
    const gait = this.gaitW * (1 - this.airK * 0.92)
    const run = clamp((speed - 4.5) / 5, 0, 1) * gait
    const walk = Math.sin(this.stride),
      roll = st.roll,
      drive = st.drive
    // standing still: breathing and a weight shift every few seconds, never a statue
    this.clock += dt
    const still = (1 - gait) * (body || st.busy ? 0 : 1)
    const breath = Math.sin(this.clock * Math.PI * 0.5 + noise(this.clock * 0.2, 1) * 0.6)
    this.shiftT -= dt
    if (this.shiftT <= 0) {
      this.shiftT = 3 + Math.random() * 3
      this.shiftWant = (Math.random() * 2 - 1) * 0.035
    }
    const sway = this.shift.update(dt, this.shiftWant * still)
    // in the air the knees tuck; touching down, a spring takes the weight: it sags and comes back
    this.airK = mix(this.airK, st.air, 1 - Math.exp(-dt * 12))
    if (this.prevAir > 0.5 && st.air < 0.5) this.land.kick(-0.95)
    // take-off: a short stretch, legs straight and the chest lifted, for about three ticks
    if (this.prevAir < 0.5 && st.air > 0.5) this.stretch = 0.1
    this.stretch = Math.max(0, this.stretch - dt)
    this.prevAir = st.air
    // inertia: forward acceleration (smoothed) tips the body, turning at speed banks it into the turn
    const accel = (this.speedS - this.lastSpeed) / Math.max(0.008, dt)
    this.lastSpeed = this.speedS
    this.accS = mix(this.accS, accel, 1 - Math.pow(2, -dt / 0.08))
    const yawRate = this.lastYaw === undefined ? 0 : Math.atan2(Math.sin(st.yaw - this.lastYaw), Math.cos(st.yaw - this.lastYaw)) / Math.max(0.008, dt)
    this.lastYaw = st.yaw
    const free = body || st.busy ? 0 : 1
    const leanA = this.accLean.update(dt, clamp(this.accS * 1.2, -12, 15) * free)
    const bankT = this.turnBank.update(dt, clamp(((0.25 * Math.atan((this.speedS * yawRate) / 9.8)) * 180) / Math.PI, -14, 14) * free)
    const look = this.lookAhead.update(dt, clamp(yawRate * 0.12, -0.45, 0.45) * free)
    const turnRad = weapon.turn / degrees
    const hipTwist = this.hipTurn.update(dt, turnRad * 0.35)
    const headTwist = this.headTurn.update(dt, turnRad * 0.42)
    const sag = Math.max(0, -this.land.update(dt, 0))
    const load = Math.max(feet[0].load, feet[1].load)
    const crouch = Math.max(0, weapon.lean) * 0.0035 + roll * 0.33 + sag
    const L = (v: Point) => mul(v, k)
    const hips = add(
      p,
      body?.hips
        ? L(body.hips)
        : L(point(sway, 1.035 + st.airborne - crouch - run * 0.09 + gait * (0.04 - 0.065 * load) + breath * 0.004 * still + (this.stretch > 0 ? 0.04 : 0), 0))
    )
    const local = (v: Point) => add(hips, rotated(L(v), yaw))
    const chestYaw = yaw + (weapon.turn / degrees) * 0.72 + walk * gait * 0.12
    const chest = local(point(walk * gait * 0.043, 0, roll * 0.18 + gait * 0.05))
    const pitch = (body ? weapon.lean : weapon.lean * 0.64 + gait * 9 + run * 13 + roll * 49) + st.bow * 62 + sag * 90 + this.airK * 6 + breath * 1.2 * still + leanA - (this.stretch > 0 ? 5 : 0)
    const bank = body?.bank ?? -walk * gait * 4 - roll * 12 - sway * 40 - bankT
    pose(this.chest, chest, chestYaw, pitch, bank)
    const q = Transform.get(this.chest).rotation
    const socket = (v: Point) => add(chest, Vector3.rotate(L(v), q))
    pose(this.head, socket(point(0, 0.48, 0)), yaw + headTwist + look, pitch * (body ? 0.84 : 0.55), body ? bank * 0.8 : roll * -9)
    // the cape trails on a loose spring: it flies up as the body sets off, swings on a stop, a landing or a swing
    const capeWant = body ? pitch + 10 : 10 + gait * 25 + run * 21 + drive * 43 + Math.sin(this.stride * 0.9) * gait * 7 + sag * 120
    pose(this.cloak, socket(point(0, 0.37, -0.152)), chestYaw, this.cape.update(dt, capeWant), body ? bank : walk * gait * 7)
    for (const l of this.limbs) {
      const side = l.side,
        swing = walk * side
      const f = feet[side > 0 ? 1 : 0]
      // a leap in the air: the leading knee drives up and forward, the trailing leg reaches back
      const footZ = 0.065 + side * (st.braced ? -0.22 : -0.045) + (f.fz / k) * gait + drive * side * -0.44 + this.airK * (side > 0 ? 0.24 : -0.18)
      const foot = add(
        p,
        body
          ? L(side < 0 ? body.left : body.right)
          : rotated(
              L(
                point(
                  side * (0.151 + roll * 0.16),
                  0.058 + st.airborne + this.airK * (side > 0 ? 0.38 : 0.1) + f.lift * (0.2 * gait + 0.14 * run) + drive * (side > 0 ? 0.18 : 0.43),
                  footZ
                )
              ),
              yaw
            )
      )
      const hip = add(hips, rotated(L(point(side * 0.15, -0.06, 0)), yaw + hipTwist))
      const knee = joint(hip, foot, rotated(point(side * 0.09, -0.15, 1), yaw), 0.47 * k, 0.48 * k)
      segment(l.thigh, hip, knee, 0.3, k)
      segment(l.shin, knee, foot, 0.25, k)
      pose(l.boot, foot, yaw + side * 0.11, body ? Math.max(-48, pitch * 0.56) : -swing * gait * 10)
      const shoulder = socket(point(side * 0.267, 0.339, 0))
      // the Conductor holds the baton in one hand: the left swings free
      const hand = !held || (this.oneHanded && side < 0)
        ? add(p, rotated(L(point(side * 0.31, 0.8 + Math.sin(this.stride) * side * gait * 0.04, 0.05 - swing * gait * 0.12)), yaw))
        : side > 0
          ? weapon.grip
          : add(weapon.grip, mul(weapon.axis, 0.285 * k))
      const elbow = joint(shoulder, hand, rotated(point(side * 0.86, -0.43, -0.6), chestYaw), 0.34 * k, 0.35 * k)
      segment(l.upper, shoulder, elbow, 0.28, k)
      segment(l.lower, elbow, hand, 0.215, k)
      pose(l.glove, hand, yaw, weapon.lean * 0.4)
    }
  }
}
