// The leaderboard on Decentraland's Multiplayer Server. Runs only on the server (index.ts imports it inside
// isServer()); it defines no components of its own (shared/board.ts does).
//   - Eighteen boards, one per role, performance and platform (computers and phones rank separately), kept in scene
//     Storage ('board:<role>:<tier>' for computers, 'board:<role>:<tier>:phone' for phones; the best BOARD_KEEP runs,
//     one row per player, fastest first, fewer hits breaking a tie). Loaded once at start; nothing is written before the
//     load has succeeded, so a failed read can never overwrite a board with an empty one.
//   - Anti-cheat: a client never sends a score it made up alone. It says when the show started (the last bell) and the
//     show time at the final blow; the server times the same span on its own clock and takes the time only if the two
//     agree within SLACK seconds, and never under MIN_CS. A start heard late (the server was still waking up) is
//     acknowledged but not ranked.
//   - Writes only when a board changes (a new best), batched every FLUSH s, and a write that did not persist is retried.
//   - The eighteen boards' top rows and a heartbeat are synced to every client from fixed network ids.
import { engine, Entity } from '@dcl/sdk/ecs'
import { syncEntity } from '@dcl/sdk/network'
import { AUTH_SERVER_PEER_ID } from '@dcl/sdk/network/message-bus-sync'
import { Storage } from '@dcl/sdk/server'
import { Board, BOARD_KEEP, BOARD_KEYS, BOARD_ROLES, BOARD_SHOWN, BOARD_SYNC_ID, BOARD_TIERS, BoardBeat, BEAT_SYNC_ID, boardKey, room } from '../shared/board'

type Row = { name: string; addr: string; cs: number; hits: number; at: number }
type Run = { run: string; key: string; name: string; start: number; ok: boolean }
type Placed = { run: string; key: string; ok: boolean; place: number; total: number; best: number; why: string }

/** the shortest show time accepted, in centiseconds (30 s: well under the quickest possible run) */
const MIN_CS = 3000
/** seconds the client's show time may differ from the server's own clock (a message trip at each end) */
const SLACK = 3
// seconds between Storage flushes, between heartbeats, and between retries of a failed load
const FLUSH = 3
const BEAT = 2
const LOAD_RETRY = 10

const boards = new Map<string, Row[]>()
const entities = new Map<string, Entity>()
const runs = new Map<string, Run>()
/** the last answer to each finished run, sent again if the client asks again (its first copy may be lost) */
const answered = new Map<string, Placed>()
/** runs that ended while the boards were still loading; applied once they are in */
const waiting: { addr: string; run: Run; cs: number; hits: number }[] = []
const dirty = new Set<string>()
let loaded = false

