// The opening shadow play: a hand-cut paper theatre laid on the house curtain, in front of the amber backlight. It
// plays after the programme, watched from a fixed camera in the stalls, timed to the Prompter's three opening lines
// (the prologue in story.ts, which starts 3.2 s after the play):
//   0-7.6 s  "Every night, the Clockwork Theatre plays the same show."  The night drape rises on a lace frame; the
//            Stagemaster's two brass claws let three jointed marionettes down on a control bar; they wake and dance
//            (a drummer, a ballerina who spins, a jester) while the moon-clock's hands race round, night after night.
//   7.6-13.5 "Tonight is the last. When its curtain falls, every light in Lantern City goes out."  The clock stops at
//            midnight, the marionettes are yanked away, Lantern City rises in two rows with every window lit, the claws
//            bring GAME OVER down letter by letter on strings, and the night drape falls behind the city: each window
//            goes dark as its hem passes.
//   13.5-19  "You are {role}. Take your {prop}, ring the last bell... and change the ending."  A follow spot and its
//            beam; the last bell comes down; the hero (the role picked on the programme) walks out from behind the
//            pillar and strikes it (onStrike); the letters drop off their strings, the claws let go, the drape flies
//            out and the city lights again from the bottom up, the clock runs backwards, confetti.
//   19 s on  The tableau breathes until stop(): the light, the confetti, the bell, the hero, the clock, the clouds.
// The player is never held.
import { engine, Entity, Material, MaterialTransparencyMode, MeshRenderer, Transform } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion } from '@dcl/sdk/math'
import { clamp, point, Point } from '../core/math'
import { show } from '../core/mesh'
import { Stagemaster } from '../boss/stagemaster'
import { cast } from '../roles'

type PartDef = { t: string; r: number[]; m: number[]; p: number[]; k: Record<string, number[]> }
// <sp-parts> generated with the cut-out art (the atlas rectangles and joints); do not edit by hand
/** t texture, r [x, y, w, h] in pixels, m [w, h] in metres, p the pivot's offset from the plane centre, k joints
 *  (metres from the pivot, facing right). */
