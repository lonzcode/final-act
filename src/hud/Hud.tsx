/** @jsx ReactEcs.createElement */
// The stage HUD, drawn as cel-shaded theatre props in the scene's own colour ramps (enamel plates, ivory cue cards,
// brass, velvet). Fixed words are baked into images (assets/ui/v2/, sizes and geometry in art-sizes.json); text that
// changes is set in one screen serif. Entrances ease out, exits ease in, nothing uses per-frame random numbers, and
// text never shakes.
//   top:    the Stagemaster's bar (name plate, health with act ticks and a damage trail, ACT tab, posture, show clock),
//           and under it the Stagemaster's spoken lines
//   bottom: the Prompter's lines, the cue card (instructions), the player's health bar, the action bar (on a phone,
//           the scene's own touch pad at the bottom right instead)
//   centre: tonight's programme and leaderboard before the show, act title cards (a marquee sign), BREAK!, the real
//           and the fake GAME OVER (a velvet drop), and the curtain-call programme with the rank seal and Encore
//
// Sections, in file order:
//   time and easing ........... the frame clock, easing curves, since() edge timers
//   art ....................... image helpers, full-screen layers past the phone safe area, Pic, Text, Word, digits
//   the Stagemaster's bar ..... boss health and damage trail, act ticks, ACT tab, posture, show clock
//   bells and action bar ...... the player's health bar, the action-bar slots and the finisher medal
//   the phone pad ............. the scene's own touch buttons, and the text column kept clear of them
//   the cue card .............. one text at a time in the fight, the cue card, the skill banner
//   spoken lines .............. the Prompter's and the Stagemaster's line bands
//   title card ................ act title cards, end-of-fight banners, the controls strip, BREAK!
//   buttons (tickets) ......... the Ticket button
//   GAME OVER ................. the velvet drop and its letters, the real and the fake GAME OVER
//   tonight's programme ....... role and performance picker, laid out clear of the client's own UI
//   back to the programme ..... the PROGRAMME card and its confirmation
//   crosshair ................. the aiming ticks
//   leaderboard ............... the board beside the programme, and the run's placement line
//   curtain-call programme .... the results card with the rank seal and Encore
//   washes .................... hit and slow-motion edge vignettes
//   the renderer .............. isCompact(), and setupHud(): every layer, back to front
import ReactEcs, { Label, ReactEcsRenderer, UiEntity } from '@dcl/sdk/react-ecs'
import { engine, InputAction, inputSystem, UiCanvasInformation } from '@dcl/sdk/ecs'
import { Color4 } from '@dcl/sdk/math'
import { hud } from './state'
import { pad, padPress, PadAct } from '../player/pad'
import ART from './art-sizes.json'

type Rect = [number, number, number, number]
type ImgInfo = { w: number; h: number; slices?: { top: number; bottom: number; left: number; right: number } }
const ART_ = ART as unknown as { images: Record<string, ImgInfo>; geo: Record<string, Record<string, unknown>> }
const V2 = 'assets/ui/v2/'
/** The screen serif for text that changes (lines, cues, numbers): Spectral SemiBold (SIL OFL 1.1, licence beside it).
 *  Its default digits are lining and tabular. Phones never load fontSrc and show the built-in serif instead. */
const FONT_SRC = 'assets/fonts/Spectral-SemiBold.ttf'

const hex = (h: string, a = 1) => Color4.create(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, a)
const INK = hex('#0B1C22')
const PAPER = hex('#FAEDD2')
const PAPER_WARM = hex('#FFE3D2')
const GOLD = hex('#FFD073')
const AMBER = hex('#FFAA39')
const AMBER_LIGHT = hex('#FFD27A')
const JADE_LIGHT = hex('#A6DFC0')
const CORAL_LIGHT = hex('#FFB19A')
const VELVET_DARK = hex('#4E141C')
const VELVET_INK = hex('#7E2530')
const DIM = Color4.create(0.55, 0.55, 0.55, 1)
const fade = (c: Color4, a: number) => Color4.create(c.r, c.g, c.b, c.a * a)

// ------------------------------------------------------------------------------------------------ time and easing
let T = 0
let DT = 0
let lastT = 0
let compact = false
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3)
const easeIn = (t: number) => Math.pow(clamp01(t), 3)
/** about 6 % overshoot */
const backOut = (t: number) => {
  const u = clamp01(t) - 1
  return 1 + 2.3 * u * u * u + 1.3 * u * u
}
/** A decaying shake: amplitude a px at f Hz, over d seconds of age. */
const shake = (age: number, a: number, d: number, f = 30) => (age >= 0 && age < d ? a * Math.sin(age * 2 * Math.PI * f) * (1 - age / d) : 0)

const edges = new Map<string, { on: boolean; at: number }>()
/** Seconds since `on` became true; while off, minus the seconds since it went off. Call it every frame. */
function since(key: string, on: boolean): number {
  let e = edges.get(key)
  if (!e) {
    e = { on, at: on ? T : T - 99 }
    edges.set(key, e)
  }
  if (e.on !== on) {
    e.on = on
    e.at = T
  }
  return on ? T - e.at : -(T - e.at)
}

// ------------------------------------------------------------------------------------------------ art
const info = (n: string): ImgInfo => ART_.images[n] ?? { w: 0, h: 0 }
const has = (n: string) => !!ART_.images[n]
function geo<V>(img: string, key: string, fallback: V): V {
  const g = ART_.geo[img]
  return g && g[key] !== undefined ? (g[key] as V) : fallback
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const pic = (n: string, color?: Color4) => ({ textureMode: 'stretch' as const, texture: { src: V2 + n + '.png' }, color })
const nine = (n: string, color?: Color4) => ({ textureMode: 'nine-slices' as const, textureSlices: info(n).slices, texture: { src: V2 + n + '.png' }, color })
const fit = (n: string, w: number, h: number) => {
  const s = info(n)
  return s.w && s.h ? Math.min(1, w / s.w, h / s.h) : 1
}

/** The transform of a layer that fills the whole screen. The phone app lays the UI root out inside the device safe area
 *  (UiCanvasInformation.screenInsetArea) and does not clip it, so a full-screen layer reaches past the root by those
 *  insets. On a desktop the insets are zero and the layer is the root itself. */
function bleed() {
  const c = hud.mobile === true ? UiCanvasInformation.getOrNull(engine.RootEntity) : undefined
  const sa = c?.screenInsetArea
  if (!c || !sa || sa.left + sa.top + sa.right + sa.bottom === 0)
    return { positionType: 'absolute' as const, position: { left: 0, top: 0 }, width: '100%' as const, height: '100%' as const }
  return { positionType: 'absolute' as const, position: { left: -sa.left, top: -sa.top }, width: c.width, height: c.height }
}
/** the safe area's left edge in UI px (0 on a desktop), for layouts measured from the canvas's own edge */
function rootLeft(): number {
  return hud.mobile === true ? UiCanvasInformation.getOrNull(engine.RootEntity)?.screenInsetArea?.left ?? 0 : 0
}

type PicProps = { name: string; left?: number; top?: number; scale?: number; color?: Color4; opacity?: number; key?: string }
function Pic(p: PicProps) {
  const s = info(p.name)
  const k = p.scale ?? 1
  return (
    <UiEntity
      uiTransform={{ positionType: 'absolute', position: { left: p.left ?? 0, top: p.top ?? 0 }, width: s.w * k, height: s.h * k, opacity: p.opacity ?? 1 }}
      uiBackground={pic(p.name, p.color)}
    />
  )
}
/** An image centred on (cx, cy). */
function PicAt(p: PicProps & { cx: number; cy: number }) {
  const s = info(p.name)
  const k = p.scale ?? 1
  return <Pic name={p.name} scale={k} color={p.color} opacity={p.opacity} left={p.cx - (s.w * k) / 2} top={p.cy - (s.h * k) / 2} />
}

type Align = 'top-left' | 'middle-left' | 'middle-center' | 'middle-right'
function Text(p: { value: string; size: number; color: Color4; left?: number; top?: number; w: number; h: number; align?: Align; opacity?: number; key?: string }) {
  return (
    <Label
      value={p.value}
      font="serif"
      fontSrc={FONT_SRC || undefined}
      fontSize={p.size}
      color={p.color}
      textAlign={p.align ?? 'middle-center'}
      textWrap="nowrap"
      uiTransform={{ positionType: 'absolute', position: { left: p.left ?? 0, top: p.top ?? 0 }, width: p.w, height: p.h, opacity: p.opacity ?? 1 }}
    />
  )
}
/** A baked word (falls back to plain text while its image is missing), fitted into maxW × maxH around (cx, cy). */
function Word(p: { name: string; text: string; cx: number; cy: number; maxW: number; maxH: number; size: number; color: Color4; scale?: number; opacity?: number; key?: string }) {
  if (!has(p.name)) return <Text value={p.text} size={p.size} color={p.color} left={p.cx - p.maxW / 2} top={p.cy - p.maxH / 2} w={p.maxW} h={p.maxH} opacity={p.opacity} />
  return <PicAt name={p.name} cx={p.cx} cy={p.cy} scale={fit(p.name, p.maxW, p.maxH) * (p.scale ?? 1)} opacity={p.opacity} />
}
/** Numbers set one fixed-width cell per character, so they never jitter as they change. */
function digits(text: string, size: number, color: Color4, left: number, top: number, h: number, cell: number, keyp: string) {
  const out = []
  let x = left
  for (let i = 0; i < text.length; i++) {
    const w = /[0-9]/.test(text[i]) ? cell : cell * 0.5
    out.push(<Text key={keyp + i} value={text[i]} size={size} color={color} left={x} top={top} w={w} h={h} />)
    x += w
  }
  return out
}
const digitsW = (text: string, cell: number) => text.split('').reduce((s, ch) => s + (/[0-9]/.test(ch) ? cell : cell * 0.5), 0)
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** Break a line before it is typed, so a word never jumps to the next line halfway through. */
function wrap(text: string, n: number): string {
  const lines: string[] = []
  let cur = ''
  for (const w of text.split(' ')) {
    if (cur && cur.length + 1 + w.length > n) {
      lines.push(cur)
      cur = w
    } else cur = cur ? cur + ' ' + w : w
  }
  lines.push(cur)
  return lines.join('\n')
}

// ------------------------------------------------------------------------------------------------ the Stagemaster's bar
let trail = 1
let trailFrom = 1
let lastHp = 1
let hitAt = -9
let curAct = ''
let prevAct = ''
let actAt = -9
const actName = (a: string) => 'w-' + slug(a)
const BAR_TOP = 14
const PLATE_OVER = 12

function BossGauge() {
  const t = since('boss', hud.bossShown)
  const broke = since('broken', hud.broken)
  if (hud.structure > lastHp + 0.2) trail = trailFrom = hud.structure // a new show
  if (hud.structure < lastHp - 1e-4) {
    trailFrom = trail
    hitAt = T
  }
  lastHp = hud.structure
  const d = T - hitAt
  // the damage trail holds half a second after a blow, then runs down to the bar
  trail = Math.max(hud.structure, d < 0.5 ? trailFrom : trailFrom + (hud.structure - trailFrom) * easeOut((d - 0.5) / 0.35))
  if (hud.actLabel !== curAct) {
    prevAct = curAct
    curAct = hud.actLabel
    actAt = T
  }
  if (t < 0) return null
  const F = info('boss-frame')
  const P = info('boss-plate')
  const W = F.w || 1000
  const [gx, gy, gw, gh] = geo<Rect>('boss-frame', 'groove', [42, 14, 916, 16])
  const FY = P.h - PLATE_OVER
  const row = FY + F.h + 6
  // entrance: the frame drops in, the plate pops, the health sweeps up to full, then the posture row fades in
  const drop = -140 * (1 - easeOut(t / 0.4))
  const sweep = easeOut((t - 0.35) / 0.7)
  const hp = Math.min(hud.structure, sweep)
  const tr = t < 1.05 ? hp : trail
  const dx = shake(d, 2, 0.09)
  // posture grows from the middle out; amber, bulb-bright near full, coral while broken
  const pf = info('posture-frame')
  const [ix, iy, iw, ih] = geo<Rect>('posture-frame', 'inner', [4, 3, pf.w - 8, pf.h - 6])
  const hot = hud.posture > 0.75 && !hud.broken
  const half = (iw / 2) * clamp01(hud.posture)
  const label = hud.broken ? 'w-broken' : 'w-stagger'
  const L = info(label)
  const groupW = L.w + 10 + pf.w
  const lx = (W - groupW) / 2
  const fx = lx + L.w + 10
  const fy = (30 - pf.h) / 2
  const actK = easeOut((T - actAt) / 0.25)
  const time = clock(hud.time)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: BAR_TOP + drop, left: 0 }, width: '100%', height: row + 30, flexDirection: 'row', justifyContent: 'center' }}>
      <UiEntity uiTransform={{ width: W, height: row + 30, position: { left: dx } }}>
        <Pic name="boss-frame" top={FY} />
        {tr > hp + 0.001 && (
          <UiEntity uiTransform={{ positionType: 'absolute', position: { left: gx + gw * hp, top: FY + gy }, width: gw * (tr - hp), height: gh }} uiBackground={pic('boss-trail')} />
        )}
        {hp > 0.001 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: gx, top: FY + gy }, width: gw * hp, height: gh }} uiBackground={pic('boss-fill')} />}
        {d < 0.06 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: gx, top: FY + gy }, width: gw * Math.max(hp, 0.02), height: 4 }} uiBackground={{ color: fade(PAPER, 0.9) }} />}
        {[0.4, 0.7].map((k) => ( // the acts split at 70% and 40% (duel.ts SPLITS)
          <PicAt key={'tick' + k} name="boss-tick" cx={gx + gw * k} cy={FY + gy + gh / 2} />
        ))}
        <PicAt name="boss-plate" cx={W / 2} cy={P.h / 2} scale={0.6 + 0.4 * backOut((t - 0.1) / 0.3)} opacity={clamp01((t - 0.1) / 0.1)} />
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: row }, width: W, height: 30, opacity: clamp01((t - 1.0) / 0.15) }}>
          <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 36, top: 0 }, width: 96, height: 30 }} uiBackground={nine('tab')}>
            {prevAct && actK < 1 && <Word name={actName(prevAct)} text={prevAct} cx={48} cy={15} maxW={84} maxH={24} size={20} color={PAPER} opacity={1 - actK} />}
            <Word name={actName(curAct)} text={curAct} cx={48} cy={15} maxW={84} maxH={24} size={20} color={PAPER} opacity={actK} />
          </UiEntity>
          <Word name={label} text={hud.broken ? 'BROKEN' : 'STAGGER'} cx={lx + L.w / 2} cy={15} maxW={140} maxH={24} size={16} color={hud.broken ? CORAL_LIGHT : PAPER} opacity={hud.broken ? 1 : 0.75} />
          <Pic name={hot ? 'posture-frame-gold' : 'posture-frame'} left={fx} top={fy} opacity={hot ? 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(T * 4 * Math.PI)) : 1} />
          {half > 0.5 && (
            <UiEntity uiTransform={{ positionType: 'absolute', position: { left: fx + ix + iw / 2 - half, top: fy + iy }, width: half * 2, height: ih }} uiBackground={pic(hud.broken ? 'posture-coral' : hot ? 'posture-bulb' : 'posture-amber')} />
          )}
          {broke >= 0 && broke < 0.08 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: fx, top: fy }, width: pf.w, height: pf.h }} uiBackground={{ color: fade(PAPER, 0.8) }} />}
          <UiEntity uiTransform={{ positionType: 'absolute', position: { left: W - 36 - 96, top: 0 }, width: 96, height: 30 }} uiBackground={nine('tab')}>
            {digits(time, 24, PAPER, 48 - digitsW(time, 15) / 2, 0, 30, 15, 'clk')}
          </UiEntity>
        </UiEntity>
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ bells and action bar
// the player's health bar shows hit points; the bells (the medal's pips) charge the finisher
let hpLast = -1
let hpMax = 0
let hpTrail = 1
let hpTrailFrom = 1
let hpHitAt = -9
let hpHealAt = -9
const BAR_BOTTOM = 16
const SLOT_GAP = 14

