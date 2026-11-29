// Hit feel and atmosphere: particle bursts (gold star sparks, dust, porcelain shards, wood chips), additive flashes,
// expanding ground rings, dust motes in the light and petals at the curtain call. Sprites: assets/fx. It owns 8
// particle emitters (see the budget below).
// Every impact already plays a positional sound, so the sound pool calls onSound and the matching visual fires at
// the same place and moment.
import {
  Billboard,
  BillboardMode,
  engine,
  Entity,
  Material,
  MaterialTransparencyMode,
  LightSource,
  MeshRenderer,
  ParticleSystem,
  PBParticleSystem_BlendMode,
  PBParticleSystem_PlaybackState,
  PBParticleSystem_SimulationSpace,
  TextShape,
  Font,
  Transform
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { distance, point, Point } from '../core/math'
import { show } from '../core/mesh'

// Particle budget: 10 emitters is the phone's hard limit (past it the scene does not load) and about 1000 live
// particles the desktop's; boss/forms.ts takes 2 emitters and this module the other 8. So bursts share four warm
// emitters by look ("channels"), the claw/bolt streak is one emitter that follows whichever is quickest, and the
// atmosphere is two (motes, curtain-call petals): 4 + 1 + 1 (windup sparks) + 2 = 8.
type Channel = 'spark' | 'streak' | 'dust' | 'debris'
const CHANNELS: Record<Channel, number> = { spark: 130, streak: 100, dust: 110, debris: 60 }
type Burst = { ch: Channel; tex: string; count: number; life: number; size: [number, number]; speed: [number, number]; gravity: number; add: boolean; c0: Color4; c1: Color4; radius: number; spin?: boolean }
const BURSTS: Record<string, Burst> = {
  spark: { ch: 'spark', tex: 'spark', count: 24, life: 0.5, size: [0.35, 0.8], speed: [4.5, 10], gravity: 0.7, add: true, c0: Color4.create(1, 0.92, 0.6, 1), c1: Color4.create(1, 0.6, 0.25, 0), radius: 0.15 },
  heavy: { ch: 'spark', tex: 'spark', count: 44, life: 0.7, size: [0.5, 1.2], speed: [6, 14], gravity: 0.8, add: true, c0: Color4.create(1, 0.95, 0.7, 1), c1: Color4.create(1, 0.5, 0.2, 0), radius: 0.25 },
  dust: { ch: 'dust', tex: 'dust', count: 26, life: 1.0, size: [0.9, 1.9], speed: [3, 6.5], gravity: -0.05, add: false, c0: Color4.create(1, 0.92, 0.82, 0.92), c1: Color4.create(1, 0.9, 0.8, 0), radius: 0.8 },
  bigdust: { ch: 'dust', tex: 'dust', count: 44, life: 1.4, size: [1.4, 3.0], speed: [4, 8], gravity: -0.05, add: false, c0: Color4.create(1, 0.9, 0.8, 0.92), c1: Color4.create(1, 0.88, 0.78, 0), radius: 1.6 },
  shards: { ch: 'debris', tex: 'shard', count: 30, life: 1.3, size: [0.22, 0.5], speed: [4, 9], gravity: 1.2, add: false, c0: Color4.create(1, 1, 1, 1), c1: Color4.create(1, 1, 1, 0), radius: 0.5, spin: true },
  chips: { ch: 'debris', tex: 'chip', count: 16, life: 1.1, size: [0.16, 0.34], speed: [3, 7.5], gravity: 1.4, add: false, c0: Color4.create(1, 1, 1, 1), c1: Color4.create(1, 1, 1, 0), radius: 0.35, spin: true },
  // a firework shell bursting: festive two-colour sparks (the colours are picked per burst, see burst())
  firework: { ch: 'spark', tex: 'spark', count: 34, life: 0.95, size: [0.3, 0.75], speed: [5, 11], gravity: 0.55, add: true, c0: Color4.create(1, 0.85, 0.4, 1), c1: Color4.create(1, 0.3, 0.6, 0), radius: 0.3 },
  // hot embers that streak along their flight (faceTravelDirection) off every boss impact
  embers: { ch: 'streak', tex: 'streak', count: 40, life: 0.6, size: [0.3, 0.6], speed: [8, 17], gravity: 1.1, add: true, c0: Color4.create(1, 0.9, 0.62, 1), c1: Color4.create(1, 0.32, 0.12, 0), radius: 0.3 }
}
/** Ground decals left by a boss blow: a racing shock front, glowing cracks, a dark scorch. */
type Decal = { e: Entity; tex: string; age: number; life: number; size: number; color: Color3; a?: number; c?: Color3 }
// `a`/`c`: the alpha step and colour last painted. Materials are only replaced on a whole step (1/10th) rather than
// every tick, which keeps material churn low while many sprites fade at once.
type Flash = { e: Entity; age: number; life: number; size: number; color: Color3; ground: boolean; tex: string; a?: number; c?: Color3 }
const WHITE = Color3.create(1, 0.95, 0.85)
/** Seconds an emitter's rate stays open for one burst (two or three scene ticks). */
const FIRE = 0.06
const AMBER = Color3.create(1, 0.66, 0.25)
const RED = Color3.create(1, 0.3, 0.25)
const TEAL = Color3.create(0.4, 1, 0.9)
const CORAL_GLOW = Color3.create(1, 0.42, 0.3)
const HOT = Color3.create(1, 0.92, 0.78)
/** White-hot, then orange, then a dull ember red: the cracks' colour in 9 steps (repainted only on a step, see Flash). */
const CRACK_COLORS = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
  const k = i / 8
  return k < 0.25 ? Color3.lerp(HOT, AMBER, k / 0.25) : Color3.lerp(AMBER, Color3.create(0.7, 0.16, 0.08), (k - 0.25) / 0.75)
})
/** Firework spark colour pairs (gold-rose, teal-white, amber-violet, crimson-gold). */
const FIREWORK: [Color4, Color4][] = [
  [Color4.create(1, 0.85, 0.35, 1), Color4.create(1, 0.4, 0.65, 1)],
  [Color4.create(0.4, 1, 0.9, 1), Color4.create(1, 1, 1, 1)],
  [Color4.create(1, 0.7, 0.25, 1), Color4.create(0.7, 0.45, 1, 1)],
  [Color4.create(1, 0.3, 0.3, 1), Color4.create(1, 0.85, 0.4, 1)]
]
/** Windup glow colours by what the warning asks: get out, jump, dash (the telegraph colours in fight/props.ts). */
export const TONE_GLOW: Record<string, Color3> = { out: Color3.create(1, 0.2, 0.24), jump: Color3.create(1, 0.82, 0.15), dash: Color3.create(0.2, 1, 0.85) }

