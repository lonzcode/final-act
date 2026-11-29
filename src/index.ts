// Final Act: the last show of a clockwork theatre. The player takes a role, raises the curtain and duels the
// Stagemaster through three acts. This file builds the modules and runs the per-frame loop that ties them together:
// the player's inputs, the show, the duel, the boss and the effects that answer each event.
import { Color3, Color4 } from '@dcl/sdk/math'
import { CameraModeArea, CameraType, engine, InputAction, inputSystem, Material, MaterialTransparencyMode, MeshRenderer, PointerEventType, Transform } from '@dcl/sdk/ecs'
import { getPlayer, onLeaveScene } from '@dcl/sdk/players'
import { add, point, Point } from './core/math'
import { model, place, show } from './core/mesh'
import { Sounds } from './core/sound'
import { Effects, TONE_GLOW } from './fx/effects'
import { Debris } from './fx/debris'
import { Controller } from './player/controller'
import { LAST_RADIUS, PEAL_RADIUS, STRIKES, Target, swingSpec } from './player/fighter'
import { cast, tier } from './roles'
import { AMBER, CELADON, IVORY } from './theatre/palette'
import { Stagemaster } from './boss/stagemaster'
import { BossForms } from './boss/forms'
import { Duel } from './fight/duel'
import { Audience } from './theatre/audience'
import { clampToRoom, DEPTH, SIZE, SPAWN, support, Venue } from './theatre/venue'
import { Game } from './game'
import { setupHud } from './hud/Hud'
import { pad } from './player/pad'
import { hud } from './hud/state'
// the leaderboard's synced components and messages: imported statically, they must exist before the engine seals
import { boardKey } from './shared/board'
import { isServer } from '@dcl/sdk/network'
import { Leaderboard } from './client/leaderboard'

const PLUNGE_RING = 2.6
/** the ring of the third blow of the Warden's chain */
const FINISH_RING = 2.2
/** the show's speed during slow motion */
const SLOW = 0.3

/** Runs one part of the frame; an error is logged once per part and message, `recover` runs and the frame goes on,
 *  so one failing system can never stop the scene (and leave the player with an input lock). */
const reported = new Set<string>()
function safely(part: string, run: () => void, recover?: () => void): void {
  try {
    run()
  } catch (e) {
    const key = part + ':' + String(e)
    if (!reported.has(key)) {
      reported.add(key)
      console.error('[FinalAct] ' + part + ' failed', e)
    }
    try {
      recover?.()
    } catch (_) {
      // the recovery itself failed: nothing more to do this frame
    }
  }
}
/** The scene's volume (the Act III boards run deeper than the house is wide). */
function inside(p: Point) {
  return p.x > 0.2 && p.x < SIZE - 0.2 && p.z > 0.2 && p.z < DEPTH - 0.2 && p.y > -1 && p.y < 40
}