/** One octagon slot. `icon` is the full image name (the role decides it); `locked` covers a skill that opens
 * in a later act with velvet; `opened` is the seconds since it opened (a gold flourish). */
type SlotS = { icon: string; key: string; lit: boolean; dim: boolean; veil: number; sec: number; charge: number; ready: number; locked?: boolean; opened?: number; beat?: number }
function SlotView(p: { left: number; s: SlotS; keys: boolean; key?: string }) {
  const s = p.s
  const S = info('slot')
  const [wx, wy, ww, wh] = geo<Rect>('slot', 'well', [10, 10, 64, 64])
  const full = s.charge >= 1
  const frame = s.dim ? 'slot-dim' : s.lit || s.ready < 0.12 || full ? 'slot-gold' : 'slot'
  const ring = s.ready < 0.25 ? s.ready / 0.25 : -1
  const sweepI = Math.max(0, Math.min(23, Math.floor((1 - s.veil) * 24)))
  const sec = s.sec.toFixed(1)
  const R = info('ring-hard').w || 96
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: p.left, top: s.lit ? 2 : 0 }, width: S.w, height: S.h }}>
      {full && <PicAt name="ring-hard" cx={S.w / 2} cy={S.h / 2} scale={(S.w + 18 + 6 * Math.sin(T * 9)) / R} color={AMBER_LIGHT} opacity={0.7} />}
      <Pic name={frame} />
      {s.charge > 0.02 && (
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: wx + 3, top: wy + wh * (1 - clamp01(s.charge)) }, width: ww - 6, height: wh * clamp01(s.charge) }} uiBackground={{ color: fade(AMBER, 0.5) }}>
          <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: 0 }, width: '100%', height: 2 }} uiBackground={{ color: AMBER_LIGHT }} />
        </UiEntity>
      )}
      <PicAt name={s.icon} cx={S.w / 2} cy={S.h / 2} color={s.dim || s.locked ? DIM : undefined} />
      {!s.locked && s.veil > 0.001 && <Pic name={'sweep-' + String(sweepI).padStart(2, '0')} />}
      {!s.locked && s.sec > 0.05 && digits(sec, 24, PAPER, S.w / 2 - digitsW(sec, 14) / 2, S.h / 2 - 16, 32, 14, 'sec' + s.icon)}
      {s.locked && <Pic name="slot-locked" />}
      {ring >= 0 && <PicAt name="ring-hard" cx={S.w / 2} cy={S.h / 2} scale={(S.w + 24 * easeOut(ring)) / R} color={GOLD} opacity={1 - ring} />}
      {s.beat !== undefined && s.beat >= 0 && s.beat < 0.3 && (
        <PicAt name="ring-hard" cx={S.w / 2} cy={S.h / 2} scale={(S.w + 4 + 26 * easeOut(s.beat / 0.3)) / R} color={GOLD} opacity={1 - s.beat / 0.3} />
      )}
      {s.opened !== undefined && s.opened >= 0 && s.opened < 1.2 && (
        <PicAt name="ring-hard" cx={S.w / 2} cy={S.h / 2} scale={(S.w + 60 * easeOut(s.opened / 1.2)) / R} color={GOLD} opacity={1 - s.opened / 1.2} />
      )}
      {p.keys && <Pic name={s.key} left={(S.w - info(s.key).w) / 2} top={S.h - 10} />}
    </UiEntity>
  )
}

