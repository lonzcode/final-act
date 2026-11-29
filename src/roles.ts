// The three roles (the Bell Warden up close, the Conductor and the Follow-spot at range) and the three performances,
// which are the difficulty levels. Every role has four skill keys: E, F (the shared dash), 1 and 2. E is there from
// the start, 1 opens with Act II and 2 (the finisher, three bells) with Act III, so each act teaches one new thing.
// All of it is in one file, so the rest of the game reads the pick from `cast` and never branches on names it does
// not own.

export type RoleId = 'warden' | 'conductor' | 'spotlight'
export type TierId = 'matinee' | 'premiere' | 'closing'
export type SkillId = 'guard' | 'toll' | 'lastbell' | 'fermata' | 'strings' | 'finale' | 'mark' | 'volley' | 'fullspot'

export type Role = {
  name: string
  /** what the Prompter and the Stagemaster call you, and your prop (story.ts fills them into the lines) */
  who: string
  prop: string
  /** body part models: assets/models/<kit>-<part>.glb (the Warden's are warden-*) */
  kit: string
  weapon: string
  health: number
  ranged: boolean
  /** the basic attack's tap and hold (strike names in fighter.ts) */
  tap: 'light' | 'note' | 'arrow'
  hold: 'heavy' | 'chord' | 'beam'
  icons: { tap: string; hold: string }
  e: SkillId
  one: SkillId
  two: SkillId
}

export const ROLES: Record<RoleId, Role> = {
  warden: {
    name: 'the Bell Warden',
    who: 'Warden',
    prop: 'hammer',
    kit: 'warden',
    weapon: 'watchsmith-maul',
    health: 120,
    ranged: false,
    tap: 'light',
    hold: 'heavy',
    icons: { tap: 'icon-strike', hold: 'icon-heavy' },
    e: 'guard',
    one: 'toll',
    two: 'lastbell'
  },
  conductor: {
    name: 'the Conductor',
    who: 'Conductor',
    prop: 'baton',
    kit: 'conductor',
    weapon: 'conductor-baton',
    health: 80,
    ranged: true,
    tap: 'note',
    hold: 'chord',
    icons: { tap: 'icon-note', hold: 'icon-chord' },
    e: 'fermata',
    one: 'strings',
    two: 'finale'
  },
  spotlight: {
    name: 'the Follow-spot',
    who: 'Follow-spot',
    prop: 'crossbow',
    kit: 'spot',
    weapon: 'spotlight-bow',
    health: 100,
    ranged: true,
    tap: 'arrow',
    hold: 'beam',
    icons: { tap: 'icon-arrow', hold: 'icon-beam' },
    e: 'mark',
    one: 'volley',
    two: 'fullspot'
  }
}

export type Skill = {
  name: string
  icon: string
  /** seconds; the finishers cost bells instead */
  cooldown: number
  bells?: number
  /** the cue card when it unlocks or is first offered */
  cue: string
}
export const SKILLS: Record<SkillId, Skill> = {
  guard: { name: 'Bell Guard', icon: 'icon-guard', cooldown: 6, cue: 'E: Bell Guard. Raise it as a blow lands to parry.' },
  toll: { name: 'Toll', icon: 'icon-toll', cooldown: 12, cue: 'New: 1 Toll. A ring that stuns and breaks puppets.' },
  lastbell: { name: 'The Last Bell', icon: 'icon-lastbell', cooldown: 20, bells: 3, cue: 'New: 2 The Last Bell. Three bells: its guard breaks.' },
  fermata: { name: 'Fermata', icon: 'icon-fermata', cooldown: 18, cue: 'E: Fermata. The whole stage slows down.' },
  strings: { name: 'Take the Strings', icon: 'icon-strings', cooldown: 16, cue: 'New: 1 Take the Strings. A puppet decoy fights for you.' },
  finale: { name: 'Grand Finale', icon: 'icon-finale', cooldown: 20, bells: 3, cue: 'New: 2 Grand Finale. Three bells: notes rain on it.' },
  mark: { name: 'Follow-spot', icon: 'icon-mark', cooldown: 12, cue: 'E: Follow-spot. The lit part takes 50% more.' },
  volley: { name: 'Flare Volley', icon: 'icon-volley', cooldown: 10, cue: 'New: 1 Flare Volley. Five arrows: shells burst, strings cut.' },
  fullspot: { name: 'Full Lights', icon: 'icon-fullspot', cooldown: 20, bells: 3, cue: 'New: 2 Full Lights. Three bells: blinded, it falls.' }
}