const PARTS: Record<string, PartDef> = {
  "ballerina.arm": {"t": "sp-cast-a", "r": [424, 443, 29, 119], "m": [0.24, 0.99], "p": [-0.0, 0.425], "k": {"hand": [0.02, -0.85]}},
  "ballerina.leg": {"t": "sp-cast-a", "r": [312, 443, 34, 164], "m": [0.28, 1.37], "p": [-0.0, 0.615], "k": {"foot": [0.02, -1.24]}},
  "ballerina.upper": {"t": "sp-cast-a", "r": [488, 12, 180, 407], "m": [1.5, 3.39], "p": [-0.0, 1.645], "k": {"sb": [-0.06, -2.6], "sf": [0.06, -2.6], "hb": [-0.05, -3.04], "hf": [0.05, -3.04]}},
  "bar": {"t": "sp-cast-a", "r": [12, 756, 973, 52], "m": [13.9, 0.74], "p": [-0.0, 0.05], "k": {"gl": [-6.52, 0.0], "gr": [6.52, 0.0], "m0": [-4.0, -0.12], "m1": [0.0, -0.12], "m2": [4.0, -0.12]}},
  "bell": {"t": "sp-cast-b", "r": [12, 12, 144, 600], "m": [1.44, 6.0], "p": [-0.0, 2.95], "k": {"lip": [0, -5.6], "strike": [0.0, -5.05]}},
  "bolt": {"t": "sp-cast-b", "r": [836, 559, 170, 38], "m": [1.42, 0.32], "p": [0.11, -0.0], "k": {}},
  "claw.arm": {"t": "sp-cast-a", "r": [188, 12, 112, 425], "m": [1.24, 4.72], "p": [-0.0, -2.14], "k": {}},
  "claw.hand": {"t": "sp-cast-a", "r": [12, 455, 158, 141], "m": [1.44, 1.28], "p": [-0.0, 0.48], "k": {"grip": [0.0, -0.62]}},
  "conductor.arm": {"t": "sp-cast-b", "r": [288, 452, 43, 148], "m": [0.36, 1.23], "p": [-0.02, 0.465], "k": {"hand": [0.01, -0.88]}},
  "conductor.body": {"t": "sp-cast-b", "r": [408, 12, 149, 402], "m": [1.24, 3.35], "p": [0.12, -0.725], "k": {"sb": [-0.04, 1.12], "sf": [0.04, 1.12], "hb": [-0.08, 0.0], "hf": [0.08, 0.0], "head": [0.04, 1.5]}},
  "conductor.leg": {"t": "sp-cast-b", "r": [680, 386, 62, 175], "m": [0.52, 1.46], "p": [-0.12, 0.67], "k": {"foot": [0.1, -1.34]}},
  "conductor.prop": {"t": "sp-cast-b", "r": [784, 12, 43, 260], "m": [0.36, 2.17], "p": [-0.04, 0.935], "k": {"hand": [0.01, -0.86], "tip": [0.09, -1.93]}},
  "drape.body": {"t": "sp-drape", "r": [0, 0, 2048, 32], "m": [29.0, 0.4531], "p": [0, 0.2266], "k": {}},
  "drape.hem": {"t": "sp-drape", "r": [0, 32, 2048, 96], "m": [29.0, 1.3594], "p": [0, 0.6797], "k": {}},
  "hand.hour": {"t": "sp-cast-b", "r": [168, 452, 52, 164], "m": [0.26, 0.82], "p": [-0.0, -0.23], "k": {}},
  "hand.min": {"t": "sp-cast-b", "r": [840, 272, 40, 228], "m": [0.2, 1.14], "p": [-0.0, -0.35], "k": {}},
  "jester.arm": {"t": "sp-cast-a", "r": [264, 449, 31, 119], "m": [0.26, 0.99], "p": [-0.0, 0.425], "k": {"hand": [0, -0.81]}},
  "jester.leg": {"t": "sp-cast-a", "r": [188, 449, 64, 152], "m": [0.53, 1.27], "p": [-0.135, 0.565], "k": {"foot": [0.2, -1.1]}},
  "jester.upper": {"t": "sp-cast-a", "r": [312, 12, 163, 419], "m": [1.36, 3.49], "p": [-0.0, 1.695], "k": {"sb": [-0.08, -2.62], "sf": [0.08, -2.62], "hb": [-0.07, -3.08], "hf": [0.07, -3.08]}},
  "letter.A": {"t": "sp-cast-a", "r": [856, 12, 137, 195], "m": [1.2437, 1.77], "p": [-0.0, 0.825], "k": {"w": [1.0437, 0]}},
  "letter.E": {"t": "sp-cast-a", "r": [876, 219, 129, 195], "m": [1.1715, 1.77], "p": [-0.0, 0.825], "k": {"w": [0.9715, 0]}},
  "letter.G": {"t": "sp-cast-a", "r": [680, 12, 163, 195], "m": [1.4796, 1.77], "p": [-0.0, 0.825], "k": {"w": [1.2796, 0]}},
  "letter.M": {"t": "sp-cast-a", "r": [680, 219, 182, 195], "m": [1.6559, 1.77], "p": [-0.0, 0.825], "k": {"w": [1.4559, 0]}},
  "letter.O": {"t": "sp-cast-a", "r": [680, 426, 168, 195], "m": [1.5241, 1.77], "p": [-0.0, 0.825], "k": {"w": [1.3241, 0]}},
  "letter.R": {"t": "sp-cast-a", "r": [488, 431, 154, 195], "m": [1.3991, 1.77], "p": [-0.0, 0.825], "k": {"w": [1.1991, 0]}},
  "letter.V": {"t": "sp-cast-a", "r": [860, 426, 130, 195], "m": [1.1834, 1.77], "p": [-0.0, 0.825], "k": {"w": [0.9834, 0]}},
  "note": {"t": "sp-cast-b", "r": [892, 462, 74, 85], "m": [0.62, 0.71], "p": [-0.13, -0.205], "k": {}},
  "soldier.arm": {"t": "sp-cast-a", "r": [12, 608, 65, 136], "m": [0.54, 1.13], "p": [-0.15, 0.495], "k": {"hand": [0, -0.75]}},
  "soldier.leg": {"t": "sp-cast-a", "r": [360, 443, 49, 157], "m": [0.41, 1.31], "p": [-0.075, 0.585], "k": {"foot": [0.08, -1.17]}},
  "soldier.upper": {"t": "sp-cast-a", "r": [12, 12, 163, 431], "m": [1.36, 3.59], "p": [-0.02, 1.745], "k": {"sb": [-0.05, -2.58], "sf": [0.05, -2.58], "hb": [-0.07, -3.16], "hf": [0.07, -3.16]}},
  "sp-beam": {"t": "sp-beam", "r": [0, 0, 256, 512], "m": [1.0, 1], "p": [-0.0, 0.5], "k": {}},
  "sp-city": {"t": "sp-city", "r": [0, 0, 2048, 512], "m": [27.2, 6.8], "p": [-13.6, -3.4], "k": {}},
  "sp-city-far": {"t": "sp-city-far", "r": [0, 0, 2048, 256], "m": [27.2, 3.4], "p": [-13.6, -1.7], "k": {}},
  "sp-clouds": {"t": "sp-clouds", "r": [0, 0, 2048, 256], "m": [27.2, 3.4], "p": [-13.6, -1.7], "k": {}},
  "sp-confetti": {"t": "sp-confetti", "r": [0, 0, 1024, 256], "m": [27.2, 6.8], "p": [-0.0, -0.0], "k": {}},
  "sp-floor": {"t": "sp-floor", "r": [0, 0, 2048, 128], "m": [32.8, 2.05], "p": [-0.0, -1.025], "k": {}},
  "sp-moon": {"t": "sp-moon", "r": [0, 0, 512, 512], "m": [2.9, 2.9], "p": [-0.0, -0.0], "k": {"hub": [0.18, 0.0]}},
  "sp-pillar": {"t": "sp-pillar", "r": [0, 0, 256, 1024], "m": [1.8, 7.2], "p": [-0.9, -3.6], "k": {}},
  "sp-ring": {"t": "sp-ring", "r": [0, 0, 512, 512], "m": [2, 2], "p": [0.0, 0.0], "k": {}},
  "sp-spot": {"t": "sp-spot", "r": [0, 0, 512, 512], "m": [2, 2], "p": [0.0, 0.0], "k": {}},
  "sp-valance": {"t": "sp-valance", "r": [0, 0, 2048, 256], "m": [16.4, 2.05], "p": [8.2, 1.025], "k": {}},
  "spot.arm": {"t": "sp-cast-b", "r": [976, 272, 36, 143], "m": [0.3, 1.19], "p": [-0.0, 0.445], "k": {"hand": [0.01, -0.88]}},
  "spot.body": {"t": "sp-cast-b", "r": [572, 12, 197, 362], "m": [1.64, 3.02], "p": [0.3, -0.69], "k": {"sb": [-0.06, 1.1], "sf": [0.06, 1.1], "hb": [-0.1, 0.0], "hf": [0.1, 0.0], "head": [0.06, 1.48]}},
  "spot.leg": {"t": "sp-cast-b", "r": [756, 386, 66, 175], "m": [0.55, 1.46], "p": [-0.125, 0.67], "k": {"foot": [0.1, -1.34]}},
  "spot.prop": {"t": "sp-cast-b", "r": [840, 12, 149, 248], "m": [1.24, 2.07], "p": [-0.0, 0.885], "k": {"hand": [0.01, -0.88], "tip": [0.0, -1.86]}},
  "warden.arm": {"t": "sp-cast-b", "r": [232, 452, 43, 162], "m": [0.36, 1.35], "p": [-0.0, 0.475], "k": {"hand": [0.02, -0.98]}},
  "warden.body": {"t": "sp-cast-b", "r": [168, 12, 226, 428], "m": [1.88, 3.57], "p": [0.14, -0.965], "k": {"sb": [-0.06, 1.1], "sf": [0.06, 1.1], "hb": [-0.12, 0.0], "hf": [0.12, 0.0], "head": [0.06, 1.66]}},
  "warden.leg": {"t": "sp-cast-b", "r": [892, 272, 72, 178], "m": [0.6, 1.48], "p": [-0.12, 0.66], "k": {"foot": [0.1, -1.34]}},
  "warden.prop": {"t": "sp-cast-b", "r": [408, 426, 257, 202], "m": [2.14, 1.68], "p": [-0.65, 0.64], "k": {"hand": [0.02, -0.98], "tip": [1.42, -0.98]}}
}
const TEX_SIZE: Record<string, [number, number]> = {"sp-valance": [2048, 256], "sp-pillar": [256, 1024], "sp-floor": [2048, 128], "sp-moon": [512, 512], "sp-clouds": [2048, 256], "sp-city-far": [2048, 256], "sp-city": [2048, 512], "sp-drape": [2048, 128], "sp-spot": [512, 512], "sp-beam": [256, 512], "sp-ring": [512, 512], "sp-confetti": [1024, 256], "sp-cast-a": [1024, 1024], "sp-cast-b": [1024, 1024]}
// </sp-parts>

// The confetti falls as single pieces cut from the sheet (seen from the show camera, the whole sheet falling would
// show over the green curtain above the valance). [x, y, w, h] in sp-confetti.png, 2 px of margin round each shape.
const BITS: Record<string, number[]> = {
  note: [338, 96, 20, 25],
  bell: [264, 20, 17, 18],
  star: [13, 180, 21, 21],
  cog: [206, 79, 18, 18],
  moon: [496, 110, 19, 17],
  leaf: [325, 152, 13, 19],
  spiral: [577, 118, 17, 16],
  star2: [614, 149, 19, 19]
}
const BIT_M = (27.2 / 1024) * 1.35 // metres per pixel of the sheet, shown a little bigger than on the sheet
for (const [k, r] of Object.entries(BITS)) PARTS['bit.' + k] = { t: 'sp-confetti', r, m: [r[2] * BIT_M, r[3] * BIT_M], p: [0, 0], k: {} }
const BIT_COUNT = 40
const BIT_TOP = 10.9 // they come out from behind the valance's swags (y 9.15-11.2)
type Bit = { x: number; delay: number; v: number; amp: number; f: number; ph: number; spin: number; flip: number }

