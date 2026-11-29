// The Stagemaster's Act II and Act III forms: add-on models on the boss's own part entities, so the machine changes
// with each act without new body models (each model is built in the local frame of the part it rides on).
// Act II arms it in red lacquer and brass: swept horns and a spiked crest, a scowling brow and fangs on the mask, a red
// shell with dorsal spikes and organ-pipe steam stacks, spiked shoulder covers, saw-toothed claws, spined red leg
// sleeves.
// Act III "Curtain Fall" is a final form of its own: every Act II piece goes and the whole spider is plated in
// blackened, charred iron split by molten orange and blood-red seams: a crown of jagged blades and a burning halo, a
// cracking furnace face with slit pupils and sabre fangs, the shell torn open over a molten core, a ribcage over the
// burning chest, a gorget of knives, scythe blades on the shoulders, knees and feet, plates hanging off, chains and cut
// puppet strings trailing, the drape burnt black with a burning edge.
//
// An add-on copies its part every frame: drawn only while the part is (camera culling, broken plates, the stow behind
// the curtain) and wearing the part's own GltfNodeModifiers override (the camera ghost, the shadow-play silhouette, the
// hit flash, a claw's windup heat), so ghosting and the silhouette work on the add-ons as on the body. Only when the
// part has no override does an add-on wear a look of its own: the dark plating while it slams on, the white-hot flash
// as it ignites, and the breathing glow of Act III's four glow layers (core, seams, head, drum).
// Two particle emitters, made at load and idling at rate 0 (a new emitter only draws a few seconds after it is made,
// and the scene has no emitter to spare): steam from the stacks in Act II (at most 60 live); in Act III the same emitter
// is dark smoke and the second one embers and sparks (at most 80 + 140 live). In Act III both hop between spots on the
// boss (the core, the chimneys, the claws' edges, the knees) every 0.2-0.3 s in world space: what they have emitted
// stays where it was, so one emitter reads as several sources. One point light on the core breathes with the glow
// (CORE_LIGHT; with the venue's 5 lights and the 2 in fx/effects.ts it is the scene's 8th).
import {
  ColliderLayer,
  engine,
  Entity,
  GltfContainer,
  GltfNodeModifiers,
  LightSource,
  ParticleSystem,
  PBParticleSystem_BlendMode,
  PBParticleSystem_PlaybackState,
  PBParticleSystem_SimulationSpace,
  Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { add, clamp, mix, point, Point } from '../core/math'
import { noise } from '../core/spring'
import { SIDES, Stagemaster } from './stagemaster'

type Act = 0 | 1 | 2
/** How a piece grows in during the transformation: whole, across its bone (x and y), or unrolling down (y). */
type Grow = 'all' | 'xy' | 'y'
/** Act III's glow layers: each breathes with its own colours (GLOW). */
type Glow = 'core' | 'seams' | 'head' | 'drum'
type AddOn = {
  e: Entity
  parent: Entity
  from: 1 | 2
  to: 1 | 2
  /** extra condition (the Act III face only shows once the mask is broken) */
  gate?: () => boolean
  pos: Point
  rot: Quaternion
  scale: Point
  grow: Grow
  /** seconds into the transformation before it starts to grow (or slam on) */
  delay: number
  /** drawn growth: 0 hidden, 1 in place (overshoots a little while it snaps on) */
  k: number
  /** its growth when the running transformation started */
  k0: number
  /** drawn size while it slams on (1 in place) */
  f: number
  shown: boolean
  /** what its material was last set from: the part's override list (compared by reference), a look key, or null */
  applied: unknown
  /** index of its swing spring (the drape's shreds, the chains) */
  swing?: number
  /** Act III plating: slams on from oversize instead of growing in */
  slam?: boolean
  /** Act III: seconds into the transformation when its glow lights up (dark before, a white-hot flash then) */
  ignite?: number
  /** an Act III glow layer: hidden until it ignites, then breathes */
  glow?: Glow
  /** an Act II piece: seconds into the Act III transformation when it goes (as the charred plate over it lands) */
  out?: number
}
type Spring = { parent: Entity; yaw: number; pitch: number; pv: number; roll: number; rv: number; hz: number; heavy: boolean }
type Motion = { last?: Point; vel: Point; accel: Point }
type SiteKind = 'core' | 'front' | 'blade' | 'knee' | 'stack'
type Site = { kind: SiteKind; at: (u: number) => Point | undefined }
type Hop = { i: number; t: number; phase: 0 | 1 | 2; rate: number; knee: number }

const GROW_TIME = 0.34
const SNAP_AT = 1.0 // the second flash: everything is on
const ANIM_END = 1.35
const ANIM3_END = 1.9 // Act III: the glow's overshoot has settled by then
const SLAM_TIME = 0.16
const SLAM_OVER = 0.4 // a plate starts 40% oversize and slams down onto its part
const HOT_TIME = 0.1
const ONE = point(1, 1, 1)
/** Where the shreds hang from the burnt drape's lower edge (abdomen frame, matching the drape model): x, y, z, yaw, length. */
const SHREDS: [number, number, number, number, number][] = [
  [-0.86, 0.36, 1.78, -8, 1.0],
  [0.04, 0.36, 1.8, 4, 0.82],
  [0.9, 0.36, 1.78, 10, 0.93]
]
/** Hanging chains (matching the plating models): on the thorax or the abdomen, x, y, z, length. */
const CHAINS: ['thorax' | 'abdomen', number, number, number, number][] = [
  ['thorax', -2.16, 0.14, 0.45, 1.0],
  ['thorax', 2.16, 0.14, 0.05, 0.85],
  ['abdomen', -0.7, -1.52, 0.75, 0.85]
]
const STEAM_AT = point(0, 2.46, 1.06) // Act II: over the middle organ pipe (thorax frame)
const CORE_TOP = point(0, 1.75, -0.86) // Act III: the molten core bulging out of the breach (thorax frame)
const CORE_FRONT = point(0, 1.2, -1.55) // the front of the breach, over the ribs
const STACK_L = point(-0.42, 2.35, 1.06) // the two charred chimneys' mouths
const STACK_R = point(0.68, 2.0, 1.2)
const STEAM_MAX = 60
const SMOKE_MAX = 80
const EMBERS_MAX = 140
const EMBER_DWELL = 0.22
const SMOKE_DWELL = 0.3
/** One real light on the core in Act III (false: no light; the glow, the smoke and the embers stay). */
const CORE_LIGHT = true
const LIGHT_AT = point(0, 1.6, -1.7) // in front of the breach, over the chest: it lights the crown, the claws and the boards
const LIGHT_COLOR = Color3.create(1, 0.42, 0.16)
const LIGHT_RANGE = 12
const BREATH = 2.6 // seconds per breath of the furnace
/** Act III glow layers: colour and emissive intensity from the breath's low to its high, and how far behind the core
 * each one breathes (the heat travels out from the core). */
const GLOW: Record<Glow, { lo: Color3; hi: Color3; i0: number; i1: number; lag: number }> = {
  core: { lo: Color3.create(1, 0.4, 0.1), hi: Color3.create(1, 0.8, 0.42), i0: 1.8, i1: 4.2, lag: 0 },
  seams: { lo: Color3.create(0.75, 0.07, 0.04), hi: Color3.create(1, 0.4, 0.1), i0: 1.0, i1: 2.8, lag: 0.25 },
  head: { lo: Color3.create(0.85, 0.12, 0.05), hi: Color3.create(1, 0.48, 0.12), i0: 1.2, i1: 3.0, lag: 0.4 },
  drum: { lo: Color3.create(0.75, 0.07, 0.04), hi: Color3.create(1, 0.4, 0.1), i0: 1.0, i1: 2.6, lag: 0.55 }
}
const DARK = { r: 0.05, g: 0.04, b: 0.035 }
const HOT = { r: 1, g: 0.62, b: 0.32 }
/** Embers: per kind of spot, the rate, size, speed, spread and a tint (blade sparks whiter and faster). */
const EMBER_SITE: Record<SiteKind, { rate: number; size: [number, number]; speed: [number, number]; radius: number; tint: Color4 }> = {
  core: { rate: 75, size: [0.2, 0.45], speed: [1.2, 3.2], radius: 0.5, tint: Color4.create(1, 0.85, 0.7, 1) },
  front: { rate: 60, size: [0.18, 0.4], speed: [1.0, 2.6], radius: 0.45, tint: Color4.create(1, 0.8, 0.65, 1) },
  blade: { rate: 90, size: [0.12, 0.28], speed: [2.5, 6], radius: 0.22, tint: Color4.create(1, 1, 1, 1) },
  knee: { rate: 45, size: [0.14, 0.32], speed: [0.8, 2.2], radius: 0.35, tint: Color4.create(1, 0.7, 0.55, 1) },
  stack: { rate: 40, size: [0.16, 0.34], speed: [1.5, 3], radius: 0.2, tint: Color4.create(1, 0.85, 0.7, 1) }
}
const SMOKE_SITE: Record<SiteKind, { rate: number; size: [number, number]; speed: [number, number]; radius: number }> = {
  core: { rate: 30, size: [0.7, 1.2], speed: [1.2, 2.2], radius: 0.45 },
  front: { rate: 24, size: [0.6, 1.0], speed: [1.0, 1.8], radius: 0.4 },
  blade: { rate: 0, size: [0.4, 0.6], speed: [0.5, 1], radius: 0.2 },
  knee: { rate: 14, size: [0.4, 0.7], speed: [0.6, 1.2], radius: 0.25 },
  stack: { rate: 28, size: [0.6, 1.0], speed: [1.6, 2.6], radius: 0.22 }
}

/** easeOutBack: up past 1 and back, the "snap" of a piece locking on */
function snap(u: number): number {
  if (u <= 0) return 0
  if (u >= 1) return 1
  const c1 = 1.9,
    c3 = c1 + 1,
    v = u - 1
  return 1 + c3 * v * v * v + c1 * v * v
}
const lerp3 = (a: Color3, b: Color3, t: number) => Color3.create(mix(a.r, b.r, t), mix(a.g, b.g, t), mix(a.b, b.b, t))
/** A point in a part's frame, in the world (the boss's parts are all top-level entities). */
function onPart(e: Entity, v: Point): Point | undefined {
  const t = Transform.getOrNull(e)
  if (!t) return undefined
  return add(t.position, Vector3.rotate(point(v.x * t.scale.x, v.y * t.scale.y, v.z * t.scale.z), t.rotation))
}
const UP = Quaternion.fromEulerDegrees(-90, 0, 0) // a cone emitter turned to point up

export class BossForms {
  private act: Act = 0
  private anim = -1 // seconds into a transformation; < 0 when none is running
  private animTo: Act = 0
  private readonly parts: AddOn[] = []
  private readonly springs: Spring[] = []
  private readonly motion = new Map<Entity, Motion>()
  private readonly steam: Entity
  private readonly embers: Entity
  private readonly light: Entity
  private steamRate = 0
  private embersRate = 0
  private smokeLook = false
  private puffT = 1.5
  private puffLeft = 0
  private burst = 0
  private clock = 0
  private lightI = -1
  private readonly breath: Record<Glow, { i: number; c: Color3; key: string }> = {
    core: { i: 0, c: GLOW.core.lo, key: '' },
    seams: { i: 0, c: GLOW.seams.lo, key: '' },
    head: { i: 0, c: GLOW.head.lo, key: '' },
    drum: { i: 0, c: GLOW.drum.lo, key: '' }
  }
  private readonly emberSites: Site[]
  private readonly smokeSites: Site[]
  private readonly knees: (() => Point | undefined)[]
  private readonly emberHop: Hop = { i: 0, t: 0, phase: 1, rate: 0, knee: 0 }
  private readonly smokeHop: Hop = { i: 0, t: 0, phase: 1, rate: 0, knee: 3 }

  constructor(private readonly boss: Stagemaster) {
    const b = boss
    const add3 = (model: string, parent: Entity, from: 1 | 2, to: 1 | 2, delay: number, grow: Grow, extra: Partial<AddOn> = {}): void => {
      const e = engine.addEntity()
      const pos = extra.pos ?? point(0, 0, 0)
      const rot = extra.rot ?? Quaternion.Identity()
      const scale = extra.scale ?? ONE
      Transform.create(e, { parent, position: pos, rotation: rot, scale: point(0, 0, 0) })
      GltfContainer.create(e, {
        src: 'assets/models/' + model + '.glb',
        visibleMeshesCollisionMask: ColliderLayer.CL_NONE,
        invisibleMeshesCollisionMask: ColliderLayer.CL_NONE
      })
      VisibilityComponent.create(e, { visible: false })
      this.parts.push({ e, parent, from, to, delay, grow, pos, rot, scale, k: 0, k0: 0, f: 1, shown: false, applied: undefined, ...extra })
    }
    /** An Act II piece and the charred Act III plate that replaces it on the same part (the piece goes as the plate
     * lands). */
    const pair = (two: string | undefined, three: string, parent: Entity, d2: number, d3: number, ign: number, grow: Grow): void => {
      if (two) add3(two, parent, 1, 1, d2, grow, { out: d3 + SLAM_TIME })
      add3(three, parent, 2, 2, d3, grow, { slam: true, ignite: ign })
    }
    const glow = (model: string, parent: Entity, kind: Glow, ign: number): void => add3(model, parent, 2, 2, ign, 'all', { glow: kind, ignite: ign })
    // ---- head and mask
    add3('sm-form2-brow', b.maskPart, 1, 1, 0.0, 'all', { out: 0 })
    pair('sm-form2-horns', 'sm-form3-head', b.headPart, 0.08, 0.14, 1.2, 'all')
    add3('sm-form3-face', b.headPart, 2, 2, 0.12, 'all', { slam: true, ignite: 1.2, gate: () => b.maskBroken })
    glow('sm-form3-head-glow', b.headPart, 'head', 1.2)
    // ---- body
    pair('sm-form2-carapace', 'sm-form3-carapace', b.thoraxPart, 0.18, 0.22, 1.16, 'all')
    glow('sm-form3-seams', b.thoraxPart, 'seams', 1.16)
    glow('sm-form3-core', b.thoraxPart, 'core', 1.1)
    pair(undefined, 'sm-form3-drum', b.abdomenPart, 0, 0.3, 1.24, 'all')
    glow('sm-form3-drum-glow', b.abdomenPart, 'drum', 1.24)
    pair(undefined, 'sm-form3-key', b.keyPart, 0, 0.3, 1.28, 'all')
    add3('sm-form3-drape', b.abdomenPart, 2, 2, 0.5, 'all', { ignite: 1.3 })
    const swing = (parent: Entity, yaw: number, hz: number, heavy: boolean): number => {
      this.springs.push({ parent, yaw, pitch: 0, pv: 0, roll: 0, rv: 0, hz, heavy })
      if (!this.motion.has(parent)) this.motion.set(parent, { vel: point(0, 0, 0), accel: point(0, 0, 0) })
      return this.springs.length - 1
    }
    SHREDS.forEach(([x, y, z, yaw, ln], i) =>
      add3('sm-form3-shred', b.abdomenPart, 2, 2, 0.56 + i * 0.06, 'y', {
        pos: point(x, y, z),
        rot: Quaternion.fromEulerDegrees(-3, yaw, 0),
        scale: point(1, ln, 1),
        swing: swing(b.abdomenPart, yaw, 0.75, false),
        ignite: 1.32 + i * 0.03
      })
    )
    CHAINS.forEach(([on, x, y, z, ln], i) => {
      const parent = on === 'thorax' ? b.thoraxPart : b.abdomenPart
      add3('sm-form3-chain', parent, 2, 2, 0.62 + i * 0.05, 'y', { pos: point(x, y, z), scale: point(1, ln, 1), swing: swing(parent, 0, 0.9, true), ignite: 1.3 })
    })
    // ---- legs and claws (each Act III piece slams on a little after the one nearer the body, and ignites later)
    b.climberBones.forEach((l, i) => {
      pair('sm-form2-femur-a', 'sm-form3-femur-a', l.femur, 0.3 + i * 0.05, 0.36 + i * 0.04, 1.26 + i * 0.02, 'xy')
      pair('sm-form2-tibia-a', 'sm-form3-tibia-a', l.tibia, 0.38 + i * 0.05, 0.44 + i * 0.04, 1.34 + i * 0.02, 'xy')
    })
    SIDES.forEach((s, i) => {
      pair('sm-form2-femur-b', 'sm-form3-femur-b', b.arms[s].femur, 0.32 + i * 0.06, 0.4 + i * 0.05, 1.28 + i * 0.02, 'xy')
      pair('sm-form2-tibia-b', 'sm-form3-tibia-b', b.arms[s].tibia, 0.4 + i * 0.06, 0.48 + i * 0.05, 1.36 + i * 0.02, 'xy')
      pair('sm-form2-femur-c', 'sm-form3-femur-c', b.hands[s].femur, 0.42 + i * 0.06, 0.46 + i * 0.05, 1.3 + i * 0.02, 'xy')
      pair('sm-form2-blade', 'sm-form3-blade', b.hands[s].tibia, 0.48 + i * 0.06, 0.56 + i * 0.05, 1.38 + i * 0.02, 'xy')
      add3('sm-form2-teeth', b.hands[s].tibia, 1, 1, 0.56 + i * 0.06, 'xy', { out: 0.56 + i * 0.05 + SLAM_TIME })
      pair(undefined, 'sm-form3-hub', b.wrists[s].hub, 0, 0.62 + i * 0.05, 1.42 + i * 0.02, 'all')
      b.wrists[s].plates.forEach((p, j) => pair('sm-form2-plate', 'sm-form3-plate', p, 0.5 + j * 0.04 + i * 0.1, 0.64 + j * 0.03 + i * 0.08, 1.44 + j * 0.02 + i * 0.02, 'all'))
    })
    // ---- particle spots (Act III): world points on the parts, found each frame
    const T = b.thoraxPart
    const tib = [...b.climberBones.map((l) => l.tibia), b.arms.left.tibia, b.arms.right.tibia, b.hands.left.tibia, b.hands.right.tibia]
    this.knees = tib.map((e) => () => Transform.getOrNull(e)?.position) // a tibia starts at its knee
    const knee: Site = { kind: 'knee', at: () => this.knees[0]() } // replaced per hop (see hop)
    const blade = (s: 'left' | 'right'): Site => ({ kind: 'blade', at: (u) => onPart(b.hands[s].tibia, point(0, -0.12, mix(2.6, 4.3, u))) })
    const core: Site = { kind: 'core', at: () => onPart(T, CORE_TOP) }
    const front: Site = { kind: 'front', at: () => onPart(T, CORE_FRONT) }
    this.emberSites = [core, blade('left'), front, knee, core, blade('right'), front, knee]
    this.smokeSites = [
      { kind: 'stack', at: () => onPart(T, STACK_L) },
      core,
      { kind: 'stack', at: () => onPart(T, STACK_R) },
      knee,
      front,
      knee
    ]
    // ---- the two emitters (world space, placed every frame) and the core light
    this.steam = engine.addEntity()
    Transform.create(this.steam, { position: point(24, -20, 30), rotation: UP })
    ParticleSystem.create(this.steam, { ...this.steamLook(), rate: 0, active: true, loop: true, playbackState: PBParticleSystem_PlaybackState.PS_PLAYING })
    this.embers = engine.addEntity()
    Transform.create(this.embers, { position: point(24, -20, 30) })
    ParticleSystem.create(this.embers, {
      active: true,
      loop: true,
      rate: 0,
      lifetime: 1.3,
      maxParticles: EMBERS_MAX,
      gravity: -0.18,
      initialSize: { start: 0.2, end: 0.45 },
      sizeOverTime: { start: 1, end: 0.2 },
      initialVelocitySpeed: { start: 1.2, end: 3.2 },
      limitVelocity: { speed: 3.5, dampen: 0.12 },
      initialColor: { start: Color4.create(1, 0.85, 0.7, 1), end: Color4.create(1, 1, 1, 1) },
      colorOverTime: { start: Color4.create(1, 0.78, 0.42, 1), end: Color4.create(1, 0.24, 0.08, 0) },
      texture: { src: 'assets/fx/streak.png' },
      blendMode: PBParticleSystem_BlendMode.PSB_ADD,
      billboard: true,
      faceTravelDirection: true,
      shape: ParticleSystem.Shape.Sphere({ radius: 0.5 }),
      simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
      playbackState: PBParticleSystem_PlaybackState.PS_PLAYING
    })
    this.light = engine.addEntity()
    Transform.create(this.light, { parent: T, position: LIGHT_AT })
    if (CORE_LIGHT) LightSource.create(this.light, { type: LightSource.Type.Point({}), color: LIGHT_COLOR, intensity: 0, range: LIGHT_RANGE, active: false })
  }

  /** The look for an act: 0 = the boss as built (every add-on off), 1 = Act II, 2 = Act III (none of Act II's pieces:
   * the charred plating replaces them). With animate, a transformation. Into Act II (~1.3 s): a flash, the new pieces
   * grow and snap on one after another, a second flash, a heave and a puff of steam. Into Act III (~1.9 s): a flash
   * and a burst of embers, then the dark plating slams onto the machine piece by piece from the head out to the feet
   * (each red piece vanishes under its plate), a second flash and a heave at 1 s, and the glow ignites outward from the
   * core: core, chest, face, drum, legs, claws, each piece flashing white-hot as it catches, with the light and the
   * embers flaring. Pieces of a higher act shrink away. Without animate the look changes at once (act starts, Encore). */
  set(act: 0 | 1 | 2, animate = false): void {
    const before = this.act
    this.act = act
    if (act !== before) this.restyle()
    if (animate && act !== before) {
      this.anim = 0
      this.animTo = act
      for (const p of this.parts) p.k0 = Math.min(1, p.k)
      if (act > before) this.boss.hitFlash(0.12)
      if (act === 2) this.burst = 0.3
    } else {
      this.anim = -1
      for (const p of this.parts) {
        p.k = this.wants(p) ? 1 : 0
        p.f = 1
      }
    }
  }

  update(dt: number): void {
    this.clock += dt
    const b = this.boss
    let snapNow = false
    if (this.anim >= 0) {
      const was = this.anim
      this.anim += dt
      snapNow = was < SNAP_AT && this.anim >= SNAP_AT
      if (this.anim >= (this.animTo === 2 ? ANIM3_END : ANIM_END)) this.anim = -1
    }
    if (snapNow && this.act > 0) {
      b.hitFlash(0.1)
      b.recoil('body', this.act === 2 ? 0.32 : 0.25, point(0, 1, 0))
      this.burst = this.act === 2 ? 0.35 : 0.25
    }
    this.breathe()
    this.swing(dt)
    for (const p of this.parts) {
      const want = this.wants(p)
      const into3 = this.anim >= 0 && this.animTo === 2
      // growth: in a transformation each piece comes on after its delay; going away (or a gate closing) it shrinks
      // fast; an Act II piece waits for the Act III plate that covers it
      if (!want) {
        if (!(into3 && p.out !== undefined && this.anim < p.out)) p.k = Math.max(0, p.k - dt / (into3 ? 0.12 : 0.2))
        p.f = 1
      } else if (this.anim >= 0 && p.k0 < 1) {
        if (p.glow) p.k = this.anim >= p.delay ? 1 : 0
        else if (p.slam) {
          const u = (this.anim - p.delay) / SLAM_TIME
          p.k = u < 0 ? 0 : 1
          p.f = u < 0 ? 1 : u < 1 ? 1 + SLAM_OVER * (1 - u * u) : u < 1.6 ? 1 - 0.05 * Math.sin((Math.PI * (u - 1)) / 0.6) : 1
        } else p.k = p.k0 + (1 - p.k0) * snap((this.anim - p.delay) / GROW_TIME)
      } else {
        p.k = 1
        p.f = 1
      }
      const parentShown = VisibilityComponent.getOrNull(p.parent)?.visible !== false
      const shown = parentShown && p.k > 0.001
      if (shown !== p.shown) {
        p.shown = shown
        VisibilityComponent.createOrReplace(p.e, { visible: shown })
      }
      if (!shown) continue
      this.paint(p, into3)
      const k = p.k
      const f = p.f
      const s = p.grow === 'all' ? point(k * f, k * f, k * f) : p.grow === 'xy' ? point(k * f, k * f, 1) : point(1, k, 1)
      // write the transform only when it changes (getMutable marks it dirty for the renderer)
      const want3 = point(p.scale.x * s.x, p.scale.y * s.y, p.scale.z * s.z)
      const now = Transform.get(p.e).scale
      if (now.x !== want3.x || now.y !== want3.y || now.z !== want3.z) Transform.getMutable(p.e).scale = want3
      if (p.swing !== undefined) {
        const sp = this.springs[p.swing]
        Transform.getMutable(p.e).rotation = Quaternion.multiply(p.rot, Quaternion.fromEulerDegrees(sp.pitch, 0, sp.roll))
      }
    }
    this.particles(dt)
    this.lightUp()
  }

  private wants(p: AddOn): boolean {
    return this.act >= p.from && this.act <= p.to && (!p.gate || p.gate())
  }

  /** The add-on's material: the part's override if it has one (ghost, silhouette, flash, heat), else its own look. */
  private paint(p: AddOn, into3: boolean): void {
    const mods = GltfNodeModifiers.getOrNull(p.parent)?.modifiers ?? null
    if (mods) {
      if (mods !== p.applied) {
        p.applied = mods
        GltfNodeModifiers.createOrReplace(p.e, { modifiers: JSON.parse(JSON.stringify(mods)) })
      }
      return
    }
    let key: string | null = null
    let color = DARK
    let intensity = 0
    if (p.glow) {
      const g = this.breath[p.glow]
      // the ignition: the layer catches white-hot and settles into its breath
      const since = into3 && p.ignite !== undefined ? this.anim - p.ignite : 99
      const boost = since >= 0 && since < 0.7 ? 2.4 * Math.exp(-since / 0.25) : 0
      intensity = Math.round((g.i + boost) * 5) / 5
      const c = boost > 0.2 ? lerp3(g.c, Color3.create(1, 0.85, 0.6), Math.min(1, boost / 2.4)) : g.c
      color = c
      key = g.key + (boost > 0 ? ':' + intensity : '')
    } else if (into3 && p.ignite !== undefined && p.from === 2) {
      if (this.anim < p.ignite) key = 'dark'
      else if (this.anim < p.ignite + HOT_TIME) {
        key = 'hot'
        color = HOT
        intensity = 3
      }
    }
    if (key === p.applied) return
    p.applied = key
    if (key === null) GltfNodeModifiers.deleteFrom(p.e)
    else
      GltfNodeModifiers.createOrReplace(p.e, {
        modifiers: [
          {
            path: '',
            material: {
              material: {
                $case: 'pbr',
                pbr: { albedoColor: { r: color.r, g: color.g, b: color.b, a: 1 }, emissiveColor: color, emissiveIntensity: intensity, roughness: 1, metallic: 0 }
              }
            }
          }
        ]
      })
  }

  /** The furnace breathes: a slow swell and a quicker fall, travelling out from the core; dimmer while it is stunned,
   * dying as it collapses, hotter as it rears. Quantised so a layer's material changes only a few times a second. */
  private breathe(): void {
    if (this.act !== 2) return
    const b = this.boss
    const heat = (1 - 0.55 * b.stun) * (1 - 0.85 * b.collapse) * (1 + 0.3 * b.rear)
    for (const kind of Object.keys(GLOW) as Glow[]) {
      const g = GLOW[kind]
      const ph = (((this.clock - g.lag) / BREATH) % 1 + 1) % 1
      const swell = ph < 0.58 ? ph / 0.58 : 1 - (ph - 0.58) / 0.42 // in over 1.5 s, out over 1.1 s
      const lvl = Math.round(clamp(Math.pow(swell, 1.3) + noise(this.clock * 3, 1 + g.lag * 10) * 0.08, 0, 1) * 8) / 8
      const i = Math.round(mix(g.i0, g.i1, lvl) * heat * 5) / 5
      const br = this.breath[kind]
      br.i = i
      br.c = lerp3(g.lo, g.hi, lvl * Math.min(1, heat))
      br.key = kind + ':' + lvl + ':' + i
    }
  }

  /** The shreds and the chains hang like pendulums from their part: its acceleration throws them, a soft spring
   * brings them back. */
  private swing(dt: number): void {
    if (this.act < 2 || dt <= 0) return
    for (const [e, m] of this.motion) {
      const t = Transform.getOrNull(e)
      if (!t) continue
      const at = t.position
      if (m.last) {
        const vel = point((at.x - m.last.x) / dt, (at.y - m.last.y) / dt, (at.z - m.last.z) / dt)
        const raw = point((vel.x - m.vel.x) / dt, (vel.y - m.vel.y) / dt, (vel.z - m.vel.z) / dt)
        m.vel = vel
        const k = 1 - Math.exp(-dt * 10)
        m.accel = point(m.accel.x + (raw.x - m.accel.x) * k, m.accel.y + (raw.y - m.accel.y) * k, m.accel.z + (raw.z - m.accel.z) * k)
      }
      m.last = { x: at.x, y: at.y, z: at.z }
    }
    this.springs.forEach((sp, i) => {
      const t = Transform.getOrNull(sp.parent)
      const m = this.motion.get(sp.parent)
      if (!t || !m) return
      const q = t.rotation
      const local = Vector3.rotate(m.accel, Quaternion.create(-q.x, -q.y, -q.z, q.w))
      const w = Math.PI * 2 * sp.hz,
        zeta = sp.heavy ? 0.3 : 0.22
      const r = (sp.yaw * Math.PI) / 180
      // components along the piece's outward normal and its width, in the part's frame
      const out = local.x * Math.sin(r) + local.z * Math.cos(r)
      const side = local.x * Math.cos(r) - local.z * Math.sin(r)
      const g = 9.8 + clamp(local.y, -6, 12)
      // a pendulum lags its support: pushed along +z, the bottom swings to -z (+pitch); pushed to +x, it swings to -x
      // (-roll). A shred is kept off the drum right behind it; a chain swings freely, heavier and with less flutter.
      const flutter = (Math.sin(this.clock * 1.6 + i * 2.1) * 2.5 + Math.sin(this.clock * 2.9 + i) * 1.2) * (sp.heavy ? 0.4 : 1)
      const pitchT = clamp((Math.atan2(out, g) * 180) / Math.PI + flutter, sp.heavy ? -30 : -35, sp.heavy ? 30 : 8)
      const rollT = clamp((-Math.atan2(side, g) * 180) / Math.PI, sp.heavy ? -22 : -30, sp.heavy ? 22 : 30)
      sp.pv += ((pitchT - sp.pitch) * w * w - sp.pv * 2 * zeta * w) * dt
      sp.pitch = clamp(sp.pitch + sp.pv * dt, -40, sp.heavy ? 35 : 10)
      sp.rv += ((rollT - sp.roll) * w * w - sp.rv * 2 * zeta * w) * dt
      sp.roll = clamp(sp.roll + sp.rv * dt, -35, 35)
    })
  }

  /** The steam emitter's look: Act II white steam (a cone up out of the middle pipe), Act III dark smoke. */
  private steamLook() {
    const smoke = this.act === 2
    return smoke
      ? {
          lifetime: 2.4,
          maxParticles: SMOKE_MAX,
          gravity: -0.06,
          initialSize: { start: 0.6, end: 1.0 },
          sizeOverTime: { start: 0.8, end: 2.8 },
          initialVelocitySpeed: { start: 1.2, end: 2.2 },
          limitVelocity: { speed: 1.3, dampen: 0.25 },
          initialColor: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.85, 0.85, 0.85, 1) },
          colorOverTime: { start: Color4.create(0.3, 0.17, 0.12, 0.78), end: Color4.create(0.07, 0.06, 0.06, 0) },
          texture: { src: 'assets/fx/dust.png' },
          blendMode: PBParticleSystem_BlendMode.PSB_ALPHA,
          billboard: true,
          shape: ParticleSystem.Shape.Cone({ angle: 20, radius: 0.3 }),
          simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD
        }
      : {
          lifetime: 1.6,
          maxParticles: STEAM_MAX,
          gravity: -0.1,
          initialSize: { start: 0.5, end: 0.85 },
          sizeOverTime: { start: 0.7, end: 2.6 },
          initialVelocitySpeed: { start: 2.4, end: 3.8 },
          limitVelocity: { speed: 1.4, dampen: 0.2 },
          initialColor: { start: Color4.create(0.93, 0.95, 0.97, 0.55), end: Color4.create(0.86, 0.9, 0.93, 0.45) },
          colorOverTime: { start: Color4.create(0.93, 0.95, 0.97, 0.55), end: Color4.create(0.8, 0.84, 0.88, 0) },
          texture: { src: 'assets/fx/glow.png' },
          blendMode: PBParticleSystem_BlendMode.PSB_ALPHA,
          billboard: true,
          shape: ParticleSystem.Shape.Cone({ angle: 16, radius: 0.4 }),
          simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD
        }
  }
  private restyle(): void {
    const smoke = this.act === 2
    if (smoke === this.smokeLook) return
    this.smokeLook = smoke
    Object.assign(ParticleSystem.getMutable(this.steam), this.steamLook(), { rate: 0 })
    this.steamRate = 0
    this.emberHop.phase = 1
    this.smokeHop.phase = 1
  }

  private particles(dt: number): void {
    const b = this.boss
    // on stage: not in the shadow play, not stowed behind the curtain (the heart only hides when it is stowed)
    const live = b.mode !== 'hang' && VisibilityComponent.getOrNull(b.heart)?.visible !== false
    this.burst = Math.max(0, this.burst - dt)
    let steam = 0
    let embers = 0
    if (live && this.act === 1) {
      // Act II steam: a low hiss and a puff every couple of seconds
      this.puffT -= dt
      if (this.puffT <= 0) {
        this.puffT = 1.6 + Math.random() * 1.0
        this.puffLeft = 0.3
      }
      this.puffLeft = Math.max(0, this.puffLeft - dt)
      steam = this.burst > 0 ? 140 : this.puffLeft > 0 ? 60 : 6
      const at = onPart(b.thoraxPart, STEAM_AT)
      const t = Transform.getOrNull(b.thoraxPart)
      if (at && t) {
        const tr = Transform.getMutable(this.steam)
        tr.position = at
        tr.rotation = Quaternion.multiply(t.rotation, UP)
      }
    } else if (live && this.act === 2) {
      const into3 = this.anim >= 0 && this.animTo === 2
      // dark before the glow ignites, then flaring; a stunned machine smokes more and sparks less, a dying one smokes
      const lit = !into3 || this.anim >= 1.1
      const eg = (lit ? 1 : 0.25) * (1 - 0.5 * b.stun) * (1 - 0.85 * b.collapse) * (b.rushing ? 1.3 : 1)
      const sg = (1 + 0.6 * b.stun) * (1 + 0.8 * b.collapse)
      embers = this.hop(this.embers, this.emberHop, this.emberSites, EMBER_DWELL, dt, (k) => (this.burst > 0 && k === 'core' ? 420 : EMBER_SITE[k].rate * eg), true)
      steam = this.hop(this.steam, this.smokeHop, this.smokeSites, SMOKE_DWELL, dt, (k) => (this.burst > 0 && (k === 'core' || k === 'stack') ? 110 : SMOKE_SITE[k].rate * sg), false)
    }
    if (steam !== this.steamRate) {
      this.steamRate = steam
      ParticleSystem.getMutable(this.steam).rate = steam
    }
    if (embers !== this.embersRate) {
      this.embersRate = embers
      ParticleSystem.getMutable(this.embers).rate = embers
    }
  }

  /** One hopping emitter: it dwells on a spot (following it as it moves), turns off for a tick, moves to the next spot
   * the next tick and turns back on the tick after, so nothing is emitted along the jump. During a burst it stays on
   * the core. Returns the rate to set this tick. */
  private hop(e: Entity, h: Hop, sites: Site[], dwell: number, dt: number, rate: (k: SiteKind) => number, ember: boolean): number {
    const site = sites[h.i]
    const at = (u: number) => (site.kind === 'knee' ? this.knees[h.knee]() : site.at(u))
    if (h.phase === 0) {
      h.t -= dt
      const pinned = this.burst > 0 && (site.kind === 'core' || site.kind === 'stack')
      if (h.t > 0 || pinned) {
        const p = at(clamp(1 - h.t / dwell, 0, 1))
        if (p) Transform.getMutable(e).position = p
        return p ? Math.round(rate(site.kind)) : 0
      }
      h.phase = 1
      return 0
    }
    if (h.phase === 1) {
      // the next spot (to the core at once in a burst); a knee spot takes the next knee in turn
      h.i = this.burst > 0 ? Math.max(0, sites.findIndex((s) => s.kind === 'core')) : (h.i + 1) % sites.length
      if (sites[h.i].kind === 'knee') h.knee = (h.knee + 3) % this.knees.length
      const next = sites[h.i]
      const p = next.kind === 'knee' ? this.knees[h.knee]() : next.at(0)
      if (p) Transform.getMutable(e).position = p
      const ps = ParticleSystem.getMutable(e)
      const look = ember ? EMBER_SITE[next.kind] : SMOKE_SITE[next.kind]
      ps.initialSize = { start: look.size[0], end: look.size[1] }
      ps.initialVelocitySpeed = { start: look.speed[0], end: look.speed[1] }
      if (ember) {
        ps.shape = ParticleSystem.Shape.Sphere({ radius: look.radius })
        ps.initialColor = { start: EMBER_SITE[next.kind].tint, end: Color4.create(1, 1, 1, 1) }
      } else ps.shape = ParticleSystem.Shape.Cone({ angle: 20, radius: look.radius })
      h.phase = 2
      return 0
    }
    h.phase = 0
    h.t = dwell
    return 0
  }

  /** The core light breathes with the core's glow (Act III only): a flash at the start of the transformation, dark
   * until the glow ignites, then flaring and settling. */
  private lightUp(): void {
    if (!CORE_LIGHT) return
    const b = this.boss
    const live = this.act === 2 && b.mode !== 'hang' && VisibilityComponent.getOrNull(b.heart)?.visible !== false
    let i = 0
    if (live) {
      const into3 = this.anim >= 0 && this.animTo === 2
      const g = this.breath.core
      const lvl = (g.i - GLOW.core.i0 * 0.4) / (GLOW.core.i1 - GLOW.core.i0 * 0.4)
      i = 14000 + 32000 * clamp(lvl, 0, 1.3)
      if (into3) {
        if (this.anim < 0.15) i = 90000
        else if (this.anim < 1.1) i = 0
        else i += 60000 * Math.exp(-(this.anim - 1.1) / 0.3)
      }
    }
    i = Math.round(i / 1000) * 1000
    if (i === this.lightI) return
    const L = LightSource.getMutable(this.light)
    if ((i > 0) !== (this.lightI > 0)) L.active = i > 0
    L.intensity = i
    this.lightI = i
  }
}