const TAPS = new Set(['light', 'note', 'arrow'])
const HOLDS = new Set(['heavy', 'plunge', 'chord', 'beam'])
const cd = (s: { left: number; of: number }) => (s.left > 0 ? s.left / Math.max(0.01, s.of) : 0)
/** The action bar's slots: tap, hold, E, F (dash), 1 (shared by the bar and the phone pad). */
function actionSlots(): SlotS[] {
  const opened1 = since('open1', !hud.skillOne.locked)
  return [
    // the Conductor's slot pulses on every beat of the music: a note cast then hits harder (a ring, not a frame swap:
    // a texture changed on the beat would blank for a frame each time)
    { icon: hud.tapIcon, key: 'key-lmb', lit: TAPS.has(hud.swing), dim: false, veil: 0, sec: 0, charge: 0, ready: 9, beat: hud.beat },
    { icon: hud.airborne && hud.role === 'warden' ? 'icon-plunge' : hud.holdIcon, key: 'key-hold-lmb', lit: HOLDS.has(hud.swing), dim: false, veil: 0, sec: 0, charge: hud.charge, ready: 9 },
    { icon: hud.skillE.icon, key: 'key-e', lit: hud.swing === 'guard' || hud.swing === 'cast', dim: false, veil: cd(hud.skillE), sec: hud.skillE.left, charge: 0, ready: 9, locked: hud.skillE.locked },
    { icon: 'icon-dash', key: 'key-f', lit: false, dim: hud.airDash, veil: hud.dashCd, sec: hud.dashLeft, charge: 0, ready: hud.dashCd > 0 ? 9 : hud.readyAt.dash },
    { icon: hud.skillOne.icon, key: 'key-1', lit: hud.swing === 'peal' || hud.swing === 'volley', dim: false, veil: cd(hud.skillOne), sec: hud.skillOne.left, charge: 0, ready: 9, locked: hud.skillOne.locked, opened: opened1 }
  ]
}
/** The finisher medal's state (shared by the bar and the phone pad). */
function medalState() {
  const refused = since('refused', hud.pealRefused)
  const opened2 = since('open2', !hud.skillTwo.locked)
  const full = hud.bells >= hud.maxBells
  const locked = hud.skillTwo.locked
  // the finisher has a cooldown of its own after it is used
  const cooling = !locked && hud.skillTwo.left > 0.05
  return { refused, opened2, locked, cooling, ready: full && !locked && !cooling, sec: hud.skillTwo.left.toFixed(1), pr: hud.readyAt.peal }
}
function BottomBar(p: { shown: boolean }) {
  const tb = since('bar', p.shown)
  const slots = actionSlots()
  const ms = medalState()
  // the health bar: a jade fill, coral and pulsing at 30% or less; a blow leaves a white trail that holds half a second
  // and runs down, a heal sweeps gold over the fill
  const k = clamp01(hud.health / Math.max(1, hud.maxHealth))
  if (hpLast < 0 || hud.maxHealth !== hpMax) {
    hpTrail = hpTrailFrom = k
    hpMax = hud.maxHealth
  } else if (k < hpLast - 1e-4) {
    hpTrailFrom = Math.max(hpTrail, hpLast)
    hpHitAt = T
  } else if (k > hpLast + 1e-4) hpHealAt = T
  hpLast = k
  const hd = T - hpHitAt
  hpTrail = Math.max(k, hd < 0.5 ? hpTrailFrom : hpTrailFrom + (k - hpTrailFrom) * easeOut((hd - 0.5) / 0.35))
  if (!p.shown) return null
  const enter = easeOut(tb / 0.3)
  const R = info('ring-hard').w || 96
  const HF = info('hp-frame')
  const HW = HF.w || 560
  const HH = HF.h || 40
  const [hx, hy, hw, hh] = geo<Rect>('hp-frame', 'groove', [33, 12, HW - 66, 16])
  const low = k <= 0.3
  const pulse = low ? 0.7 + 0.3 * Math.sin(T * Math.PI * 4) : 1
  // the camera does not shake, so the bar takes the blow
  const sh = 3 * hud.shake * Math.sin(T * 2 * Math.PI * 22) + shake(hd, 5, 0.25, 20)
  const ha = T - hpHealAt
  const RW = info('w-role-' + hud.role)
  const health = (
    <UiEntity uiTransform={{ width: HW, height: HH + 28, margin: { bottom: 8 }, position: { left: sh } }}>
      {has('w-role-' + hud.role) && <Pic name={'w-role-' + hud.role} left={hx} top={26 - (RW.h || 24)} scale={Math.min(1, 22 / Math.max(1, RW.h || 24))} />}
      <Text value={Math.ceil(hud.health) + ' / ' + hud.maxHealth} size={22} color={low ? CORAL_LIGHT : PAPER} left={HW - hx - 200} top={0} w={200} h={26} align="middle-right" />
      <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: 28 }, width: HW, height: HH }}>
        <Pic name="hp-frame" />
        {hpTrail > k + 0.001 && (
          <UiEntity uiTransform={{ positionType: 'absolute', position: { left: hx + hw * k, top: hy }, width: hw * (hpTrail - k), height: hh }} uiBackground={pic('boss-trail')} />
        )}
        {k > 0.001 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: hx, top: hy }, width: hw * k, height: hh, opacity: pulse }} uiBackground={pic(low ? 'boss-fill' : 'hp-fill')} />}
        {hd < 0.06 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: hx, top: hy }, width: hw * Math.max(k, 0.02), height: 4 }} uiBackground={{ color: fade(PAPER, 0.9) }} />}
        {ha < 0.45 && k > 0.001 && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: hx, top: hy }, width: hw * k, height: hh }} uiBackground={{ color: fade(GOLD, 0.55 * (1 - ha / 0.45)) }} />}
        {low && <PicAt name="ring-hard" cx={hx + hw * k} cy={hy + hh / 2} scale={(26 + 18 * ((T % 0.8) / 0.8)) / R} color={AMBER} opacity={0.7 * (1 - (T % 0.8) / 0.8)} />}
      </UiEntity>
    </UiEntity>
  )
  // the action bar: left click (tap, hold), E, F (dash), 1, and the finisher medal (2) on one brass rail
  const Rl = info('rail')
  const S = info('slot')
  const M = info('medal')
  const N = 5
  const rowW = N * S.w + M.w + N * SLOT_GAP
  const railW = rowW + 24
  const x0 = (railW - rowW) / 2
  const keys = !compact
  const pips = geo<number[][]>('medal', 'pips', [
    [30, 84],
    [48, 88],
    [66, 84]
  ])
  const mx = x0 + N * (S.w + SLOT_GAP) + shake(ms.refused, 4, 0.15, 24)
  const medalLocked = ms.locked
  const cooling2 = ms.cooling
  const ready2 = ms.ready
  const sec2 = ms.sec
  const pr = ms.pr
  const opened2 = ms.opened2
  const col = column()
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { bottom: BAR_BOTTOM - 30 * (1 - enter), left: col.left }, width: col.width, flexDirection: 'column', alignItems: 'center', opacity: clamp01(tb / 0.2) }}>
      {health}
      {hud.mobile !== true && (
      <UiEntity uiTransform={{ width: railW, height: S.h + 14 }}>
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: (S.h - Rl.h) / 2 }, width: railW, height: Rl.h }} uiBackground={pic('rail')} />
        {slots.map((s, i) => (
          <SlotView key={'slot' + i} left={x0 + i * (S.w + SLOT_GAP)} s={s} keys={keys} />
        ))}
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: mx, top: (S.h - M.h) / 2 }, width: M.w, height: M.h, opacity: hud.pealRefused ? 0.6 : 1 }}>
          {ready2 && [0, 1, 2].map((b) => <PicAt key={'burst' + b} name={'burst-' + b} cx={M.w / 2} cy={M.h / 2} opacity={b === Math.floor(T * 6) % 3 ? 1 : 0} />)}
          {ready2 && <PicAt name="ring-hard" cx={M.w / 2} cy={M.h / 2} scale={(M.w + 20 + 8 * Math.sin(T * 3 * Math.PI)) / R} color={GOLD} opacity={0.75} />}
          {ready2 && pr < 0.3 && <PicAt name="ring-hard" cx={M.w / 2} cy={M.h / 2} scale={(M.w + 40 * easeOut(pr / 0.3)) / R} color={PAPER} opacity={1 - pr / 0.3} />}
          <Pic name={ready2 ? 'medal-gold' : 'medal'} />
          <PicAt name={hud.skillTwo.icon} cx={M.w / 2} cy={M.h / 2} color={ready2 ? undefined : DIM} />
          {pips.map(([x, y], i) => (
            <PicAt key={'pip' + i} name={i < Math.floor(hud.bells + 0.001) ? 'pip-on' : 'pip-off'} cx={x} cy={y} />
          ))}
          {medalLocked && <Pic name="medal-locked" />}
          {cooling2 && digits(sec2, 24, PAPER, M.w / 2 - digitsW(sec2, 14) / 2, M.h / 2 - 16, 32, 14, 'sec-two')}
          {opened2 >= 0 && opened2 < 1.2 && <PicAt name="ring-hard" cx={M.w / 2} cy={M.h / 2} scale={(M.w + 70 * easeOut(opened2 / 1.2)) / R} color={GOLD} opacity={1 - opened2 / 1.2} />}
          {keys && <Pic name="key-2" left={(M.w - info('key-2').w) / 2} top={M.h - 10} />}
        </UiEntity>
      </UiEntity>
      )}
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ the phone pad
// The phone app shows at most five of its own buttons, puts 1 and 2 behind a "+", places them itself and shows no
// cooldowns, so on a phone the scene hides them and draws its own pad from the action bar's art: STRIKE under the
// resting right thumb, DASH (jade, like the jade marks on the boards), JUMP (amber, like the amber marks) and E on a
// ring round it, 1 and the finisher further out. The phone app tracks every finger on its own, so the joystick and a
// button work at once. STRIKE, DASH, E, 1 and 2 are UI pointer events read by the fight (player/pad.ts: unlike polled
// input, a short tap is never lost); JUMP holds the app's own jump action (uiInputBinding), which the avatar jumps from.
type PadKey = 'strike' | 'dash' | 'jump' | 'e' | 'one' | 'two'
/** each button's centre, from the bottom-right corner of the interactable area, and its width, in px on a 720 px tall
 *  canvas (padFrame scales them to other heights) */
const PAD: Record<PadKey, { x: number; y: number; size: number; action: InputAction }> = {
  strike: { x: -92, y: -90, size: 150, action: InputAction.IA_POINTER },
  dash: { x: -235, y: -65, size: 104, action: InputAction.IA_SECONDARY },
  jump: { x: -79, y: -234, size: 104, action: InputAction.IA_JUMP },
  e: { x: -195, y: -193, size: 104, action: InputAction.IA_PRIMARY },
  one: { x: -341, y: -181, size: 88, action: InputAction.IA_ACTION_3 },
  two: { x: -191, y: -336, size: 110, action: InputAction.IA_ACTION_4 }
}
const padShown = () => hud.mobile === true && hud.pad && !hud.results && !hud.gameOver && !hud.picker && !hud.leaveAsk
/** The pad's anchor (bottom-right of the interactable area, at least 12 px in), its scale (by the canvas height,
 *  720 = 1) and where the app's left column ends. The phone app lays the scene's UI root out inside the device's safe
 *  area (screenInsetArea), so every inset is measured from that area, not from the canvas corner. */
function padFrame(): { ax: number; ay: number; s: number; left: number } {
  const c = UiCanvasInformation.getOrNull(engine.RootEntity)
  const W = c?.width || 1600
  const H = c?.height || 720
  const sa = c?.screenInsetArea
  const ia = c?.interactableArea
  const rootW = W - (sa?.left ?? 0) - (sa?.right ?? 0)
  const rootH = H - (sa?.top ?? 0) - (sa?.bottom ?? 0)
  const right = Math.max(12, (ia?.right ?? 0) - (sa?.right ?? 0))
  const bottom = Math.max(12, (ia?.bottom ?? 0) - (sa?.bottom ?? 0))
  const left = Math.max(0, (ia?.left ?? 436) - (sa?.left ?? 0))
  return { ax: rootW - right, ay: rootH - bottom, s: Math.max(0.8, Math.min(1.3, H / 720)), left }
}
/** On a phone, the bottom-centred column (cue card, the Prompter's lines, skill banners, health) sits between the app's
 *  left column and the pad, so nothing runs under the pad's buttons. Undefined off a phone. */
