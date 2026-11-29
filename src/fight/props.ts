// Stage pieces the duel uses: the turntable (phase II), the batten (the clock hand the Stagemaster sweeps), the
// resonance bolt, the firework shells, the OVER letters (phase III: O-V-E-R as pillars it can be lured into), and the
// warning marks every attack draws on the boards.
import { Billboard, BillboardMode, engine, Entity, Material, MaterialTransparencyMode, MeshCollider, MeshRenderer, TextureWrapMode, Transform, Tween } from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector2 } from '@dcl/sdk/math'
import { add, clamp, distance, ease, flatDistance, mul, normalize, point, Point, sub } from '../core/math'
import { block, cylinder, model, place, show } from '../core/mesh'
import * as C from '../theatre/palette'
import { addSurface, CAMERA_BLOCK, STAGE } from '../theatre/venue'

export const DISC = { c: point(24, STAGE, 31.4), r: 10.2, h: 0.18 }
export const DISC_TOP = STAGE + DISC.h
export const BATTEN = { inner: 1.6, outer: 10.8, low: 0.45, high: 1.5 }
/** Firework shells the barrage can have in the air at once (each with its own landing circle). */
export const SHELLS = 16
const WORD = 'OVER'
// O, V, E, R fall at Act III's change and stand as pillars it can be lured into. They stand at the quarters of the
// whole Act III floor (34 x 38.6 m), 17 m apart and 8.5 m off the walls, so a charge can be lured into each from every
// side, and nowhere is more than 12.7 m from one. O and R stand on the stopped turntable's edge; read from the house
// the word runs O (front left), V, E (back), R (front right).
export const LETTERS = [
  { x: 15.5, z: 30.0, w: 2.6, h: 4.2 },
  { x: 15.5, z: 49.4, w: 2.6, h: 4.2 },
  { x: 32.5, z: 49.4, w: 2.6, h: 4.2 },
  { x: 32.5, z: 30.0, w: 2.6, h: 4.2 }
]

type Letter = { ped: Entity; vis: Entity; ring: Entity; rise: number; fall: number; broken: boolean; landed: boolean }

/** What a warning asks of the player: get out (crimson), jump (yellow) or dash (teal). The hues sit well away from
 * the boards' warm wood-and-gold palette, so a warning never blends into the floor. */
export type Tone = 'out' | 'jump' | 'dash'
const TONES: Record<Tone, Color3> = { out: Color3.create(1, 0.12, 0.2), jump: Color3.create(1, 0.85, 0.08), dash: Color3.create(0.15, 1, 0.85) }
const HOT = Color3.create(1, 0.92, 0.78)
/** The flare a mark gives at the instant the blow lands: its own colour, lifted toward white. */
const READY: Record<Tone, Color3> = { out: Color3.create(1, 0.55, 0.55), jump: Color3.create(1, 0.95, 0.55), dash: Color3.create(0.65, 1, 0.95) }
/** The dark underlay under every mark (unlit): the bright rim always sits on a dark band, whatever the boards. */
const SHADE = Color3.create(0.03, 0.015, 0.025)
const SHADE_ALPHA = 0.6
/** A flat glowing sprite on the boards: a white texture with the shape in its alpha, tinted here. */
type Decal = { e: Entity; tex: string; alpha: number; color: Color3; repeat: boolean; offset: number; tiles: number }
function decal(tex: string, repeat = false): Decal {
  const e = engine.addEntity()
  Transform.create(e, { position: point(0, -40, 0), rotation: Quaternion.fromEulerDegrees(90, 0, 0) })
  MeshRenderer.setPlane(e)
  show(e, false)
  return { e, tex, alpha: -1, color: HOT, repeat, offset: 0, tiles: 1 }
}
/** Repaints only on a whole step (alpha in tenths), so a mark replaces its material a few times per wind-up instead
 * of every tick, which is cheaper for the renderer. */
