// The Stagemaster's moveset as data: every move is a wind-up the player can read, an active part that decides the
// hit, and a recovery the player can punish. Times are seconds at phase I speed. The stomp's ring, the toll and the
// two rushes cover the whole arena (their active parts run until they do).
export type MoveId = 'swipe' | 'stab' | 'lunge' | 'stomp' | 'summon' | 'spin' | 'bolt' | 'combo' | 'charge' | 'toll' | 'barrage' | 'pounce'

export type MoveSpec = {
  id: MoveId
  phases: number[] // 0, 1, 2
  near: number // chosen only when the player is between near and far metres away
  far: number
  windup: number
  active: number
  recovery: number
  cooldown: number
  weight: number
}

export const MOVES: MoveSpec[] = [
  { id: 'swipe', phases: [0, 1, 2], near: 0, far: 7.6, windup: 0.9, active: 0.24, recovery: 1.2, cooldown: 2.6, weight: 4 },
  { id: 'stab', phases: [0, 1, 2], near: 3, far: 9, windup: 1.0, active: 0.12, recovery: 1.8, cooldown: 3.0, weight: 4 },
  { id: 'lunge', phases: [0, 1, 2], near: 7.5, far: 40, windup: 0.85, active: 3.0, recovery: 1.6, cooldown: 5, weight: 3 },
  // a leap onto a player 8.5 m or more away (the ranged roles); active = its landing ring; weight times tier().pounce
  { id: 'pounce', phases: [0, 1, 2], near: 8.5, far: 40, windup: 1.0, active: 0.9, recovery: 1.4, cooldown: 7, weight: 6 },
  { id: 'stomp', phases: [0, 1, 2], near: 0, far: 40, windup: 1.15, active: 3.0, recovery: 1.2, cooldown: 14, weight: 2 },
  { id: 'summon', phases: [0, 1, 2], near: 0, far: 40, windup: 0.8, active: 0.2, recovery: 0.8, cooldown: 15, weight: 2 },
  // the clock hands sweep in Act III too (chained: jump the amber hand, then dash the jade one)
  { id: 'spin', phases: [1, 2], near: 0, far: 10.5, windup: 1.35, active: 2.2, recovery: 1.5, cooldown: 9, weight: 4 },
  { id: 'bolt', phases: [1], near: 5, far: 40, windup: 1.3, active: 0.3, recovery: 1.0, cooldown: 6.5, weight: 4 },
  { id: 'combo', phases: [2], near: 0, far: 7.6, windup: 0.75, active: 1.6, recovery: 2.0, cooldown: 5, weight: 3 },
  { id: 'charge', phases: [2], near: 6, far: 40, windup: 1.15, active: 3.6, recovery: 3.6, cooldown: 5, weight: 5 },
  { id: 'toll', phases: [2], near: 0, far: 40, windup: 1.5, active: 1.0, recovery: 1.0, cooldown: 12, weight: 2 },
  // the firework finale -- the drum fires shells over the stage; red circles mark where they land
  { id: 'barrage', phases: [0, 1, 2], near: 0, far: 40, windup: 1.25, active: 2.4, recovery: 1.5, cooldown: 13, weight: 3 }
]

/** Tempo per phase: wind-ups and recoveries shrink, walking quickens (a pinch phase is faster, not tougher). */
export const TEMPO = [1, 1.08, 1.2]
/** Seconds between moves per phase. */
export const GAP = [1.1, 0.9, 0.7]
/** The combo's later blows (seconds at phase I speed): second swipe wind-up, slam wind-up. */
export const COMBO = { second: 0.5, slam: 0.65 }
/** Ground speeds (m/s): walking, the lunge, the charge, a served bolt. */
export const SPEED = { walk: 1.9, lunge: 12, charge: 11, bolt: 7 }