export class Effects {
  private readonly motes: Entity
  private readonly petals: Entity
  private readonly flashes: Flash[] = []
  private readonly rings: Flash[] = []
  private readonly stars: Flash[] = []
  private readonly pillars: Flash[] = []
  private readonly trail = { e: engine.addEntity(), on: false, dt: 0, last: [] as (Point | undefined)[] }
  private readonly numbers: { e: Entity; age: number; at: Point; crit: boolean; color: Color4; drift: number }[] = []
  private readonly slashes: { e: Entity; wait: number; age: number; life: number; at: Point; rot: Quaternion; size: number }[] = []
  private readonly pools: Partial<Record<Channel, { e: Entity; until: number; kind: string }>> = {}
  private readonly flares: Flash[] = []
  private readonly beams: Flash[] = []
  private readonly glows: Flash[] = []
  private readonly shocks: Decal[] = []
  private readonly cracks: Decal[] = []
  private readonly scorches: Decal[] = []
  private readonly smear = { e: engine.addEntity(), tex: '', on: false, fade: 0, yaw: undefined as number | undefined, size: 1, at: point(0, -20, 0), alpha: 0 }
  private readonly gather = engine.addEntity()
  private readonly glowLight = engine.addEntity()
  private readonly hitLight = engine.addEntity()
  private hitT = 0
  private hitPeak = 0
  private hitLife = 0.25
  private gathering = false
  /** The height of the boards under a point (set from index.ts: the stage, the turntable, the letters). */
  floorAt: (p: Point) => number = () => 1.3
  private clock = 0
  private cursor = { flash: 0, ring: 0, slash: 0, star: 0, number: 0, pillar: 0, flare: 0, beam: 0, shock: 0, crack: 0, scorch: 0 }