function paint(d: Decal, color: Color3, alpha: number, offset = 0, tiles = 1): void {
  alpha = Math.round(alpha * 10) / 10
  if (alpha === d.alpha && color === d.color && offset === d.offset && tiles === d.tiles) return
  d.alpha = alpha
  d.color = color
  d.offset = offset
  d.tiles = tiles
  const t = Material.Texture.Common({
    src: 'assets/fx/' + d.tex + '.png',
    wrapMode: d.repeat ? TextureWrapMode.TWM_REPEAT : TextureWrapMode.TWM_CLAMP,
    offset: d.repeat ? Vector2.create(0, offset) : undefined,
    tiling: d.repeat ? Vector2.create(1, tiles) : undefined
  })
  const dark = color === SHADE
  Material.setPbrMaterial(d.e, {
    texture: t,
    alphaTexture: t,
    emissiveTexture: dark ? undefined : t,
    albedoColor: Color4.create(color.r, color.g, color.b, alpha),
    emissiveColor: dark ? Color3.Black() : color,
    emissiveIntensity: dark ? 0 : 2.4 * alpha,
    roughness: 1,
    metallic: 0,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
}

export type Bolt = { phase: 'idle' | 'incoming' | 'returning' | 'fizzle'; at: Point; v: Point; t: number; speed: number }

export class Props {
  readonly disc: Entity
  private spinning = false
  // the sweep weapon is the boss's own clock hand on an axle from its belly
  private readonly handLow = model('sm-hand-low')
  private readonly handHigh = model('sm-hand-high')
  private readonly axle = model('sm-axle')
  readonly bolt: Bolt = { phase: 'idle', at: point(0, 0, 0), v: point(0, 0, 0), t: 0, speed: 8 }
  private readonly boltModel: Entity
  private readonly boltGlow: Entity
  private readonly zones: { rim: Decal; fill: Decal; shade: Decal }[] = []
  private readonly lanes: { rim: Decal; fill: Decal; shade: Decal }[] = []
  private readonly sweep = { rim: decal('tele-fan'), fill: decal('tele-fan-fill'), shade: decal('tele-fan-shadow') }
  private readonly shock = decal('shock')
  private readonly shells: { e: Entity; glow: Entity }[] = []
  readonly wave: Entity
  private readonly letters: Letter[] = []
  lettersUp = false
  private dropT = -1

  constructor() {
    // the collider is a plain cylinder with no mesh; the revolving stage itself is a model riding on it
    this.disc = cylinder(point(DISC.c.x, STAGE + DISC.h / 2, DISC.c.z), point(DISC.r * 2, DISC.h, DISC.r * 2), C.JADE, 0.06, true)
    MeshRenderer.deleteFrom(this.disc)
    MeshCollider.setCylinder(this.disc, undefined, undefined, CAMERA_BLOCK)
    const deck = model('th-turntable')
    const dt = Transform.getMutable(deck)
    dt.parent = this.disc
    dt.scale = point(1 / (DISC.r * 2), 1 / DISC.h, 1 / (DISC.r * 2))
    addSurface((p) => (flatDistance(p, DISC.c) <= DISC.r ? DISC_TOP : undefined))
    this.hideBatten()
    this.boltModel = model('resonance-bolt')
    this.boltGlow = block(point(0, -40, 0), point(0.7, 0.7, 0.7), C.AMBER, 3)
    show(this.boltModel, false)
    show(this.boltGlow, false)
    // circles 0..3 for the moves, 4..19 for the barrage's shells
    for (let i = 0; i < 4 + SHELLS; i++) this.zones.push({ rim: decal('tele-disc'), fill: decal('tele-fill'), shade: decal('tele-shadow') })
    for (let i = 0; i < 4; i++) this.lanes.push({ rim: decal('tele-lane', true), fill: decal('tele-lane', true), shade: decal('tele-lane-shadow') })
    for (let i = 0; i < SHELLS; i++) {
      const e = model('sm-shell')
      show(e, false)
      const glow = engine.addEntity()
      Transform.create(glow, { position: point(0, -40, 0), scale: point(1.7, 1.7, 1.7) })
      MeshRenderer.setPlane(glow)
      Billboard.create(glow, { billboardMode: BillboardMode.BM_ALL })
      const t = Material.Texture.Common({ src: 'assets/fx/glow.png' })
      Material.setPbrMaterial(glow, {
        texture: t,
        alphaTexture: t,
        emissiveTexture: t,
        albedoColor: Color4.create(1, 0.62, 0.3, 0.85),
        emissiveColor: Color3.create(1, 0.62, 0.3),
        emissiveIntensity: 2.4,
        transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
      })
      show(glow, false)
      this.shells.push({ e, glow })
    }
    this.wave = model('toll-wave')
    show(this.wave, false)
    LETTERS.forEach((L, i) => {
      // the block is the collider; the marquee letter model is drawn on it
      const ped = block(point(L.x, -30, L.z), point(L.w, 1, L.w), C.IVORY, 0.05, true)
      MeshRenderer.deleteFrom(ped)
      MeshCollider.setBox(ped, CAMERA_BLOCK) // the camera stops at a letter instead of ending up inside it
      const vis = model('th-pillar-' + WORD[i], point(L.x, -30, L.z))
      show(vis, false)
      const ring = model('impact-ring')
      show(ring, false)
      this.letters.push({ ped, vis, ring, rise: 0, fall: 0, broken: false, landed: false })
    })
  }

  reset(): void {
    this.spin(false)
    Transform.getMutable(this.disc).rotation = Quaternion.Identity()
    this.hideBatten()
    this.endBolt()
    for (let i = 0; i < 4; i++) {
      this.mark(i, undefined)
      this.lane(i, undefined)
    }
    this.fan(undefined)
    this.clearShells()
    show(this.wave, false)
    show(this.shock.e, false)
    this.lettersUp = false
    this.dropT = -1
    for (const l of this.letters) {
      l.rise = l.fall = 0
      l.broken = l.landed = false
      show(l.ped, false)
      show(l.vis, false)
      show(l.ring, false)
      place(l.ped, point(0, -30, 0))
      place(l.vis, point(0, -30, 0))
    }
  }
  // ------------------------------------------------ turntable
  spin(on: boolean, degPerSec = 16): void {
    if (on === this.spinning) return
    this.spinning = on
    if (on) Tween.setRotateContinuous(this.disc, Quaternion.fromEulerDegrees(0, 45, 0), degPerSec)
    else Tween.deleteFrom(this.disc)
  }
  // ------------------------------------------------ batten
  /** Draws the clock hand from the spider's centre outward along `angle` at `y` (amber hour hand low, jade minute hand
   * high), unfolded to `extend` (0..1) of its length, on an axle down from the belly at height `top`. */
  drawBatten(center: Point, angle: number, y: number, low: boolean, extend = 1, top?: number): void {
    const e = low ? this.handLow : this.handHigh
    show(e, true)
    show(low ? this.handHigh : this.handLow, false)
    const k = 0.2 + 0.8 * clamp(extend, 0, 1)
    place(e, point(center.x, y, center.z), 0, (angle * 180) / Math.PI, 0, point(1, 1, k))
    const drop = top === undefined ? 0 : top - y
    show(this.axle, drop > 0.1)
    if (top !== undefined && drop > 0.1) place(this.axle, point(center.x, top, center.z), 0, (angle * 180) / Math.PI, 0, point(1, drop, 1))
  }
  hideBatten(): void {
    show(this.handLow, false)
    show(this.handHigh, false)
    show(this.axle, false)
  }
  // ------------------------------------------------ the barrage's firework shells
  /** Shell i in flight at `at` (tumbling by `spin` degrees), or hidden. */
  shell(i: number, at: Point | undefined, spin = 0): void {
    const s = this.shells[i]
    if (!s) return
    show(s.e, !!at)
    show(s.glow, !!at)
    if (!at) return
    place(s.e, at, spin, spin * 0.7, 0)
    Transform.getMutable(s.glow).position = at
  }
  /** Every shell and its landing circle gone (a move cancelled, a phase change). */
  clearShells(): void {
    for (let i = 0; i < SHELLS; i++) {
      this.shell(i, undefined)
      this.mark(4 + i, undefined)
    }
  }
  // ------------------------------------------------ bolt
  launchBolt(from: Point, toward: Point, speed: number): void {
    const b = this.bolt
    b.at = { ...from }
    b.speed = speed
    b.v = mul(normalize(sub(toward, from)), speed)
    b.phase = 'incoming'
    b.t = 0
    show(this.boltModel, true)
    show(this.boltGlow, true)
  }
  returnBolt(speed: number): void {
    this.bolt.phase = 'returning'
    this.bolt.speed = speed
  }
  endBolt(): void {
    this.bolt.phase = 'idle'
    show(this.boltModel, false)
    show(this.boltGlow, false)
  }
  /** Moves the bolt one step; says whether it reached the player or the mask or was lost (undefined: still flying). */
  flyBolt(d: number, chest: Point, mask: Point): 'reach-player' | 'reach-mask' | 'lost' | undefined {
    const b = this.bolt
    if (b.phase === 'idle') return undefined
    b.t += d
    let result: 'reach-player' | 'reach-mask' | 'lost' | undefined
    if (b.phase === 'incoming') {
      // Homes in on the chest until the last 1.5 m, so a moving player meets it and a late dash still dodges.
      const want = mul(normalize(sub(chest, b.at)), b.speed)
      const k = distance(b.at, chest) > 1.5 ? 1 - Math.exp(-d * 7) : 0
      b.v = add(mul(b.v, 1 - k), mul(want, k))
      if (distance(b.at, chest) < 0.75) result = 'reach-player'
    } else if (b.phase === 'returning') {
      b.v = mul(normalize(sub(mask, b.at)), b.speed)
      if (distance(b.at, mask) < 1.4) result = 'reach-mask'
    }
    b.at = add(b.at, mul(b.v, d))
    if (b.at.y < STAGE - 0.5 || b.t > 8) result = 'lost'
    if ((b.phase as string) !== 'idle') {
      place(this.boltModel, b.at, 0, b.t * 400, 0, point(1.6, 1.6, 1.6))
      const pulse = 0.55 + Math.sin(b.t * 30) * 0.12
      place(this.boltGlow, b.at, 45, 45, 0, point(pulse, pulse, pulse))
    }
    return result
  }
  // ------------------------------------------------ warning marks
  // Every telegraph shows the whole danger area at once (a rim with clock ticks), and a fill that grows from the
  // centre and reaches the rim exactly when the blow lands; at that moment the whole mark flares white-hot.
  /** A circle that crosses the turntable (18 cm proud of the boards) is drawn at the deck's height, so the disc never
   * hides it; the part off the deck floats those 18 cm above the boards. */
  private overDeck(at: Point, radius: number): Point {
    if (at.y >= DISC_TOP - 0.01) return at
    return flatDistance(at, DISC.c) - radius < DISC.r ? point(at.x, DISC_TOP, at.z) : at
  }
  /** A danger circle on the boards (stab target, slam area, stomp and toll reach, the batten's sweep); slots 0..3
   * serve the moves and the chorus, 4.. the barrage's shells. `fill` is the wind-up's progress (0..1); `spin` turns
   * the clock ticks. */
  mark(slot: number, at: Point | undefined, radius = 1.35, spin = 0, fill = 1, tone: Tone = 'out'): void {
    const z = this.zones[slot]
    if (!z) return // a slot that does not exist is ignored rather than throwing every tick
    show(z.rim.e, !!at)
    show(z.fill.e, !!at)
    show(z.shade.e, !!at)
    if (!at) return
    at = this.overDeck(at, radius)
    const k = clamp(fill, 0, 1)
    const ready = k >= 0.97
    const c = TONES[tone]
    place(z.shade.e, point(at.x, at.y + 0.06, at.z), 90, 0, 0, point(radius * 2.2, radius * 2.2, 1))
    paint(z.shade, SHADE, SHADE_ALPHA)
    place(z.rim.e, point(at.x, at.y + 0.075, at.z), 90, spin, 0, point(radius * 2, radius * 2, 1))
    paint(z.rim, ready ? READY[tone] : c, ready ? 1 : 0.6 + 0.3 * k)
    const fr = radius * Math.max(0.04, k)
    place(z.fill.e, point(at.x, at.y + 0.09, at.z), 90, 0, 0, point(fr * 2, fr * 2, 1))
    // big areas (stomp, toll, batten) fill fainter so the boards and the boss's feet stay readable through them
    const body = radius > 6 ? 0.45 : 0.7
    paint(z.fill, ready ? READY[tone] : c, ready ? body + 0.2 : body)
  }
  /** The reach of a swipe: a 144 degree fan from the boss along `dir`, filling with the wind-up;
   * `alpha` fades it out while the claw sweeps across. */
  fan(at: Point | undefined, dir = point(0, 0, 1), radius = 5.9, fill = 1, alpha = 1): void {
    const f = this.sweep
    show(f.rim.e, !!at && alpha > 0.02)
    show(f.fill.e, !!at && alpha > 0.02)
    show(f.shade.e, !!at && alpha > 0.02)
    if (!at || alpha <= 0.02) return
    at = this.overDeck(at, radius) // over the turntable like the rings
    const k = clamp(fill, 0, 1)
    const ready = k >= 0.97
    const yaw = (Math.atan2(dir.x, dir.z) * 180) / Math.PI
    place(f.shade.e, point(at.x, at.y + 0.06, at.z), 90, yaw, 0, point(radius * 2.12, radius * 2.12, 1))
    paint(f.shade, SHADE, SHADE_ALPHA * alpha)
    place(f.rim.e, point(at.x, at.y + 0.075, at.z), 90, yaw, 0, point(radius * 2, radius * 2, 1))
    paint(f.rim, ready ? READY.out : TONES.out, (ready ? 1 : 0.6 + 0.3 * k) * alpha)
    const fr = radius * Math.max(0.04, k)
    place(f.fill.e, point(at.x, at.y + 0.09, at.z), 90, yaw, 0, point(fr * 2, fr * 2, 1))
    paint(f.fill, ready ? READY.out : TONES.out, (ready ? 0.9 : 0.7) * alpha)
  }
  /** A charge lane on the boards from `a` for `length` m along `dir`: rails and chevrons that crawl toward the far
   * end, and a bright fill that runs down the lane with the wind-up. */
  lane(slot: number, a: Point | undefined, dir = point(0, 0, 1), length = 10, width = 2.6, fill = 1, tone: Tone = 'out'): void {
    const l = this.lanes[slot]
    show(l.rim.e, !!a)
    show(l.fill.e, !!a)
    show(l.shade.e, !!a)
    if (!a) {
      if (Tween.has(l.rim.e)) Tween.deleteFrom(l.rim.e)
      return
    }
    // the chevrons crawl toward the far end (an engine-side texture scroll: no material change per tick)
    if (!Tween.has(l.rim.e)) Tween.setTextureMoveContinuous(l.rim.e, Vector2.create(0, -1), 1.2)
    // a lane that crosses the deck is drawn at the deck's height, like the rings (overDeck)
    {
      const ex = DISC.c.x - a.x
      const ez = DISC.c.z - a.z
      const along = clamp(ex * dir.x + ez * dir.z, 0, length)
      const off = Math.hypot(a.x + dir.x * along - DISC.c.x, a.z + dir.z * along - DISC.c.z)
      if (a.y < DISC_TOP - 0.01 && off < DISC.r + width / 2) a = point(a.x, DISC_TOP, a.z)
    }
    const k = clamp(fill, 0, 1)
    const ready = k >= 0.97
    const yaw = (Math.atan2(dir.x, dir.z) * 180) / Math.PI
    const tiles = Math.max(1, Math.round(length / (width * 2)))
    const mid = add(a, mul(dir, length / 2))
    place(l.shade.e, point(mid.x, a.y + 0.06, mid.z), 90, yaw, 0, point(width * 1.3, length + 0.8, 1))
    paint(l.shade, SHADE, SHADE_ALPHA)
    place(l.rim.e, point(mid.x, a.y + 0.075, mid.z), 90, yaw, 0, point(width, length, 1))
    paint(l.rim, ready ? READY[tone] : TONES[tone], ready ? 1 : 0.6 + 0.3 * k, 0, tiles)
    const fl = Math.max(0.1, length * k)
    const fm = add(a, mul(dir, fl / 2))
    place(l.fill.e, point(fm.x, a.y + 0.09, fm.z), 90, yaw, 0, point(width * 0.92, fl, 1))
    paint(l.fill, ready ? READY[tone] : TONES[tone], ready ? 0.9 : 0.55, 0, 1)
  }
  /** The expanding ring of a stomp or a toll, with its bright shock front racing across the boards. */
  drawWave(at: Point | undefined, r = 1, flat = true): void {
    show(this.wave, !!at)
    show(this.shock.e, !!at && r > 1.4)
    if (!at) return
    const deck = this.overDeck(at, r)
    place(this.wave, point(at.x, deck.y + 0.1, at.z), 0, 0, 0, point(r, flat ? 0.5 : r * 0.6, r))
    if (r <= 1.4) return
    const floor = this.overDeck(point(at.x, STAGE, at.z), r).y
    place(this.shock.e, point(at.x, (flat ? deck.y : floor) + 0.08, at.z), 90, 0, 0, point(r * 2.08, r * 2.08, 1))
    paint(this.shock, TONES.jump, 1)
  }
  // ------------------------------------------------ letters
  dropLetters(): void {
    this.lettersUp = true
    this.dropT = 0
  }
  /** Standing OVER pillars, for the charge to run into. */
  pillars(): { i: number; at: Point; half: number }[] {
    const out: { i: number; at: Point; half: number }[] = []
    this.letters.forEach((l, i) => {
      if (!l.broken && l.rise >= 1) out.push({ i, at: point(LETTERS[i].x, STAGE, LETTERS[i].z), half: LETTERS[i].w / 2 })
    })
    return out
  }
  get overLeft(): number {
    return this.letters.filter((l) => !l.broken).length
  }
  smash(i: number): Point {
    const l = this.letters[i]
    l.broken = true
    show(l.ped, false)
    show(l.vis, false)
    place(l.ped, point(0, -30, 0))
    place(l.vis, point(0, -30, 0))
    return point(LETTERS[i].x, STAGE + LETTERS[i].h * 0.6, LETTERS[i].z)
  }
  /** Where a falling letter lands, for the warning and the hit check, while it is coming down. */
  falling(): { at: Point; half: number; landing: boolean }[] {
    const out: { at: Point; half: number; landing: boolean }[] = []
    this.letters.forEach((l, i) => {
      if (this.dropT < 0 || l.landed) return
      const start = i * 0.28
      if (this.dropT >= start) out.push({ at: point(LETTERS[i].x, STAGE, LETTERS[i].z), half: LETTERS[i].w / 2, landing: this.dropT >= start + 0.85 })
    })
    return out
  }
  /** Animates the drop; returns the letters that landed this frame. */
  updateLetters(dt: number): number[] {
    const landed: number[] = []
    if (this.dropT >= 0) this.dropT += dt
    this.letters.forEach((l, i) => {
      if (!this.lettersUp || l.broken) return
      const L = LETTERS[i]
      const start = i * 0.28
      if (this.dropT >= 0) {
        l.rise = Math.min(1, Math.max(0, (this.dropT - start - 0.6) / 0.3))
        const before = l.fall
        l.fall = Math.min(1, Math.max(0, (this.dropT - start) / 0.9))
        if (before < 1 && l.fall >= 1 && !l.landed) {
          l.landed = true
          landed.push(i)
        }
        show(l.ring, l.fall > 0 && l.fall < 1)
        if (l.fall < 1) place(l.ring, point(L.x, STAGE + 0.06, L.z), 0, this.dropT * 100, 0, point(L.w * 0.75, 1, L.w * 0.75))
      }
      // The block falls from the flies with its letter, and lands as a pillar.
      const fallY = (1 - ease(l.fall)) * 12
      const h = L.h
      show(l.ped, l.fall > 0)
      show(l.vis, l.fall > 0)
      place(l.ped, point(L.x, STAGE + h / 2 + fallY, L.z), 0, 0, 0, point(L.w, h, L.w))
      place(l.vis, point(L.x, STAGE + h / 2 + fallY, L.z))
    })
    if (this.dropT > LETTERS.length * 0.28 + 1.2) this.dropT = -1
    return landed
  }
}