// ------------------------------------------------------------------------------------------------ layers and tones
// Everything is a plane in front of the curtain (z 20.3, its folds reach 20.08), nearest last. Z below is each layer's
// place on the cloth.
// The cut-outs are drawn alpha-BLENDED, with smooth edges (an alpha-clipped cut-out has a hard pixel staircase on
// every edge). Blended planes are sorted by the distance of their centres, which would muddle layers millimetres
// apart, so each cut-out is moved along the fixed show camera's line of sight (game.ts SHOW_CAM) to its layer's own
// distance from it and shrunk by the same factor (a homothety about the eye: from the camera the picture is exactly
// the same). Every layer's distance (7-13 m) is nearer than the curtain's centre (~17 m), so the curtain is drawn
// first and the layers in their Z order after it.
const Z = {
  glow: 20.04, // the backlight on the cloth (blended)
  clouds: 20.016,
  moon: 20.014,
  hands: 20.012,
  far: 20.005, // the far row of the city
  night: 19.997, // the night drape: in front of the sky, behind the near row of the city
  hem: 19.996,
  city: 19.982,
  spot: 19.972, // the follow spot and its beam: over the city too, so the hero reads in front of the houses
  bell: 19.966,
  cast: 19.958, // marionettes, letters, the hero (limbs +-0.004)
  fx: 19.944, // the ring, confetti
  frame: 19.932, // valance, pillars, the stage lip: in front of the play, so entrances come from behind them
  rig: 19.924 // the Stagemaster's claws and bar reach in over the frame, from outside the paper theatre
}
type Tone = 'near' | 'city' | 'far' | 'night' | 'spot' | 'core' | 'beam'
/** the distances from the show camera the layers are moved to (the nearest Z, the rig, to NEAR; the glow to FAR);
 *  1 mm of Z is 4.8 cm of distance, so even the limbs' +-0.004 keep their order */
const NEAR = 7,
  FAR = 13,
  Z_NEAR = 19.92,
  Z_FAR = 20.045
/** where the play is watched from (start(eye)); undefined: the cut-outs lie on the cloth */
let EYE: Point | undefined
/** A point on the cloth (x, y at layer z) moved along the line from the eye to the layer's distance; s is the shrink. */
function toEye(x: number, y: number, z: number): { at: Point; s: number } {
  if (!EYE) return { at: point(x, y, z), s: 1 }
  const dx = x - EYE.x,
    dy = y - EYE.y,
    dz = z - EYE.z
  const d = Math.hypot(dx, dy, dz) || 1
  const s = (NEAR + (FAR - NEAR) * clamp((z - Z_NEAR) / (Z_FAR - Z_NEAR), 0, 1)) / d
  return { at: point(EYE.x + dx * s, EYE.y + dy * s, EYE.z + dz * s), s }
}
/** Paper colours, three values deep: the cast is deep green-black; the near row of the city a shade lighter (the hero
 *  must read in front of it); the far row, the clouds and the night drape lighter again, as a shadow is softer the
 *  farther its puppet is from the cloth. The follow spot and its beam are cut from light: emission only. Every tone is
 *  set here and nowhere else. */
const TONE: Record<Tone, { albedo: Color4; glow: Color3; power?: number }> = {
  near: { albedo: Color4.create(0.04, 0.07, 0.06, 1), glow: Color3.create(0, 0, 0) },
  city: { albedo: Color4.create(0.06, 0.08, 0.07, 1), glow: Color3.create(0.022, 0.028, 0.022) },
  far: { albedo: Color4.create(0.07, 0.09, 0.07, 1), glow: Color3.create(0.07, 0.062, 0.034) },
  night: { albedo: Color4.create(0.04, 0.07, 0.08, 1), glow: Color3.create(0.028, 0.045, 0.05) },
  spot: { albedo: Color4.create(0.9, 0.84, 0.7, 1), glow: Color3.create(0.85, 0.74, 0.55), power: 1.0 },
  core: { albedo: Color4.create(1, 0.96, 0.86, 1), glow: Color3.create(1, 0.93, 0.8), power: 1.6 },
  beam: { albedo: Color4.create(0.3, 0.32, 0.3, 1), glow: Color3.create(0.11, 0.12, 0.11), power: 1.0 }
}

// ------------------------------------------------------------------------------------------------ where things are
// Cloth coordinates (scene x, y on the curtain). The play runs after the programme, alone, seen from a fixed camera in
// the stalls (game.ts startShow), so the actors are composed round the cloth's middle, x 24.
const FLOOR_Y = 2.85 // the paper stage's floor line (top of the stage lip)
const HIP = 1.34 // the hero's hip above the floor
const BAR_X = 24
const BELL_TOP = 10.9 // the bell's chain hangs from behind the valance band
const MARK = 21.6 // where the Warden stops in the light (it leaps from here)
const MARK_FAR = 20.6 // the Conductor and the Follow-spot stop farther off, so their shot is seen to fly
const SPOT = { x: 22.6, y: 5.3, d: 6.4 }
const MOON = { x: 32.5, y: 9.2 } // where its thread is tied, behind the valance
const PUPPET = 1.3 // the marionettes are drawn small; shown this much bigger
const CLAW = 1.25
const DRAPE_TOP = 11.0
const DRAPE_DOWN = 3.6 // the hem's top edge with the drape all the way down (its solid band then covers every window)
const DRAPE_UP = 12.4 // ...and all the way up (behind and above the valance)

// the running order (seconds from start())
const T = {
  open: [0.3, 1.9], // the drape rises
  lower: [1.3, 3.1], // the marionettes come down, limp
  wake: 4.3, // they spring up
  dance: 4.7,
  bow: 7.3,
  midnight: [7.6, 8.3], // the clock stops at XII
  yank: [8.35, 9.1],
  swap: 9.3, // the marionettes' planes become letters, the bell and the hero (all hidden then)
  rise: [8.6, 10.3],
  sign: [9.5, 11.1],
  fall: [11.1, 12.9],
  spot: 13.4,
  bell: [13.6, 14.7],
  walk: [14.0, 16.8],
  windup: 17.45,
  strike: 18.0,
  lift: [18.2, 19.3],
  confetti: 18.3,
  pose: 18.65,
  idle: 19.5
}

const ease = (k: number) => {
  const t = clamp(k, 0, 1)
  return t * t * (3 - 2 * t)
}
const easeIn = (k: number) => clamp(k, 0, 1) ** 2
const easeOut = (k: number) => 1 - (1 - clamp(k, 0, 1)) ** 2
const backOut = (k: number) => {
  const u = clamp(k, 0, 1) - 1
  return 1 + 2.2 * u * u * u + 1.2 * u * u
}
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1)
const wave = (t: number, f: number, ph = 0) => Math.sin(t * f + ph)

// ------------------------------------------------------------------------------------------------ 2D placement
/** A 2D affine map from a part's frame (metres, y up, facing right) to the cloth: [a, b, c, d, tx, ty]. */
type M = [number, number, number, number, number, number]
const mat = (x: number, y: number, ang = 0, sx = 1, sy = 1): M => {
  const c = Math.cos(ang),
    s = Math.sin(ang)
  return [c * sx, s * sx, -s * sy, c * sy, x, y]
}
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5]
]
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
const joint = (name: string, key: string): [number, number] => {
  const k = PARTS[name]?.k[key]
  return k ? [k[0], k[1]] : [0, 0]
}
const MIRROR = Quaternion.fromEulerDegrees(0, 180, 0)

/** One plane showing one cut-out. Changing its part is a material change, so the play does it only while the plane is
 *  hidden (the phase change at 9.3 s, a new show) or rarely (the player changing role). */
