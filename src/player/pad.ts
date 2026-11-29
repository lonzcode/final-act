// The on-screen phone pad's presses (hud/Hud.tsx Pad), as events the fight reads once a frame.
// The mobile app polls each held input action once a frame, so a tap shorter than a frame (55 ms at 18 fps) never
// reaches the scene; a UI element's pointer events are queued instead, and every press arrives with its release (also
// when the finger slides off). So STRIKE, DASH, E, 1 and 2 are read from here; only JUMP holds the app's own jump action
// (uiInputBinding), because the avatar jumps from that.
export type PadAct = 'strike' | 'dash' | 'e' | 'one' | 'two'

export const pad = {
  /** pressed since the fight last read the pad */
  down: new Set<PadAct>(),
  /** let go since the fight last read the pad */
  up: new Set<PadAct>(),
  /** a finger is on it now */
  held: new Set<PadAct>()
}

/** A pad button went down (on) or up; a release only counts for a button that was held. */
export function padPress(a: PadAct, on: boolean): void {
  if (on) {
    pad.down.add(a)
    pad.held.add(a)
  } else if (pad.held.has(a)) {
    pad.up.add(a)
    pad.held.delete(a)
  }
}

/** Called once the fight has read this frame's presses; `all` also lets go of the held ones (the pad went away). */
export function padRead(all = false): void {
  pad.down.clear()
  pad.up.clear()
  if (all) pad.held.clear()
}
