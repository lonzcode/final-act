// Short cinematic shots through a VirtualCamera, played only at moments where nothing can hurt the player: the
// Stagemaster's descent, the act changes and its death. A shot only borrows the view; the player can always move.
import { engine, Entity, MainCamera, Transform, VirtualCamera } from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { add, point, Point, sub } from '../core/math'

export type ShotName = 'descent' | 'leap' | 'mask' | 'machine' | 'collapse'
type Shot = { from: Point; to: Point; look: () => Point; fov: number; seconds: number; blend: number }

export class Cinema {
  private readonly cam: Entity
  private shot: Shot | undefined
  private t = 0
  constructor(private readonly bossAt: () => Point) {
    this.cam = engine.addEntity()
    Transform.create(this.cam, { position: point(24, 4, 10) })
    VirtualCamera.create(this.cam, { fov: 55, defaultTransition: { transitionMode: VirtualCamera.Transition.Time(0.6) } })
  }
  get active(): boolean {
    return !!this.shot
  }
  /** One of the fixed shots of the show. */
  play(name: ShotName): void {
    const b = this.bossAt
    const shots: Record<ShotName, Shot> = {
      // from the stalls, low, craning up as it comes down on its threads
      descent: { from: point(24, 2.2, 9), to: point(24, 3.4, 13), look: () => add(b(), point(0, 1.5, 0)), fov: 52, seconds: 2.6, blend: 0.8 },
      // a high wide from downstage left as it leaps onto the turntable
      leap: { from: point(9, 9, 21.5), to: point(12, 8, 22), look: () => point(24, 3.5, 31), fov: 58, seconds: 3.2, blend: 0.6 },
      // the mask breaks: close and low on the face
      mask: { from: point(29, 3.0, 22.5), to: point(27, 3.6, 23.5), look: () => add(b(), point(0, 0.4, -1.5)), fov: 48, seconds: 1.0, blend: 0.4 },
      // the painted cloths fly out: from the front of the stage, looking up at the clockwork
      machine: { from: point(24, 2.0, 21.0), to: point(24, 3.0, 24.0), look: () => point(24, 13, 58), fov: 60, seconds: 2.8, blend: 0.6 },
      // the final collapse: a slow push in from the side, held into the blackout
      collapse: { from: point(34, 4.5, 24), to: point(31, 3.6, 27), look: () => add(b(), point(0, 0.5, 0)), fov: 50, seconds: 6.0, blend: 0.6 }
    }
    this.start(shots[name])
  }
  /** A moving shot built where the action is: from `from` to `to` over `seconds`, looking at a live point. */
  move(from: Point, to: Point, look: () => Point, seconds: number, fov = 50, blend = 0.5): void {
    this.start({ from, to, look, fov, seconds, blend })
  }
  /** A fixed shot: from a point, looking at a point. */
  custom(from: Point, look: Point, seconds = 4, fov = 40): void {
    this.start({ from, to: from, look: () => look, fov, seconds, blend: 0.3 })
  }
  /** Gives the view back to the player's own camera. */
  stop(): void {
    if (!this.shot) return
    this.shot = undefined
    MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: undefined })
  }
  update(dt: number): void {
    if (!this.shot) return
    this.t += dt
    this.pose(Math.min(1, this.t / this.shot.seconds))
    if (this.t >= this.shot.seconds) this.stop()
  }
  private start(shot: Shot): void {
    this.shot = shot
    this.t = 0
    const v = VirtualCamera.getMutable(this.cam)
    v.fov = shot.fov
    v.defaultTransition = { transitionMode: VirtualCamera.Transition.Time(shot.blend) }
    this.pose(0)
    MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: this.cam })
  }
  /** Places the camera `k` (0..1) of the way along the shot, eased in and out. */
  private pose(k: number): void {
    const s = this.shot
    if (!s) return
    const e = k * k * (3 - 2 * k)
    const at = point(s.from.x + (s.to.x - s.from.x) * e, s.from.y + (s.to.y - s.from.y) * e, s.from.z + (s.to.z - s.from.z) * e)
    const t = Transform.getMutable(this.cam)
    t.position = at
    t.rotation = Quaternion.lookRotation(Vector3.normalize(sub(s.look(), at)))
  }
}