class Sprite {
  readonly e: Entity
  private worn = ''
  private on = true
  def: PartDef | undefined
  constructor(private tone: Tone) {
    this.e = engine.addEntity()
    Transform.create(this.e, { position: point(0, -40, 0) })
    MeshRenderer.setPlane(this.e)
    this.show(false)
  }
  wear(name: string, tone: Tone = this.tone): this {
    const key = name + '/' + tone
    if (key === this.worn) return this
    const d = PARTS[name]
    if (!d) return this
    this.worn = key
    this.tone = tone
    this.def = d
    const [tw, th] = TEX_SIZE[d.t] ?? [d.r[2], d.r[3]]
    const src = 'assets/fx/' + d.t + '.png'
    const whole = d.r[0] === 0 && d.r[1] === 0 && d.r[2] === tw && d.r[3] === th
    const c = TONE[tone]
    // a part of an atlas picks its rectangle with the texture's offset and tiling (final uv = offset + uv * tiling);
    // the blend reads the same texture's alpha, so no separate alpha texture (it would not be tiled)
    const texture = whole
      ? Material.Texture.Common({ src })
      : Material.Texture.Common({ src, offset: { x: d.r[0] / tw, y: 1 - (d.r[1] + d.r[3]) / th }, tiling: { x: d.r[2] / tw, y: d.r[3] / th } })
    Material.setPbrMaterial(this.e, {
      texture,
      alphaTexture: whole ? texture : undefined,
      albedoColor: c.albedo,
      emissiveColor: c.glow,
      emissiveIntensity: c.power ?? 1,
      roughness: 1,
      metallic: 0,
      specularIntensity: 0,
      // blended, so the edges are as smooth as the paper's cut (an alpha cut-off draws a pixel staircase)
      transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
    })
    return this
  }
  show(on: boolean): void {
    if (on === this.on) return
    this.on = on
    show(this.e, on)
    if (!on) Transform.getMutable(this.e).position = point(0, -40, 0)
  }
  /** Lays the part on the cloth where the map `m` takes its frame. `size` stretches it (the drape). */
  put(m: M, z: number, size?: [number, number]): void {
    const d = this.def
    if (!d) return
    this.show(true)
    const w = size ? size[0] : d.m[0],
      h = size ? size[1] : d.m[1]
    const px = (d.p[0] * w) / d.m[0],
      py = (d.p[1] * h) / d.m[1]
    const [cx, cy] = apply(m, -px, -py)
    const lx = Math.hypot(m[0], m[1]),
      ly = Math.hypot(m[2], m[3])
    const t = Transform.getMutable(this.e)
    const v = toEye(cx, cy, z) // moved toward the show camera: the same picture from there
    t.position = v.at
    // a mirrored map turns the plane round (its back shows the cut-out mirrored), never a negative scale
    if (m[0] * m[3] - m[1] * m[2] >= 0) t.rotation = Quaternion.fromEulerDegrees(0, 0, (Math.atan2(m[1], m[0]) * 180) / Math.PI)
    else t.rotation = Quaternion.multiply(Quaternion.fromEulerDegrees(0, 0, (Math.atan2(-m[1], -m[0]) * 180) / Math.PI), MIRROR)
    t.scale = point(Math.max(0.001, w * lx * v.s), Math.max(0.001, h * ly * v.s), 1)
  }
}

/** A light on the cloth: blended, emissive, behind every cut-out. */
function lamp(tex: string, color: Color3, alpha: number, intensity: number): Entity {
  const e = engine.addEntity()
  Transform.create(e, { position: point(0, -40, 0) })
  MeshRenderer.setPlane(e)
  const g = Material.Texture.Common({ src: 'assets/fx/' + tex + '.png' })
  Material.setPbrMaterial(e, {
    texture: g,
    alphaTexture: g,
    emissiveTexture: g,
    albedoColor: Color4.create(color.r, color.g, color.b, alpha),
    emissiveColor: color,
    emissiveIntensity: intensity,
    roughness: 1,
    metallic: 0,
    specularIntensity: 0,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
  show(e, false)
  return e
}
function placeLamp(e: Entity, x: number, y: number, z: number, w: number, h: number, roll = 0): void {
  const on = w > 0.02 && h > 0.02
  show(e, on)
  const t = Transform.getMutable(e)
  const v = toEye(x, y, z) // toward the show camera with the cut-outs (behind them all)
  t.position = on ? v.at : point(0, -40, 0)
  t.rotation = Quaternion.fromEulerDegrees(0, 0, roll)
  t.scale = point(Math.max(0.001, w * v.s), Math.max(0.001, h * v.s), 1)
}

/** A damped spring (semi-implicit Euler, substepped so a slow client stays stable). */
class Spring {
  x = 0
  v = 0
  constructor(
    private readonly k: number,
    private readonly c: number
  ) {}
  set(x: number, v = 0): void {
    this.x = x
    this.v = v
  }
  step(dt: number, target: number, push = 0): number {
    const n = Math.max(1, Math.ceil(dt * 90))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (target - this.x) - this.c * this.v + push) * h
      this.x += this.v * h
    }
    return this.x
  }
}

type Kind = 'soldier' | 'ballerina' | 'jester'
type Puppet = {
  kind: Kind
  hook: string
  face: number
  parts: Sprite[] // upper (strings, head, body), back arm, front arm, back leg, front leg
  sway: Spring
  limbs: Spring[]
  px: number
  vx: number
  ax: number
}
type Pose = { sway: number; aB: number; aF: number; lB: number; lF: number; turn: number }
type Letter = { s: Sprite; x: number; swing: Spring; free: boolean; fx: number; fy: number; vx: number; vy: number; a: number; va: number }

const KIT: Record<string, string> = { warden: 'warden', conductor: 'conductor', spotlight: 'spot' }
const WORD = 'GAMEOVER'

export class ShadowPlay {
  private t = -1
  private struck = false
  private phase = ''
  private kit = ''
  // the frame, the sky, the city
  private readonly valance: Sprite[]
  private readonly pillars: Sprite[]
  private readonly floor: Sprite
  private readonly moon: Sprite
  private readonly hands: Sprite[]
  private readonly clouds: Sprite
  private readonly cityFar: Sprite
  private readonly city: Sprite
  private readonly night: Sprite
  private readonly hem: Sprite
  private readonly ring: Sprite
  private readonly confetti: Sprite[]
  private readonly bits: Bit[] = []
  private readonly glow: Entity
  private readonly spot: Sprite[]
  private readonly beam: Sprite
  // twenty planes shared by the cast: the marionettes and the rig first, then the letters, the bell and the hero
  private readonly pool: Sprite[] = []
  private readonly puppets: Puppet[] = []
  private letters: Letter[] = []
  private readonly bellSwing = new Spring(9, 1.1)
  private readonly lean = new Spring(40, 9)
  private barX = BAR_X
  private barV = 0
  private barAx = 0
  private heroX = 8.9
  private mark = MARK

  constructor(
    private readonly boss: Stagemaster,
    private readonly onStrike: (at: Point) => void
  ) {
    this.glow = lamp('sp-glow', Color3.create(1, 0.76, 0.46), 0.72, 1.25)
    this.spot = [new Sprite('spot').wear('sp-spot'), new Sprite('core').wear('sp-spot')]
    this.beam = new Sprite('beam').wear('sp-beam')
    this.moon = new Sprite('near').wear('sp-moon')
    this.hands = [new Sprite('near').wear('hand.hour'), new Sprite('near').wear('hand.min')]
    this.clouds = new Sprite('far').wear('sp-clouds')
    this.cityFar = new Sprite('far').wear('sp-city-far')
    this.night = new Sprite('night').wear('drape.body')
    this.hem = new Sprite('night').wear('drape.hem')
    this.city = new Sprite('city').wear('sp-city')
    this.ring = new Sprite('near').wear('sp-ring')
    const kinds8 = Object.keys(BITS)
    this.confetti = []
    for (let i = 0; i < BIT_COUNT; i++) {
      this.confetti.push(new Sprite('near').wear('bit.' + kinds8[i % kinds8.length]))
      const r = (a: number, b: number) => a + (b - a) * Math.random()
      this.bits.push({ x: 10 + (28 * (i + r(0.1, 0.9))) / BIT_COUNT, delay: r(0, 1.25), v: r(1.9, 3.1), amp: r(0.15, 0.55), f: r(1.4, 2.6), ph: r(0, 6.3), spin: r(-2.4, 2.4), flip: r(3, 7) })
    }
    this.valance = [new Sprite('near').wear('sp-valance'), new Sprite('near').wear('sp-valance')]
    this.pillars = [new Sprite('near').wear('sp-pillar'), new Sprite('near').wear('sp-pillar')]
    this.floor = new Sprite('near').wear('sp-floor')
    for (let i = 0; i < 20; i++) this.pool.push(new Sprite('near'))
    const kinds: Kind[] = ['soldier', 'ballerina', 'jester']
    kinds.forEach((kind, i) =>
      this.puppets.push({
        kind,
        hook: 'm' + i,
        face: i === 2 ? -1 : 1,
        parts: this.pool.slice(i * 5, i * 5 + 5),
        sway: new Spring(7, 1.6),
        limbs: [0, 1, 2, 3].map(() => new Spring(60, 7)),
        px: 0,
        vx: 0,
        ax: 0
      })
    )
    this.stop()
  }

