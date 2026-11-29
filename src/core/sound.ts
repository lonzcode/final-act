// Sound effects (assets/audio/sfx): a pool of positional one-shots so overlapping hits do not cut each other off.
// Sounds recorded in several takes (<name>-1, -2, ...) pick one at random; each sound has its mix level and `volume`
// scales it. onPlay lets fx/effects.ts add the matching visual.
import { AudioSource, engine, Entity, Transform } from '@dcl/sdk/ecs'
import { point, Point } from './math'

// Mix levels balance the set against each other: boss-roar sits low so it does not bury the mask shattering, and the
// warnings (boss-servo on every move's wind-up, glint) sit high.
const LEVEL = {
  'hit-light': 0.9, 'hit-heavy': 1.0, 'hit-leg': 0.9, 'hit-plate': 0.9, 'hit-heart': 1.0, break: 1.0,
  'swing-light': 0.6, 'swing-heavy': 0.75, charge: 0.7, dash: 0.6, jump: 0.5, land: 0.65, perfect: 0.85, hurt: 0.9,
  heal: 0.7, 'bells-full': 0.75, peal: 1.0, plunge: 0.7, 'plunge-land': 1.0, pickup: 0.7, 'bell-last': 1.0,
  'boss-step': 0.8, 'boss-swipe': 0.9, 'boss-slam': 1.0, 'boss-stab': 0.9, 'boss-servo': 0.8, windup: 0.9,
  'boss-roar': 0.55, 'boss-leap': 0.85, 'boss-land': 1.0, 'boss-spin': 0.85, 'boss-charge': 0.95, 'boss-collapse': 1.0,
  'boss-pillar': 1.0, toll: 1.0, shockwave: 0.9, 'bolt-launch': 0.8, 'bolt-return': 0.9, 'bolt-hit': 0.9,
  'mask-crack': 0.8, 'mask-shatter': 1.0, 'thread-cut': 0.7, 'puppet-drop': 0.6, 'puppet-break': 1.0, glint: 1.0,
  gasp: 0.7, cheer: 0.75, 'curtain-rise': 0.8, 'curtain-fall': 0.8, 'letters-fall': 0.9, 'title-hit': 0.8,
  'fake-over': 0.9, 'ui-tick': 0.5, 'ui-confirm': 0.9, 'clock-tick': 0.4, 'shell-launch': 0.7, 'shell-burst': 0.95,
  // the roles' shots and skills
  'note-cast': 0.55, 'note-beat': 0.65, 'note-hit': 0.6, 'chord-cast': 0.8, fermata: 0.85, 'strings-take': 0.8, 'finale-ult': 1.0,
  'arrow-shot': 0.6, 'arrow-hit': 0.65, 'beam-shot': 0.85, mark: 0.75, volley: 0.75, 'fullspot-ult': 1.0,
  'guard-raise': 0.6, parry: 0.95, 'lastbell-ult': 1.0, 'puppet-turn': 0.8, 'skill-unlock': 0.8, 'ui-pick': 0.6,
  // the three roles' chains, the finisher's sweetener, puppets, a hit confirm, footsteps, the take-off
  'combo-warden-1': 0.55, 'combo-warden-2': 0.6, 'combo-warden-3': 1.0,
  'combo-conductor-1': 0.6, 'combo-conductor-2': 0.65, 'combo-conductor-3': 0.6,
  'combo-spot-1': 0.45, 'combo-spot-2': 0.55, 'combo-spot-3': 0.65,
  'hit-combo-finish': 0.9, 'hit-wood': 0.9, 'hit-confirm': 0.45, 'step-run': 0.45, 'jump-takeoff': 0.45
} as const
export type Sound = keyof typeof LEVEL
/** sounds recorded in several takes (<name>-1.ogg ...): how many */
const TAKES = new Map<Sound, number>([
  ...(['hit-light', 'hit-heavy', 'hit-leg', 'swing-light', 'dash', 'land', 'boss-step', 'boss-swipe', 'boss-servo', 'clock-tick', 'note-cast'] as Sound[]).map((n) => [n, 3] as [Sound, number]),
  ...(['combo-warden-1', 'combo-warden-2', 'combo-warden-3', 'combo-conductor-1', 'combo-conductor-2', 'combo-conductor-3', 'combo-spot-1', 'combo-spot-2', 'combo-spot-3', 'hit-combo-finish', 'hit-wood', 'hit-confirm', 'jump-takeoff'] as Sound[]).map((n) => [n, 3] as [Sound, number]),
  ['step-run', 4]
])

/** impacts and whooshes whose pitch is varied a little on every play */
const VARY = new Set<string>(['hit-light', 'hit-heavy', 'hit-leg', 'hit-plate', 'swing-light', 'swing-heavy', 'arrow-hit', 'arrow-shot', 'puppet-break', 'dash', 'land', 'step-run'])
export class Sounds {
  // 24 slots: with fewer, steps and hits reuse a slot within a second and cut long sounds short (the break, the roar,
  // the toll, the finishers)
  private readonly pool: Entity[] = Array.from({ length: 24 }, () => {
    const e = engine.addEntity()
    Transform.create(e, { position: point(24, 1, 24) })
    return e
  })
  private cursor = 0
  /** Set by index.ts: the visual effect that goes with each impact sound (fx/effects.ts). */
  onPlay?: (name: Sound, at: Point, volume: number) => void
  /** Plays a sound at `at`. `take` picks one of its takes by number, else one is picked at random; `pitch` overrides
   * the small random variation. */
  play(name: Sound, at: Point, volume = 1, take?: number, pitch?: number): void {
    this.onPlay?.(name, at, volume)
    const e = this.pool[this.cursor]
    this.cursor = (this.cursor + 1) % this.pool.length
    Transform.getMutable(e).position = at
    const n = TAKES.get(name)
    const file = n ? `${name}-${take ?? 1 + Math.floor(Math.random() * n)}` : name
    // impacts and whooshes vary x0.94-1.06 in pitch so repeats do not sound the same; notes stay in tune
    const p = pitch ?? (VARY.has(name) ? 0.94 + Math.random() * 0.12 : 1)
    AudioSource.createOrReplace(e, { audioClipUrl: 'assets/audio/sfx/' + file + '.ogg', playing: true, loop: false, volume: Math.min(1, LEVEL[name] * volume), pitch: p })
  }
}