const log = (...a: unknown[]) => console.log('[SERVER][board]', ...a)
const cleanName = (s: string) => (s || '').replace(/[^A-Za-z0-9 _.#-]/g, '').trim().slice(0, 18) || 'Guest'
const validRow = (r: unknown): r is Row => {
  const o = r as Row
  return !!o && typeof o.addr === 'string' && typeof o.name === 'string' && Number.isInteger(o.cs) && o.cs >= MIN_CS && Number.isInteger(o.hits) && o.hits >= 0
}
const order = (a: Row, b: Row) => a.cs - b.cs || a.hits - b.hits || a.at - b.at

function publish(key: string): void {
  const e = entities.get(key)
  const rows = boards.get(key) ?? []
  if (!e) return
  Board.createOrReplace(e, { key, rows: rows.slice(0, BOARD_SHOWN).map((r) => ({ name: r.name, addr: r.addr, cs: r.cs, hits: r.hits })), total: rows.length })
}

async function load(): Promise<void> {
  try {
    for (const key of BOARD_KEYS) {
      const v = await Storage.get<Row[]>('board:' + key)
      boards.set(key, Array.isArray(v) ? v.filter(validRow).sort(order).slice(0, BOARD_KEEP) : [])
    }
    loaded = true
    log('loaded', BOARD_KEYS.map((k) => k + '=' + (boards.get(k)?.length ?? 0)).join(' '))
    for (const key of BOARD_KEYS) publish(key)
    for (const w of waiting.splice(0)) finish(w.addr, w.run, w.cs, w.hits)
  } catch (e) {
    // a failed read throws (it is never reported as an empty board): keep everything in memory and try again
    log('load failed, retrying', String(e))
    let t = 0
    engine.addSystem(function retryLoad(dt: number) {
      if ((t += dt) < LOAD_RETRY) return
      engine.removeSystem(retryLoad)
      void load()
    })
  }
}

/** A run that passed the checks goes on its board: the player's row is kept only if it is a new best. */
function finish(addr: string, r: Run, cs: number, hits: number): void {
  const rows = boards.get(r.key) ?? []
  const mine = rows.findIndex((x) => x.addr === addr)
  const row: Row = { name: r.name, addr, cs, hits, at: Date.now() }
  let changed = false
  if (mine < 0) {
    rows.push(row)
    changed = true
  } else if (order(row, rows[mine]) < 0) {
    rows[mine] = row
    changed = true
  } else if (rows[mine].name !== r.name) {
    rows[mine].name = r.name
    changed = true
  }
  rows.sort(order)
  if (rows.length > BOARD_KEEP) rows.length = BOARD_KEEP
  boards.set(r.key, rows)
  const at = rows.findIndex((x) => x.addr === addr)
  const p: Placed = { run: r.run, key: r.key, ok: true, place: at + 1, total: rows.length, best: at >= 0 ? rows[at].cs : cs, why: '' }
  remember(p)
  if (changed) {
    dirty.add(r.key)
    publish(r.key)
  }
  log('placed', r.key, addr.slice(0, 8), cs, 'place', p.place, 'of', p.total)
  void room.send('runPlaced', p, { to: [addr] })
}

/** Keeps the last answers (bounded: a client could send endless made-up run ids). */
function remember(p: Placed): void {
  answered.set(p.run, p)
  if (answered.size > 300) answered.delete(answered.keys().next().value as string)
}

function refuse(addr: string, run: string, key: string, why: string): void {
  const p: Placed = { run, key, ok: false, place: 0, total: boards.get(key)?.length ?? 0, best: 0, why }
  remember(p)
  log('not ranked', key, addr.slice(0, 8), why)
  void room.send('runPlaced', p, { to: [addr] })
}

export function initServer(): void {
  log('start')
  // the boards and the beat are the server's: no client may write them
  Board.validateBeforeChange((v) => v.senderAddress === AUTH_SERVER_PEER_ID)
  BoardBeat.validateBeforeChange((v) => v.senderAddress === AUTH_SERVER_PEER_ID)
  BOARD_KEYS.forEach((key, i) => {
    const e = engine.addEntity()
    Board.create(e, { key, rows: [], total: 0 })
    syncEntity(e, [Board.componentId], BOARD_SYNC_ID + i)
    entities.set(key, e)
  })
  const beat = engine.addEntity()
  BoardBeat.create(beat, { at: Date.now() }) // the first pulse at once: the first client need not wait a whole beat
  syncEntity(beat, [BoardBeat.componentId], BEAT_SYNC_ID)
  void load()

  room.onMessage('runStart', (data, ctx) => {
    try {
      if (!ctx) return
      const addr = ctx.from.toLowerCase()
      const known = runs.get(addr)
      if (known && known.run === data.run) return void room.send('runAck', { run: data.run, ok: known.ok }, { to: [addr] })
      if (!BOARD_ROLES.includes(data.role) || !BOARD_TIERS.includes(data.tier) || typeof data.run !== 'string' || data.run.length > 40) return
      const since = Number.isFinite(data.since) ? Math.max(0, data.since) : 99
      // heard more than SLACK s after the bell: the server cannot vouch for the start, so this run is not ranked
      const ok = since <= SLACK
      // the client's own platform picks its board (anything but 'phone' counts as a computer)
      const platform = data.platform === 'phone' ? 'phone' : 'pc'
      runs.set(addr, { run: data.run, key: boardKey(data.role, data.tier, platform), name: cleanName(data.name), start: Date.now() - since * 1000, ok })
      void room.send('runAck', { run: data.run, ok }, { to: [addr] })
    } catch (e) {
      log('runStart failed', String(e))
    }
  })

  room.onMessage('runEnd', (data, ctx) => {
    try {
      if (!ctx) return
      const addr = ctx.from.toLowerCase()
      const again = answered.get(data.run)
      if (again) return void room.send('runPlaced', again, { to: [addr] })
      const r = runs.get(addr)
      if (!r || r.run !== data.run) return refuse(addr, data.run, '', 'no start')
      runs.delete(addr)
      if (!r.ok) return refuse(addr, r.run, r.key, 'late start')
      const cs = data.cs
      const hits = data.hits
      if (!Number.isInteger(cs) || !Number.isInteger(hits) || hits < 0 || hits > 999) return refuse(addr, r.run, r.key, 'bad data')
      const elapsed = (Date.now() - r.start) / 1000
      if (cs < MIN_CS || Math.abs(cs / 100 - elapsed) > SLACK) return refuse(addr, r.run, r.key, 'timing')
      if (!loaded) {
        waiting.push({ addr, run: r, cs, hits })
        return
      }
      finish(addr, r, cs, hits)
    } catch (e) {
      log('runEnd failed', String(e))
    }
  })

  let beatT = 0
  let flushT = 0
  let flushing = false
  engine.addSystem((dt: number) => {
    try {
      if ((beatT += dt) >= BEAT) {
        beatT = 0
        BoardBeat.getMutable(beat).at = Date.now()
      }
      if ((flushT += dt) < FLUSH || flushing || !loaded || dirty.size === 0) return
      flushT = 0
      flushing = true
      const keys = [...dirty]
      dirty.clear()
      void (async () => {
        for (const key of keys) {
          const ok = await Storage.set('board:' + key, boards.get(key) ?? [])
          if (!ok) {
            dirty.add(key) // did not persist: try again on the next flush
            log('write failed, will retry', key)
          }
        }
        flushing = false
      })().catch((e) => {
        for (const key of keys) dirty.add(key)
        flushing = false
        log('flush failed', String(e))
      })
    } catch (e) {
      log('system failed', String(e))
    }
  })
}
