// The leaderboard's shared parts: its components, sync ids and messages. There is one board per role, performance and
// platform (3 x 3 x 2). Decentraland's Multiplayer Server keeps the boards in its Storage (server/leaderboard.ts).
// Clients say what happened (a run started, a run ended with this show time); the server times every run itself and
// only takes a show time that matches its own clock.
// Imported statically from index.ts: components and messages must be defined before the engine seals.
import { engine, Schemas } from '@dcl/sdk/ecs'
import { registerMessages } from '@dcl/sdk/network'

export const BOARD_ROLES = ['warden', 'conductor', 'spotlight']
export const BOARD_TIERS = ['matinee', 'premiere', 'closing']
/** Phones and computers rank separately. A computer's board key is role:tier; a phone's adds ':phone'. The client says
 *  which platform it is on (the server has no way to tell, so a phone board is only as honest as its clients). */
export const BOARD_PLATFORMS = ['pc', 'phone']
export const boardKey = (role: string, tier: string, platform = 'pc') => role + ':' + tier + (platform === 'phone' ? ':phone' : '')
/** the computers' nine first, then the phones' nine (the order fixes each board's sync id) */
export const BOARD_KEYS = BOARD_PLATFORMS.flatMap((pl) => BOARD_ROLES.flatMap((r) => BOARD_TIERS.map((t) => boardKey(r, t, pl))))
/** rows a board sends to the clients (the server keeps BOARD_KEEP) */
export const BOARD_SHOWN = 10
export const BOARD_KEEP = 50
/** fixed network ids: the eighteen boards (BOARD_SYNC_ID + their index in BOARD_KEYS) and the server's heartbeat */
export const BOARD_SYNC_ID = 7100
export const BEAT_SYNC_ID = 7099

/** One board as the clients see it: its best runs, fastest first (cs = show time in centiseconds). */
export const Board = engine.defineComponent('finalact:Board', {
  key: Schemas.String,
  rows: Schemas.Array(Schemas.Map({ name: Schemas.String, addr: Schemas.String, cs: Schemas.Int, hits: Schemas.Int })),
  /** players on this board in all (up to BOARD_KEEP) */
  total: Schemas.Int
})
/** The server's pulse (Date.now() every couple of seconds): the clients can tell a live server from a stale snapshot. */
export const BoardBeat = engine.defineComponent('finalact:BoardBeat', { at: Schemas.Int64 })

export const room = registerMessages({
  /** client: a run began (the last bell rang). `since`: seconds since then, as the client resends until acknowledged */
  runStart: Schemas.Map({ run: Schemas.String, role: Schemas.String, tier: Schemas.String, name: Schemas.String, since: Schemas.Float, platform: Schemas.String }),
  /** client: the final blow landed after `cs` centiseconds of show, with `hits` taken */
  runEnd: Schemas.Map({ run: Schemas.String, cs: Schemas.Int, hits: Schemas.Int }),
  /** server: the run is timed (ok) or cannot be ranked (it was heard too late: the server was waking up) */
  runAck: Schemas.Map({ run: Schemas.String, ok: Schemas.Boolean }),
  /** server: where the run stands on its board (place 0: not in the kept rows), or why it was not ranked */
  runPlaced: Schemas.Map({ run: Schemas.String, key: Schemas.String, ok: Schemas.Boolean, place: Schemas.Int, total: Schemas.Int, best: Schemas.Int, why: Schemas.String })
})