function padColumn(): { left: number; width: number } | undefined {
  if (hud.mobile !== true) return undefined
  const { ax, s, left } = padFrame()
  const L = Math.max(0, left - 40)
  const R = ax + (PAD.one.x - PAD.one.size / 2) * s - 16
  return { left: L, width: Math.max(480, R - L) }
}
function column(): { left: number; width: number | '100%' } {
  return padColumn() ?? { left: 0, width: '100%' }
}
const padAt = (id: PadKey, f: { ax: number; ay: number; s: number }) => {
  const b = PAD[id]
  const D = b.size * f.s
  return { left: f.ax + b.x * f.s - D / 2, top: f.ay + b.y * f.s - D / 2, D }
}
/** a pad button's touch: JUMP holds the app's jump action; the others are pointer events the fight reads (pad.ts) */
function padTouch(id: PadKey) {
  if (id === 'jump') return { uiInputBinding: { actions: [PAD.jump.action] } }
  const a = id as PadAct
  return { onMouseDown: () => padPress(a, true), onMouseUp: () => padPress(a, false) }
}
const padHeld = (id: PadKey) => (id === 'jump' ? inputSystem.isPressed(PAD.jump.action) : pad.held.has(id as PadAct))
/** One octagon button of the pad: the bar's slot drawn at the button's size, plus a coloured rim and a word or key cap. */
function PadSlot(p: { id: PadKey; f: { ax: number; ay: number; s: number }; s: SlotS; rim?: Color4; word?: string; cap?: string; key?: string }) {
  const { left, top, D } = padAt(p.id, p.f)
  const sl = p.s
  const S = info('slot')
  const k = D / (S.w || 84)
  const t = Math.min(1.4, k)
  const down = padHeld(p.id)
  const [wx, wy, ww, wh] = geo<Rect>('slot', 'well', [10, 10, 64, 64])
  const R = info('ring-hard').w || 96
  const full = sl.charge >= 1
  const frame = sl.dim ? 'slot-dim' : sl.lit || down || sl.ready < 0.12 || full ? 'slot-gold' : 'slot'
  const ring = sl.ready < 0.25 ? sl.ready / 0.25 : -1
  const sweepI = Math.max(0, Math.min(23, Math.floor((1 - sl.veil) * 24)))
  const sec = sl.sec.toFixed(1)
  const cell = 14 * t
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left, top }, width: D, height: D }} {...padTouch(p.id)}>
      {p.rim && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 14) / (R * 0.68)} color={p.rim} opacity={sl.dim ? 0.35 : 1} />}
      {full && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 26 + 8 * Math.sin(T * 9)) / R} color={AMBER_LIGHT} opacity={0.75} />}
      <Pic name={frame} scale={k} />
      {sl.charge > 0.02 && (
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: (wx + 3) * k, top: (wy + wh * (1 - clamp01(sl.charge))) * k }, width: (ww - 6) * k, height: wh * clamp01(sl.charge) * k }} uiBackground={{ color: fade(AMBER, 0.5) }} />
      )}
      <PicAt name={sl.icon} cx={D / 2} cy={D / 2} scale={k} color={sl.dim || sl.locked ? DIM : undefined} />
      {!sl.locked && sl.veil > 0.001 && <Pic name={'sweep-' + String(sweepI).padStart(2, '0')} scale={k} />}
      {!sl.locked && sl.sec > 0.05 && digits(sec, Math.round(24 * t), PAPER, D / 2 - digitsW(sec, cell) / 2, D / 2 - 16 * t, 32 * t, cell, 'psec' + p.id)}
      {sl.locked && <Pic name="slot-locked" scale={k} />}
      {ring >= 0 && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 24 * easeOut(ring)) / R} color={GOLD} opacity={1 - ring} />}
      {sl.beat !== undefined && sl.beat >= 0 && sl.beat < 0.3 && (
        <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 4 + 26 * easeOut(sl.beat / 0.3)) / R} color={GOLD} opacity={1 - sl.beat / 0.3} />
      )}
      {sl.opened !== undefined && sl.opened >= 0 && sl.opened < 1.2 && (
        <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 60 * easeOut(sl.opened / 1.2)) / R} color={GOLD} opacity={1 - sl.opened / 1.2} />
      )}
      {down && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D - 10) / R} color={PAPER} opacity={0.55} />}
      {p.cap && <Pic name={p.cap} left={(D - info(p.cap).w) / 2} top={D - 14} />}
      {p.word && (
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: (D - 76) / 2, top: D - 16 }, width: 76, height: 26 }} uiBackground={nine('tab')}>
          <Text value={p.word} size={16} color={p.rim ?? PAPER} left={0} top={0} w={76} h={26} />
        </UiEntity>
      )}
    </UiEntity>
  )
}
/** The finisher on the pad: the bar's medal with its three bells, at the button's size. */
function PadMedal(p: { f: { ax: number; ay: number; s: number } }) {
  const { left, top, D } = padAt('two', p.f)
  const M = info('medal')
  const k = D / (M.w || 96)
  const t = Math.min(1.4, k)
  const ms = medalState()
  const R = info('ring-hard').w || 96
  const down = padHeld('two')
  const pips = geo<number[][]>('medal', 'pips', [
    [30, 84],
    [48, 88],
    [66, 84]
  ])
  const dx = shake(ms.refused, 5, 0.15, 24)
  const cell = 14 * t
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: left + dx, top }, width: D, height: D, opacity: hud.pealRefused ? 0.6 : 1 }} {...padTouch('two')}>
      {ms.ready && [0, 1, 2].map((i) => <PicAt key={'pburst' + i} name={'burst-' + i} cx={D / 2} cy={D / 2} scale={k} opacity={i === Math.floor(T * 6) % 3 ? 1 : 0} />)}
      {ms.ready && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 20 + 8 * Math.sin(T * 3 * Math.PI)) / R} color={GOLD} opacity={0.75} />}
      {ms.ready && ms.pr < 0.3 && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 40 * easeOut(ms.pr / 0.3)) / R} color={PAPER} opacity={1 - ms.pr / 0.3} />}
      <Pic name={ms.ready ? 'medal-gold' : 'medal'} scale={k} />
      <PicAt name={hud.skillTwo.icon} cx={D / 2} cy={D / 2} scale={k} color={ms.ready ? undefined : DIM} />
      {pips.map(([x, y], i) => (
        <PicAt key={'ppip' + i} name={i < Math.floor(hud.bells + 0.001) ? 'pip-on' : 'pip-off'} cx={x * k} cy={y * k} scale={t} />
      ))}
      {ms.locked && <Pic name="medal-locked" scale={k} />}
      {ms.cooling && digits(ms.sec, Math.round(24 * t), PAPER, D / 2 - digitsW(ms.sec, cell) / 2, D / 2 - 16 * t, 32 * t, cell, 'psec-two')}
      {ms.opened2 >= 0 && ms.opened2 < 1.2 && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D + 70 * easeOut(ms.opened2 / 1.2)) / R} color={GOLD} opacity={1 - ms.opened2 / 1.2} />}
      {down && <PicAt name="ring-hard" cx={D / 2} cy={D / 2} scale={(D - 10) / R} color={PAPER} opacity={0.55} />}
      <Pic name="key-2" left={(D - info('key-2').w) / 2} top={D - 14} />
    </UiEntity>
  )
}
/** During the prologue the pad is a single SKIP button, so the fight's buttons do not cover the shadow play (it is the
 *  pad's E, which skips the prologue). */
function PadSkip(p: { f: { ax: number; ay: number; s: number } }) {
  const W = 190 * p.f.s
  const H = 64 * p.f.s
  const down = pad.held.has('e')
  return (
    <UiEntity
      uiTransform={{ positionType: 'absolute', position: { left: p.f.ax - W, top: p.f.ay - H - 8 }, width: W, height: H }}
      uiBackground={nine('tab')}
      onMouseDown={() => padPress('e', true)}
      onMouseUp={() => padPress('e', false)}
    >
      <Text value="SKIP  ›" size={Math.round(30 * p.f.s)} color={down ? PAPER : GOLD} left={0} top={0} w={W} h={H} />
    </UiEntity>
  )
}
function Pad() {
  const on = padShown()
  const t = since('pad', on)
  if (!on) return null
  const f = padFrame()
  if (hud.phase === 'armed') return <PadSkip f={f} />
  const [tap, hold, e, dash, one] = actionSlots()
  // STRIKE: the tap icon, the hold icon while it is held, the plunge in the air (the Warden); its well fills as it winds
  const charging = hud.charge > 0.02
  const strike: SlotS = { ...tap, icon: hud.airborne && hud.role === 'warden' ? 'icon-plunge' : charging ? hud.holdIcon : hud.tapIcon, lit: tap.lit || hold.lit, charge: hud.charge }
  const jump: SlotS = { icon: 'icon-jump', key: '', lit: hud.airborne, dim: false, veil: 0, sec: 0, charge: 0, ready: 9 }
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: 0 }, width: '100%', height: '100%', opacity: clamp01(t / 0.25) }}>
      <PadSlot id="one" f={f} s={one} cap="key-1" />
      <PadMedal f={f} />
      <PadSlot id="e" f={f} s={e} cap="key-e" />
      <PadSlot id="jump" f={f} s={jump} rim={AMBER} word="JUMP" />
      <PadSlot id="dash" f={f} s={dash} rim={JADE_LIGHT} word="DASH" />
      <PadSlot id="strike" f={f} s={strike} />
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ the cue card
const CUE_CHARS = 56
const cue = { text: '', on: false, onAt: -9, offAt: -9, changeAt: -9 }
/** In the fight a cue is read once and then goes, rather than staying until the next one replaces it. Before the
 *  fight (walk to the stage, take the hammer, strike) it stays. */
const CUE_FIGHT_LIFE = 4 // seconds on screen
/** In the fight one text shows at a time, so nothing takes the eye off the fight. An act card, BREAK! or a FINISH IT /
 *  FINAL MINUTE banner holds the cue card and the skill banner back; a skill banner holds the cue card; the cue card
 *  and the skill banner hold the story's lines (they wait, story.ts); the controls strip only shows when nothing else
 *  does. The story's lines may sit with an act card (they belong to that moment, and the card makes room for them). */
const gate = { event: false, skill: false }
let cueSeen = 0
function gateText(): void {
  const fight = hud.phase === 'fight'
  const c = hud.skillCall
  if (c.n !== callN) {
    callN = c.n
    callAt = T
  }
  const bannerUp = !!hud.banner && T - (edges.get('banner:' + hud.banner.n)?.at ?? -99) <= 2.4
  gate.event = fight && ((hud.titleTime > 0 && !!hud.title) || bannerUp || hud.breakFlash > 0)
  gate.skill = fight && !gate.event && !!c.name && T - callAt <= 1.8
}
/** On a phone a cue written for keys says tap (the pad's buttons carry the same E, 1 and 2; DASH has no F). */
function touchText(s: string): string {
  if (hud.mobile !== true) return s
  return s
    .replace('Press E to skip the prologue', 'Tap SKIP to skip the prologue')
    .replace(/\bPress (E|1|2)\b/g, 'Tap $1')
    .replace(/\bpress (E|1|2)\b/g, 'tap $1')
    .replace(' (F)', '')
}
function updateCue(): void {
  const fight = hud.phase === 'fight'
  const stale = fight && cueSeen > CUE_FIGHT_LIFE
  // a phone has no room for a title card and the cue card at once, so the cue waits for the card to go (in the
  // fight, gateText does this on every screen)
  const titleUp = hud.mobile === true && hud.titleTime > 0 && !!hud.title
  const text = touchText(hud.prompt)
  if (text !== cue.text) cueSeen = 0 // a new cue gets its own seconds on screen
  const visible = !!hud.prompt && !stale && !hud.gameOver && hud.fakeOver === 0 && !hud.results && !titleUp && !gate.event && !gate.skill
  if (visible) {
    if (!cue.on) cue.onAt = cue.changeAt = T
    else if (text !== cue.text) cue.changeAt = T
    cue.text = text
    if (fight) cueSeen += DT
  } else if (cue.on) cue.offAt = T
  cue.on = visible
  // the story waits while the cue or a skill banner is up (in the fight)
  hud.storyHold = fight && (visible || gate.skill)
}
function cueSize(text: string): { w: number; h: number; body: string } {
  // on a phone the card stays left of the pad (the column), so its lines are shorter
  const col = padColumn()
  const body = wrap(text, col ? 44 : CUE_CHARS)
  const lines = body.split('\n')
  const longest = Math.max(...lines.map((l) => l.length))
  // the card fits the longest line and grows a line's height for every line after the first
  const w = col ? Math.max(360, Math.min(col.width, 84 + longest * 14)) : Math.max(360, Math.min(1000, 84 + longest * 15.5))
  return { w, h: 56 + (lines.length - 1) * 36, body }
}
// JUMP and DASH take the colours of their floor marks (amber, jade); red on the boards means GET OUT
const keyword = (s: string) => s.replace(/\bJUMP\b/g, '<color=#A86400>JUMP</color>').replace(/\bDASH\b/g, '<color=#2C786C>DASH</color>')