  /** seconds since the play started (-1 when stopped); the opening's prologue ends with the play's tableau */
  get time(): number {
    return this.t
  }
  get playing(): boolean {
    return this.t >= 0
  }
  /** The play starts over (the curtain is down), watched from `eye` (the cut-outs are moved toward it). */
  start(eye?: Point): void {
    EYE = eye
    this.t = 0
    this.struck = false
    this.phase = ''
    this.lean.set(0)
    this.bellSwing.set(0)
    this.heroX = 8.9
    this.mark = KIT[cast.role] === 'warden' ? MARK : MARK_FAR
    this.cast('a')
    // the frame never moves: placed once
    this.valance[0].put(mat(24, 11.2), Z.frame)
    this.valance[1].put(mat(24, 11.2, 0, -1), Z.frame)
    this.pillars[0].put(mat(8.6, 3.1), Z.frame)
    this.pillars[1].put(mat(39.4, 3.1, 0, -1), Z.frame)
    this.floor.put(mat(24, 1.27), Z.frame)
    this.update(0)
  }
  /** The real bell has rung (or the show was reset): every cut-out goes before the curtain rises. */
  stop(): void {
    this.t = -1
    for (const s of [...this.valance, ...this.pillars, this.floor, this.moon, ...this.hands, this.clouds, this.cityFar, this.city, this.night, this.hem, this.ring, ...this.confetti, ...this.spot, this.beam, ...this.pool])
      s.show(false)
    show(this.glow, false)
  }

  /** What the shared planes wear: 'a' the marionettes and the rig, 'b' the letters, the bell and the hero. */
  private cast(phase: 'a' | 'b'): void {
    if (phase === this.phase) return
    this.phase = phase
    for (const s of this.pool) s.show(false)
    if (phase === 'a') {
      for (const p of this.puppets) {
        p.parts[0].wear(p.kind + '.upper')
        p.parts[1].wear(p.kind + '.arm')
        p.parts[2].wear(p.kind + '.arm')
        p.parts[3].wear(p.kind + '.leg')
        p.parts[4].wear(p.kind + '.leg')
        p.sway.set(0.12 * p.face)
        p.limbs.forEach((l) => l.set(0))
        p.px = p.vx = p.ax = 0
      }
      this.pool[15].wear('claw.arm')
      this.pool[16].wear('claw.hand')
      this.pool[17].wear('claw.arm')
      this.pool[18].wear('claw.hand')
      this.pool[19].wear('bar')
      this.letters = []
    } else {
      // GAME OVER along the bar, a gap in the middle for the bell
      const widths = WORD.split('').map((ch) => PARTS['letter.' + ch]?.k.w?.[0] ?? 1)
      const gap = 0.14,
        mid = 2.0
      const run = (a: number, b: number) => widths.slice(a, b).reduce((s, w) => s + w, 0) + gap * (b - a - 1)
      let x = -mid / 2 - run(0, 4)
      this.letters = WORD.split('').map((ch, i) => {
        if (i === 4) x = mid / 2
        const cx = x + widths[i] / 2
        x += widths[i] + gap
        const swing = new Spring(8.5, 0.55)
        swing.set(0, 0.45 * Math.sin(i * 2.4))
        return { s: this.pool[i].wear('letter.' + ch), x: cx, swing, free: false, fx: 0, fy: 0, vx: 0, vy: 0, a: 0, va: 0 }
      })
      this.pool[8].wear('bell')
      this.kit = ''
      this.dress()
    }
  }
  /** The hero's costume follows the role picked on the programme, checked every frame (a change swaps six materials). */
  private dress(): void {
    const kit = KIT[cast.role] ?? 'warden'
    if (kit === this.kit) return
    this.kit = kit
    this.pool[9].wear(kit + '.arm')
    this.pool[10].wear(kit + '.leg')
    this.pool[11].wear(kit + '.body')
    this.pool[12].wear(kit + '.leg')
    this.pool[13].wear(kit + '.prop')
    this.pool[14].wear(kit === 'spot' ? 'bolt' : 'note')
  }

  update(dt: number): void {
    if (this.t < 0) return
    this.t += dt
    const t = this.t
    const step = clamp(dt, 0, 0.1)
    if (t >= T.swap) this.cast('b')
    this.light(t)
    this.sky(t)
    this.town(t)
    const bar = this.rig(t)
    if (this.phase === 'a') this.marionettes(t, step, bar)
    else {
      this.dress()
      const bell = this.bell(t, step)
      this.hero(t, step, bell)
      this.sign(t, step, bar)
      this.finale(t, bell)
    }
  }

  // ---------------------------------------------------------------------------------------------- light
  private light(t: number): void {
    // the backlight breathes, with a little lamp flicker in it
    const b = 1 + 0.012 * wave(t, 1.3) + 0.005 * wave(t, 7.3) * wave(t, 2.1)
    placeLamp(this.glow, 24, 6.3, Z.glow, 32.8 * b, 10 * b)
    // a true follow spot: it opens with the third line at the pillar the hero will come from, follows the walk,
    // widens over the bell at the mark, and after the strike stays on the hero, smaller, for the tableau
    const open = backOut(span(t, T.spot, T.spot + 0.6)) * (1 - 0.34 * ease(span(t, T.strike + 0.3, T.strike + 1.1)))
    const follow = clamp(this.heroX + 0.5, 10.9, SPOT.x)
    const settle = ease(span(t, T.walk[1] - 0.6, T.windup))
    const sx = t < T.walk[0] ? 10.9 : follow + (SPOT.x - follow) * settle
    const d = (4.4 + (SPOT.d - 4.4) * settle) * open * (1 + 0.02 * wave(t, 2.3))
    if (d > 0.05) {
      // two lace discs, the bright one inside the dim one, turning slowly against each other
      this.spot[0].put(mat(sx, SPOT.y, t * 0.12, d / 2, d / 2), Z.spot)
      this.spot[1].put(mat(sx, SPOT.y, -t * 0.17, d * 0.33, d * 0.33), Z.spot - 0.001)
    } else for (const s of this.spot) s.show(false)
    // its beam from the flies, grown downwards from the valance
    const len = 6.0 * easeOut(span(t, T.spot - 0.1, T.spot + 0.4)) * (1 - ease(span(t, T.strike + 0.2, T.strike + 0.7)))
    const top = { x: sx - 0.7, y: 10.9 }
    const tilt = Math.atan2(sx - top.x, top.y - SPOT.y)
    if (len > 0.05) this.beam.put(mat(top.x, top.y, tilt, 4.2 * (0.3 + 0.7 * open), len), Z.spot + 0.001)
    else this.beam.show(false)
  }

