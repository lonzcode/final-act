// The audience: lacquered marionette dolls in the stalls (four costumes and hats), seated on the real seats of
// th-stalls, facing the stage. They sway, lean in at a gasp, and rise and clap at the curtain call. To rise, a doll's
// seated body gives way to a standing one (th-dollstand-k: straight legs, hands together) on the floor in front of its
// seat, and the ovation is a sway and a nod with the feet on the floor. The boxes' audience is one static model
// (th-boxdolls).
import { Entity } from '@dcl/sdk/ecs'
import { model, place, show } from '../core/mesh'
import { point, Point } from '../core/math'

type Doll = { body: Entity; stand: Entity; head: Entity; seat: Point; phase: number }
const ROWS = [4.2, 6.5, 8.8, 11.1]
const SEAT_Y = 0.55
/** the standing doll: on the stalls' floor, in front of the seat's cushion; its neck 1.3 m up */
const FLOOR_Y = 0.1
const STAND_Z = 0.38
const NECK = 1.3

export class Audience {
  private readonly dolls: Doll[] = []
  private clock = 0
  stand = 0 // 0 seated .. 1 on their feet
  lean = 0 // a gasp: all lean toward the stage
  /** when they got up (for the rise) */
  private upAt = -1

  constructor() {
    let i = 0
    ROWS.forEach((z, row) => {
      for (const side of [-1, 1])
        for (let j = 0; j < 12; j++) {
          // an audience never fills every seat: a fixed scatter, fuller toward the middle and the front
          const fill = (j * 7 + row * 5 + (side > 0 ? 3 : 0)) % 10
          if (fill > (j < 6 ? 6 : 4) - row) continue
          const k = i++ % 4
          const seat = point(24 + side * (3.6 + 1.2 * j), SEAT_Y, z + 0.02)
          const stand = model('th-dollstand-' + k, point(seat.x, -20, seat.z))
          show(stand, false)
          this.dolls.push({ body: model('th-doll-' + k, seat), stand, head: model('th-dollhead-' + k, seat), seat, phase: (i * 2.399) % 6.28 })
        }
    })
  }
  get count(): number {
    return this.dolls.length
  }
  private acc = 0
  private wasUp: boolean | undefined
  update(dt: number): void {
    this.clock += dt
    const up = this.stand >= 0.5
    if (up && this.upAt < 0) this.upAt = this.clock
    if (!up) this.upAt = -1
    const since = up ? this.clock - this.upAt : 0
    // seated, the dolls only sway about a centimetre behind the camera: they are re-placed 10 times a second, not
    // every tick
    if (!up && this.wasUp === false) {
      this.acc += dt
      if (this.acc < 0.1) return
      this.acc = 0
    }
    this.wasUp = up
    for (const d of this.dolls) {
      show(d.body, !up)
      show(d.stand, up)
      if (!up) {
        const y = d.seat.y + Math.sin(this.clock * 0.7 + d.phase) * 0.012
        const pitch = 3 + this.lean * 16
        place(d.body, point(d.seat.x, y, d.seat.z), pitch, Math.sin(this.clock * 0.23 + d.phase) * 4, Math.sin(this.clock * 0.5 + d.phase) * 2)
        place(d.head, point(d.seat.x, y + 0.5, d.seat.z + 0.03 + this.lean * 0.12), pitch * 1.3, Math.sin(this.clock * 0.3 + d.phase) * 14, Math.sin(this.clock * 0.41 + d.phase) * 5)
        continue
      }
      // on their feet: they rise out of the seat over a third of a second (from a little lower, as if from a crouch),
      // then sway from foot to foot and nod in time with their clapping; the feet stay on the floor
      const rise = Math.min(1, (since - (d.phase / 6.28) * 0.5) / 0.35)
      const y = FLOOR_Y - 0.28 * (1 - Math.max(0, rise) ** 2) * (rise < 1 ? 1 : 0)
      const clap = Math.max(0, Math.sin(this.clock * 8.5 + d.phase))
      const sway = Math.sin(this.clock * 2.1 + d.phase) * 3
      const pitch = 2 + clap * 4
      const at = point(d.seat.x, y, d.seat.z + STAND_Z)
      place(d.stand, at, pitch, Math.sin(this.clock * 0.23 + d.phase) * 5, sway)
      place(d.head, point(at.x, y + NECK, at.z + 0.03 + clap * 0.04), 4 + clap * 12, Math.sin(this.clock * 0.3 + d.phase) * 16, sway * 1.4)
    }
  }
  /** Where a doll throws a flower from (for the curtain call). */
  thrower(i: number): Point {
    const d = this.dolls[i % this.dolls.length]
    return point(d.seat.x, d.seat.y + 1.4, d.seat.z)
  }
}
