// Things that fly off when the hammer lands: armour plates that tumble and clatter on the boards, enamel chips and
// brass sparks; and the flowers thrown at the curtain call. Pooled pieces driven in code with gravity: they bounce once
// (sparks not at all), come to rest on the surface below and fade out.
import { Entity, Transform } from '@dcl/sdk/ecs'
import { Color3, Quaternion } from '@dcl/sdk/math'
import { add, mul, point, Point } from '../core/math'
import { block, model, show, tint } from '../core/mesh'
import * as C from '../theatre/palette'

type Piece = { e: Entity; v: Point; spin: Point; rot: Point; life: number; rest: boolean; size: Point; bounces: number }

export class Debris {
  private readonly plates: Piece[] = []
  private readonly chips: Piece[] = []
  private readonly sparks: Piece[] = []
  private readonly flowers: Piece[] = []
  private cursor = { plates: 0, chips: 0, sparks: 0, flowers: 0 }
  constructor(private readonly floor: (p: Point) => number, private readonly land: (at: Point, big: boolean) => void) {
    const make = (n: number, size: Point, color: Color3, emission: number, list: Piece[]) => {
      for (let i = 0; i < n; i++) {
        const e = block(point(0, -40, 0), size, color, emission)
        show(e, false)
        list.push({ e, v: point(0, 0, 0), spin: point(0, 0, 0), rot: point(0, 0, 0), life: 0, rest: true, size, bounces: 0 })
      }
    }
    // the wrist plates are the Stagemaster's own plate model; chips are bright enamel and gilt flakes
    for (let i = 0; i < 8; i++) {
      const e = model('sm-plate', point(0, -40, 0))
      show(e, false)
      this.plates.push({ e, v: point(0, 0, 0), spin: point(0, 0, 0), rot: point(0, 0, 0), life: 0, rest: true, size: point(1, 1, 1), bounces: 0 })
    }
    const flakes = [C.JADE, C.IVORY, C.BRASS]
    for (let i = 0; i < 15; i++) make(1, point(0.2, 0.06, 0.3), flakes[i % 3], 0.55, this.chips)
    make(16, point(0.05, 0.05, 0.3), C.AMBER, 3, this.sparks)
    make(12, point(0.22, 0.12, 0.22), C.CORAL, 0.8, this.flowers)
  }
  private launch(list: Piece[], key: 'plates' | 'chips' | 'sparks' | 'flowers', at: Point, v: Point, life: number, rotation?: Quaternion): void {
    const p = list[this.cursor[key]]
    this.cursor[key] = (this.cursor[key] + 1) % list.length
    p.v = v
    p.spin = point((Math.random() - 0.5) * 900, (Math.random() - 0.5) * 900, (Math.random() - 0.5) * 900)
    const e = rotation ? Quaternion.toEulerAngles(rotation) : point(0, 0, 0)
    p.rot = point(e.x, e.y, e.z)
    p.life = life
    p.rest = false
    p.bounces = 0
    const t = Transform.getMutable(p.e)
    t.position = at
    t.scale = p.size
    show(p.e, true)
  }
  /** An armour plate knocked off a wrist, flung along the hammer's push. */
  plate(at: Point, push: Point, rotation?: Quaternion): void {
    const out = mul(push, 4.5)
    this.launch(this.plates, 'plates', at, point(out.x, 5.5 + Math.random() * 1.5, out.z), 5.5, rotation)
  }
  /** Four enamel and gilt chips thrown out all round `at`. */
  chips3(at: Point): void {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2
      this.launch(this.chips, 'chips', at, point(Math.cos(a) * 3, 3.5 + Math.random() * 2.5, Math.sin(a) * 3), 2.6)
    }
  }
  /** Short-lived brass sparks flung along `push` and scattered round it. */
  sparkBurst(at: Point, push: Point, count = 6): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2
      const v = add(mul(push, 6), point(Math.cos(a) * 4.5, 2 + Math.random() * 4, Math.sin(a) * 4.5))
      this.launch(this.sparks, 'sparks', at, v, 0.45 + Math.random() * 0.25)
    }
  }
  /** A flower thrown from the stalls onto the stage at the curtain call: a lob that lands on `to`. */
  flower(from: Point, to: Point): void {
    const flight = 1.3
    const v = point((to.x - from.x) / flight, (to.y - from.y) / flight + 9 * flight, (to.z - from.z) / flight)
    this.launch(this.flowers, 'flowers', from, v, 6)
  }
  update(dt: number): void {
    for (const list of [this.plates, this.chips, this.sparks, this.flowers]) {
      for (const p of list) {
        if (p.life <= 0) continue
        p.life -= dt
        if (p.life <= 0) {
          show(p.e, false)
          continue
        }
        const t = Transform.getMutable(p.e)
        if (!p.rest) {
          p.v = point(p.v.x, p.v.y - 18 * dt, p.v.z)
          const next = add(t.position, mul(p.v, dt))
          const ground = this.floor(next) + p.size.y * 0.3
          if (next.y <= ground && p.v.y < 0) {
            next.y = ground
            if (list === this.sparks || p.bounces >= 1) {
              p.rest = true
              p.v = point(0, 0, 0)
            } else {
              p.v = point(p.v.x * 0.45, -p.v.y * 0.32, p.v.z * 0.45)
              p.spin = mul(p.spin, 0.4)
            }
            p.bounces++
            if (list === this.plates) this.land(next, true)
          }
          t.position = next
          p.rot = add(p.rot, mul(p.spin, dt))
          t.rotation = Quaternion.fromEulerDegrees(p.rot.x, p.rot.y, p.rot.z)
        }
        if (list === this.sparks) {
          const k = Math.max(0.1, p.life / 0.6)
          t.scale = point(0.05 * k, 0.05 * k, 0.3 * k)
        } else if (p.life < 0.6) t.scale = mul(p.size, p.life / 0.6)
      }
    }
  }
  clear(): void {
    for (const list of [this.plates, this.chips, this.sparks, this.flowers])
      for (const p of list) {
        p.life = 0
        show(p.e, false)
      }
  }
}

export function recolor(e: Entity, c: Color3, emission: number): void {
  tint(e, c, emission)
}