// which use of a skill the banner shows (hud.skillCall.n) and when it came
let callN = 0
let callAt = -99
/** The skill just used, in a banner over the cue card: its name, and what it does under it (1.8 s). */
function SkillCall(p: { bottom: number }) {
  const c = hud.skillCall
  const a = T - callAt
  if (!c.name || a > 1.8) return null
  // an act card, BREAK! or a banner holds it back (it is dropped, not delayed); its timing is in gateText
  if (gate.event) return null
  // on a phone it gives way to a title card (there is no room for both)
  if (hud.mobile === true && hud.titleTime > 0 && !!hud.title) return null
  const k = easeOut(a / 0.16)
  const op = Math.min(1, a / 0.1, (1.8 - a) / 0.3)
  const col = column()
  const w = Math.max(460, Math.min(typeof col.width === 'number' ? col.width : 900, 30 + c.text.length * 13))
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { bottom: p.bottom + 12 * (1 - k), left: col.left }, width: col.width, flexDirection: 'row', justifyContent: 'center', opacity: clamp01(op) }}>
      <UiEntity uiTransform={{ width: w, height: 92 }} uiBackground={nine('card')}>
        <Label value={c.name} font="serif" fontSrc={FONT_SRC || undefined} fontSize={36} color={VELVET_INK} textAlign="middle-center" textWrap="nowrap" uiTransform={{ positionType: 'absolute', position: { left: 0, top: 6 }, width: w, height: 44 }} />
        <Label value={c.text} font="serif" fontSrc={FONT_SRC || undefined} fontSize={22} color={INK} textAlign="middle-center" textWrap="nowrap" uiTransform={{ positionType: 'absolute', position: { left: 0, top: 48 }, width: w, height: 34 }} />
      </UiEntity>
    </UiEntity>
  )
}
function Prompt(p: { bottom: number }) {
  const out = !cue.on ? (T - cue.offAt) / 0.18 : 0
  if (!cue.text || out >= 1) return null
  // on a phone the programme covers the cue, and its own last line says the same thing
  if (hud.picker && !hud.intro && isCompact()) return null
  const k = cue.on ? easeOut((T - cue.onAt) / 0.22) : 1 - easeIn(out)
  const dy = cue.on ? -12 * (1 - k) : -6 * easeIn(out)
  const { w, h, body } = cueSize(cue.text)
  // the cue light blinks twice, burns for two seconds, then dims
  const a = T - cue.changeAt
  const lamp = a < 0.48 ? Math.floor(a / 0.12) % 2 === 0 : a < 2.0
  const col = column()
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { bottom: p.bottom + dy, left: col.left }, width: col.width, flexDirection: 'row', justifyContent: 'center', opacity: k }}>
      <UiEntity uiTransform={{ width: w, height: h }} uiBackground={nine('card')}>
        <PicAt name={lamp ? 'cue-on' : 'cue-off'} cx={32} cy={h / 2} />
        <Label
          value={keyword(body)}
          font="serif"
          fontSrc={FONT_SRC || undefined}
          fontSize={28}
          color={INK}
          textAlign="middle-left"
          textWrap="nowrap"
          uiTransform={{ positionType: 'absolute', position: { left: 60, top: 0 }, width: w - 84, height: h, opacity: clamp01(a / 0.15) }}
        />
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ spoken lines
// The Prompter speaks from the bottom (the prompt box is at the foot of the stage), the Stagemaster from the top
// (it hangs from the flies), so where a line appears already says who is speaking.
const LINE_CHARS = 44
const bands = {
  prompter: { on: false, at: -9, text: '' },
  stagemaster: { on: false, at: -9, text: '' }
}
function Band(p: { who: 'prompter' | 'stagemaster'; top?: number; bottom?: number }) {
  const b = bands[p.who]
  const visible = !!hud.line && hud.speaker === p.who && !hud.results && !hud.gameOver && !hud.storyHold
  if (visible !== b.on) {
    b.on = visible
    b.at = T
  }
  if (visible) b.text = wrap(hud.line, LINE_CHARS)
  const age = T - b.at
  if (!visible && (age > 0.25 || !b.text)) return null
  const k = visible ? easeOut(age / 0.2) : 1 - easeIn(age / 0.25)
  const typed = visible ? b.text.slice(0, Math.max(1, Math.floor(hud.lineAge * 48))) : b.text
  const stage = p.who === 'stagemaster'
  const lines = b.text.split('\n').length
  const col = stage ? { left: 0, width: '100%' as const } : column()
  const W = typeof col.width === 'number' ? Math.min(800, col.width) : 800
  const h = lines > 1 ? 112 : 74
  const plate = stage ? 'name-stagemaster' : 'name-prompter'
  const NP = info(plate)
  const pop = visible ? backOut((age - 0.06) / 0.2) : 1
  const pos = stage ? { top: (p.top ?? 0) - 10 * (1 - k) } : { bottom: (p.bottom ?? 0) - 10 * (1 - k), left: col.left }
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: pos, width: col.width, flexDirection: 'row', justifyContent: 'center', opacity: k }}>
      <UiEntity uiTransform={{ width: W, height: h }} uiBackground={nine(stage ? 'band-coral' : 'band-jade')}>
        <Label
          value={typed}
          font="serif"
          fontSrc={FONT_SRC || undefined}
          fontSize={28}
          color={stage ? PAPER_WARM : PAPER}
          textAlign="middle-left"
          textWrap="nowrap"
          uiTransform={{ positionType: 'absolute', position: { left: 40, top: 4 }, width: W - 68, height: h - 4, opacity: visible ? clamp01(hud.lineAge / 0.12) : 1 }}
        />
        <PicAt name={plate} cx={28 + NP.w / 2} cy={-2} scale={0.7 + 0.3 * pop} opacity={visible ? clamp01((age - 0.06) / 0.08) : 1} />
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ title card
function TitleCard(p: { top: number }) {
  if (hud.titleTime <= 0 || !hud.title) return null
  const t = hud.titleLen - hud.titleTime
  const left = hud.titleTime
  const F = info('title-frame')
  const W = F.w || 820
  const H = F.h || 260
  const g = (key: string, fb: Rect) => geo<Rect>('title-frame', key, fb)
  const [tx, ty, tw, th] = g('title', [90, 40, 640, 120])
  const [sx, sy, sw, sh] = g('sub', [120, 190, 580, 44])
  const [rx, ry, rw, rh] = g('rule', [230, 166, 360, 16])
  const bulbs = geo<number[][]>('title-frame', 'bulbs', [])
  const quiet = hud.title === 'THE END'
  // lowered on a batten: drops in with a small settle, the bulbs light one by one, then chase; taken up at the end
  const dy = -300 * (1 - backOut(t / 0.45)) - 300 * easeIn((0.35 - left) / 0.35)
  const op = Math.min(1, t / 0.15, left / 0.2)
  const step = Math.floor(t / 0.12)
  const grow = 0.92 + 0.08 * easeOut((t - 0.2) / 0.3)
  const subK = easeOut((t - 0.4) / 0.25)
  const tName = 'w-title-' + slug(hud.title)
  const sName = 'w-sub-' + slug(hud.subtitle)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: p.top }, width: '100%', flexDirection: 'row', justifyContent: 'center', opacity: clamp01(op) }}>
      <UiEntity uiTransform={{ width: W, height: H, position: { top: dy } }}>
        <Pic name="title-frame" />
        {bulbs.map(([x, y], i) => {
          const on = !quiet && t > 0.15 + i * 0.025 && (t < 0.65 || (i + step) % 3 === 0)
          return (
            <UiEntity key={'bulb' + i} uiTransform={{ positionType: 'absolute', position: { left: 0, top: 0 }, width: '100%', height: '100%' }}>
              <PicAt name="bulb-off" cx={x} cy={y} />
              <PicAt name="bulb-on" cx={x} cy={y} opacity={on ? 1 : 0} />
            </UiEntity>
          )
        })}
        <Word name={tName} text={hud.title} cx={tx + tw / 2} cy={ty + th / 2} maxW={tw} maxH={th} size={80} color={GOLD} scale={grow} />
        <Pic name="title-rule" left={rx + (rw - info('title-rule').w) / 2} top={ry + (rh - info('title-rule').h) / 2} />
        {hud.subtitle && <Word name={sName} text={hud.subtitle.toUpperCase()} cx={sx + sw / 2} cy={sy + sh / 2 + 8 * (1 - subK)} maxW={sw} maxH={sh} size={30} color={PAPER} opacity={subK} />}
      </UiEntity>
    </UiEntity>
  )
}

/** A word over the fight at its last moments (THE FINAL MINUTE, FINISH IT!), 2.4 s. */
function Banner() {
  const b = hud.banner
  const t = since('banner:' + (b?.n ?? 0), !!b)
  if (!b || t < 0 || t > 2.4) return null
  const exit = easeIn((t - 2.0) / 0.4)
  const R = info('ring-hard').w || 96
  const col = b.text.startsWith('FINISH') ? GOLD : CORAL_LIGHT
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: '24%' }, width: '100%', height: 180, flexDirection: 'row', justifyContent: 'center', opacity: 1 - exit }}>
      <UiEntity uiTransform={{ width: 900, height: 180, position: { top: -10 * exit } }}>
        {t < 0.5 && <PicAt name="ring-hard" cx={450} cy={90} scale={(240 + 300 * easeOut(t / 0.5)) / R} color={col} opacity={0.8 * (1 - t / 0.5)} />}
        <Text value={b.text} size={Math.round(76 * (1.3 - 0.3 * backOut(t / 0.25)))} color={col} left={0} top={0} w={900} h={180} />
      </UiEntity>
    </UiEntity>
  )
}
/** The controls, under the boss bar, early in the fight: what each key or button does, and what the floor marks mean. */
function ControlsStrip() {
  const on = hud.controls && hud.phase === 'fight' && hud.bossShown
  const t = since('controls', on)
  // it comes in after the ACT I card, and gives way while the Stagemaster speaks (its band sits where the strip is)
  const speaking = !!hud.line && !hud.storyHold
  // up to 20 s, and only while no other text is up (one text at a time)
  if (!on || t < 3.2 || speaking || cue.on || gate.event || gate.skill) return null
  const k = clamp01((t - 3.2) / 0.4) * (1 - clamp01((t - 20) / 1.5))
  if (k <= 0) return null
  const text = hud.mobile === true
    ? 'Tap STRIKE, hold it: HEAVY  ·  amber floor: <color=#FFAA39>JUMP</color>  ·  jade floor: <color=#A6DFC0>DASH</color>'
    : isCompact()
    ? 'Tap STRIKE  ·  hold HEAVY  ·  JUMP  ·  DASH  ·  skills on the right'
    : 'CLICK strike  ·  HOLD heavy  ·  SPACE jump  ·  F dash  ·  E skill  ·  read the floor: amber jump, jade dash, red get out'
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: 132 }, width: '100%', height: 40, flexDirection: 'row', justifyContent: 'center', opacity: k }}>
      <UiEntity uiTransform={{ width: isCompact() ? 760 : 1100, height: 40 }} uiBackground={nine('tab')}>
        <Text value={text} size={19} color={PAPER} left={0} top={0} w={isCompact() ? 760 : 1100} h={40} />
      </UiEntity>
    </UiEntity>
  )
}

function BreakFlash() {
  const t = since('break', hud.breakFlash > 0)
  if (t < 0 || t > 0.95) return null
  const exit = easeIn((t - 0.7) / 0.25)
  const R = info('ring-hard').w || 96
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: '34%' }, width: '100%', height: 160, flexDirection: 'row', justifyContent: 'center', opacity: 1 - exit }}>
      <UiEntity uiTransform={{ width: 600, height: 160, position: { top: -10 * exit } }}>
        {t < 0.4 && <PicAt name="ring-hard" cx={300} cy={80} scale={(200 + 160 * easeOut(t / 0.4)) / R} color={AMBER} opacity={0.8 * (1 - t / 0.4)} />}
        <Word name="w-break" text="BREAK!" cx={300} cy={80} maxW={600} maxH={160} size={64} color={AMBER} scale={1.5 - 0.5 * backOut(t / 0.2)} />
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ buttons (tickets)
// Buttons have no hover handlers: phones have no hover, so the brass breathing is what says a ticket can be pressed.
const pressedAt: Record<string, number> = {}
function Ticket(p: { id: string; word: 'encore' | 'close' | 'programme' | 'stay'; dim?: boolean; onPress?: () => void; margin?: number; key?: string }) {
  const down = T - (pressedAt[p.id] ?? -9) < 0.1
  const variant = p.dim ? '-dim' : down ? '-down' : ''
  const name = has('ticket-' + p.word + variant) ? 'ticket-' + p.word + variant : 'ticket-' + p.word
  const b = p.dim ? 1 : 0.9 + 0.1 * Math.sin(T * Math.PI) // the brass breathes: it can be pressed
  const s = info(name)
  return (
    <UiEntity
      uiTransform={{ width: s.w || 320, height: s.h || 76, margin: { top: p.margin ?? 0 }, position: { top: down ? 3 : 0 } }}
      uiBackground={pic(name, Color4.create(b, b, b, 1))}
      onMouseDown={
        p.dim
          ? undefined
          : () => {
              pressedAt[p.id] = T
              p.onPress?.()
            }
      }
    />
  )
}

// ------------------------------------------------------------------------------------------------ GAME OVER
const LETTERS = 'GAMEOVER'.split('')
const go0 = (L: string) => `go-${L.toLowerCase()}-0`
/** Letters tilt to the right on even places (G M O E) and to the left on odd ones (A E V R) as they fall. */
const letterName = (L: string, i: number, deg: number) => {
  const n = deg === 0 ? go0(L) : `go-${L.toLowerCase()}-${i % 2 === 0 ? 'p' : 'm'}${deg}`
  return has(n) ? n : go0(L)
}
type LetterAt = { name: string; dx: number; dy: number; op: number }
/** GAME OVER set from the baked letters: each canvas has room to rotate, so the word is set by the glyphs' own
 *  advance and box (geo.go), all standing on one baseline. */
