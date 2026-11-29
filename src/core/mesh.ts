// Entity helpers: GLB models without colliders, primitives, materials, visibility and placement, and carrying posed
// entities with the local player between scene ticks.
import {
  ColliderLayer,
  engine,
  Entity,
  GltfContainer,
  Material,
  MaterialTransparencyMode,
  MeshCollider,
  MeshRenderer,
  Transform,
  VisibilityComponent
} from '@dcl/sdk/ecs'
import { Color3, Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { mul, point, Point } from './math'

const UP = point(0, 1, 0)

/** A GLB from assets/models with no collision: gameplay contact is solved in code. */
export function model(name: string, position = point(0, 0, 0)): Entity {
  const e = engine.addEntity()
  Transform.create(e, { position })
  GltfContainer.create(e, {
    src: 'assets/models/' + name + '.glb',
    visibleMeshesCollisionMask: ColliderLayer.CL_NONE,
    invisibleMeshesCollisionMask: ColliderLayer.CL_NONE
  })
  return e
}

export function empty(position = point(0, 0, 0)): Entity {
  const e = engine.addEntity()
  Transform.create(e, { position })
  return e
}

/** An opaque PBR colour; `emission` makes it glow in the same colour. */
export function tint(e: Entity, color: Color3, emission = 0, roughness = 0.8): void {
  Material.setPbrMaterial(e, {
    albedoColor: Color4.create(color.r, color.g, color.b, 1),
    emissiveColor: color,
    emissiveIntensity: emission,
    roughness
  })
}

/** A see-through material (alpha 0..1), e.g. the backlit curtain the Stagemaster's shadow shows through. */
export function glass(e: Entity, color: Color3, alpha: number, emission = 0): void {
  Material.setPbrMaterial(e, {
    albedoColor: Color4.create(color.r, color.g, color.b, alpha),
    emissiveColor: color,
    emissiveIntensity: emission,
    roughness: 1,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
}

/** A coloured box primitive; pass solid to make the avatar stand on it. */
export function block(position: Point, scale: Point, color: Color3, emission = 0, solid = false): Entity {
  const e = engine.addEntity()
  Transform.create(e, { position, scale })
  MeshRenderer.setBox(e)
  if (solid) MeshCollider.setBox(e, ColliderLayer.CL_PHYSICS)
  tint(e, color, emission)
  return e
}

/** A coloured cylinder primitive; pass solid to make the avatar stand on it. */
export function cylinder(position: Point, scale: Point, color: Color3, emission = 0, solid = false): Entity {
  const e = engine.addEntity()
  Transform.create(e, { position, scale })
  MeshRenderer.setCylinder(e)
  if (solid) MeshCollider.setCylinder(e, undefined, undefined, ColliderLayer.CL_PHYSICS)
  tint(e, color, emission)
  return e
}

/** Shows or hides an entity, writing the component only when the visibility changes. */
export function show(e: Entity, visible: boolean): void {
  if (VisibilityComponent.getOrNull(e)?.visible !== visible) VisibilityComponent.createOrReplace(e, { visible })
}

/** Places an entity with its +z along `direction` and its top up (or toward -z when pointing straight up or down). */
export function orient(e: Entity, position: Point, direction: Point, scale?: Point): void {
  const t = Transform.getMutable(e)
  t.position = position
  t.rotation = Quaternion.lookRotation(direction, Math.abs(direction.y) > 0.98 ? point(0, 0, -1) : UP)
  if (scale) t.scale = scale
}

/** Euler angles in degrees. */
export function place(e: Entity, p: Point, pitch = 0, yaw = 0, roll = 0, scale?: Point): void {
  const t = Transform.getMutable(e)
  t.position = p
  t.rotation = Quaternion.fromEulerDegrees(pitch, yaw, roll)
  if (scale) t.scale = scale
}

/** Stretches a unit box (or a +z model) from a to b. */
export function link(e: Entity, a: Point, b: Point, w: number, h: number): void {
  const d = point(b.x - a.x, b.y - a.y, b.z - a.z),
    len = Math.hypot(d.x, d.y, d.z)
  orient(e, mul(point(a.x + b.x, a.y + b.y, a.z + b.z), 0.5), mul(d, 1 / Math.max(0.001, len)), point(w, h, len))
}

/** The scene ticks at most ~40 times a second while frames run at 60+, so a body posed in scene space only on ticks
 * steps about 30 cm per tick at a run against a camera that moves every frame, and visibly shakes. Entities posed in
 * scene space this tick are re-expressed relative to the local player and parented to it: the renderer then carries
 * them with the avatar between ticks. Call after every pose, every tick (the next pose overwrites the local values
 * with scene-space ones again). */
export function carryWithPlayer(entities: readonly Entity[]): void {
  const pt = Transform.getOrNull(engine.PlayerEntity)
  if (!pt) return
  const r = pt.rotation
  const inv = Quaternion.create(-r.x, -r.y, -r.z, r.w) // a unit quaternion's inverse is its conjugate
  for (const e of entities) {
    const t = Transform.getMutable(e)
    if (t.parent !== engine.PlayerEntity) t.parent = engine.PlayerEntity
    t.position = Vector3.rotate(Vector3.subtract(t.position, pt.position), inv)
    t.rotation = Quaternion.multiply(inv, t.rotation)
  }
}
