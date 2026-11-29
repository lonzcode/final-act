// The client side of the leaderboard (the server side is server/leaderboard.ts). It tells the server when a run
// starts and how it ended, resending each message until the server answers (a message sent while the room is still
// connecting, or before the server has woken, is otherwise lost), and reads the synced boards and the server's
// heartbeat for the HUD.
import { engine } from '@dcl/sdk/ecs'
import { isStateSyncronized } from '@dcl/sdk/network'
import { Board, BoardBeat, boardKey, room } from '../shared/board'

export type Placement = { key: string; ok: boolean; place: number; total: number; best: number; why: string }
export type BoardRows = { rows: { name: string; addr: string; cs: number; hits: number }[]; total: number }
type Run = { id: string; key: string; role: string; tier: string; platform: string; name: string; at: number; wall: number; acked: boolean; ok: boolean; end?: { cs: number; hits: number; at: number }; sentAt: number }

/** seconds between resends of a message the server has not answered */
const RESEND = 2.5
/** give up on a message nobody answers after this long (the server is not coming) */
const GIVE_UP = 40
/** the server counts as alive if its heartbeat changed this recently (it beats every 2 s) */
const ALIVE = 7

export class Leaderboard {
  private run: Run | undefined
  /** where the last finished run landed; 'pending' while the server has not answered */
  result: (Placement & { state: 'placed' | 'unranked' }) | { state: 'pending' | 'offline'; key: string } | undefined
  private beatValue = -1
  private beatSeenAt = -99
  private clock = 0
  constructor() {
    room.onMessage('runAck', (data) => {
      const r = this.run
      if (!r || r.id !== data.run) return
      r.acked = true
      r.ok = data.ok
    })
    room.onMessage('runPlaced', (data) => {
      const r = this.run
      if (!r || r.id !== data.run) return
      this.run = undefined
      this.result = { key: data.key, ok: data.ok, place: data.place, total: data.total, best: data.best, why: data.why, state: data.ok ? 'placed' : 'unranked' }
    })
    engine.addSystem((dt) => this.tick(dt))
  }
  /** The server is up (its heartbeat is changing), still waking, or out of reach. */
  get status(): 'online' | 'waking' {
    return this.clock - this.beatSeenAt < ALIVE ? 'online' : 'waking'
  }
  /** One board's rows, as the server last synced them (undefined before anything has arrived). */
  rows(key: string): BoardRows | undefined {
    for (const [, b] of engine.getEntitiesWith(Board)) if (b.key === key) return { rows: b.rows.map((r) => ({ ...r })), total: b.total }
    return undefined
  }
  /** The last bell rang: a run starts, on the board of its platform ('pc' or 'phone'). */
  start(role: string, tier: string, name: string, platform: string): void {
    this.run = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), key: boardKey(role, tier, platform), role, tier, platform, name, at: this.clock, wall: Date.now(), acked: false, ok: false, sentAt: -99 }
    this.result = undefined
  }
  /** The final blow: the show time and the hits taken go to the server. The time is measured on the wall clock from
   * the start (the server checks it against its own; the game's clock can drift from it when frames are slow). */
  end(hits: number): void {
    const r = this.run
    if (!r) return
    r.end = { cs: Math.round((Date.now() - r.wall) / 10), hits, at: this.clock }
    r.sentAt = -99
    this.result = { state: 'pending', key: r.key }
  }
  /** The show stopped before its end (back to the programme, a new show): an unfinished run is dropped. */
  cancel(): void {
    if (this.run && !this.run.end) this.run = undefined
  }
  private tick(dt: number): void {
    this.clock += dt
    for (const [, b] of engine.getEntitiesWith(BoardBeat)) {
      if (b.at !== this.beatValue) {
        this.beatValue = b.at
        this.beatSeenAt = this.clock
      }
    }
    const r = this.run
    if (!r) return
    // nobody answered the end of the show: the leaderboard server is out of reach
    if (r.end && this.clock - r.end.at > GIVE_UP) {
      this.run = undefined
      this.result = { state: 'offline', key: r.key }
      return
    }
    if (!isStateSyncronized() || this.clock - r.sentAt < RESEND) return
    r.sentAt = this.clock
    if (!r.acked) {
      // the start is resent until heard (with its age: the server ranks it only if heard within a few seconds);
      // after GIVE_UP the show plays on quietly and the start is asked again at its end
      const age = (Date.now() - r.wall) / 1000
      if (!r.end && age > GIVE_UP) return
      void room.send('runStart', { run: r.id, role: r.role, tier: r.tier, name: r.name, since: age, platform: r.platform })
    } else if (r.end) void room.send('runEnd', { run: r.id, cs: r.end.cs, hits: r.end.hits })
  }
}