function Letters(p: { top: `${number}%`; at: (i: number, L: string) => LetterAt }) {
  const g = (L: string) => geo<{ adv: number; box: Rect }>('go', L, { adv: info(go0(L)).w || 100, box: [0, 0, info(go0(L)).w || 100, info(go0(L)).h || 120] })
  const gapWord = 60
  const total = LETTERS.reduce((s, L) => s + g(L).adv, 0) + gapWord
  const base = Math.max(...LETTERS.map((L) => g(L).box[3])) + 20
  let pen = 0
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: p.top }, width: '100%', flexDirection: 'row', justifyContent: 'center' }}>
      <UiEntity uiTransform={{ width: total, height: base + 20 }}>
        {LETTERS.map((L, i) => {
          const it = p.at(i, L)
          const { adv, box } = g(L)
          const left = pen - box[0]
          const top = base - (box[1] + box[3])
          pen += adv + (i === 3 ? gapWord : 0)
          return <Pic key={'go' + i} name={it.name} left={left + it.dx} top={top + it.dy} opacity={it.op} />
        })}
      </UiEntity>
    </UiEntity>
  )
}
/** A velvet drop across the screen: eight pleated panels. down 0 = flown out, 1 = down; hem lifts the bottom (%). */
function Velvet(p: { down: number; hem?: number }) {
  const h = 100 - (p.hem ?? 0)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 0, top: `${(p.down - 1) * h}%` }, width: '100%', height: `${h}%`, flexDirection: 'row' }}>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <UiEntity key={'vel' + i} uiTransform={{ width: '12.5%', height: '100%' }} uiBackground={pic('velvet-panel')} />
      ))}
    </UiEntity>
  )
}
function Centered(p: { top: `${number}%`; children?: unknown; opacity?: number; dy?: number }) {
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { top: p.top }, width: '100%', flexDirection: 'column', alignItems: 'center', opacity: p.opacity ?? 1 }}>
      <UiEntity uiTransform={{ flexDirection: 'column', alignItems: 'center', position: { top: p.dy ?? 0 } }}>{p.children as never}</UiEntity>
    </UiEntity>
  )
}
const settle = (t: number, fall: number) => (t < fall ? easeIn(t / fall) : 1 - 0.012 * Math.sin(Math.PI * clamp01((t - fall) / 0.12)))

function OverReal() {
  const t = since('over', hud.gameOver)
  // Encore: the curtain goes up on the replay
  if (t < 0)
    return -t < 0.45 ? (
      <UiEntity uiTransform={bleed()}>
        <Velvet down={1 - easeIn(-t / 0.45)} />
      </UiEntity>
    ) : null
  const letter = (i: number, L: string): LetterAt => {
    const lt = t - 0.55 - i * 0.07
    return { name: go0(L), dx: 0, dy: -200 * (1 - backOut(lt / 0.35)), op: clamp01(lt / 0.08) }
  }
  const sub = easeOut((t - 1.3) / 0.25)
  const btn = easeOut((t - 1.6) / 0.2)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }}>
      <UiEntity uiTransform={bleed()}>
        <Velvet down={settle(t, 0.55)} />
      </UiEntity>
      <Letters top="30%" at={letter} />
      <Centered top="50%" opacity={sub}>
        <Label value={'The curtain falls on the ' + WHO[hud.role] + '.'} font="serif" fontSrc={FONT_SRC || undefined} fontSize={28} color={PAPER} uiTransform={{ width: 900, height: 44 }} />
      </Centered>
      <Centered top="57%" opacity={btn} dy={8 * (1 - btn)}>
        {/* Encore plays this act again; Programme goes back to choose the role and the performance again */}
        <UiEntity uiTransform={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ticket id="over" word="encore" onPress={() => hud.encore()} />
          <UiEntity uiTransform={{ width: 28, height: 10 }} />
          <Ticket id="over-programme" word="programme" onPress={() => hud.leave()} />
        </UiEntity>
        <Label value={compact ? 'Encore: this act again  ·  Programme: choose again' : 'Press E · this act again   ·   Programme · choose your role and performance again'} font="serif" fontSrc={FONT_SRC || undefined} fontSize={20} color={fade(PAPER, 0.8)} uiTransform={{ width: 900, height: 34, margin: { top: 8 } }} />
      </Centered>
    </UiEntity>
  )
}

/** the role's name in the GAME OVER lines */
const WHO: Record<string, string> = { warden: 'Warden', conductor: 'Conductor', spotlight: 'Follow-spot' }
const FAKE_LINE = '...but the Stagemaster refuses to end the show!'
function OverFake() {
  const tf = since('fake', hud.fakeOver > 0)
  if (tf < 0) return null
  // timeline matches fight/duel.ts: stage 1 at fakeOverT 0, the letters fall at 2.4 (stage 2), ACT III at about 3.5
  const f = hud.fakeOverT
  const falling = hud.fakeOver === 2
  const down = f > 2.6 ? 1 - easeIn((f - 2.6) / 0.6) : settle(f, 0.45)
  const hem = f > 1.3 && !falling ? 6 * backOut((f - 1.3) / 0.2) : falling ? 6 : 0
  const letter = (i: number, L: string): LetterAt => {
    if (falling) {
      const ft = Math.max(0, f - 2.4 - i * 0.06)
      return { name: letterName(L, i, [0, 15, 30, 45][Math.min(3, Math.floor(ft / 0.09))]), dx: 0, dy: 900 * ft * ft, op: 1 }
    }
    const lt = f - 0.45 - i * 0.05
    let dy = -200 * (1 - backOut(lt / 0.3))
    let dx = 0
    let name = go0(L)
    if (f > 1.4) {
      const a = f - 1.4
      dx = shake(a, 2, 0.3, 25) * (i % 2 ? -1 : 1)
      if (L === 'O') {
        dy += 18 * easeOut(a / 0.12)
        if (has('go-o-m10')) name = 'go-o-m10'
      }
    }
    return { name, dx, dy, op: clamp01(lt / 0.08) }
  }
  const sub = f < 1.3 ? easeOut((f - 0.9) / 0.2) : 1 - clamp01((f - 1.3) / 0.15)
  const coral = !falling && f > 1.45
  const typed = FAKE_LINE.slice(0, Math.max(1, Math.floor((f - 1.45) * 45)))
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }}>
      <UiEntity uiTransform={bleed()}>
        <Velvet down={down} hem={hem} />
      </UiEntity>
      <Letters top="30%" at={letter} />
      {sub > 0.01 && (
        <Centered top="50%" opacity={sub}>
          <Label value={'The curtain falls on the ' + WHO[hud.role] + '...'} font="serif" fontSrc={FONT_SRC || undefined} fontSize={28} color={PAPER} uiTransform={{ width: 900, height: 44 }} />
        </Centered>
      )}
      {coral && (
        <Centered top="49%" opacity={easeOut((f - 1.45) / 0.15)}>
          <UiEntity uiTransform={{ width: 860, height: 74 }} uiBackground={nine('band-coral')}>
            <Label value={typed} font="serif" fontSrc={FONT_SRC || undefined} fontSize={28} color={CORAL_LIGHT} textAlign="middle-left" textWrap="nowrap" uiTransform={{ positionType: 'absolute', position: { left: 40, top: 0 }, width: 800, height: 74 }} />
          </UiEntity>
        </Centered>
      )}
      {!falling && f > 1.0 && (
        <Centered top="58%" opacity={easeOut((f - 1.0) / 0.2)}>
          <Ticket id="fake" word="encore" dim={true} />
        </Centered>
      )}
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ tonight's programme
// Before the weapon is taken, a programme picks the role and the performance (roles.ts) and ends in its own RAISE THE
// CURTAIN ticket (E does the same), so the next step is always on screen. Clicks only (no hover handlers: see Ticket).
const ROLE_IDS = ['warden', 'conductor', 'spotlight']
const ROLE_TEXT: Record<string, string> = { warden: 'THE WARDEN', conductor: 'THE CONDUCTOR', spotlight: 'THE FOLLOW-SPOT' }
const TIER_IDS = ['matinee', 'premiere', 'closing']
const TIER_TEXT: Record<string, string> = { matinee: 'MATINEE', premiere: 'PREMIERE', closing: 'CLOSING NIGHT' }
/** A picture to click, or a plain labelled box while its picture is not drawn yet. */
function Choice(p: { name: string; text: string; left: number; top: number; w: number; h: number; on: boolean; press: () => void; key?: string }) {
  const art = has(p.name)
  return (
    <UiEntity
      uiTransform={{ positionType: 'absolute', position: { left: p.left, top: p.top - (p.on ? 4 : 0) }, width: p.w, height: p.h }}
      uiBackground={art ? pic(p.name) : { color: p.on ? fade(GOLD, 0.9) : fade(PAPER, 0.85) }}
      onMouseDown={p.press}
    >
      {!art && <Text value={p.text} size={20} color={INK} w={p.w} h={p.h} />}
    </UiEntity>
  )
}
/** The programme and tonight's best stand side by side once the prologue is over. The client's left column (minimap,
 *  place box, chat) is fixed in screen pixels, so on a smaller window it covers more of the 1920 x 1080 canvas; the
 *  SDK's interactable area says where it ends (about a quarter of the window). Big panels centre on the window less
 *  the client's thin button column, never start left of the interactable area, and shrink evenly when the window is
 *  too narrow for them. */