export type Tier = {
  name: string
  /** added to the role's health */
  health: number
  bossHp: number
  /** wind-ups, recoveries and walking slow down by this (1.25 = 25% more time to read a move) */
  windup: number
  gap: number
  /** understudies the Stagemaster lowers at once */
  puppets: number
  /** firework shells per barrage */
  shells: number
  /** acts (0, 1, 2) with the firework barrage */
  barrage: number[]
  /** closing night only: below 30% health in Act III the Stagemaster steals the show (faster, shorter gaps) */
  rage: boolean
  /** what each blow takes, times DAMAGE (duel.ts) */
  damage: number
  /** the chance, per act, that a move flows straight into the next one, its wind-up cut short */
  chain: number[]
  /** the chance that a swipe, stab or lunge holds its wind-up longer (a feint: timing it blind fails) */
  feint: number
  /** seconds the Stagemaster is stunned after charging into a letter (Act III) */
  stun: number
  /** the chance that an Act III charge turns and charges again (twice when it rages) */
  again: number
  /** how fast its guard gives way (posture gained per blow, times this), how long a break lasts (times the
   *  usual 3.6 s) and what a blow on the heart bell takes while it is broken (times HEART) */
  posture: number
  breakTime: number
  heart: number
  /** the player's margins: seconds untouchable after a hit, a dash's invulnerability, the perfect-dodge
   *  window and its slow motion, the dash's cooldown, the Bell Guard's parry window */
  grace: number
  iframes: number
  perfect: number
  slow: number
  dashCd: number
  parry: number
  /** its aim: how fast it turns on the player in a wind-up (times the usual), when a stab or a pounce stops
   *  following the player (share of the wind-up), and how far aimed blows lead a moving player (share of the time) */
  track: number
  lock: number
  lead: number
  /** the chance that a swipe sweeps back at once with the other claw */
  swipe2: number
  /** the pounce (a leap onto a player who keeps away): its weight times this (0: never), and whether its
   *  landing sends a shockwave ring out too */
  pounce: number
  pounceRing: boolean
  /** the chorus fighting on its own: a puppet attacks every `every` s (the most at once: `most`), with a
   *  wind-up of `windup` s; `hp` light blows break one */
  pup: { every: number; windup: number; most: number; hp: number }
}
export const TIERS: Record<TierId, Tier> = {
  // The matinee is meant to be easy to pass; the premiere and closing night are much steeper, with less time to react,
  // tighter dodge windows, closer tracking, more chains and feints, and puppets that attack on their own. A good player
  // should clear in about 1.5 min on the matinee, 2.5 on the premiere and 4 on closing night.
  matinee: {
    name: 'Matinee', health: 40, bossHp: 1.0, windup: 1.35, gap: 1.45, puppets: 2, shells: 0.6, barrage: [2], rage: false, damage: 0.7,
    chain: [0, 0, 0], feint: 0, stun: 4.6, again: 0,
    posture: 1, breakTime: 1, heart: 1,
    grace: 1.5, iframes: 0.32, perfect: 0.16, slow: 0.7, dashCd: 0.9, parry: 0.28,
    track: 1, lock: 0.4, lead: 0, swipe2: 0, pounce: 0, pounceRing: false,
    pup: { every: 5.5, windup: 0.85, most: 1, hp: 2 }
  },
  premiere: {
    name: 'Premiere', health: 0, bossHp: 2.0, windup: 0.85, gap: 0.85, puppets: 3, shells: 1.0, barrage: [1, 2], rage: false, damage: 1.1,
    chain: [0.15, 0.3, 0.45], feint: 0.15, stun: 2.6, again: 0.5,
    posture: 0.78, breakTime: 0.9, heart: 0.9,
    grace: 0.85, iframes: 0.26, perfect: 0.12, slow: 0.5, dashCd: 1.0, parry: 0.22,
    track: 1.45, lock: 0.6, lead: 0.5, swipe2: 0.4, pounce: 1, pounceRing: false,
    pup: { every: 3.4, windup: 0.62, most: 1, hp: 3 }
  },
  closing: {
    name: 'Closing Night', health: -20, bossHp: 2.6, windup: 0.65, gap: 0.55, puppets: 4, shells: 1.3, barrage: [0, 1, 2], rage: true, damage: 1.4,
    chain: [0.35, 0.55, 0.75], feint: 0.3, stun: 1.6, again: 1,
    posture: 0.62, breakTime: 0.78, heart: 0.8,
    grace: 0.55, iframes: 0.2, perfect: 0.09, slow: 0.35, dashCd: 1.15, parry: 0.17,
    track: 1.9, lock: 0.75, lead: 0.85, swipe2: 0.7, pounce: 1.6, pounceRing: true,
    pup: { every: 2.2, windup: 0.48, most: 2, hp: 3 }
  }
}

/** Tonight's pick. Chosen on the programme before the bell; the show reads it. */
export const cast = {
  role: 'warden' as RoleId,
  tier: 'premiere' as TierId
}
export const role = () => ROLES[cast.role]
export const tier = () => TIERS[cast.tier]
/** The player's hit points; a premiere blow takes 14-32 (duel.ts DAMAGE). */
export const maxHealth = () => Math.max(40, role().health + tier().health)
/** Which skill keys are open in this act: E always, 1 from Act II, 2 from Act III. */
export const unlocked = (slot: 'e' | 'one' | 'two', act: number) => slot === 'e' || (slot === 'one' ? act >= 1 : act >= 2)