export function main(): void {
  // Decentraland's Multiplayer Server runs this same code headless; there it only keeps the leaderboard
  if (isServer()) {
    void import('./server/leaderboard').then((m) => m.initServer()).catch((e) => console.error('[SERVER]', e))
    return
  }
  // third person only, over the whole scene, so no spawn, Encore or cinematic hand-back can change the camera mode
  const thirdPerson = engine.addEntity()
  Transform.create(thirdPerson, { position: point(24, 25, 32) })
  CameraModeArea.create(thirdPerson, { area: point(48, 60, 64), mode: CameraType.CT_THIRD_PERSON })
  const sounds = new Sounds()
  const fx = new Effects()
  sounds.onPlay = (name, at, volume) => fx.onSound(name, at, volume)
  fx.floorAt = (p) => support(p)
  let dustT = 0
  let fxPhase = ''
  const venue = new Venue()
  const audience = new Audience()
  const boss = new Stagemaster()
  const forms = new BossForms(boss)
  boss.floorAt = support
  // several feet can land in the same moment: one step sound per 0.12 s keeps the sound slots free
  let stepAt = 0
  boss.onStep = (at, front) => {
    const now = Date.now()
    if (now - stepAt < 120) return
    stepAt = now
    sounds.play('boss-step', at, front ? 0.8 : 0.5)
  }
  const ring = model('toll-wave')
  show(ring, false)
  const debris = new Debris(support, (at, big) => {
    if (big) sounds.play('hit-plate', at, 0.7)
  })
  const player = new Controller(sounds, support, clampToRoom)
  const duel = new Duel(boss, debris, sounds)
  let formAct = 0
  duel.onForm = (act, animate) => {
    formAct = act
    forms.set(act, animate)
  }
  // words over puppet blows and skills, in the damage numbers' style
  duel.onWord = (at, text, tone) => {
    fx.word(at, text, tone === 'break' ? Color4.create(1, 0.5, 0.3, 1) : tone === 'good' ? Color4.create(0.5, 1, 0.82, 1) : Color4.create(1, 0.92, 0.62, 1), tone === 'break' ? 0.95 : 0.7)
    if (tone !== 'good') {
      fx.burst(tone === 'break' ? 'shards' : 'chips', at, tone === 'break' ? 1.2 : 0.8)
      fx.flash(at, tone === 'break' ? 3.2 : 2.0, IVORY, 0.1)
    }
    if (tone === 'break') hud.shake = Math.max(hud.shake, 0.45)
  }
  duel.onDamage = (at, amount, crit, counter) => {
    fx.damage(at, amount, crit, counter)
    if (crit) hud.impact = 1 // the white frame is kept for critical blows only
  }
  const game = new Game(venue, boss, duel, audience, player, debris, sounds)
  game.fx = fx
  const board = new Leaderboard()
  game.board = {
    // computers and phones rank on boards of their own
    start: (role, tier) => board.start(role, tier, getPlayer()?.name ?? 'Guest', hud.mobile === true ? 'phone' : 'pc'),
    end: (hits) => board.end(hits),
    cancel: () => board.cancel()
  }
  // the HUD reads tonight's board (the role and the night picked on the programme) a few times a second
  let boardT = 0
  engine.addSystem((dt) => {
    if ((boardT -= dt) > 0) return
    boardT = 0.4
    const key = boardKey(cast.role, cast.tier, hud.mobile === true ? 'phone' : 'pc')
    const b = board.rows(key)
    hud.board = { key, rows: b?.rows ?? [], total: b?.total ?? 0, status: b ? board.status : 'waking', me: (getPlayer()?.userId ?? '').toLowerCase() }
    const r = board.result
    hud.boardResult = r ? { ...r } : undefined
  })
  player.beat = () => game.beat()
  // the Conductor's Fermata: its symbol hangs over the Stagemaster while time is held
  const fermataMark = model('fermata')
  show(fermataMark, false)
  let fermataLeft = 0
  // the Bell Guard is a bell of light round the player (bright in its parry window, dimmer while it only blocks); the
  // Fermata holds the Stagemaster in a jade dome of slowed time
  const shield = engine.addEntity()
  Transform.create(shield, { position: point(0, -50, 0) })
  MeshRenderer.setSphere(shield)
  const dome = engine.addEntity()
  Transform.create(dome, { position: point(0, -50, 0) })
  MeshRenderer.setSphere(dome)
  Material.setPbrMaterial(dome, { albedoColor: Color4.create(0.55, 1, 0.85, 0.16), emissiveColor: Color3.create(0.3, 0.9, 0.7), emissiveIntensity: 1.6, roughness: 1, metallic: 0, transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND })
  let shieldTone = -1
  let parryWas = false
  let markGlowT = 0
  const centreOf = (t: Target | undefined) => {
    const a = t?.a()
    if (!t || !a || t.kind !== 'segment') return a
    const b = t.b?.()
    return b ? point((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2) : a
  }
  player.fighter.targets.set(game.bellTarget.id, game.bellTarget)
  for (const t of duel.targets()) player.fighter.targets.set(t.id, t)
  game.resetShow()

  let ringAge = 9
  let ringAt = SPAWN
  let ringSize = PLUNGE_RING
  let wasInside = false

  setupHud()
  onLeaveScene((userId) => {
    if (userId.toLowerCase() === getPlayer()?.userId.toLowerCase()) {
      player.setActive(false, SPAWN)
      game.resetShow()
    }
  })

  engine.addSystem((dt) => {
    const t = Transform.getOrNull(engine.PlayerEntity)
    if (!t) return
    const p = t.position
    const now = inside(p)
    if (now !== wasInside) {
      wasInside = now
      player.setActive(now, p)
      if (!now) game.resetShow()
    }
    if (!now) return
    // E (or the phone pad's E) moves the show on: it skips the opening title, raises the curtain from the programme,
    // skips the shadow play, and is Encore on the GAME OVER and curtain-call cards. That press is spent: it must not
    // also raise the Bell Guard.
    const eDown = inputSystem.isTriggered(InputAction.IA_PRIMARY, PointerEventType.PET_DOWN) || pad.down.has('e')
    if (eDown && game.phase === 'down') {
      game.encore()
      player.eSpent = true
    } else if (eDown && game.phase === 'house') {
      if (hud.intro) game.skipIntro()
      else game.startShow()
      player.eSpent = true
    } else if (eDown && game.phase === 'armed') {
      game.skipShow()
      player.eSpent = true
    } else if (eDown && game.phase === 'call' && hud.results) {
      hud.encore()
      player.eSpent = true
    }
    hud.hurt = Math.max(0, hud.hurt - dt)
    hud.impact = Math.max(0, hud.impact - dt * 6)
    for (const e of player.update(dt, p)) {
      if (e.type === 'finisher') {
        // the third hammer blow of the chain drives into the boards: a small ring that breaks puppets near it
        const yaw = player.fighter.swing?.yaw ?? 0
        const at = point(p.x + Math.sin(yaw) * 1.2, p.y, p.z + Math.cos(yaw) * 1.2)
        ringAge = 0
        ringSize = FINISH_RING
        ringAt = point(at.x, support(at) + 0.03, at.z)
        sounds.play('plunge-land', at, 0.75)
        duel.shockwave(at, FINISH_RING, false)
        hud.shake = Math.max(hud.shake, 0.35)
      } else if (e.type === 'landed-plunge') {
        ringAge = 0
        ringSize = PLUNGE_RING
        ringAt = point(p.x, support(p) + 0.03, p.z)
        sounds.play('plunge-land', p, 1)
        player.bounce(p)
        duel.shockwave(p, PLUNGE_RING, false)
        hud.shake = Math.max(hud.shake, 0.5)
      } else if (e.type === 'peal-ring') {
        const last = player.fighter.swing?.strike === 'last'
        ringAge = 0
        ringSize = last ? LAST_RADIUS : PEAL_RADIUS
        ringAt = point(p.x, support(p) + 0.05, p.z)
        if (last) {
          // the Last Bell: the whole stage rings and the Stagemaster's guard breaks
          duel.lastBell(p)
          fx.flash(point(p.x, p.y + 1.5, p.z), 9, IVORY, 0.3)
          fx.pillar(point(p.x, support(p), p.z), AMBER, 12, 0.6)
          fx.pulse(point(p.x, p.y + 2, p.z), AMBER, 6, 18, 0.6)
          hud.impact = 0.7
        } else {
          sounds.play('peal', p, 1)
          duel.shockwave(p, PEAL_RADIUS, true)
        }
        hud.shake = 1
      } else if (e.type === 'perfect') {
        fx.perfect(p)
        fx.word(point(p.x, p.y + 2.3, p.z), 'PERFECT!', Color4.create(0.5, 1, 0.82, 1), 0.9)
      } else if (e.type === 'parry') {
        // the Bell Guard caught the blow just as it landed
        duel.parried(e.from)
        fx.perfect(p)
        fx.word(point(p.x, p.y + 2.3, p.z), 'PARRY!', Color4.create(0.5, 1, 0.82, 1), 1.0)
        fx.ring(point(p.x, p.y + 1.2, p.z), 2.6, IVORY, 0.35)
        hud.shake = Math.max(hud.shake, 0.6)
      } else if (e.type === 'skill') {
        if (e.skill === 'fermata') {
          player.fighter.slowMo = Math.max(player.fighter.slowMo, 1.6)
          fermataLeft = 1.6
          sounds.play('fermata', boss.bodyCenter, 1)
          fx.word(add(boss.bodyCenter, point(0, 3.6, 0)), 'TIME HELD', Color4.create(0.5, 1, 0.82, 1), 0.95)
          fx.pulse(add(boss.bodyCenter, point(0, 3, 0)), CELADON, 4, 14, 0.5)
        } else if (e.skill === 'strings') {
          if (duel.takeStrings(p)) sounds.play('strings-take', p, 1)
        } else if (e.skill === 'mark') {
          // the part under the crosshair; a shot that misses the Stagemaster lights its body
          const aimed = player.aim(p).target
          const zone = aimed && aimed.id.startsWith('boss:') ? aimed.id : 'boss:body'
          duel.mark(zone)
          sounds.play('mark', boss.bodyCenter, 1)
          const mc = centreOf(player.fighter.targets.get(zone))
          if (mc) fx.word(add(mc, point(0, 1.2, 0)), 'MARKED  x1.5', Color4.create(1, 0.92, 0.55, 1), 0.85)
          markGlowT = 0
        } else if (e.skill === 'fullspot') {
          duel.fullLights()
          sounds.play('fullspot-ult', boss.bodyCenter, 1)
          for (const dx of [-3, 0, 3]) fx.pillar(point(boss.bodyCenter.x + dx, support(boss.bodyCenter), boss.bodyCenter.z), IVORY, 14, 0.9)
          fx.flash(add(boss.bodyCenter, point(0, 1, 0)), 10, IVORY, 0.35)
          hud.impact = 0.8
        }
      } else if (e.type === 'swing') {
        if (e.strike === 'light' || e.strike === 'heavy' || e.strike === 'plunge') {
          const r = t.rotation
          const yaw = Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x))
          // the third blow of the chain is an overhead slam (an upright arc), the others flat ones
          const sw = player.fighter.swing
          fx.slash(p, yaw, sw && sw.step === 3 ? 'heavy' : e.strike, sw ? swingSpec(sw).open : STRIKES[e.strike].open)
        }
      } else if (e.type === 'hurt') {
        hud.hurt = 0.45
      } else if (e.type === 'contact') {
        if (e.strike === 'light') player.hang(p)
      }
    }
    const pace = player.fighter.slowMo > 0 ? SLOW : 1
    game.update(dt, p)
    // the duel holds still while the back-to-the-programme question is open
    safely('duel', () => {
      if (game.phase === 'fight' && !hud.leaveAsk) duel.update(dt, { player: p, me: player, pace })
    }, () => duel.recover())
    safely('boss', () => boss.update(dt * pace, p))
    safely('forms', () => {
      if (game.phase === 'house' && formAct !== 0) {
        formAct = 0 // a new show starts in the first act's look
        forms.set(0)
      }
      forms.update(dt * pace)
    })
    debris.update(dt)
    fx.update(dt)
    // the Fermata's symbol, the Bell Guard's bell of light and the Fermata's dome
    fermataLeft = Math.max(0, fermataLeft - dt)
    show(fermataMark, fermataLeft > 0)
    {
      const g = player.fighter.guard
      const tone = g === undefined ? -1 : g <= tier().parry ? 1 : 0
      if (tone !== shieldTone) {
        shieldTone = tone
        if (tone >= 0)
          Material.setPbrMaterial(shield, {
            albedoColor: tone === 1 ? Color4.create(1, 0.97, 0.8, 0.34) : Color4.create(1, 0.78, 0.35, 0.2),
            emissiveColor: tone === 1 ? Color3.create(1, 0.95, 0.75) : Color3.create(1, 0.7, 0.3),
            emissiveIntensity: tone === 1 ? 2.6 : 1.2,
            roughness: 1,
            metallic: 0,
            transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
          })
      }
      const tp = Transform.getMutable(shield)
      if (tone < 0) tp.position = point(0, -50, 0)
      else {
        const s = tone === 1 ? 2.5 + 0.1 * Math.sin(Date.now() / 40) : 2.25
        tp.position = point(p.x, p.y + 1.0, p.z)
        tp.scale = point(s, s * 1.15, s)
      }
      const parryNow = tone === 1
      if (parryNow && !parryWas) sounds.play('guard-raise', p, 0.6)
      parryWas = parryNow
      const td = Transform.getMutable(dome)
      if (fermataLeft <= 0) td.position = point(0, -50, 0)
      else {
        const k = Math.min(1, (1.6 - fermataLeft) / 0.25) * Math.min(1, fermataLeft / 0.35)
        const r = 11 * k
        td.position = add(boss.bodyCenter, point(0, -0.6, 0))
        td.scale = point(r, r * 0.8, r)
      }
    }
    if (fermataLeft > 0) {
      const cam = Transform.getOrNull(engine.CameraEntity)?.position ?? p
      const at = add(boss.bodyCenter, point(0, 4.2 + Math.sin(fermataLeft * 4) * 0.15, 0))
      const s = 1.4 * Math.min(1, (1.6 - fermataLeft) / 0.2 + 0.2) * Math.min(1, fermataLeft / 0.3)
      place(fermataMark, at, 0, (Math.atan2(cam.x - at.x, cam.z - at.z) * 180) / Math.PI, 0, point(s, s, s))
    }
    // the Follow-spot's light keeps falling on the marked part while the mark lasts
    const lit = duel.markedZone
    if (lit && (markGlowT -= dt) <= 0) {
      markGlowT = 0.3
      const c = centreOf(player.fighter.targets.get(lit))
      if (c) fx.beam(c, AMBER, 7, 0.38)
    }
    // glowing streaks behind the claws and the bolt (they only emit while moving fast); dust kicked up by a charge
    const fighting = boss.mode === 'ground'
    const bolt = duel.props.bolt
    fx.track([fighting ? boss.clawTip('left') : undefined, fighting ? boss.clawTip('right') : undefined, bolt.phase !== 'idle' ? bolt.at : undefined], [6, 6, 2])
    dustT -= dt
    if (fighting && boss.rushing && dustT <= 0) {
      dustT = 0.14
      fx.burst('dust', point(boss.bodyCenter.x, support(boss.bodyCenter) + 0.4, boss.bodyCenter.z), 0.7)
    }
    // the wind-up: light gathers on what is about to strike, the attacking claw heats up, a sweep leaves an arc
    const cue = fighting && game.phase === 'fight' && duel.state === 'move' ? duel.cue : {}
    const w = cue.wind
    const glowAt = !w
      ? []
      : w.at === 'both'
        ? [boss.clawTip('left'), boss.clawTip('right')]
        : w.at === 'left' || w.at === 'right'
          ? [boss.clawTip(w.at)]
          : w.at === 'mask'
            ? [boss.maskAt]
            : w.at === 'heart'
              ? [boss.heartAt]
              : [boss.bodyCenter]
    fx.windup(glowAt, w ? w.k : 0, TONE_GLOW[w ? w.tone : 'out'])
    const heat = (on: boolean) => (on && w ? Math.max(0, (w.k - 0.5) / 0.5) : 0)
    boss.glowClaw('left', heat(!!w && (w.at === 'left' || w.at === 'both')))
    boss.glowClaw('right', heat(!!w && (w.at === 'right' || w.at === 'both')))
    fx.sweep(cue.sweep)
    if (game.phase !== fxPhase) {
      const was = fxPhase
      fxPhase = game.phase
      const lit = (ph: string) => ph !== 'house' && ph !== 'armed' && ph !== ''
      if (lit(fxPhase) !== lit(was)) fx.setMotes(lit(fxPhase))
      if ((fxPhase === 'call') !== (was === 'call')) fx.setCelebration(fxPhase === 'call')
    }
    ringAge += dt
    const life = ringSize > PLUNGE_RING ? 0.6 : 0.35
    show(ring, ringAge < life)
    if (ringAge < life) {
      const r = ringSize * (0.25 + (ringAge / life) * 0.85)
      place(ring, ringAt, 0, ringAge * 200, 0, point(r, 0.5, r))
    }
  })
}