const PROG_W = 640
const BOARD_W = 520
const PANEL_GAP = 24
const PANEL_TOP = 150
let pickerH = 573
/** Where a row of panels `width` wide (virtual px) starts, and by how much it shrinks to fit (z <= 1). */
function safeRow(width: number): { left: number; z: number } {
  const c = UiCanvasInformation.getOrNull(engine.RootEntity)
  const W = c?.width || 1920
  const H = c?.height || 1080
  // canvas px per virtual px (the root grows on the looser axis). The phone app draws the UI at one canvas px per UI
  // px, as the compact layout assumes (it lays out on 720), so on a phone the row is fitted 1:1
  const s = isCompact() ? 1 : Math.min(W / 1920, H / 1080) || 1
  const Wv = W / s
  const a = c?.interactableArea
  const L = (a && a.left > 0 ? a.left : W * 0.25) / s + 16
  const R = Wv - (a?.right ?? 0) / s - 24
  const M = (Wv * 0.025 + Wv - (a?.right ?? 0) / s) / 2 // the window's middle, the client's button column taken off
  const z = Math.min(1, Math.max(0.5, (R - L) / width))
  const w = width * z
  // measured from the canvas's edge, placed in the root, which on a phone starts at the safe area
  return { left: Math.max(L, Math.min(M - w / 2, R - w)) - rootLeft() / s, z }
}
const panelRow = () => safeRow(PROG_W + PANEL_GAP + BOARD_W)
function Picker() {
  const t = since('picker', hud.picker && !hud.intro)
  if (t < 0 && -t > 0.3) return null
  const k = t >= 0 ? easeOut(t / 0.35) : 1 - easeIn(-t / 0.3)
  const row = panelRow()
  const z = row.z
  const W = PROG_W * z
  const RC = info('role-warden')
  const cs = 0.6 * z
  const cw = (RC.w || 280) * cs
  const ch = (RC.h || 380) * cs
  const TK = info('tier-matinee')
  const ts = 0.6 * z
  const tw = (TK.w || 300) * ts
  const th = (TK.h || 84) * ts
  const cardsTop = 106 * z
  const ticketsTop = cardsTop + ch + 42 * z
  const TC = info('ticket-curtain')
  const bs = 0.9 * z
  const bw = (TC.w || 470) * bs
  const bh = (TC.h || 76) * bs
  const btnTop = ticketsTop + th + 26 * z
  const H = btnTop + bh + 52 * z
  pickerH = H
  const cx0 = (W - (3 * cw + 2 * 16 * z)) / 2
  const tx0 = (W - (3 * tw + 2 * 12 * z)) / 2
  const down = T - (pressedAt.curtain ?? -9) < 0.1
  const b = 0.88 + 0.12 * Math.sin(T * Math.PI * 1.5) // the brass breathes: this is the next step
  const KE = info('key-e')
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: row.left, top: PANEL_TOP + 24 * (1 - k) }, width: W, height: H, opacity: k }} uiBackground={nine('tab')}>
      <Word name="w-tonights-programme" text="TONIGHT'S PROGRAMME" cx={W / 2} cy={44 * z} maxW={W - 60 * z} maxH={60 * z} size={36 * z} color={GOLD} />
      <Word name="w-choose-role" text="CHOOSE YOUR ROLE" cx={W / 2} cy={cardsTop - 16 * z} maxW={W - 80 * z} maxH={26 * z} size={20 * z} color={PAPER} />
      {ROLE_IDS.map((id, i) => (
        <Choice key={'role' + id} name={'role-' + id + (hud.role === id ? '-on' : '')} text={ROLE_TEXT[id]} left={cx0 + i * (cw + 16 * z)} top={cardsTop} w={cw} h={ch} on={hud.role === id} press={() => hud.pick('role', id)} />
      ))}
      <Word name="w-choose-performance" text="CHOOSE THE PERFORMANCE" cx={W / 2} cy={ticketsTop - 18 * z} maxW={W - 80 * z} maxH={26 * z} size={20 * z} color={PAPER} />
      {TIER_IDS.map((id, i) => (
        <Choice key={'tier' + id} name={'tier-' + id + (hud.tier === id ? '-on' : '')} text={TIER_TEXT[id]} left={tx0 + i * (tw + 12 * z)} top={ticketsTop} w={tw} h={th} on={hud.tier === id} press={() => hud.pick('tier', id)} />
      ))}
      <UiEntity
        uiTransform={{ positionType: 'absolute', position: { left: (W - bw) / 2, top: btnTop + (down ? 3 : 0) }, width: bw, height: bh }}
        uiBackground={has('ticket-curtain') ? pic(down && has('ticket-curtain-down') ? 'ticket-curtain-down' : 'ticket-curtain', Color4.create(b, b, b, 1)) : { color: fade(GOLD, 0.9) }}
        onMouseDown={() => {
          pressedAt.curtain = T
          hud.start()
        }}
      >
        {!has('ticket-curtain') && <Text value="RAISE THE CURTAIN" size={26 * z} color={INK} w={bw} h={bh} />}
      </UiEntity>
      {!compact && <Pic name="key-e" left={92 * z} top={H - 44 * z + (32 * z - (KE.h || 48) * 0.7 * z) / 2} scale={0.7 * z} />}
      <Text value={compact ? 'Tap to choose, then raise the curtain' : 'or press E  ·  Esc frees the cursor to click'} size={20 * z} color={fade(PAPER, 0.8)} left={compact ? 0 : (92 + (KE.w || 48) * 0.7 + 10) * z} top={H - 44 * z} w={compact ? W : 460 * z} h={32 * z} align={compact ? undefined : 'middle-left'} />
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ back to the programme
// A way back to the programme to choose again, from the fight or after a GAME OVER: a small card on the right of the
// fight HUD, below the client's top-right menu, and the GAME OVER card's PROGRAMME ticket. Both ask first. No hover
// handlers (see Ticket).
function LeaveButton() {
  const shown = hud.phase === 'fight' && !hud.gameOver && !hud.results && !hud.leaveAsk && hud.fakeOver === 0 && hud.bossShown
  const t = since('leave-btn', shown)
  if (t < 0 && -t > 0.2) return null
  const k = t >= 0 ? easeOut(t / 0.3) : 1 - -t / 0.2
  const W = 236
  const H = 62
  return (
    <UiEntity
      uiTransform={{ positionType: 'absolute', position: { right: 40 - 30 * (1 - k), top: 156 }, width: W, height: H, opacity: k }}
      uiBackground={nine('tab')}
      onMouseDown={() => hud.leave()}
    >
      <Label value="PROGRAMME" font="serif" fontSrc={FONT_SRC || undefined} fontSize={24} color={GOLD} textAlign="middle-center" uiTransform={{ positionType: 'absolute', position: { left: 0, top: 6 }, width: W, height: 28 }} />
      <Label value={compact ? 'tap to choose again' : 'Esc, then click: choose again'} font="serif" fontSrc={FONT_SRC || undefined} fontSize={15} color={fade(PAPER, 0.75)} textAlign="middle-center" uiTransform={{ positionType: 'absolute', position: { left: 0, top: 34 }, width: W, height: 22 }} />
    </UiEntity>
  )
}
function LeaveConfirm() {
  const t = since('leave-ask', hud.leaveAsk)
  if (t < 0 && -t > 0.2) return null
  const k = t >= 0 ? easeOut(t / 0.25) : 1 - -t / 0.2
  const W = 880
  const H = 300
  const lost = hud.gameOver ? 'The next show starts from Act I.' : "Tonight's show stops here; the next one starts from Act I."
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', width: '100%', height: '100%', justifyContent: 'center', alignItems: 'center' }}>
      <UiEntity uiTransform={{ ...bleed(), opacity: 0.5 * k }} uiBackground={{ color: Color4.create(0, 0, 0, 1) }} />
      <UiEntity uiTransform={{ width: W, height: H, opacity: k, position: { top: 14 * (1 - k) }, flexDirection: 'column', alignItems: 'center' }} uiBackground={nine('card')}>
        <Label value="Back to the programme?" font="serif" fontSrc={FONT_SRC || undefined} fontSize={36} color={INK} textAlign="middle-center" uiTransform={{ width: W - 60, height: 56, margin: { top: 30 } }} />
        <Label value={'Choose your role and the performance again. ' + lost} font="serif" fontSrc={FONT_SRC || undefined} fontSize={22} color={fade(INK, 0.85)} textAlign="middle-center" uiTransform={{ width: W - 80, height: 64 }} />
        <UiEntity uiTransform={{ flexDirection: 'row', alignItems: 'center', margin: { top: 22 } }}>
          <Ticket id="leave-yes" word="programme" onPress={() => hud.leaveYes()} />
          <UiEntity uiTransform={{ width: 28, height: 10 }} />
          <Ticket id="leave-no" word="stay" onPress={() => hud.leaveNo()} />
        </UiEntity>
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ crosshair
// There is no auto-aim: the player finds the angle. Four ticks round the middle of the screen (the camera's own centre, where aim() casts its ray); they close in and turn amber over a target in reach.
const TICKS: [number, number][] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0]
]
function Crosshair() {
  const c = hud.crosshair
  if (!c) return null
  const on = c === 2
  const g = on ? 7 : 12
  const col = on ? AMBER : PAPER
  const R = info('ring-hard').w || 96
  return (
    <UiEntity uiTransform={{ ...bleed(), justifyContent: 'center', alignItems: 'center' }}>
      <UiEntity uiTransform={{ width: 72, height: 72 }}>
        {on && <PicAt name="ring-hard" cx={36} cy={36} scale={44 / R} color={AMBER} opacity={0.8} />}
        {TICKS.map(([dx, dy], i) => {
          const w = dx ? 14 : 4
          const h = dx ? 4 : 14
          const cx = 36 + dx * (g + 7)
          const cy = 36 + dy * (g + 7)
          return (
            <UiEntity key={'tick' + i} uiTransform={{ positionType: 'absolute', position: { left: cx - w / 2 - 2, top: cy - h / 2 - 2 }, width: w + 4, height: h + 4 }} uiBackground={{ color: fade(INK, 0.75) }}>
              <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 2, top: 2 }, width: w, height: h }} uiBackground={{ color: col }} />
            </UiEntity>
          )
        })}
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ leaderboard
// Beside the programme, the board of the role and performance picked on it, for this platform (pick another to see
// another); the curtain-call card says where the run landed. The boards live on Decentraland's Multiplayer Server
// (server/leaderboard.ts).
const ROLE_NAME: Record<string, string> = { warden: 'The Warden', conductor: 'The Conductor', spotlight: 'The Follow-spot' }
const TIER_NAME: Record<string, string> = { matinee: 'Matinee', premiere: 'Premiere', closing: 'Closing Night' }
const fmtCs = (cs: number) => {
  const m = Math.floor(cs / 6000)
  const s = Math.floor((cs % 6000) / 100)
  const c = cs % 100
  return m + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0')
}
const BOARD_ROWS = 10
function BoardPanel() {
  const t = since('board-panel', hud.picker && !hud.intro)
  if (t < 0 && -t > 0.3) return null
  const k = t >= 0 ? easeOut((t - 0.08) / 0.35) : 1 - easeIn(-t / 0.3)
  const b = hud.board
  const [role, tier, platform] = b.key.split(':')
  const row = panelRow()
  const z = row.z
  const W = BOARD_W * z
  const H = pickerH
  const live = b.status === 'online'
  const rowsTop = 132 * z
  const rowH = Math.min(40 * z, (H - rowsTop - 44 * z) / BOARD_ROWS)
  return (
    <UiEntity uiTransform={{ positionType: 'absolute', position: { left: row.left + (PROG_W + PANEL_GAP) * z, top: PANEL_TOP + 24 * (1 - k) }, width: W, height: H, opacity: clamp01(k) }} uiBackground={nine('tab')}>
      {/* the title, the board's name and its status, each on a line of its own */}
      <Text value="TONIGHT'S BEST" size={28 * z} color={GOLD} left={0} top={20 * z} w={W} h={36 * z} />
      {/* computers and phones have boards of their own */}
      <Text value={(ROLE_NAME[role] ?? '') + '  ·  ' + (TIER_NAME[tier] ?? '') + '  ·  ' + (platform === 'phone' ? 'on phones' : 'on computers')} size={22 * z} color={PAPER} left={0} top={58 * z} w={W} h={30 * z} />
      <Text value={live ? (b.total ? b.total + (b.total === 1 ? ' player on this board' : ' players on this board') : 'leaderboard live') : 'the leaderboard is waking up...'} size={17 * z} color={fade(PAPER, 0.6)} left={0} top={88 * z} w={W} h={24 * z} />
      <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 36 * z, top: 120 * z }, width: W - 72 * z, height: 2 }} uiBackground={{ color: fade(GOLD, 0.5) }} />
      {b.rows.length === 0 && (
        <Text value={live ? 'No times yet: be the first on this board!' : 'Times will show here in a moment.'} size={20 * z} color={fade(PAPER, 0.75)} left={0} top={rowsTop + 120 * z} w={W} h={30 * z} />
      )}
      {b.rows.slice(0, BOARD_ROWS).map((r, i) => {
        const me = !!b.me && r.addr === b.me
        const c = me ? GOLD : i === 0 ? CORAL_LIGHT : PAPER
        const y = rowsTop + i * rowH
        return (
          <UiEntity key={'row' + i} uiTransform={{ positionType: 'absolute', position: { left: 0, top: y }, width: W, height: rowH }}>
            {me && <UiEntity uiTransform={{ positionType: 'absolute', position: { left: 20 * z, top: 2 * z }, width: W - 40 * z, height: rowH - 4 * z }} uiBackground={{ color: fade(GOLD, 0.14) }} />}
            <Text value={'#' + (i + 1)} size={20 * z} color={c} left={32 * z} top={0} w={50 * z} h={rowH} align="middle-left" />
            <Text value={r.name + (me ? ' (you)' : '')} size={20 * z} color={c} left={84 * z} top={0} w={220 * z} h={rowH} align="middle-left" />
            <Text value={fmtCs(r.cs)} size={20 * z} color={c} left={300 * z} top={0} w={110 * z} h={rowH} align="middle-right" />
            <Text value={r.hits + (r.hits === 1 ? ' hit' : ' hits')} size={16 * z} color={fade(c, 0.7)} left={414 * z} top={0} w={74 * z} h={rowH} align="middle-right" />
          </UiEntity>
        )
      })}
      <Text value="fastest show time  ·  one row per player" size={15 * z} color={fade(PAPER, 0.45)} left={0} top={H - 38 * z} w={W} h={22 * z} />
    </UiEntity>
  )
}
function boardLine(): string {
  const r = hud.boardResult
  if (!r) return ''
  if (r.state === 'pending') return 'Leaderboard: sending your time...'
  if (r.state === 'offline') return 'Not ranked: the leaderboard server did not answer'
  if (r.state === 'unranked') {
    if (r.why === 'late start') return 'Not ranked: the leaderboard server was still waking up when the show began'
    if (r.why === 'timing') return "Not ranked: the time did not match the server's clock"
    return 'Not ranked: the leaderboard server missed the start of this show'
  }
  if (!('place' in r)) return ''
  const name = r.key.endsWith(':phone') ? 'Phone leaderboard' : 'Leaderboard' // phones rank on boards of their own
  return r.place > 0 ? name + ': #' + r.place + ' of ' + r.total + '  ·  your best ' + fmtCs(r.best) : name + ': outside the top 50 this time'
}