  // ---------------------------------------------------------------------------------------------- sky and night
  private sky(t: number): void {
    const moon = mul(mat(MOON.x, MOON.y, 0.025 * wave(t, 1.15) + 0.012 * wave(t, 2.9)), mat(0, -1.45))
    this.moon.put(moon, Z.moon)
    const hub = apply(moon, ...joint('sp-moon', 'hub'))
    // the clock races (every night), slows to midnight and holds; after the strike it runs back, then ticks on
    const rate = 66 // minutes a second while it races; it starts at 3:15 so it lands on XII at 8.3 s
    let minutes: number
    if (t < T.midnight[0]) minutes = 195.3 + rate * t
    else if (t < T.midnight[1]) {
      const u = (t - T.midnight[0]) / (T.midnight[1] - T.midnight[0])
      minutes = 195.3 + rate * T.midnight[0] + rate * (T.midnight[1] - T.midnight[0]) * (u - (u * u) / 2)
    } else if (t < T.strike) {
      const k = t - T.midnight[1]
      minutes = 720 + (k < 0.4 ? 0.8 * Math.sin(k * 40) * (1 - k / 0.4) : 0)
    } else minutes = 720 - 45 * easeOut(span(t, T.strike, T.strike + 1.2)) + Math.max(0, t - T.strike - 1.2)
    this.hands[0].put(mat(hub[0], hub[1], (-minutes / 720) * Math.PI * 2), Z.hands)
    this.hands[1].put(mat(hub[0], hub[1], (-minutes / 60) * Math.PI * 2), Z.hands - 0.001)
    this.clouds.put(mat(10.4 + 1.5 * Math.sin(t * 0.045), 6.7), Z.clouds)
    // the night drape: down at the start, up 0.3-1.9 s, falls 11.1-12.9 s, flies out after the strike
    const reach = DRAPE_UP - DRAPE_DOWN
    let hemTop: number
    if (t < T.fall[0]) hemTop = DRAPE_DOWN + reach * easeIn(span(t, T.open[0], T.open[1]))
    else if (t < T.lift[0]) {
      const u = span(t, T.fall[0], T.fall[1])
      const drop = u < 0.85 ? 1.03 * ease(u / 0.85) : 1.03 - 0.03 * Math.sin(((u - 0.85) / 0.15) * Math.PI * 0.5)
      hemTop = DRAPE_UP - reach * drop
    } else hemTop = DRAPE_DOWN + reach * easeIn(span(t, T.lift[0], T.lift[1]))
    if (hemTop < DRAPE_UP - 0.05) {
      const body = DRAPE_TOP - hemTop
      if (body > 0.02) this.night.put(mat(24, DRAPE_TOP), Z.night, [29, body + 0.06])
      else this.night.show(false)
      this.hem.put(mat(24, hemTop), Z.hem)
    } else {
      this.night.show(false)
      this.hem.show(false)
    }
  }

  // ---------------------------------------------------------------------------------------------- Lantern City
  private town(t: number): void {
    if (t <= T.rise[0]) {
      this.cityFar.show(false)
      this.city.show(false)
      return
    }
    // the far row rises slower and less far than the near one: the two rows part like painted flats
    const far = (1 - ease(span(t, T.rise[0], T.rise[1]))) * 4.2
    const near = (1 - backOut(span(t, T.rise[0] + 0.25, T.rise[1] - 0.3))) * 7.2
    const drift = 0.12 * Math.sin(t * 0.21)
    this.cityFar.put(mat(10.4 + drift, 2.6 - far), Z.far)
    this.city.put(mat(10.4 + drift * 0.4, 2.6 - near), Z.city)
  }

  // ---------------------------------------------------------------------------------------------- the Stagemaster's rig
  /** The control bar in the two claws; returns the bar's map (its centre and tilt). */
  private rig(t: number): M {
    let y: number
    let tilt = 0
    const beat = Math.max(0, t - T.dance) * 2.2
    const DANCE = 8.55, SIGN = 8.6
    if (t < T.lower[0]) y = 14.5
    else if (t < T.wake) y = 14.5 - (14.5 - DANCE + 0.22) * backOut(span(t, T.lower[0], T.lower[1]))
    else if (t < T.dance) y = DANCE - 0.22 + 0.22 * backOut(span(t, T.wake, T.wake + 0.3))
    else if (t < T.bow) {
      y = DANCE + 0.09 * Math.abs(Math.sin(Math.PI * beat))
      tilt = 0.06 * Math.sin(Math.PI * beat)
    } else if (t < T.yank[0]) y = DANCE - 0.16 * Math.sin(Math.PI * span(t, T.bow, T.bow + 0.5)) + (t > T.midnight[0] ? 0.015 * wave(t, 23) : 0)
    else if (t < T.sign[0]) y = DANCE + 7 * easeIn(span(t, T.yank[0], T.yank[1]))
    else if (t < T.strike) {
      y = 14.5 - (14.5 - SIGN) * backOut(span(t, T.sign[0], T.sign[1]))
      tilt = 0.025 * wave(t, 0.8)
    } else {
      const k = t - T.strike
      y = SIGN + 0.5 * Math.sin((Math.min(k, 0.3) / 0.3) * Math.PI * 0.5) + 9 * easeIn(span(t, T.strike + 0.35, T.strike + 1.1))
      tilt = 0.16 * Math.exp(-k * 3) * Math.sin(k * 18)
    }
    const x = BAR_X + (t > T.sign[1] && t < T.strike ? 0.08 * wave(t, 0.6) : 0)
    const bar = mat(x, y, tilt)
    const rig = [this.pool[19], this.pool[16], this.pool[15], this.pool[18], this.pool[17]]
    // the rig is drawn in front of the frame, so it goes once the bar is above the paper valance (the forearms would
    // otherwise reach past the top of the house curtain); the marionettes and letters carry on up behind the valance
    if (y > 11.3) {
      for (const s of rig) s.show(false)
      return bar
    }
    rig[0].put(bar, Z.rig)
    // the claws: a hand on each end of the bar, the forearm reaching up past the valance; they work the bar in the dance
    const work = t > T.dance && t < T.bow ? Math.sin(Math.PI * beat) : 0
    const grip = joint('claw.hand', 'grip')
    for (const [f, hand, arm, key] of [
      [1, rig[1], rig[2], 'gl'],
      [-1, rig[3], rig[4], 'gr']
    ] as [number, Sprite, Sprite, string][]) {
      const [gx, gy] = apply(bar, ...joint('bar', key))
      const ah = tilt + f * (0.1 * work + 0.04 * wave(t, 1.7, f))
      const [ox, oy] = apply(mat(0, 0, ah, f * CLAW, CLAW), grip[0], grip[1])
      const wx = gx - ox,
        wy = gy - oy
      hand.put(mat(wx, wy, ah, f * CLAW, CLAW), Z.rig - 0.002)
      arm.put(mat(wx, wy, f * (0.2 + 0.05 * wave(t, 1.1, f) - 0.06 * work), f * CLAW, CLAW), Z.rig + 0.002)
    }
    return bar
  }

