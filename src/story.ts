// The show's spoken lines. Two voices: the Prompter, who whispers the play to the player from the prompter's box, and
// the Stagemaster, who wants tonight to end in GAME OVER (when the last curtain falls, every light in Lantern City goes
// out). Lines appear in the dialogue band (hud/Hud.tsx Dialogue), one after another, each held long enough to read.
// Every line is here, so the script can be edited in one place; {role}, {prop} and {who} are filled in from the role.
import { role } from './roles'
import { hud } from './hud/state'

export type Speaker = 'prompter' | 'stagemaster'
type Line = [Speaker, string]

export const LINES: Record<string, Line[]> = {
  prologue: [
    ['prompter', 'Every night, the Clockwork Theatre plays the same show.'],
    ['prompter', 'Tonight is the last. When its curtain falls, every light in Lantern City goes out.'],
    ['prompter', 'You are {role}. Take your {prop}, ring the last bell... and change the ending.']
  ],
  armed: [['prompter', 'The bell, {who}. Ring it, and the curtain rises.']],
  reveal: [
    ['stagemaster', 'And who let YOU onto MY stage?'],
    ['stagemaster', 'The ending is already written. Tonight every show ends the same way: GAME OVER.']
  ],
  act2: [
    ['stagemaster', 'Enough rehearsal. Turn the stage!'],
    ['prompter', 'Amber, you jump. Jade, you dash. Watch its hands.']
  ],
  fake: [
    ['stagemaster', 'There. GAME OVER. Can you hear the city going dark?'],
    ['prompter', 'Not while the bell still rings! Up, {who}. The show goes on.']
  ],
  act3: [['stagemaster', 'Then I will spell it out for you. O. V. E. R. GAME OVER!']],
  barrage: [['stagemaster', 'Every finale deserves fireworks!']],
  // the final minute (Act III under 30%) and the finishing blow (1 HP, its heart open)
  final: [['stagemaster', 'One minute to midnight. Let us give them a finale they will never forget!']],
  laststand: [
    ['stagemaster', 'No... not before the curtain...'],
    ['prompter', 'Now! Finish the show!']
  ],
  down: [['stagemaster', 'Curtain down! ...What? They want an ENCORE?']],
  finale: [
    ['stagemaster', 'My cue... my curtain... my... last... bow.'],
    ['prompter', 'And the lights of Lantern City stay on.']
  ],
  call: [['prompter', 'Bravo, {who}. Same time tomorrow night?']],
}

export class Story {
  private queue: { who: Speaker; text: string; wait: number }[] = []
  private told = new Set<string>()
  private clock = 0
  private current: { who: Speaker; text: string; left: number } | undefined

  /** A story beat: its lines, once per show, starting `delay` seconds after anything already queued has been said. */
  beat(id: string, delay = 0): void {
    const lines = LINES[id]
    if (!lines) return
    if (this.told.has(id)) return
    this.told.add(id)
    lines.forEach(([who, text], i) => this.queue.push({ who, text, wait: i === 0 ? delay : 0 }))
  }
  /** The player moved the show on (rang the bell mid-prologue): drop what is still queued, let the current line go
   *  within half a second. What was already told stays told. */
  hush(): void {
    this.queue = []
    if (this.current && this.current.left > 0.5) {
      this.current.left = 0.5
      hud.lineLife = hud.lineAge + 0.5
    }
  }
  /** A new show: everything can be said again. */
  reset(): void {
    this.told.clear()
    this.queue = []
    this.current = undefined
    hud.line = ''
  }
  update(dt: number): void {
    this.clock += dt
    // one text at a time in the fight: a line waits (its time stands still) while a cue or a skill banner is up (the
    // HUD sets storyHold)
    if (hud.storyHold) return
    if (this.current) {
      this.current.left -= dt
      hud.lineAge += dt
      if (this.current.left > 0) return
      this.current = undefined
      hud.line = ''
    }
    const next = this.queue[0]
    if (!next) return
    if (next.wait > 0) {
      next.wait -= dt
      return
    }
    this.queue.shift()
    // long enough to read: 1.4 s plus 55 ms a character
    this.current = { who: next.who, text: next.text, left: 1.4 + next.text.length * 0.055 }
    hud.line = next.text.replace('{role}', role().name).replace('{prop}', role().prop).replace(/\{who\}/g, role().who)
    hud.speaker = next.who
    hud.lineAge = 0
    hud.lineLife = this.current.left
  }
}