// ------------------------------------------------------------------------------------------------ curtain-call programme
const ROWS: [string, string][] = [
  ['w-row-show-time', 'SHOW TIME'],
  ['w-row-hits-taken', 'HITS TAKEN'],
  ['w-row-parts-broken', 'PARTS BROKEN'],
  ['w-row-perfect-dodges', 'PERFECT DODGES'],
  ['w-row-best-tonight', 'BEST TONIGHT']
]
function Results() {
  const tr = since('results', !!hud.results)
  const r = hud.results
  if (!r || tr < 0) return null
  const CW = 600
  const CH = 470
  const rise = 80 * (1 - easeOut(tr / 0.45)) + (tr > 1.3 && tr < 1.52 ? 3 * Math.sin((Math.PI * (tr - 1.3)) / 0.22) : 0)
  const values = [
    (k: number) => clock(r.time * k),
    (k: number) => String(Math.round(r.hits * k)),
    (k: number) => String(Math.round(r.parts * k)),
    (k: number) => String(Math.round(r.perfects * k)),
    (k: number) => clock(r.best * k)
  ]
  const seal = 'seal-' + r.rank.toLowerCase()
  const st = (tr - 1.3) / 0.22
  const S = info(seal)
  const R = info('ring-hard').w || 96
  const RB = info('ribbon')
  const btn = easeOut((tr - 1.6) / 0.2)
  return (
    <UiEntity
      uiTransform={{
        positionType: 'absolute',
        width: '100%',
        height: '100%',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: compact ? 'center' : 'flex-end',
        padding: { right: compact ? 0 : '6%' }
      }}
    >
      <UiEntity uiTransform={{ width: CW, height: CH + 20 + 76, position: { top: rise + 40 }, opacity: clamp01(tr / 0.2), flexDirection: 'column', alignItems: 'center' }}>
        <UiEntity uiTransform={{ width: CW, height: CH }} uiBackground={nine('program')}>
          <Pic name="ribbon" left={(CW - (RB.w || 640)) / 2} top={-34 - 60 * (1 - backOut((tr - 0.25) / 0.3))} opacity={clamp01((tr - 0.25) / 0.1)} />
          {/* which role and which performance this was */}
          <Word name={'w-role-' + r.role} text={ROLE_TEXT[r.role] ?? ''} cx={CW / 2 - 110} cy={78} maxW={200} maxH={24} size={20} color={INK} />
          <Text value="·" size={24} color={fade(INK, 0.6)} left={CW / 2 - 10} top={64} w={20} h={28} />
          <Word name={'w-tier-' + r.tier} text={TIER_TEXT[r.tier] ?? ''} cx={CW / 2 + 110} cy={78} maxW={200} maxH={24} size={20} color={VELVET_INK} />
          {/* the player's own name on the bill */}
          <Text value={r.star ? 'Starring ' + r.star : 'The Stagemaster takes its final bow.'} size={22} color={fade(INK, 0.8)} left={0} top={94} w={CW} h={30} />
          <Pic name="program-rule" left={(CW - (info('program-rule').w || 360)) / 2} top={126} />
          {ROWS.map(([img, text], i) => {
            const at = tr - 0.5 - i * 0.14
            const k = easeOut(at / 0.25)
            const v = values[i](easeOut(at / 0.4))
            return (
              <UiEntity key={'row' + i} uiTransform={{ positionType: 'absolute', position: { left: 40 - 10 * (1 - k), top: 148 + i * 43 }, width: CW - 80, height: 44, opacity: clamp01(k) }}>
                {has(img) ? <Pic name={img} /> : <Text value={text} size={24} color={INK} w={380} h={44} align="middle-left" />}
                <Text value={v} size={28} color={VELVET_INK} left={CW - 80 - 160} w={160} h={44} align="middle-right" />
              </UiEntity>
            )
          })}
          {/* under the best time, right-aligned with it (on the row it would cover the dot leaders) */}
          {r.newBest && tr > 1.5 && <PicAt name="new-best" cx={CW - 40 - (info('new-best').w || 126) / 2} cy={148 + 5 * 43 + 10} scale={0.6 + 0.4 * backOut((tr - 1.5) / 0.2)} />}
          {/* what the next seal asks for, so there is a reason for another show */}
          {!!r.goal && tr > 1.6 && <Text value={'Next seal ' + r.goal} size={18} color={fade(VELVET_INK, 0.9)} left={40} top={CH - 98} w={CW - 80 - 150} h={30} align="middle-left" opacity={clamp01((tr - 1.6) / 0.3)} />}
          {!compact && <Pic name="key-e" left={40} top={CH - 52} />}
          <Text value={compact ? 'Tap Encore for the whole show again' : 'the whole show again'} size={20} color={fade(INK, 0.85)} left={compact ? 40 : 96} top={CH - 58} w={420} h={36} align="middle-left" />
          {tr > 1.3 && tr < 1.65 && <PicAt name="ring-hard" cx={CW - S.w / 2 + 40} cy={S.h / 2 - 50} scale={(S.w + 90 * easeOut((tr - 1.3) / 0.35)) / R} color={GOLD} opacity={1 - (tr - 1.3) / 0.35} />}
          {tr > 1.3 && <PicAt name={seal} cx={CW - S.w / 2 + 40} cy={S.h / 2 - 50} scale={1.5 - 0.5 * backOut(st)} opacity={clamp01((tr - 1.3) / 0.08)} />}
        </UiEntity>
        <UiEntity uiTransform={{ width: CW, height: 96, flexDirection: 'column', alignItems: 'center', opacity: btn, position: { top: 8 * (1 - btn) } }}>
          <Ticket id="results" word="encore" margin={20} onPress={() => hud.encore()} />
        </UiEntity>
        {/* where this run landed on its board */}
        {!!hud.boardResult && (
          <UiEntity uiTransform={{ width: CW + 120, height: 40, opacity: btn, margin: { top: 4 } }} uiBackground={nine('tab')}>
            <Text value={boardLine()} size={19} color={hud.boardResult.state === 'placed' ? GOLD : fade(PAPER, 0.85)} left={0} top={0} w={CW + 120} h={40} />
          </UiEntity>
        )}
      </UiEntity>
    </UiEntity>
  )
}

// ------------------------------------------------------------------------------------------------ washes
function Edges() {
  const hurt = hud.hurt > 0
  if (!hurt && !hud.slow) return null
  // a velvet-dark edge for a hit (never a saturated red full-screen flash), jade for slow motion
  const c = hurt ? fade(VELVET_DARK, 0.45 * Math.min(1, hud.hurt * 3)) : Color4.create(0.4, 0.95, 0.85, 0.3)
  return <UiEntity uiTransform={bleed()} uiBackground={{ textureMode: 'stretch', texture: { src: 'assets/ui/hud-vignette.png' }, color: c }} />
}

// ------------------------------------------------------------------------------------------------ the renderer
/** The compact (phone) layout: no key caps, tap wording, a 720 px tall layout. */
function isCompact(): boolean {
  // the platform decides once known (a 21:9 desktop is as wide as a phone); until then a 2:1 or wider canvas is compact
  if (hud.mobile !== undefined) return hud.mobile
  const c = UiCanvasInformation.getOrNull(engine.RootEntity)
  return !!c && c.width / Math.max(1, c.height) >= 2
}

let dlgBottom = 0
const NL = String.fromCharCode(10)
export function setupHud(): void {
  ReactEcsRenderer.setUiRenderer(
    () => {
      const now = Date.now() / 1000
      DT = lastT ? Math.min(0.1, now - lastT) : 0
      lastT = T = now
      compact = isCompact()
      gateText() // one text at a time in the fight
      updateCue()
      // the bar shows only in the fight: over the shadow play it would push the Prompter's lines up onto the paper stage
      const barShown = !(hud.phase === 'house' || hud.phase === 'armed' || hud.phase === 'call' || hud.gameOver || hud.results)
      // the cue sits over the health bar's label row; on a phone the bar is only the health bar (the pad has the rest)
      const cueBottom = barShown ? (hud.mobile === true ? 112 : 214) : 64
      const cueH = cue.on ? cueSize(cue.text).h + 14 : 0
      const target = cueBottom + cueH
      dlgBottom = dlgBottom ? dlgBottom + (target - dlgBottom) * Math.min(1, DT * 12) : target
      const stageTop = hud.bossShown ? BAR_TOP + info('boss-plate').h - PLATE_OVER + info('boss-frame').h + 6 + 30 + 16 : 48
      // the title card hangs a quarter of the way down, or under the Stagemaster's band while it speaks
      const sm = bands.stagemaster
      const bandH = sm.on || T - sm.at < 0.25 ? (sm.text.includes(NL) ? 112 : 74) : 0
      const titleTop = Math.max((compact ? 720 : 1080) * 0.24, bandH ? stageTop + bandH + 14 : 0)
      return (
        <UiEntity uiTransform={{ width: '100%', height: '100%', positionType: 'absolute' }}>
          {hud.impact > 0.02 && <UiEntity uiTransform={bleed()} uiBackground={{ color: fade(PAPER, 0.2 * hud.impact) }} />}
          <Edges />
          <Crosshair />
          <BossGauge />
          <BottomBar shown={barShown} />
          <TitleCard top={titleTop} />
          <BreakFlash />
          <Banner />
          <ControlsStrip />
          {/* the phone pad goes under the blackout and the velvet drops, like the action bar */}
          <Pad />
          {hud.blackout > 0.01 && <UiEntity uiTransform={bleed()} uiBackground={{ color: Color4.create(0, 0, 0, Math.min(1, hud.blackout)) }} />}
          <Prompt bottom={cueBottom} />
          {/* a phone's cue card is taller (shorter lines), so there the banner goes above it */}
          <SkillCall bottom={hud.mobile === true ? cueBottom + cueH + 4 : cueBottom + 86} />
          <Band who="stagemaster" top={stageTop} />
          <Band who="prompter" bottom={dlgBottom} />
          <OverFake />
          <OverReal />
          <Results />
          <LeaveButton />
          <LeaveConfirm />
          <Picker />
          <BoardPanel />
        </UiEntity>
      )
    },
    { virtualWidth: 1920, virtualHeight: 1080 }
  )
}