  // ---------------------------------------------------------------------------------------------- marionettes
  private pose(p: Puppet, t: number): Pose {
    const b = Math.max(0, t - T.dance) * 2.2 // beats
    if (t < T.wake) {
      // hanging limp; a twitch now and then (a hand, a head, a foot) before they wake
      const tw = (a: number) => Math.max(0, 1 - Math.abs(t - a) / 0.18)
      return {
        sway: 0.12 * p.face + (p.kind === 'ballerina' ? -0.25 * tw(3.8) : 0),
        aB: 0.1,
        aF: 0.15 + (p.kind === 'soldier' ? 1.2 * tw(3.4) : 0),
        lB: -0.05,
        lF: 0.08 + (p.kind === 'jester' ? 0.9 * tw(4.1) : 0),
        turn: 0
      }
    }
    if (t < T.dance) return { sway: 0, aB: 2.3, aF: 2.6, lB: -0.1, lF: 0.1, turn: 0 } // ta-da
    if (t >= T.yank[0]) return { sway: 0, aB: 0.3, aF: 0.4, lB: 0, lF: 0.1, turn: 0 } // pulled up: everything trails
    if (t >= T.bow) {
      const k = span(t, T.bow, T.bow + 0.3)
      return { sway: -0.18 * p.face * Math.sin(Math.PI * span(t, T.bow, T.bow + 0.6)), aB: 0.3 + 2.4 * k, aF: 0.2 + 2.7 * k, lB: -0.15, lF: 0.15, turn: 0 }
    }
    const s = Math.sin(Math.PI * b),
      c = Math.cos(Math.PI * b)
    if (p.kind === 'soldier') {
      // the drummer marches, knees up in turn, sticks beating twice a step; a turn on the fifth beat
      return {
        sway: 0.06 * c,
        aB: 0.9 + 0.45 * Math.sin(2 * Math.PI * b),
        aF: 1.1 + 0.45 * Math.sin(2 * Math.PI * b + 1.6),
        lB: 0.85 * Math.max(0, -s),
        lF: 0.85 * Math.max(0, s),
        turn: b > 4 && b < 5 ? b - 4 : 0
      }
    }
    if (p.kind === 'ballerina') {
      // port de bras into an arabesque, a pirouette, the arabesque again
      const up = ease(b / 1.5)
      const arab = b < 2 ? ease((b - 0.8) / 0.8) : b < 3 ? 1 - ease((b - 2) / 0.4) : ease((b - 3.4) / 0.6)
      return { sway: -0.1 * arab, aB: 0.6 + 2.0 * up + 0.2 * s, aF: 0.8 + 2.2 * up - 0.9 * arab, lB: -1.35 * arab, lF: 0.05, turn: b >= 2 && b < 3 ? b - 2 : 0 }
    }
    // the jester kicks and flaps, and spins on the third beat
    return {
      sway: 0.14 * s,
      aB: 1.6 + 1.1 * Math.max(0, s),
      aF: 1.4 + 1.2 * Math.max(0, -s),
      lB: -0.3 + 0.9 * Math.max(0, -c),
      lF: 0.2 + 1.0 * Math.max(0, c),
      turn: b > 2.5 && b < 3.5 ? b - 2.5 : 0
    }
  }

