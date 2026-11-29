// What the HUD shows: the game writes it, the UI renderer (Hud.tsx) reads it every frame.
/** The curtain-call card's numbers. */
export type Results = { time: number; hits: number; parts: number; perfects: number; rank: string; best: number; newBest: boolean; role: string; tier: string
  /** the player's own name for the card's billing, and what the next rank asks for ('' at S) */
  star: string; goal: string; encores: number }
/** One of the role's skill keys on the action bar. */
export type SkillSlot = { icon: string; left: number; of: number; locked: boolean }

export const hud = {
  /** tonight's programme (role and performance) is open: it shows before the weapon is taken */
  picker: false,
  role: 'warden',
  tier: 'premiere',
  /** the role's attacks and skill keys for the action bar */
  tapIcon: 'icon-strike',
  holdIcon: 'icon-heavy',
  skillE: { icon: 'icon-guard', left: 0, of: 1, locked: false } as SkillSlot,
  skillOne: { icon: 'icon-toll', left: 0, of: 1, locked: true } as SkillSlot,
  skillTwo: { icon: 'icon-lastbell', left: 0, of: 1, locked: true } as SkillSlot,
  /** the Conductor's beat: 0 on the beat of the music, rising to 1 (-1 with no timed music) */
  beat: -1,
  /** seconds since a skill key unlocked (a flourish on the slot) */
  unlockAge: 9,
  pick: (_kind: 'role' | 'tier', _id: string) => {},
  /** the programme's RAISE THE CURTAIN ticket */
  start: () => {},
  /** back to the programme (from the fight HUD or the GAME OVER card): it asks first, and the duel holds still while it asks */
  leave: () => {},
  leaveYes: () => {},
  leaveNo: () => {},
  leaveAsk: false,
  /** the opening's prologue is playing (the programme waits for it) */
  intro: false,
  /** the leaderboard of the role, performance and platform picked, and where the last run landed on it */
  board: { key: '', rows: [] as { name: string; addr: string; cs: number; hits: number }[], total: 0, status: 'waking' as 'online' | 'waking', me: '' },
  boardResult: undefined as
    | { state: 'placed' | 'unranked'; key: string; ok: boolean; place: number; total: number; best: number; why: string }
    | { state: 'pending' | 'offline'; key: string }
    | undefined,
  /** the crosshair (the player aims; there is no auto-aim): 0 hidden, 1 aiming, 2 on a target */
  crosshair: 0 as 0 | 1 | 2,
  phase: 'house',
  health: 6,
  maxHealth: 6,
  bells: 0,
  maxBells: 3,
  pealRefused: false,
  bossShown: false,
  actLabel: 'ACT I',
  segments: 0,
  structure: 1,
  posture: 0,
  broken: false,
  breakFlash: 0,
  title: '',
  subtitle: '',
  titleTime: 0,
  /** how long the current title card shows in all (titleTime counts down from it) */
  titleLen: 0,
  prompt: '',
  promptAge: 0,
  /** the skill just used, named with what it does (a banner over the cue card); n counts the uses */
  skillCall: { name: '', text: '', n: 0 },
  controls: true,
  gameOver: false,
  /** 0 none, 1 the fake GAME OVER is up, 2 its letters are falling out of the screen */
  fakeOver: 0,
  fakeOverT: 0,
  results: undefined as Results | undefined,
  /** a word over the fight at its last moments (THE FINAL MINUTE, FINISH IT!); n tells one from the next */
  banner: undefined as { text: string; n: number } | undefined,
  /** true on a phone, once the platform is known (the layout trusts it over the aspect ratio: a 21:9 desktop is not a phone) */
  mobile: undefined as boolean | undefined,
  /** a cue or a skill banner is up in the fight: the story's next words wait (story.ts) */
  storyHold: false,
  /** the fighter is armed (the controller sets it): on a phone the scene's own pad is shown */
  pad: false,
  time: 0,
  slow: false,
  hurt: 0,
  shake: 0,
  /** 0..1, a heavy or critical blow: a white impact frame across the screen */
  impact: 0,
  /** the spoken line on screen (story.ts), who says it, how long it has shown and will show */
  line: '',
  speaker: 'prompter' as 'prompter' | 'stagemaster',
  lineAge: 0,
  lineLife: 0,
  /** 0..1, a theatre blackout over everything (the curtain-call scene change) */
  blackout: 0,
  /** the action bar: dash cooldown left (0..1), heavy charge (0..1), in the air, the strike being swung */
  dashCd: 0,
  dashLeft: 0,
  airDash: false,
  charge: 0,
  airborne: false,
  swing: '',
  /** seconds since each slot became ready (a short gold flash) */
  readyAt: { dash: 9, peal: 9 },
  encore: () => {}
}
