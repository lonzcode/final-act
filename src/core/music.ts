// The score (assets/audio/music): one global source per cue. Loops crossfade into each other; stingers (overture,
// phase shifts, finale, defeat) play over a ducked bed and hand off to the next loop.
import { AudioSource, engine, Entity, Transform } from '@dcl/sdk/ecs'
import { point } from './math'

export type Cue = 'house' | 'overture' | 'act1' | 'act2' | 'act3' | 'shift1' | 'shift2' | 'finale' | 'curtaincall' | 'defeat'
const LOOPS: Cue[] = ['house', 'act1', 'act2', 'act3', 'curtaincall']
/** Mix levels (0..1) per cue; defeat sits highest because its recording is so quiet. */
const LEVEL: Record<Cue, number> = { house: 0.4, overture: 0.7, act1: 0.55, act2: 0.55, act3: 0.6, shift1: 0.7, shift2: 0.75, finale: 0.75, curtaincall: 0.55, defeat: 0.85 }
/** Beats per minute of the timed loops: the Conductor's notes are timed to them. The battle loops are in 4/4. */
// Keep act3's .75: 169 would drift ~89 ms a minute. 150 puts shift1's landing (2.0 s) one bar before its hand-off to
// act2 (3.6 s); 168.75 puts shift2's crash (3.0 s) nine beats before its hand-off to act3 (6.2 s).
const BPM: Partial<Record<Cue, number>> = { act1: 140, act2: 150, act3: 168.75, curtaincall: 108, house: 80 }
/** Loops layered under the score: the house's room tone before the show, the dolls' applause at the curtain call
 *  (mixed low enough to stay under the curtain call's music). */
const LAYERS = { ambience: { file: 'assets/audio/sfx/ambience-house.ogg', level: 0.5 }, applause: { file: 'assets/audio/sfx/applause.ogg', level: 0.45 } }
export type Layer = keyof typeof LAYERS

export class Music {
  private readonly src: Record<Cue, Entity> = {} as Record<Cue, Entity>
  private readonly vol: Record<Cue, number> = {} as Record<Cue, number>
  private readonly want: Record<Cue, number> = {} as Record<Cue, number>
  private bed: Cue | undefined
  private pending: { cue: Cue; at: number } | undefined
  private clock = 0
  /** when the current loop was started from its top (scene clock), for the beat */
  private bedFrom = 0
  /** Where the bed is in its beat (0 = on it) and the beat's length in seconds; undefined with no timed loop playing.
   * Measured from when the loop was started, so it drifts by however late the client starts the sound: the beat
   * window is generous for that (controller.ts). */
  beat(): { phase: number; period: number } | undefined {
    const bpm = this.bed ? BPM[this.bed] : undefined
    if (!bpm) return undefined
    const period = 60 / bpm
    const t = (this.clock - this.bedFrom) / period
    return { phase: t - Math.floor(t), period }
  }
  private readonly layers: Record<Layer, { e: Entity; v: number; want: number }> = {} as Record<Layer, { e: Entity; v: number; want: number }>
  constructor() {
    for (const k of Object.keys(LAYERS) as Layer[]) {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, 4, 20) })
      AudioSource.create(e, { audioClipUrl: LAYERS[k].file, playing: false, loop: true, volume: 0, global: true })
      this.layers[k] = { e, v: 0, want: 0 }
    }
    for (const c of Object.keys(LEVEL) as Cue[]) {
      const e = engine.addEntity()
      Transform.create(e, { position: point(24, 4, 20) })
      AudioSource.create(e, { audioClipUrl: 'assets/audio/music/' + c + '.ogg', playing: false, loop: LOOPS.includes(c), volume: 0, global: true })
      this.src[c] = e
      this.vol[c] = 0
      this.want[c] = 0
    }
  }
  /** Crossfade the bed to a loop (fade seconds). */
  loop(cue: Cue, fade = 1.2): void {
    this.pending = undefined
    if (this.bed === cue) return
    if (this.bed) this.want[this.bed] = 0
    this.bed = cue
    this.want[cue] = LEVEL[cue]
    this.fade = fade
    const a = AudioSource.getMutable(this.src[cue])
    if (!a.playing) {
      a.playing = true
      a.currentTime = 0
      this.bedFrom = this.clock
    }
  }
  /** A one-shot over everything: the bed ducks out, and `then` starts after `after` seconds. */
  sting(cue: Cue, then?: Cue, after = 0): void {
    if (this.bed) this.want[this.bed] = 0
    this.bed = undefined
    AudioSource.playSound(this.src[cue], 'assets/audio/music/' + cue + '.ogg', true)
    const a = AudioSource.getMutable(this.src[cue])
    a.volume = LEVEL[cue]
    this.vol[cue] = LEVEL[cue]
    this.want[cue] = LEVEL[cue]
    this.pending = then ? { cue: then, at: this.clock + after } : undefined
  }
  /** Fade a layer in or out. */
  layer(k: Layer, on: boolean): void {
    const l = this.layers[k]
    l.want = on ? LAYERS[k].level : 0
    if (on) AudioSource.getMutable(l.e).playing = true
  }
  private fade = 1.2
  update(dt: number): void {
    this.clock += dt
    if (this.pending && this.clock >= this.pending.at) {
      const p = this.pending.cue
      this.pending = undefined
      this.loop(p, 0.6)
    }
    for (const k of Object.keys(LAYERS) as Layer[]) {
      const l = this.layers[k]
      if (Math.abs(l.v - l.want) < 0.001) continue
      l.v = l.v < l.want ? Math.min(l.want, l.v + dt * 0.5) : Math.max(l.want, l.v - dt * 0.5)
      const a = AudioSource.getMutable(l.e)
      a.volume = l.v
      if (l.v <= 0.001) a.playing = false
    }
    for (const c of Object.keys(LEVEL) as Cue[]) {
      const v = this.vol[c],
        w = this.want[c]
      if (Math.abs(v - w) < 0.001) continue
      const step = (dt / Math.max(0.05, this.fade)) * LEVEL[c]
      const next = v < w ? Math.min(w, v + step) : Math.max(w, v - step)
      this.vol[c] = next
      const a = AudioSource.getMutable(this.src[c])
      a.volume = next
      if (next <= 0.001 && LOOPS.includes(c)) a.playing = false
    }
  }
}