  constructor() {
    const emitter = () => {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, -20, 24) })
      return e
    }
    this.motes = emitter()
    this.petals = emitter()
    this.makeChannel('spark', 'spark')
    this.makeChannel('streak', 'embers')
    this.makeChannel('dust', 'dust')
    this.makeChannel('debris', 'chips')
    for (let i = 0; i < 4; i++) this.flares.push(this.plane('flare', false))
    for (let i = 0; i < 3; i++) this.glows.push(this.plane('flare', false))
    for (let i = 0; i < 2; i++) {
      const b = this.plane('streak', false)
      Billboard.createOrReplace(b.e, { billboardMode: BillboardMode.BM_Y })
      this.beams.push(b)
    }
    const ground = (tex: string, list: Decal[], n: number) => {
      for (let i = 0; i < n; i++) {
        const f = this.plane(tex, true)
        list.push({ e: f.e, tex, age: 9, life: 1, size: 1, color: HOT })
      }
    }
    ground('shock', this.shocks, 4)
    ground('crack', this.cracks, 3)
    ground('scorch', this.scorches, 3)
    Transform.create(this.smear.e, { position: point(24, -20, 24), rotation: Quaternion.fromEulerDegrees(90, 0, 0) })
    MeshRenderer.setPlane(this.smear.e)
    show(this.smear.e, false)
    // sparks drawn in toward a windup point (negative speed: they start on a sphere and fall into its centre)
    Transform.create(this.gather, { position: point(24, -20, 24) })
    ParticleSystem.create(this.gather, {
      active: true,
      loop: true,
      rate: 0,
      lifetime: 0.3,
      maxParticles: 80,
      initialSize: { start: 0.16, end: 0.34 },
      sizeOverTime: { start: 0.6, end: 1.2 },
      initialVelocitySpeed: { start: -6, end: -8 },
      initialColor: { start: Color4.create(1, 0.85, 0.6, 0), end: Color4.create(1, 0.85, 0.6, 0) },
      colorOverTime: { start: Color4.create(1, 0.7, 0.45, 0.2), end: Color4.create(1, 0.95, 0.8, 1) },
      texture: { src: 'assets/fx/streak.png' },
      blendMode: PBParticleSystem_BlendMode.PSB_ADD,
      billboard: true,
      faceTravelDirection: true,
      shape: ParticleSystem.Shape.Sphere({ radius: 2.0 }),
      simulationSpace: PBParticleSystem_SimulationSpace.PSS_LOCAL,
      playbackState: PBParticleSystem_PlaybackState.PS_PLAYING
    })
    // two point lights for boss attacks: the windup glow, and a hit light that stays off (see pulse)
    Transform.create(this.glowLight, { position: point(24, -20, 24) })
    LightSource.create(this.glowLight, { type: LightSource.Type.Point({}), color: CORAL_GLOW, intensity: 0, range: 12, active: false })
    Transform.create(this.hitLight, { position: point(24, -20, 24) })
    LightSource.create(this.hitLight, { type: LightSource.Type.Point({}), color: HOT, intensity: 0, range: 16, active: false })
    for (let i = 0; i < 4; i++) this.flashes.push(this.plane('glow', false))
    for (let i = 0; i < 3; i++) this.stars.push(this.plane('spark', false))
    for (let i = 0; i < 2; i++) {
      const pf = this.plane('glow', false)
      Billboard.createOrReplace(pf.e, { billboardMode: BillboardMode.BM_Y })
      this.pillars.push(pf)
    }
    // one coral streak that follows whichever is moving quickest: a claw tip or the bolt
    Transform.create(this.trail.e, { position: point(24, -20, 30) })
    ParticleSystem.create(this.trail.e, {
      active: true,
      loop: true,
      rate: 0,
      lifetime: 0.28,
      maxParticles: 110,
      initialSize: { start: 0.55, end: 0.95 },
      sizeOverTime: { start: 1, end: 0.15 },
      initialVelocitySpeed: { start: 0, end: 0.4 },
      initialColor: { start: Color4.create(1, 0.66, 0.4, 0.95), end: Color4.create(1, 0.8, 0.45, 0.95) },
      colorOverTime: { start: Color4.create(1, 0.66, 0.4, 0.95), end: Color4.create(1, 0.3, 0.25, 0) },
      texture: { src: 'assets/fx/glow.png' },
      blendMode: PBParticleSystem_BlendMode.PSB_ADD,
      billboard: true,
      shape: ParticleSystem.Shape.Sphere({ radius: 0.12 }),
      simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
      playbackState: PBParticleSystem_PlaybackState.PS_PLAYING
    })
    // damage numbers and words: twelve, as a three-hit chain on a part, a heart blow and a word can all be up at once
    for (let i = 0; i < 12; i++) {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, -20, 24) })
      Billboard.create(e, { billboardMode: BillboardMode.BM_ALL })
      this.numbers.push({ e, age: 9, at: point(0, 0, 0), crit: false, color: Color4.create(1, 1, 1, 1), drift: 0 })
    }
    for (let i = 0; i < 3; i++) this.rings.push(this.plane('ring', true))
    for (let i = 0; i < 2; i++) {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, -20, 24) })
      MeshRenderer.setPlane(e)
      show(e, false)
      this.slashes.push({ e, wait: -1, age: 9, life: 0.15, at: point(0, -20, 0), rot: Quaternion.Identity(), size: 1 })
    }
  }

  private plane(tex: string, ground: boolean): Flash {
    const e = engine.addEntity()
    Transform.create(e, { position: point(24, -20, 24), rotation: ground ? Quaternion.fromEulerDegrees(90, 0, 0) : Quaternion.Identity() })
    MeshRenderer.setPlane(e)
    if (!ground) Billboard.create(e, { billboardMode: BillboardMode.BM_ALL })
    show(e, false)
    return { e, age: 9, life: 0.2, size: 1, color: WHITE, ground, tex }
  }

  /** A burst of particles at `at`. The emitters are made at load and stay warm (a new emitter only starts drawing
   * seconds after it is created, measured in the Explorer): firing moves one and opens its rate for a few frames;
   * world-space simulation leaves the particles already emitted where they were. */
  burst(kind: keyof typeof BURSTS, at: Point, scale = 1): void {
    const b = BURSTS[kind]
    const em = this.pools[b.ch]
    if (!em) return
    Transform.getMutable(em.e).position = at
    const ps = ParticleSystem.getMutable(em.e)
    if (kind === 'firework') {
      const pair = FIREWORK[Math.floor(Math.random() * FIREWORK.length)]
      ps.initialColor = { start: pair[0], end: pair[1] }
      ps.colorOverTime = { start: pair[0], end: Color4.create(pair[1].r, pair[1].g, pair[1].b, 0) }
    }
    if (em.kind !== kind) {
      // the channel takes the look of the burst it fires (life, gravity, colours, texture)
      em.kind = kind
      ps.lifetime = b.life
      ps.gravity = b.gravity
      ps.initialColor = { start: b.c0, end: b.c0 }
      ps.colorOverTime = { start: b.c0, end: b.c1 }
      ps.rotationOverTime = b.spin ? { x: 0.4, y: 0.2, z: 0.9, w: 0 } : undefined
      ps.texture = { src: 'assets/fx/' + b.tex + '.png' }
    }
    ps.initialSize = { start: b.size[0] * scale, end: b.size[1] * scale }
    ps.initialVelocitySpeed = { start: b.speed[0] * Math.sqrt(scale), end: b.speed[1] * Math.sqrt(scale) }
    ps.shape = ParticleSystem.Shape.Sphere({ radius: b.radius * scale })
    ps.rate = (b.count * scale) / FIRE
    em.until = this.clock + FIRE
  }
  private makeChannel(ch: Channel, kind: keyof typeof BURSTS): void {
    const b = BURSTS[kind]
    {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, 1, 30) })
      ParticleSystem.create(e, {
        active: true,
        loop: true,
        rate: 0,
        lifetime: b.life,
        maxParticles: CHANNELS[ch],
        gravity: b.gravity,
        initialSize: { start: b.size[0], end: b.size[1] },
        sizeOverTime: { start: 1, end: ch === 'dust' ? 1.6 : 0.1 },
        initialVelocitySpeed: { start: b.speed[0], end: b.speed[1] },
        limitVelocity: ch === 'dust' ? { speed: 1.2, dampen: 0.35 } : undefined,
        initialColor: { start: b.c0, end: b.c0 },
        colorOverTime: { start: b.c0, end: b.c1 },
        rotationOverTime: b.spin ? { x: 0.4, y: 0.2, z: 0.9, w: 0 } : undefined,
        texture: { src: 'assets/fx/' + b.tex + '.png' },
        blendMode: b.add ? PBParticleSystem_BlendMode.PSB_ADD : PBParticleSystem_BlendMode.PSB_ALPHA,
        billboard: true,
        faceTravelDirection: b.tex === 'streak' ? true : undefined,
        shape: ParticleSystem.Shape.Sphere({ radius: b.radius }),
        simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
        playbackState: PBParticleSystem_PlaybackState.PS_PLAYING
      })
      this.pools[ch] = { e, until: 0, kind }
    }
  }
  /** An additive flash that blooms and fades (a billboard). */
  flash(at: Point, size: number, color = WHITE, life = 0.18): void {
    this.light(this.flashes[this.cursor.flash++ % this.flashes.length], at, size, color, life)
  }
  /** The impact frame: a big four-point star that pops at the contact point for a few frames. */
  star(at: Point, size: number, color = WHITE, life = 0.1): void {
    this.light(this.stars[this.cursor.star++ % this.stars.length], at, size, color, life)
  }
  /** A damage number that jumps off the hit and floats up, 1.3 s on screen with a punch-in, sized and coloured by
   *  weight so it stands out: plain hits warm gold, heavy ones (30+) orange, heart blows (`crit`) big and red with
   *  "!", counters jade. */
  damage(at: Point, amount: number, crit: boolean, counter: boolean): void {
    const heavy = amount >= 30
    const color = crit ? Color4.create(1, 0.32, 0.22, 1) : counter ? Color4.create(0.45, 1, 0.8, 1) : heavy ? Color4.create(1, 0.66, 0.2, 1) : Color4.create(1, 0.9, 0.5, 1)
    const size = crit ? 1.1 : counter ? 0.9 : heavy ? 0.78 : 0.62
    this.text(at, (counter ? 'COUNTER ' : '') + String(amount) + (crit ? '!' : ''), color, size, crit || counter)
  }
  /** A word over a hit (CRACK! on a puppet, BROKEN!, PARRY!, BLOCKED, MARKED) in the same style. */
  word(at: Point, text: string, color: Color4, size = 0.7): void {
    this.text(at, text, color, size, true)
  }
  private text(at: Point, text: string, color: Color4, size: number, big: boolean): void {
    const n = this.numbers[this.cursor.number++ % this.numbers.length]
    n.age = 0
    n.crit = big
    n.color = color
    n.drift = (Math.random() - 0.5) * 0.9
    n.at = point(at.x + (Math.random() - 0.5) * 0.7, at.y + 0.7, at.z + (Math.random() - 0.5) * 0.7)
    const d = Math.min(16, distance(Transform.getOrNull(engine.CameraEntity)?.position ?? at, at))
    TextShape.createOrReplace(n.e, {
      text,
      fontSize: Math.max(3.4, size * d),
      font: Font.F_SERIF,
      textColor: color,
      outlineWidth: 0.3,
      outlineColor: Color3.create(0.1, 0.04, 0.02)
    })
    show(n.e, true)
  }
  /** A lens-flare star: windup glints and the white-hot instant of a boss blow. */
  flare(at: Point, size: number, color = HOT, life = 0.16): void {
    this.light(this.flares[this.cursor.flare++ % this.flares.length], at, size, color, life)
  }
  /** The windup: light gathers on whatever is about to strike (claw tips, the mask's eyes, the heart). `k` is the
   * windup's progress; the glint swells, flickers faster and pulls sparks in, and a real light warms the boards. */
  windup(points: Point[], k: number, color: Color3): void {
    const on = points.length > 0 && k > 0.02
    this.glows.forEach((g, i) => {
      const p = points[i]
      if (!on || !p) {
        if (g.age < 9) show(g.e, false)
        g.age = 9
        return
      }
      g.age = 0
      g.color = color
      const flicker = 0.88 + 0.12 * Math.sin(this.clock * (24 + k * 30) + i * 2)
      const s = (0.9 + 3.6 * Math.pow(k, 1.6)) * flicker * (k > 0.9 ? 1.25 : 1)
      const t = Transform.getMutable(g.e)
      t.position = p
      t.scale = point(s, s, s)
      show(g.e, true)
      this.paint(g, Math.min(1, 0.35 + 0.75 * k))
    })
    const L = LightSource.getMutable(this.glowLight)
    if (!on) {
      if (L.active) L.active = false
      if (this.gathering) ParticleSystem.getMutable(this.gather).rate = 0
      this.gathering = false
      return
    }
    Transform.getMutable(this.glowLight).position = points[0]
    L.active = true
    L.color = color
    L.intensity = 4000 + 30000 * k * k
    L.range = 8 + 6 * k
    Transform.getMutable(this.gather).position = points[0]
    ParticleSystem.getMutable(this.gather).rate = 40 + 160 * k
    this.gathering = true
  }
  /** A sweeping claw or batten leaves a glowing arc behind it (the smear sprite): centred on the pivot, its head
   * on the tip, its tail trailing the way it came. */
  sweep(s: { center: Point; tip: Point } | undefined): void {
    const m = this.smear
    if (!s) {
      if (m.on) m.fade = 0.16
      m.on = false
      m.yaw = undefined
      return
    }
    const yaw = Math.atan2(s.tip.x - s.center.x, s.tip.z - s.center.z)
    const d = m.yaw === undefined ? 0 : Math.atan2(Math.sin(yaw - m.yaw), Math.cos(yaw - m.yaw))
    m.yaw = yaw
    if (d === 0) return
    m.on = true
    m.fade = 0
    m.tex = d < 0 ? 'smear' : 'smear-ccw'
    m.size = (Math.hypot(s.tip.x - s.center.x, s.tip.z - s.center.z) / 0.9) * 2
    m.at = s.center
    m.alpha = 1
    const t = Transform.getMutable(m.e)
    t.position = s.center
    t.rotation = Quaternion.fromEulerDegrees(90, (yaw * 180) / Math.PI, 0)
    t.scale = point(m.size, m.size, 1)
    show(m.e, true)
    this.paintSmear(1)
  }
  private smearPaint = ''
  private paintSmear(alpha: number): void {
    alpha = Math.round(alpha * 10) / 10
    const key = this.smear.tex + alpha
    if (key === this.smearPaint) return
    this.smearPaint = key
    const tex = Material.Texture.Common({ src: 'assets/fx/' + this.smear.tex + '.png' })
    Material.setPbrMaterial(this.smear.e, {
      texture: tex,
      alphaTexture: tex,
      emissiveTexture: tex,
      albedoColor: Color4.create(1, 0.6, 0.42, alpha),
      emissiveColor: Color3.create(1, 0.55, 0.36),
      emissiveIntensity: 3 * alpha,
      transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
    })
  }
  /** A boss blow landing on the boards: white-hot flare, a shock front racing out, cracks that glow and cool, a
   * scorch, embers, a column of light and a flash of real light. `size` is the blow's reach in metres. */
  impact(at: Point, size: number, color = CORAL_GLOW, beam = 0): void {
    const f = this.floorAt(at)
    const g = point(at.x, f, at.z)
    this.flare(point(at.x, f + 0.8, at.z), size * 1.3, HOT, 0.16)
    this.flash(point(at.x, f + 0.6, at.z), size * 0.9, color, 0.3)
    this.spread(this.shocks, 'shock', g, size * 1.9, color, 0.42, 0.06)
    this.spread(this.cracks, 'crack', g, size * 1.1, HOT, 1.8, 0.045)
    this.spread(this.scorches, 'scorch', g, size * 1.15, WHITE, 3.5, 0.03)
    this.burst('embers', point(at.x, f + 0.3, at.z), Math.min(2, 0.5 + size * 0.22))
    if (beam > 0) this.beam(g, color, beam)
    this.pulse(point(at.x, f + 1.5, at.z), color, 40000 + size * 9000, 10 + size * 1.6, 0.3)
  }
  private spread(list: Decal[], tex: string, at: Point, size: number, color: Color3, life: number, lift: number): void {
    const key = tex as 'shock' | 'crack' | 'scorch'
    const d = list[this.cursor[key]++ % list.length]
    d.a = undefined
    d.age = 0
    d.life = life
    d.size = size
    d.color = color
    const t = Transform.getMutable(d.e)
    t.position = point(at.x, at.y + lift, at.z)
    t.rotation = Quaternion.fromEulerDegrees(90, Math.random() * 360, 0)
    t.scale = point(size * (tex === 'shock' ? 0.2 : 1), size * (tex === 'shock' ? 0.2 : 1), 1)
    show(d.e, true)
    this.paintDecal(d, 1)
  }
  private paintDecal(d: Decal, alpha: number, color = d.color): void {
    alpha = Math.round(alpha * 10) / 10
    if (alpha === d.a && color === d.c) return
    d.a = alpha
    d.c = color
    const tex = Material.Texture.Common({ src: 'assets/fx/' + d.tex + '.png' })
    const dark = d.tex === 'scorch'
    Material.setPbrMaterial(d.e, {
      texture: tex,
      alphaTexture: tex,
      emissiveTexture: dark ? undefined : tex,
      albedoColor: Color4.create(dark ? 0.05 : color.r, dark ? 0.025 : color.g, dark ? 0.02 : color.b, alpha),
      emissiveColor: dark ? Color3.Black() : color,
      emissiveIntensity: dark ? 0 : 3 * alpha,
      roughness: 1,
      metallic: 0,
      transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
    })
  }
  /** A sharp column of light standing out of a blow (a Y-billboard streak). */
  beam(at: Point, color: Color3, height: number, life = 0.3): void {
    const f = this.beams[this.cursor.beam++ % this.beams.length]
    f.a = undefined
    f.age = 0
    f.life = life
    f.size = height
    f.color = color
    Transform.getMutable(f.e).position = point(at.x, at.y + height / 2, at.z)
    show(f.e, true)
    this.paint(f, 1)
  }
  /** A flash of real light that lights the boss, the boards and the player for a moment. */
  pulse(at: Point, color: Color3, intensity: number, range: number, life = 0.25): void {
    // a bright glow card in the world instead of a real light: the Explorer draws 6 lights on Medium settings, and with
    // the 5 stage lights, the core light and the windup glow, a hit light would push a stage spot out and make the
    // stage lighting pop. The hit light and its fade in update() stay, never switched on.
    void intensity
    this.flash(at, Math.min(7, 1.5 + range * 0.28), Color3.create(color.r, color.g, color.b), Math.max(0.15, life * 0.8))
  }
  /** A ring that races out across the boards and thins away. */
  ring(at: Point, size: number, color = WHITE, life = 0.4): void {
    this.light(this.rings[this.cursor.ring++ % this.rings.length], point(at.x, at.y + 0.06, at.z), size, color, life)
  }
  private light(f: Flash, at: Point, size: number, color: Color3, life: number): void {
    f.a = undefined
    f.age = 0
    f.life = life
    f.size = size
    f.color = color
    Transform.getMutable(f.e).position = at
    show(f.e, true)
    this.paint(f, 1)
  }
  private paint(f: Flash, alpha: number): void {
    alpha = Math.round(alpha * 10) / 10
    if (alpha === f.a && f.color === f.c) return
    f.a = alpha
    f.c = f.color
    const tex = Material.Texture.Common({ src: 'assets/fx/' + f.tex + '.png' })
    Material.setPbrMaterial(f.e, {
      texture: tex,
      alphaTexture: tex,
      emissiveTexture: tex,
      albedoColor: Color4.create(f.color.r, f.color.g, f.color.b, alpha),
      emissiveColor: f.color,
      emissiveIntensity: 2.2 * alpha,
      transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
    })
  }

  /** The sound pool's hook: every impact sound brings its visual. */
  onSound(name: string, at: Point, volume: number): void {
    const v = Math.max(0.4, volume)
    switch (name) {
      case 'hit-light':
        this.burst('spark', at, v)
        this.flash(at, 2.0 * v, WHITE, 0.16)
        this.star(at, 2.6 * v, WHITE, 0.09)
        break
      case 'hit-heavy':
      case 'hit-leg':
      case 'bolt-hit':
        this.burst('heavy', at, v)
        this.burst('chips', at, v)
        this.flash(at, 3.8 * v, WHITE, 0.2)
        this.star(at, 4.2 * v, WHITE, 0.11)
        break
      case 'hit-heart':
        this.burst('heavy', at, 1.4)
        this.flash(at, 6.5, AMBER, 0.36)
        this.star(at, 6, AMBER, 0.14)
        this.ring(point(at.x, Math.max(1.3, at.y - 1.2), at.z), 6, AMBER, 0.45)
        break
      case 'break':
        this.burst('bigdust', at, v)
        this.flash(at, 5, WHITE, 0.25)
        this.ring(point(at.x, 1.3, at.z), 10, WHITE, 0.5)
        break
      case 'windup':
        this.flash(point(at.x, at.y + 2.6, at.z), 3.2, CORAL_GLOW, 0.3)
        this.flare(point(at.x, at.y + 2.6, at.z), 5, CORAL_GLOW, 0.22)
        break
      case 'boss-swipe':
        this.flare(at, 4.6, HOT, 0.14)
        this.flash(at, 3, CORAL_GLOW, 0.2)
        this.pulse(at, CORAL_GLOW, 30000, 11, 0.22)
        break
      case 'boss-stab':
        this.impact(at, 3.2, CORAL_GLOW, 6)
        this.pillar(point(at.x, this.floorAt(at), at.z), WHITE, 8)
        this.burst('chips', at, 1)
        break
      case 'boss-charge':
        this.flash(point(at.x, at.y + 2.4, at.z), 4, CORAL_GLOW, 0.3)
        this.flare(point(at.x, at.y + 2.4, at.z), 7, CORAL_GLOW, 0.2)
        this.pulse(at, CORAL_GLOW, 45000, 14, 0.35)
        break
      case 'boss-roar':
        this.flash(point(at.x, at.y + 2.8, at.z), 7, CORAL_GLOW, 0.5)
        this.flare(point(at.x, at.y + 2.8, at.z), 12, CORAL_GLOW, 0.3)
        this.ring(point(at.x, this.floorAt(at) + 0.06, at.z), 14, CORAL_GLOW, 0.8)
        this.spread(this.shocks, 'shock', point(at.x, this.floorAt(at), at.z), 26, CORAL_GLOW, 0.7, 0.06)
        this.pulse(point(at.x, at.y + 2, at.z), CORAL_GLOW, 70000, 22, 0.6)
        break
      case 'boss-land':
        this.impact(at, 6, AMBER, 11)
        this.burst('bigdust', point(at.x, this.floorAt(at) + 0.4, at.z), 1)
        break
      case 'boss-slam':
        this.impact(at, 4.2, CORAL_GLOW, 9)
        this.burst('dust', point(at.x, this.floorAt(at) + 0.4, at.z), v)
        break
      case 'boss-pillar':
        this.impact(at, 4.6, HOT, 9)
        this.burst('shards', at, v)
        break
      case 'plunge-land':
      case 'letters-fall':
        this.burst('dust', point(at.x, Math.max(1.5, at.y - 1), at.z), v)
        this.ring(point(at.x, Math.max(1.3, at.y - 1.5), at.z), 5 * v, WHITE, 0.35)
        break
      case 'boss-collapse':
        this.burst('bigdust', at, 1.2)
        break
      case 'toll':
        this.pillar(point(at.x, this.floorAt(at), at.z), AMBER, 14, 0.5)
        this.beam(point(at.x, this.floorAt(at), at.z), AMBER, 16, 0.45)
        this.flash(at, 5 * v, AMBER, 0.35)
        this.flare(at, 12, HOT, 0.24)
        this.ring(point(at.x, this.floorAt(at) + 0.06, at.z), 9 * v, AMBER, 0.5)
        this.pulse(at, AMBER, 90000, 24, 0.6)
        break
      case 'shockwave':
        this.flare(point(at.x, this.floorAt(at) + 1, at.z), 7, AMBER, 0.2)
        this.flash(at, 4 * v, AMBER, 0.3)
        this.burst('embers', point(at.x, this.floorAt(at) + 0.3, at.z), 1.5)
        break
      case 'peal':
        this.flash(at, 4 * v, AMBER, 0.3)
        this.ring(point(at.x, Math.max(1.3, at.y - 2), at.z), 9 * v, AMBER, 0.5)
        break
      case 'shell-launch':
        this.flare(at, 2.8, AMBER, 0.16)
        this.flash(at, 1.8, AMBER, 0.2)
        break
      case 'shell-burst': {
        const f = this.floorAt(at)
        this.flare(point(at.x, f + 1.0, at.z), 5, HOT, 0.16)
        this.flash(point(at.x, f + 0.8, at.z), 3.4, CORAL_GLOW, 0.3)
        this.spread(this.shocks, 'shock', point(at.x, f, at.z), 4.2, CORAL_GLOW, 0.4, 0.06)
        if (Math.random() < 0.4) this.spread(this.scorches, 'scorch', point(at.x, f, at.z), 2.6, WHITE, 3.0, 0.03)
        this.burst('firework', point(at.x, f + 1.2, at.z), 1)
        this.burst('embers', point(at.x, f + 0.3, at.z), 0.6)
        this.pulse(point(at.x, f + 1.5, at.z), CORAL_GLOW, 35000, 10, 0.25)
        break
      }
      case 'bell-last':
        // the last bell: a burst of warm light on the strike; the soft waiting chime only glints
        if (volume > 0.5) {
          this.flare(at, 7, HOT, 0.25)
          this.flash(at, 4, AMBER, 0.4)
          this.ring(point(at.x, this.floorAt(at) + 0.06, at.z), 8, AMBER, 0.6)
          this.pulse(at, AMBER, 60000, 16, 0.6)
          this.burst('spark', at, 1.2)
        } else this.flare(at, 2.2, AMBER, 0.18)
        break
      case 'bolt-launch':
        this.flare(at, 5, AMBER, 0.2)
        this.flash(at, 2.4, AMBER, 0.24)
        this.pulse(at, AMBER, 30000, 10, 0.3)
        break
      case 'heal':
      case 'bells-full':
      case 'bolt-return':
        this.flash(at, 1.4 * v, AMBER, 0.22)
        break
      case 'mask-shatter':
      case 'puppet-break':
        this.burst('shards', at, v)
        this.flash(at, 1.8 * v, WHITE, 0.16)
        break
      case 'hit-plate':
        this.burst('chips', at, v * 0.8)
        break
      case 'hurt':
        this.flash(point(at.x, at.y + 1.1, at.z), 1.3, RED, 0.16)
        break
      case 'dash':
        this.pillar(at, TEAL, 2.2, 0.32) // the afterimage left where the dash began
        this.flash(point(at.x, at.y + 0.9, at.z), 1.6, TEAL, 0.18)
        this.ring(point(at.x, at.y, at.z), 2.2, TEAL, 0.3)
        this.burst('dust', point(at.x, at.y + 0.1, at.z), 0.5)
        break
      case 'thread-cut':
      case 'glint':
        this.flash(at, 0.6, WHITE, 0.14)
        break
      default:
        break
    }
  }  /** The hammer's arc, drawn as the strike's contact window opens: flat for a light swing, upright for heavy blows. */
  slash(p: Point, yaw: number, strike: string, delay: number): void {
    if (strike === 'peal') return
    const s = this.slashes[this.cursor.slash++ % this.slashes.length]
    s.wait = delay
    s.age = 0
    s.life = strike === 'light' ? 0.15 : 0.22
    const fwd = point(Math.sin(yaw), 0, Math.cos(yaw))
    const deg = (yaw * 180) / Math.PI
    const flat = strike === 'light'
    s.at = point(p.x + fwd.x * (flat ? 0.7 : 0.9), p.y + (flat ? 1.05 : strike === 'plunge' ? 0.6 : 1.25), p.z + fwd.z * (flat ? 0.7 : 0.9))
    s.rot = flat ? Quaternion.fromEulerDegrees(90, deg, (this.cursor.slash % 2 ? 1 : -1) * 18) : Quaternion.fromEulerDegrees(0, deg + 90, strike === 'plunge' ? 200 : 20)
    s.size = flat ? 3.0 : 3.4
  }
  /** A glowing trail behind something fast. `points` are the candidates (claw tips, the bolt; undefined = not there),
   * each with the speed (m/s) in `thresholds` it must exceed. The one world-space streak emitter sits on whichever
   * beats its threshold by the most and emits only while one does, so a swipe or a flying bolt leaves a streak and a
   * resting claw leaves nothing. */
  track(points: (Point | undefined)[], thresholds: number[]): void {
    const t = this.trail
    let best = -1,
      margin = 0,
      speed = 0
    points.forEach((p, i) => {
      const last = t.last[i]
      const v = p && last && t.dt > 0 ? distance(last, p) / t.dt : 0
      t.last[i] = p ? { ...p } : undefined
      if (p && v - thresholds[i] > margin) {
        best = i
        margin = v - thresholds[i]
        speed = v
      }
    })
    if (best < 0) {
      if (t.on) ParticleSystem.getMutable(t.e).rate = 0
      t.on = false
      return
    }
    Transform.getMutable(t.e).position = points[best]!
    ParticleSystem.getMutable(t.e).rate = Math.min(380, speed * 10)
    t.on = true
  }
  /** A column of light standing up from an impact (stab, slam, toll): a tall Y-billboard that flares and thins. */
  pillar(at: Point, color = WHITE, height = 9, life = 0.35): void {
    const f = this.pillars[this.cursor.pillar++ % this.pillars.length]
    f.a = undefined
    f.age = 0
    f.life = life
    f.size = height
    f.color = color
    Transform.getMutable(f.e).position = point(at.x, at.y + height / 2, at.z)
    show(f.e, true)
    this.paint(f, 1)
  }
  /** A perfect dodge: a teal ripple on the boards around the player. */
  perfect(at: Point): void {
    this.ring(point(at.x, at.y, at.z), 3.2, TEAL, 0.5)
    this.flash(point(at.x, at.y + 1.1, at.z), 1.8, TEAL, 0.2)
  }

  /** Dust motes drifting in the stage light (on during the performance). */
  setMotes(on: boolean): void {
    if (!on) {
      ParticleSystem.deleteFrom(this.motes)
      return
    }
    Transform.getMutable(this.motes).position = point(24, 8, 31)
    ParticleSystem.createOrReplace(this.motes, {
      active: true,
      loop: true,
      prewarm: true,
      rate: 22,
      lifetime: 7,
      maxParticles: 140,
      gravity: -0.01,
      initialSize: { start: 0.05, end: 0.13 },
      sizeOverTime: { start: 1, end: 1 },
      initialVelocitySpeed: { start: 0.05, end: 0.25 },
      initialColor: { start: Color4.create(1, 0.92, 0.74, 0.8), end: Color4.create(1, 0.85, 0.6, 0.6) },
      colorOverTime: { start: Color4.create(1, 1, 1, 0), end: Color4.create(1, 1, 1, 0) },
      texture: { src: 'assets/fx/mote.png' },
      blendMode: PBParticleSystem_BlendMode.PSB_ADD,
      shape: ParticleSystem.Shape.Box({ size: Vector3.create(34, 12, 20) }),
      simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD
    })
  }
  /** Petals and gold confetti over the stage for the curtain call. */
  setCelebration(on: boolean): void {
    // one emitter (the budget): petals whose colour ranges from rose white to gold leaf
    for (const [e, tex, size, color] of [[this.petals, 'petal', [0.16, 0.3], Color4.create(1, 1, 1, 1)]] as const) {
      if (!on) {
        ParticleSystem.deleteFrom(e)
        continue
      }
      Transform.getMutable(e).position = point(24, 17, 28)
      ParticleSystem.createOrReplace(e, {
        active: true,
        loop: true,
        rate: 30,
        lifetime: 7,
        maxParticles: 220,
        gravity: 0.03,
        additionalForce: Vector3.create(0.15, 0, -0.1),
        initialSize: { start: size[0], end: size[1] },
        initialVelocitySpeed: { start: 0.2, end: 0.8 },
        initialColor: { start: color, end: Color4.create(1, 0.8, 0.38, 1) },
        colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(1, 1, 1, 0) },
        rotationOverTime: { x: 0.6, y: 0.3, z: 0.8, w: 0 },
        limitVelocity: { speed: 1.6, dampen: 0.5 },
        texture: { src: 'assets/fx/' + tex + '.png' },
        billboard: false,
        shape: ParticleSystem.Shape.Box({ size: Vector3.create(30, 1, 14) }),
        simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD
      })
    }
  }

  update(dt: number): void {
    this.clock += dt
    this.trail.dt = dt
    for (const em of Object.values(this.pools))
      if (em && em.until > 0 && em.until <= this.clock) {
        em.until = 0
        ParticleSystem.getMutable(em.e).rate = 0
      }
    for (const s of this.slashes) {
      if (s.wait >= 0) {
        s.wait -= dt
        if (s.wait < 0) {
          s.age = 0
          const t = Transform.getMutable(s.e)
          t.position = s.at
          t.rotation = s.rot
          show(s.e, true)
        }
        continue
      }
      if (s.age >= s.life) continue
      s.age += dt
      const k = Math.min(1, s.age / s.life)
      if (k >= 1) {
        show(s.e, false)
        continue
      }
      const z = s.size * (0.85 + 0.25 * k)
      Transform.getMutable(s.e).scale = point(z, z, z)
      const tex = Material.Texture.Common({ src: 'assets/fx/slash.png' })
      Material.setPbrMaterial(s.e, {
        texture: tex,
        alphaTexture: tex,
        emissiveTexture: tex,
        albedoColor: Color4.create(1, 0.92, 0.7, 1 - k),
        emissiveColor: Color3.create(1, 0.85, 0.55),
        emissiveIntensity: 2.5 * (1 - k),
        transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
      })
    }
    // damage numbers: 1.3 s on screen, a punch-in (2.2x shrinking to 1x in 0.14 s, more for crits), a rise and a drift
    const LIFE = 1.3
    for (const n of this.numbers) {
      if (n.age >= LIFE) continue
      n.age += dt
      if (n.age >= LIFE) {
        show(n.e, false)
        continue
      }
      const p0 = n.crit ? 2.6 : 2.2
      const pop = n.age < 0.14 ? p0 - ((p0 - 1) * n.age) / 0.14 : n.age < 0.24 ? 1 + 0.08 * Math.sin(((n.age - 0.14) / 0.1) * Math.PI) : 1
      const t = Transform.getMutable(n.e)
      t.position = point(n.at.x + n.drift * n.age, n.at.y + n.age * 1.5 - n.age * n.age * 0.5, n.at.z)
      t.scale = point(pop, pop, pop)
      if (n.age > 0.9) {
        const ts = TextShape.getMutable(n.e)
        const a = 1 - (n.age - 0.9) / (LIFE - 0.9)
        ts.textColor = Color4.create(n.color.r, n.color.g, n.color.b, a)
      }
    }
    if (this.hitT > 0) {
      this.hitT -= dt
      const L = LightSource.getMutable(this.hitLight)
      if (this.hitT <= 0) L.active = false
      else L.intensity = this.hitPeak * Math.pow(this.hitT / this.hitLife, 1.6)
    }
    const sm = this.smear
    if (!sm.on && sm.fade > 0) {
      sm.fade -= dt
      if (sm.fade <= 0) show(sm.e, false)
      else this.paintSmear(sm.fade / 0.16)
    }
    for (const d of this.shocks) {
      if (d.age >= d.life) continue
      d.age += dt
      const k = Math.min(1, d.age / d.life)
      if (k >= 1) {
        show(d.e, false)
        continue
      }
      const s = d.size * (0.2 + 0.8 * (1 - Math.pow(1 - k, 3)))
      Transform.getMutable(d.e).scale = point(s, s, 1)
      this.paintDecal(d, Math.pow(1 - k, 1.4))
    }
    for (const d of this.cracks) {
      if (d.age >= d.life) continue
      d.age += dt
      const k = Math.min(1, d.age / d.life)
      if (k >= 1) {
        show(d.e, false)
        continue
      }
      const pop = d.age < 0.08 ? 0.82 + (d.age / 0.08) * 0.18 : 1
      Transform.getMutable(d.e).scale = point(d.size * pop, d.size * pop, 1)
      // white-hot, then orange, then a dull ember red as it cools
      const c = CRACK_COLORS[Math.min(8, Math.round(k * 8))]
      this.paintDecal(d, k < 0.15 ? 1 : Math.pow(1 - (k - 0.15) / 0.85, 1.3), c)
    }
    for (const d of this.scorches) {
      if (d.age >= d.life) continue
      d.age += dt
      const k = Math.min(1, d.age / d.life)
      if (k >= 1) {
        show(d.e, false)
        continue
      }
      this.paintDecal(d, 1 - k * k)
    }
    for (const f of [...this.pillars, ...this.beams]) {
      if (f.age >= f.life) continue
      f.age += dt
      const k = Math.min(1, f.age / f.life)
      if (k >= 1) {
        show(f.e, false)
        continue
      }
      const w = f.tex === 'streak' ? 1.1 : 2.2
      Transform.getMutable(f.e).scale = point(w * (1 - k * 0.7), f.size * (0.7 + 0.3 * Math.sqrt(k)), 1)
      this.paint(f, 1 - k)
    }
    for (const f of [...this.flashes, ...this.rings, ...this.stars, ...this.flares]) {
      if (f.age >= f.life) continue
      f.age += dt
      const k = Math.min(1, f.age / f.life)
      if (k >= 1) {
        show(f.e, false)
        continue
      }
      // flashes pop then shrink; rings race outward and thin away
      const s = f.ground ? f.size * (0.25 + 0.75 * Math.sqrt(k)) : f.size * (k < 0.25 ? 0.6 + 1.6 * k : 1 - (k - 0.25) * 0.6)
      Transform.getMutable(f.e).scale = point(s, s, s)
      this.paint(f, 1 - k * k)
    }
  }
}