  private marionettes(t: number, dt: number, bar: M): void {
    const keys = ['sb', 'sf', 'hb', 'hf']
    for (const p of this.puppets) {
      if (t > T.yank[1] || t < T.lower[0] || bar[5] > 13.9) {
        for (const s of p.parts) s.show(false)
        continue
      }
      const [hx, hy] = apply(bar, ...joint('bar', p.hook))
      if (dt > 0) {
        const vx = p.px ? (hx - p.px) / dt : 0
        p.ax = p.px ? clamp((vx - p.vx) / dt, -40, 40) : 0
        p.vx = vx
      }
      p.px = hx
      const q = this.pose(p, t)
      const th = p.sway.step(dt, q.sway, -p.ax * 0.3)
      // a spin: the figure narrows to its edge and comes back facing the other way, and again
      const turn = q.turn > 0 ? Math.cos(Math.PI * 2 * q.turn) : 1
      const f = p.face * (turn < 0 ? -1 : 1) * Math.max(0.06, Math.abs(turn))
      const root = mul(mat(hx, hy, th), mat(0, 0, 0, f * PUPPET, PUPPET))
      const up = p.kind + '.upper'
      const targets = [q.aB, q.aF, q.lB, q.lF]
      p.parts[0].put(root, Z.cast)
      for (let i = 0; i < 4; i++) {
        // limbs hang under gravity: part of the body's sway is taken back out, and they lag when the hook moves
        const a = p.limbs[i].step(dt, targets[i] - 0.6 * th * Math.sign(f), p.ax * 0.4 * Math.sign(f))
        const [jx, jy] = joint(up, keys[i])
        p.parts[i + 1].put(mul(root, mat(jx, jy, a)), Z.cast + (i % 2 === 0 ? 0.003 : -0.003))
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- the sign
  private sign(t: number, dt: number, bar: M): void {
    const snap = T.strike + 0.05
    const hidden = bar[5] > 12.5
    this.letters.forEach((L, i) => {
      if (t < T.sign[0] || (hidden && !L.free)) {
        L.s.show(false)
        return
      }
      if (!L.free && t >= snap) {
        // the strings break: each letter falls on its own
        const [x, y] = apply(bar, L.x, -0.07)
        L.free = true
        L.fx = x
        L.fy = y
        L.vx = (L.x / 4.5) * 1.1 + Math.sin(i * 7.1) * 0.5
        L.vy = 1.6 + 0.6 * Math.cos(i * 3.3)
        L.a = L.swing.x
        L.va = (i % 2 ? 1 : -1) * (2 + (i % 3))
      }
      if (L.free) {
        L.vy -= 7 * dt
        L.fx += L.vx * dt
        L.fy += L.vy * dt
        L.a += L.va * dt
        if (L.fy < 1.6) L.s.show(false)
        else L.s.put(mat(L.fx, L.fy, L.a), Z.cast + 0.001 * i)
        return
      }
      const [x, y] = apply(bar, L.x, -0.07)
      // each letter swings on its strings, pushed by the bar's motion; the blow makes them all jump
      const jolt = t > T.strike - 0.02 ? (i - 3.5) * 0.08 : 0
      const a = L.swing.step(dt, jolt, -this.barAx * 0.25)
      L.s.put(mat(x, y, a), Z.cast + 0.001 * i)
    })
    const bx = bar[4]
    if (dt > 0) {
      const v = (bx - this.barX) / dt
      this.barAx = clamp((v - this.barV) / dt, -30, 30)
      this.barV = v
    }
    this.barX = bx
  }

  // ---------------------------------------------------------------------------------------------- the bell
  private bell(t: number, dt: number): M {
    const s = this.pool[8]
    if (t < T.bell[0]) {
      s.show(false)
      return mat(BAR_X, BELL_TOP + 6.2)
    }
    const y = BELL_TOP + 6.2 * (1 - backOut(span(t, T.bell[0], T.bell[1])))
    const m = mat(BAR_X, y, this.bellSwing.step(dt, 0.03 * wave(t, 1.4)))
    s.put(m, Z.bell)
    return m
  }

  // ---------------------------------------------------------------------------------------------- the hero
  private hero(t: number, dt: number, bell: M): void {
    const [armB, legB, body, legF, prop, shot] = [this.pool[9], this.pool[10], this.pool[11], this.pool[12], this.pool[13], this.pool[14]]
    if (t < T.walk[0]) {
      for (const s of [armB, legB, body, legF, prop, shot]) s.show(false)
      return
    }
    const kit = this.kit
    const [bx, by] = apply(bell, ...joint('bell', 'strike'))
    const sf = joint(kit + '.body', 'sf')
    const tip = joint(kit + '.prop', 'tip')
    const tipA = Math.atan2(tip[1], tip[0])
    // walk in from behind the left pillar
    const w = span(t, T.walk[0], T.walk[1])
    // where this role stops, approached smoothly so the hero never jumps if the role changes
    this.mark += ((kit === 'warden' ? MARK : MARK_FAR) - this.mark) * Math.min(1, dt * 3)
    let x = 8.9 + (this.mark - 8.9) * (1 - (1 - w) ** 1.6)
    const ph = ((x - 8.9) / 1.7) * Math.PI * 2
    const walking = 1 - span(t, T.walk[1] - 0.35, T.walk[1] + 0.1)
    let y = FLOOR_Y + HIP + 0.06 * Math.abs(Math.cos(ph)) * walking
    let lean = 0.05 * walking
    let lB = -0.45 * Math.sin(ph) * walking,
      lF = -lB
    const carry = kit === 'warden' ? 1.15 : kit === 'conductor' ? 0.55 : 0.95
    let aB = (kit === 'spot' ? 1.05 : 0.1) + 0.35 * Math.sin(ph) * walking
    let aF = carry + 0.08 * Math.sin(ph) * walking
    let aim = 0 // how much the front arm points the prop's tip at the bell
    let follow = 0
    const look = ease(span(t, T.walk[1], T.windup))
    const xHit = bx - 1.7 - sf[0] // the Warden's hip at the blow
    if (t >= T.walk[1] && t < T.strike + 0.6) {
      lean = -0.08 * look
      if (kit === 'warden') {
        // wind up, crouch, leap and bring the hammer over onto the bell
        const crouch = Math.sin(Math.PI * span(t, T.windup - 0.1, T.windup + 0.2))
        const leap = Math.sin(Math.PI * span(t, T.windup + 0.12, T.strike + 0.35))
        x = MARK + (xHit - MARK) * ease(span(t, T.windup + 0.1, T.strike))
        y = FLOOR_Y + HIP - 0.2 * crouch + 0.55 * leap
        lB = -0.5 * leap + 0.3 * crouch
        lF = 0.6 * leap - 0.2 * crouch
        aB = 0.4 + 0.9 * leap
        const wind = 2.45
        aF = t < T.windup + 0.2 ? carry + (wind - carry) * ease(span(t, T.walk[1], T.windup + 0.15)) : wind
        aim = t < T.windup + 0.2 ? 0 : easeIn(span(t, T.windup + 0.2, T.strike))
        follow = t > T.strike ? -0.45 * Math.sin(Math.PI * span(t, T.strike, T.strike + 0.5)) : 0
      } else if (kit === 'conductor') {
        // a flourish overhead, then the downbeat that sends a note to the bell
        const fl = span(t, T.windup - 0.35, T.strike - 0.45)
        aF = 0.55 + 2.15 * ease(fl * 1.6) + 0.35 * Math.sin(fl * Math.PI * 3) * ease(fl)
        aim = easeOut(span(t, T.strike - 0.45, T.strike - 0.33))
        aB = 1.0 + 0.9 * look
        lF = 0.15 * look
      } else {
        // the follow-spot raises the crossbow, aims and looses a bolt of light
        aim = ease(span(t, T.walk[1], T.windup + 0.2))
        aB = 1.05 + 0.2 * look
        lean = -0.04 * look + (t > T.strike - 0.3 ? -0.07 * Math.exp(-(t - T.strike + 0.3) * 8) : 0)
        lF = 0.25 * look
        lB = -0.2 * look
      }
    } else if (t >= T.strike + 0.6) {
      // the bow to the house: the prop held high, then breathing
      x = kit === 'warden' ? xHit : this.mark
      const hop = Math.sin(Math.PI * span(t, T.pose, T.pose + 0.35)) * 0.18
      y = FLOOR_Y + HIP + hop + (t > T.idle ? 0.025 * wave(t, 1.6) : 0)
      const hi = ease(span(t, T.pose - 0.1, T.pose + 0.3))
      aF = 1.2 + 1.55 * hi + 0.05 * wave(t, 1.6, 1)
      aB = 0.3 + 1.1 * hi + 0.06 * wave(t, 1.6)
      lean = -0.05 * hi
      lF = 0.12 * hi
      lB = -0.12 * hi
    }
    const l = this.lean.step(dt, lean)
    const root = mat(x, y, l)
    this.heroX = x
    if (aim > 0) {
      const [px, py] = apply(root, sf[0], sf[1])
      const want = Math.atan2(by - py, bx - px) - tipA - l
      aF = aF + (want - aF) * aim
    }
    aF += follow
    const j = (key: string) => joint(kit + '.body', key)
    const sb = j('sb'),
      hb = j('hb'),
      hf = j('hf')
    const front = mul(root, mat(sf[0], sf[1], aF))
    armB.put(mul(root, mat(sb[0], sb[1], aB)), Z.cast + 0.004)
    legB.put(mul(root, mat(hb[0], hb[1], lB)), Z.cast + 0.003)
    body.put(root, Z.cast)
    legF.put(mul(root, mat(hf[0], hf[1], lF)), Z.cast - 0.002)
    prop.put(front, Z.cast - 0.004)
    // what the ranged roles send: a note on a hop, a bolt straight
    const launch = T.strike - 0.3
    if (kit !== 'warden' && t > launch && t < T.strike) {
      const u = span(t, launch, T.strike)
      const [tx, ty] = apply(front, tip[0], tip[1])
      const sx = tx + (bx - tx) * u
      const sy = ty + (by - ty) * u + (kit === 'conductor' ? 0.6 * Math.sin(Math.PI * u) : 0)
      const ang = kit === 'conductor' ? 0.3 * Math.sin(u * 9) : Math.atan2(by - ty, bx - tx)
      const k = kit === 'conductor' ? 1.4 : 1
      shot.put(mat(sx, sy, ang, k, k), Z.cast - 0.006)
    } else shot.show(false)
    if (!this.struck && t >= T.strike) {
      this.struck = true
      this.bellSwing.v += 2.6
      this.onStrike(point(bx, by, Z.cast))
    }
  }

  // ---------------------------------------------------------------------------------------------- after the strike
  private finale(t: number, bell: M): void {
    // the ring: two lace rings open from the bell, one after the other
    const [rx, ry] = apply(bell, ...joint('bell', 'strike'))
    const r1 = span(t, T.strike, T.strike + 0.42),
      r2 = span(t, T.strike + 0.42, T.strike + 0.9)
    if (r1 > 0 && r1 < 1) {
      const k = 0.6 + 1.7 * easeOut(r1)
      this.ring.put(mat(rx, ry, 0, k, k), Z.fx)
    } else if (r2 > 0 && r2 < 1) {
      const k = 0.5 + 1.2 * easeOut(r2)
      this.ring.put(mat(rx, ry, 0.11, k, k), Z.fx)
    } else this.ring.show(false)
    // Confetti, each piece on its own: it tumbles out from behind the valance (flipping, so it turns edge-on
    // and back), sways as it falls and lands on the paper stage's floor line, then falls again from the top.
    this.confetti.forEach((c, i) => {
      const b = this.bits[i]
      const u = t - T.confetti - b.delay
      const drop = BIT_TOP - FLOOR_Y
      const run = u > 0 ? u % (drop / b.v) : -1
      if (run < 0) return c.show(false)
      const y = BIT_TOP - b.v * run
      const k = easeOut(run / 0.3) * clamp((y - FLOOR_Y) / 0.5, 0, 1) // in from edge-on; shrinks as it lands
      if (k <= 0.01) return c.show(false)
      const flipX = Math.cos(run * b.flip + b.ph)
      c.put(mat(b.x + b.amp * Math.sin(run * b.f + b.ph), y, b.ph + b.spin * run, k * (Math.abs(flipX) < 0.12 ? 0.12 * Math.sign(flipX || 1) : flipX), k), Z.fx + 0.0005 + 0.00002 * i)
    })
    void this.boss
  }
}
