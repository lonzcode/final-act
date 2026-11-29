// The clockwork theatre: an aisle between the stalls, a raised stage behind a proscenium, a translucent curtain the
// Stagemaster's shadow shows through, the fly gallery it hangs from and a painted backdrop that backlights it. The
// models carry the looks; invisible boxes are the colliders. The venue also runs the lights, the sky's clock, the
// curtain, the last bell and the arena's walls.
import {
  AvatarModifierArea,
  AvatarModifierType,
  ColliderLayer,
  ColorGradient,
  engine,
  EnvironmentFog,
  EasingFunction,
  Entity,
  LightSource,
  MeshCollider,
  MeshRenderer,
  Skybox,
  SkyboxTime,
  Sun,
  Transform,
  Tween
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { clamp, point, Point } from '../core/math'
import { block, empty, model, show, tint } from '../core/mesh'
import * as C from './palette'

export const SIZE = 48
/** The scene runs 64 m deep (3 x 4 parcels); SIZE is only its width. */
export const DEPTH = 64
const CHANDELIER_Y = 25.0
const ENVIRONMENT = true // Skybox / Sun / EnvironmentFog overrides
export const FLOOR = 0.1
export const STAGE = 1.3
export const STAGE_FRONT = 19.5
export const STAGE_BACK = 43.4
export const STAGE_X0 = 5
export const STAGE_X1 = 43
export const RAMP = { x0: 20.5, x1: 27.5, z0: 15, z1: STAGE_FRONT }
export const SPAWN = point(24, 0.15, 3)
export const STAND = point(24, FLOOR, 13.4)
export const BELL = point(24, 2.5, 18.7)
export const CURTAIN_Z = 20.3
export const RAIL_Y = 12.6
export const RAIL_Z = [26.2, 35.4]
/** For ACT III the hang rails fly out with the cloths, RIG_LIFT metres up under the grid, so the machinery over the
 *  stage does not block the view. `rig.lift` is how far up they are; the Stagemaster's carriage and the puppets'
 *  strings follow it. */
export const RIG_LIFT = 11
const grad = (r: number, g: number, b: number): ColorGradient => ({ keys: [{ time: 0, color: Color4.create(r, g, b, 1) }] })
export const rig = { lift: 0 }
const BACKDROP_Z = 43.6
const CURTAIN_H = 15.6

type Surface = (p: Point) => number | undefined
const extraSurfaces: Surface[] = []

/** Lets an act add a walkable surface (revolving stage, fallen letters) to the height lookup. */
export function addSurface(s: Surface): void {
  extraSurfaces.push(s)
}

/** Height of the walkable surface under p: used to tell standing from jumping and to land plunges. */
export function support(p: Point): number {
  let top = FLOOR
  // the boards behind the backdrop (to z 63.4) are stage too: Act III's arena reaches back there
  if (p.x >= STAGE_X0 && p.x <= STAGE_X1 && p.z >= STAGE_FRONT - 0.2 && p.z <= BACK_BOARDS && p.y >= STAGE - 0.7) top = STAGE
  if (p.x >= RAMP.x0 && p.x <= RAMP.x1 && p.z >= RAMP.z0 && p.z <= RAMP.z1)
    top = Math.max(top, FLOOR + ((p.z - RAMP.z0) / (RAMP.z1 - RAMP.z0)) * (STAGE - FLOOR))
  for (const s of extraSurfaces) {
    const h = s(p)
    if (h !== undefined && p.y >= h - 0.7) top = Math.max(top, h)
  }
  return top
}


/** Keeps a glide or a landing inside the playable room. */
export function clampToRoom(p: Point): Point {
  return point(clamp(p.x, 2.2, SIZE - 2.2), p.y, clamp(p.z, 1.6, STAGE_BACK - 0.8))
}
/** The fight's arena on the boards. Invisible walls hold the player in it while the duel runs (Venue.setArena); the
 *  Stagemaster's attacks reach all of it. */
export const ARENA = { x0: 7, x1: 41, z0: 20.4, z1: 40.6 }
/** The arena's back edge: at the backdrop, or, with the cloths flown out in Act III, back towards the clockwork (the
 *  boards go on to z 63; the machine wall stands at 62.2). */
export const ARENA_Z1 = { closed: 40.6, open: 59 }
/** where the boards end, behind the backdrop */
const BACK_BOARDS = 63.4
export function clampToArena(p: Point): Point {
  return point(clamp(p.x, ARENA.x0 + 0.6, ARENA.x1 - 0.6), p.y, clamp(p.z, ARENA.z0 + 0.6, ARENA.z1 - 0.6))
}
export const inArena = (p: Point) => p.x > ARENA.x0 && p.x < ARENA.x1 && p.z > ARENA.z0 && p.z < ARENA.z1
const WALL_H = 10

/** A collider with nothing drawn: the models carry the looks. Physics + pointer on the same box also stops the
 * third-person camera (the Explorer pulls the camera in front of such geometry), so it cannot slip behind walls. */
export const CAMERA_BLOCK = ColliderLayer.CL_PHYSICS | ColliderLayer.CL_POINTER
function solid(center: Point, size: Point): Entity {
  const e = empty(center)
  Transform.getMutable(e).scale = size
  MeshCollider.setBox(e, CAMERA_BLOCK)
  return e
}

/** The theatre's static models, authored in scene coordinates; 'backstage' dresses the back half of the stage that
 *  Act III opens up. */
const STATIC_MODELS = ['house', 'carpet', 'stalls', 'proscenium', 'stage', 'flies', 'valance', 'valance-trim', 'boxdolls', 'machine', 'backstage']
/** The painted cloths that fly out for ACT III, revealing the clockwork behind them. */
const CLOTHS = ['backdrop', 'flat-1', 'flat-2', 'flat-2b', 'flat-3']
const DIAL = point(24, 15.5, 61.55)
const GEAR_SPOTS: [string, Point, number][] = [
  ['a', point(8.5, 8.0, 61.0), 7],
  ['a', point(40.0, 25.0, 61.0), -7],
  ['b', point(39.5, 8.5, 60.6), -10.5],
  ['b', point(10.0, 24.5, 60.6), 10.5],
  ['c', point(17.5, 26.5, 60.2), -16],
  ['c', point(31.0, 4.5, 60.2), 16],
  ['c', point(30.5, 27.0, 60.2), 16]
]
/** Stage light colours per act: warm keys and cool rims; rose and violet on the turntable; coral and red at the end. */
const ACT_LIGHT = [
  { key: Color3.create(1, 0.86, 0.68), rim: Color3.create(0.42, 0.86, 0.9), keyI: 70000, rimI: 65000 },
  { key: Color3.create(1, 0.8, 0.74), rim: Color3.create(0.62, 0.55, 1), keyI: 70000, rimI: 75000 },
  // Act III's black-iron form: a dimmer smoky amber key keeps the armour black so its cracks burn, and a blood-red
  // rim from upstage outlines the silhouette
  { key: Color3.create(0.9, 0.55, 0.38), rim: Color3.create(1, 0.16, 0.1), keyI: 55000, rimI: 100000 }
]

export class Venue {
  /** the backdrop's collider (out of the way while the cloths are flown out) */
  private backdropWall: Entity | undefined
  /** the arena's four invisible walls (physics only, so the camera passes through them) */
  private walls: Entity[] = []
  private arenaOn = false
  get arenaUp(): boolean {
    return this.arenaOn
  }
  setArena(on: boolean): void {
    if (on === this.arenaOn) return
    this.arenaOn = on
    if (this.walls.length === 0) {
      const T = 0.4
      const mk = (cx: number, cz: number, sx: number, sz: number) => {
        const e = engine.addEntity()
        Transform.create(e, { position: point(cx, -40, cz), scale: point(sx, WALL_H, sz) })
        MeshCollider.setBox(e, ColliderLayer.CL_PHYSICS)
        return e
      }
      const { x0, x1, z0, z1 } = ARENA
      this.walls = [
        mk((x0 + x1) / 2, z0 - T / 2, x1 - x0 + 2 * T, T),
        mk((x0 + x1) / 2, z1 + T / 2, x1 - x0 + 2 * T, T),
        mk(x0 - T / 2, (z0 + z1) / 2, T, z1 - z0),
        mk(x1 + T / 2, (z0 + z1) / 2, T, z1 - z0)
      ]
    }
    this.placeWalls()
    // the fight runs on each player's own screen, so another visitor would walk through it: while the arena is up no
    // avatar is drawn on the stage (the player's own is hidden under the role's body anyway); visitors in the stalls
    // stay in sight, as the audience
    if (!this.stageMask) {
      this.stageMask = engine.addEntity()
      Transform.create(this.stageMask, { position: point(24, STAGE + 6, (STAGE_FRONT + BACK_BOARDS) / 2) })
    }
    if (on)
      AvatarModifierArea.createOrReplace(this.stageMask, {
        area: point(STAGE_X1 - STAGE_X0 + 2, 14, BACK_BOARDS - STAGE_FRONT + 1),
        // the name tags go too, or a hidden visitor's tag would float over the fight
        modifiers: [AvatarModifierType.AMT_HIDE_AVATARS, AvatarModifierType.AMT_HIDE_NAMETAGS],
        excludeIds: []
      })
    else AvatarModifierArea.deleteFrom(this.stageMask)
  }
  private stageMask: Entity | undefined
  /** Places the walls for the arena's current depth (deeper in Act III): up while the arena is on, out of the way
   *  below the floor otherwise. */
  private placeWalls(): void {
    if (this.walls.length !== 4) return
    const T = 0.4
    const { x0, x1, z0, z1 } = ARENA
    const y = this.arenaOn ? STAGE + WALL_H / 2 : -40
    const set = (w: Entity, cx: number, cz: number, sx: number, sz: number) => {
      const t = Transform.getMutable(w)
      t.position = point(cx, y, cz)
      t.scale = point(sx, WALL_H, sz)
    }
    set(this.walls[0], (x0 + x1) / 2, z0 - T / 2, x1 - x0 + 2 * T, T)
    set(this.walls[1], (x0 + x1) / 2, z1 + T / 2, x1 - x0 + 2 * T, T)
    set(this.walls[2], x0 - T / 2, (z0 + z1) / 2, T, z1 - z0)
    set(this.walls[3], x1 + T / 2, (z0 + z1) / 2, T, z1 - z0)
  }
  /** The arena reaches back to the clockwork (Act III) or stops at the backdrop. */
  private setDepth(open: boolean): void {
    ARENA.z1 = open ? ARENA_Z1.open : ARENA_Z1.closed
    if (this.backdropWall) Transform.getMutable(this.backdropWall).position = open ? point(24, -60, BACKDROP_Z) : point(24, 12, BACKDROP_Z)
    this.placeWalls()
  }
  /** An invisible wall on the curtain line, between the proscenium pillars and up to the flies, so nobody gets behind
   *  the curtain while the house waits (title, programme) and the shadow play runs; the apron and the bell in front of
   *  the cloth stay reachable. The camera stops at it too, so it does not end up behind the cloth either. game.ts go()
   *  raises and drops it with the phase. */
  private stageGate: Entity | undefined
  private gateOn = false
  closeStage(on: boolean): void {
    if (on === this.gateOn) return
    this.gateOn = on
    const h = 27 - STAGE // from the boards to the flies
    if (!this.stageGate) this.stageGate = solid(point(24, -60, CURTAIN_Z), point(STAGE_X1 - STAGE_X0, h, 0.3))
    Transform.getMutable(this.stageGate).position = on ? point(24, STAGE + h / 2, CURTAIN_Z) : point(24, -60, CURTAIN_Z)
  }
  readonly curtain: Entity
  readonly backdrop: Entity
  readonly stand: Entity
  readonly bell: Entity
  readonly bellYoke: Entity
  private readonly beams: Entity
  private readonly cloths: Entity[] = []
  private readonly pendulum: Entity
  private readonly hands: [Entity, Entity]
  private machineOut = false
  private readonly rails: Entity
  private railsTo = 0
  private midnight = -1
  private readonly dome: Entity
  private act = -1
  private clock = 0
  private readonly trim: Entity
  private readonly backlight: Entity
  private readonly stageLights: Entity[] = []
  private readonly houseLights: Entity[] = []
  private curtainUp = false
  private bellSwing = 0
  private bellTime = 0

  constructor() {
    SkyboxTime.createOrReplace(engine.RootEntity, { fixedTime: 72000 }) // the house waits at 20:00 (see showClock)
    for (const name of STATIC_MODELS) model('th-' + name)
    this.dome = model('th-dome') // a model of its own: it opens to the real sky at midnight
    for (const name of CLOTHS) this.cloths.push(model('th-' + name))
    this.rails = model('th-rails')
    for (const [g, at, speed] of GEAR_SPOTS) Tween.setRotateContinuous(model('th-gear-' + g, at), Quaternion.fromEulerDegrees(0, 0, speed > 0 ? 90 : -90), Math.abs(speed))
    this.hands = [model('th-hand-h', DIAL), model('th-hand-m', point(DIAL.x, DIAL.y, DIAL.z - 0.12))]
    this.pendulum = model('th-pendulum', point(24, 28.5, 61.2))
    this.beams = model('th-beams')
    model('th-chandelier', point(24, CHANDELIER_Y, 11.0))
    // What the avatar stands on and bumps into (all drawn by the models above).
    solid(point(SIZE / 2, FLOOR / 2, 32), point(SIZE, FLOOR, 64))
    solid(point((STAGE_X0 + STAGE_X1) / 2, STAGE / 2, (STAGE_FRONT + BACKDROP_Z) / 2), point(STAGE_X1 - STAGE_X0, STAGE, BACKDROP_Z - STAGE_FRONT))
    for (const side of [-1, 1]) {
      for (let row = 0; row < 4; row++) solid(point(24 + side * 10.2, 0.6, 4.2 + row * 2.3 - 0.05), point(14.4, 1.2, 0.9)) // seat rows
      solid(point(24 + side * 12.0, 0.6, 15.15), point(16.5, 1.2, 0.35)) // orchestra pit rail
      solid(point(24 + side * 21.0, 9.5, 19.75), point(4.0, 19, 1.7)) // proscenium pillars
      solid(point(24 + side * 19.1, 6, 31.8), point(0.3, 12, 24.6)) // the wings stay behind the masking
      solid(point(24 + side * 23.7, 12, 9.8), point(0.6, 24, 19.6)) // house walls
    }
    // the boards behind the backdrop carry the avatar too (the stage's collider above ends at the backdrop)
    solid(point((STAGE_X0 + STAGE_X1) / 2, STAGE / 2, (BACKDROP_Z + BACK_BOARDS) / 2), point(STAGE_X1 - STAGE_X0, STAGE, BACK_BOARDS - BACKDROP_Z))
    this.backdropWall = solid(point(24, 12, BACKDROP_Z), point(38, 24, 0.3)) // the backdrop line (the camera stops at the cloth too); out of the way in Act III
    solid(point(24, 27, 31.5), point(46, 0.4, 25)) // the flies: keeps the camera under the grid
    solid(point(24, 12, 0.3), point(48, 24, 0.6))
    // Ramp from the aisle up to the apron (a slope: steps would catch the avatar).
    const rise = STAGE - FLOOR,
      run = RAMP.z1 - RAMP.z0,
      slope = Math.atan2(rise, run),
      thick = 0.3
    const ramp = empty(point(24, FLOOR + rise / 2 - (thick / 2) * Math.cos(slope), RAMP.z0 + run / 2 + (thick / 2) * Math.sin(slope)))
    const t = Transform.getMutable(ramp)
    t.rotation = Quaternion.fromEulerDegrees((-slope * 180) / Math.PI, 0, 0)
    t.scale = point(RAMP.x1 - RAMP.x0, thick, Math.hypot(rise, run))
    MeshRenderer.setBox(ramp)
    MeshCollider.setBox(ramp, CAMERA_BLOCK)
    tint(ramp, C.VELVET, 0.25)
    // The house curtain (translucent jade velvet: the shadow play shows through it) with its gold fringe.
    this.curtain = model('th-curtain', point(24, STAGE + CURTAIN_H / 2, CURTAIN_Z))
    this.trim = model('th-curtain-trim')
    Transform.getMutable(this.trim).parent = this.curtain
    // The shadow-play screen: a lit amber cloth in front of the painted night, flown out at the reveal.
    this.backdrop = block(point(24, STAGE + 10.7, BACKDROP_Z - 1.05), point(STAGE_X1 - STAGE_X0, 21.4, 0.05), C.AMBER, 2.4) // in front of the flats too
    // Prompter's stand with the bell hammer resting on it, and the last bell on its rope above the ramp.
    this.stand = model('th-stand', point(STAND.x, FLOOR, STAND.z))
    // The last bell hangs on a rope from the proscenium header, out of everyone's way once it has rung.
    this.bellYoke = block(point(BELL.x, (BELL.y + 16.9) / 2, BELL.z), point(0.05, 16.9 - BELL.y, 0.05), C.STRING, 0.2)
    this.bell = model('th-bell', BELL)
    // Environment: a dim teal ambient (the sky colours are the ambient light), a faint warm haze for depth, the
    // sun turned low (the roof hides it anyway). The paint carries the look; the lights below are accents.
    const k = (r: number, g: number, b: number): ColorGradient => ({ keys: [{ time: 0, color: Color4.create(r, g, b, 1) }] })
    if (ENVIRONMENT) Skybox.createOrReplace(engine.RootEntity, {
      skyColors: { zenith: k(0.16, 0.24, 0.28), horizon: k(0.24, 0.2, 0.18), nadir: k(0.1, 0.1, 0.12), rim: k(0.3, 0.22, 0.16) },
      clouds: { opacity: 0 },
      stars: { brightness: 2 }
    })
    if (ENVIRONMENT) Sun.createOrReplace(engine.RootEntity, { visible: false, intensity: 0.25, color: k(1, 0.8, 0.6), direction: Vector3.create(0.15, -0.8, 0.6) })
    if (ENVIRONMENT) EnvironmentFog.createOrReplace(engine.RootEntity, { color: k(0.16, 0.14, 0.13), density: 0.006 })
    // Lights (8 at most, the phone budget): the shadow-play backlight; the chandelier and a lobby fill for the house;
    // three warm keys from the front-of-house bridge and two cool rims from upstage for the performance.
    this.backlight = empty(point(24, 12, 41))
    LightSource.create(this.backlight, { type: LightSource.Type.Point({}), color: C.AMBER, intensity: 90000, range: 26 })
    for (const [at, intensity, range] of [
      [point(24, CHANDELIER_Y - 4.6, 11), 26000, 20],
      [point(24, 6, 3.5), 8000, 12]
    ] as const) {
      const h = empty(at)
      LightSource.create(h, { type: LightSource.Type.Point({}), color: Color3.create(1, 0.8, 0.58), intensity, range })
      this.houseLights.push(h)
    }
    for (const x of [12, 24, 36]) {
      const s = empty(point(x, 17, 17.5))
      Transform.getMutable(s).rotation = Quaternion.fromEulerDegrees(48, x === 24 ? 0 : x < 24 ? 18 : -18, 0)
      LightSource.create(s, { type: LightSource.Type.Spot({ innerAngle: 30, outerAngle: 56 }), color: Color3.create(1, 0.86, 0.68), intensity: 70000, range: 36, active: false, shadow: x === 24 })
      this.stageLights.push(s)
    }
    for (const x of [7, 41]) {
      const s = empty(point(x, 14.5, 41.5))
      Transform.getMutable(s).rotation = Quaternion.lookRotation(Vector3.normalize(Vector3.create(24 - x, -10, 30 - 41.5)))
      LightSource.create(s, { type: LightSource.Type.Spot({ innerAngle: 26, outerAngle: 50 }), color: Color3.create(0.42, 0.86, 0.9), intensity: 65000, range: 34, active: false })
      this.stageLights.push(s)
    }
  }

  /** The shadow play: curtain down, amber backdrop and backlight, house lights up. */
  resetShow(): void {
    this.curtainUp = false
    Tween.deleteFrom(this.curtain)
    Transform.getMutable(this.curtain).position = point(24, STAGE + CURTAIN_H / 2, CURTAIN_Z)
    this.showCurtain(true)
    show(this.bell, true)
    show(this.bellYoke, true)
    // back down on its rope for the next show (it rose into the flies when it was struck)
    this.rise = -1
    this.bellSwing = 0
    Transform.getMutable(this.bell).position = BELL
    Transform.getMutable(this.bell).rotation = Quaternion.Identity()
    const yoke = Transform.getMutable(this.bellYoke)
    yoke.position = point(BELL.x, (BELL.y + 16.9) / 2, BELL.z)
    yoke.rotation = Quaternion.Identity()
    yoke.scale = point(0.05, 16.9 - BELL.y, 0.05)
    show(this.backdrop, true)
    tint(this.backdrop, C.AMBER, 2.4)
    show(this.beams, false)
    this.showMachine(false, false)
    this.midnight = -1
    show(this.dome, true)
    this.showClock(false)
    this.finalMinute(false)
    this.setAct(0)
    LightSource.getMutable(this.backlight).active = true
    for (const s of this.stageLights) LightSource.getMutable(s).active = false
    for (const h of this.houseLights) LightSource.getMutable(h).active = true
  }
  /** The last bell has rung: the curtain flies out and the painted night replaces the backlight. */
  raiseCurtain(): void {
    if (this.curtainUp) return
    this.curtainUp = true
    const from = Transform.get(this.curtain).position
    Tween.createOrReplace(this.curtain, {
      mode: Tween.Mode.Move({ start: from, end: point(from.x, from.y + CURTAIN_H + 1.5, from.z) }),
      duration: 2800,
      easingFunction: EasingFunction.EF_EASEINQUAD
    })
  }
  /** The real curtain comes down (the end of the show), from wherever it is. */
  lowerCurtain(seconds = 2.4): void {
    this.curtainUp = false
    this.showCurtain(true)
    const down = point(24, STAGE + CURTAIN_H / 2, CURTAIN_Z)
    Tween.createOrReplace(this.curtain, {
      mode: Tween.Mode.Move({ start: point(down.x, down.y + CURTAIN_H + 1.5, down.z), end: down }),
      duration: seconds * 1000,
      easingFunction: EasingFunction.EF_EASEOUTBOUNCE
    })
  }
  /** House lights up for the curtain call: warm stage and stalls, the backdrop glowing amber again. */
  curtainCall(): void {
    show(this.backdrop, false)
    show(this.beams, true)
    for (const s of this.stageLights) LightSource.getMutable(s).active = true
    for (const h of this.houseLights) LightSource.getMutable(h).active = true
  }
  dimForPerformance(): void {
    show(this.backdrop, false)
    show(this.beams, true)
    LightSource.getMutable(this.backlight).active = false
    for (const s of this.stageLights) LightSource.getMutable(s).active = true
    for (const h of this.houseLights) LightSource.getMutable(h).active = false
  }
  hideCurtain(): void {
    this.showCurtain(false)
    // the last bell has done its work: unless it is still rising into the flies (ringBell), it is put away
    if (this.rise < 0) {
      show(this.bell, false)
      show(this.bellYoke, false)
    }
  }
  /** ACT III: the painted cloths fly out and the theatre's clockwork shows (instantly for an Encore). */
  showMachine(on: boolean, animate = true): void {
    if (on === this.machineOut) return
    this.machineOut = on
    for (const e of this.cloths) {
      Tween.deleteFrom(e)
      const up = point(0, 26, 0),
        down = point(0, 0, 0)
      if (animate)
        Tween.createOrReplace(e, { mode: Tween.Mode.Move({ start: on ? down : up, end: on ? up : down }), duration: 2600, easingFunction: EasingFunction.EF_EASEINQUAD })
      else Transform.getMutable(e).position = on ? up : down
    }
    this.railsTo = on ? RIG_LIFT : 0
    if (!animate) this.setLift(this.railsTo)
    this.setDepth(on) // the stage behind joins the arena
    const b = Transform.getMutable(this.backlight)
    // in Act III the backlight hangs lower and nearer, so it reaches the boards of the back half (part of the arena);
    // unlit, the wood would take the night's teal
    b.position = on ? point(24, 8.5, 50) : point(24, 12, 41)
    const l = LightSource.getMutable(this.backlight)
    l.active = on
    l.range = on ? 24 : 26
    l.intensity = on ? 70000 : 90000
  }
  /** The final blow: the master clock reaches midnight. Decentraland's own clock turns to 00:00 with it, and the dome
   *  over the house opens on the night sky (stars on). */
  strikeMidnight(): void {
    this.midnight = 0
    SkyboxTime.createOrReplace(engine.RootEntity, { fixedTime: 0 })
    show(this.dome, false)
    this.finalMinute(false)
  }
  /** The show runs at 23:59 on Decentraland's clock (the house waits at 20:00). */
  showClock(on: boolean): void {
    SkyboxTime.createOrReplace(engine.RootEntity, { fixedTime: on ? 86340 : 72000 })
  }
  /** The final minute of Act III: a blood-red haze and the rims driven hot. */
  finalMinute(on: boolean): void {
    if (ENVIRONMENT)
      EnvironmentFog.createOrReplace(engine.RootEntity, { color: grad(on ? 0.24 : 0.16, on ? 0.06 : 0.14, on ? 0.05 : 0.13), density: on ? 0.014 : 0.006 })
    const a = ACT_LIGHT[Math.max(0, Math.min(2, this.act))]
    this.stageLights.forEach((s, i) => {
      if (i >= 3) LightSource.getMutable(s).intensity = on ? a.rimI * 1.6 : a.rimI
    })
  }
  /** Stage light colours for the act being played. */
  setAct(phase: number): void {
    if (phase === this.act) return
    this.act = phase
    const a = ACT_LIGHT[Math.max(0, Math.min(2, phase))]
    this.stageLights.forEach((s, i) => {
      const l = LightSource.getMutable(s)
      l.color = i < 3 ? a.key : a.rim
      l.intensity = i < 3 ? a.keyI : a.rimI
    })
  }
  private showCurtain(on: boolean): void {
    show(this.curtain, on)
    show(this.trim, on)
  }
  /** Struck: the bell swings, then rises on its shortening rope into the flies and is put away there. */
  ringBell(): void {
    this.bellSwing = 1
    this.bellTime = 0
    this.rise = 0
  }
  private rise = -1
  private setLift(y: number): void {
    rig.lift = y
    Transform.getMutable(this.rails).position = point(0, y, 0)
  }
  update(dt: number): void {
    this.clock += dt
    // the rails fly out a little behind the cloths (about 3 s), and come back in for the next show
    if (rig.lift !== this.railsTo) {
      const step = dt * (RIG_LIFT / 2.6)
      this.setLift(rig.lift < this.railsTo ? Math.min(this.railsTo, rig.lift + step * (0.3 + rig.lift / RIG_LIFT)) : Math.max(this.railsTo, rig.lift - step * 1.5))
    }
    Transform.getMutable(this.pendulum).rotation = Quaternion.fromEulerDegrees(0, 0, Math.sin(this.clock * Math.PI * 0.5) * 9)
    // 11:59, the minute hand nudging forward each second; at midnight both hands sweep up to 12
    const tick = Math.min(1, (this.clock % 1) * 6)
    let minute = 354 + Math.sin(tick * Math.PI) * 1.2,
      hour = 359.5
    if (this.midnight >= 0) {
      this.midnight += dt
      const k = Math.min(1, this.midnight / 0.8)
      minute = 354 + 6 * k * k
      hour = 359.5 + 0.5 * k
    }
    Transform.getMutable(this.hands[0]).rotation = Quaternion.fromEulerDegrees(0, 0, hour)
    Transform.getMutable(this.hands[1]).rotation = Quaternion.fromEulerDegrees(0, 0, minute)
    if (this.bellSwing <= 0.001 && this.rise < 0) return
    this.bellTime += dt
    this.bellSwing *= Math.exp(-dt * 1.3)
    // after half a second it starts up: slow at first, then hauled briskly, easing in under the gallery
    let lift = 0
    if (this.rise >= 0) {
      this.rise += dt
      const k = Math.min(1, Math.max(0, (this.rise - 0.5) / 2.4))
      lift = k * k * (3 - 2 * k) * (15.6 - BELL.y)
      if (k >= 1) {
        this.rise = -1
        this.bellSwing = 0
        show(this.bell, false)
        show(this.bellYoke, false)
        return
      }
    }
    const a = Math.sin(this.bellTime * 7.5) * 24 * this.bellSwing
    const t = Transform.getMutable(this.bell)
    const rope = 16.9 - BELL.y - lift
    const r = (a * Math.PI) / 180 / 4 // a long rope swings through a small angle
    t.rotation = Quaternion.fromEulerDegrees(a / 4, 0, 0)
    t.position = point(BELL.x, 16.9 - Math.cos(r) * rope, BELL.z + Math.sin(r) * rope)
    const y = Transform.getMutable(this.bellYoke)
    y.position = point(BELL.x, (16.9 + t.position.y) / 2, (BELL.z + t.position.z) / 2)
    y.rotation = Quaternion.fromEulerDegrees((r * 180) / Math.PI, 0, 0)
    y.scale = point(0.05, Math.max(0.1, 16.9 - t.position.y), 0.05)
  }
}
