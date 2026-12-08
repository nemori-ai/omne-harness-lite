/** A level at or above this, as the root mean square of one frame of samples, is someone speaking. */
export const SPEAKING_LEVEL = 0.02
/** How long a side still counts as speaking after its last loud frame, so the word does not flicker between words. */
export const SPEAKING_HOLD_MS = 450
export const LEVEL_EVERY_MS = 150

export type Levels = Readonly<{ remote: number | null; local: number | null }>

/** The word for where the call stands while it is on: the other side's voice first, then the person's line. */
export type CallWord = '在说' | '在听' | '已静音' | '通话中'

/** When each side was last heard loud, and whether a meter reads it at all. */
export type Heard = Readonly<{ remote: number | null; local: number | null; metered: boolean }>

export const NOT_HEARD: Heard = { remote: null, local: null, metered: false }

export function hear(heard: Heard, levels: Levels, now: number): Heard {
  const loud = (level: number | null) => level !== null && level >= SPEAKING_LEVEL
  return {
    remote: loud(levels.remote) ? now : heard.remote,
    local: loud(levels.local) ? now : heard.local,
    metered: heard.metered || levels.remote !== null || levels.local !== null,
  }
}

/** The word: the agent speaking while its voice was heard within the hold; muted; listening; or, unmetered, on. */
export function callWord(heard: Heard, now: number, muted: boolean): CallWord {
  if (heard.remote !== null && now - heard.remote <= SPEAKING_HOLD_MS) return '在说'
  if (muted) return '已静音'
  return heard.metered ? '在听' : '通话中'
}

/** A level at or above this fills the mark; ordinary speech sits around a third of it. */
export const FULL_LEVEL = 0.25

/** How far the mark reaches for a level, 0 to 1; the square root keeps quiet speech visible. */
export function reach(level: number | null): number {
  if (level === null || !(level > 0)) return 0
  return Math.min(1, Math.sqrt(level / FULL_LEVEL))
}

/** Whose voice the mark follows under a word: the agent's while it speaks, the person's while it listens. */
export function shownLevel(word: CallWord, levels: Levels): number {
  if (word === '在说') return reach(levels.remote)
  return word === '在听' ? reach(levels.local) : 0
}

/** The root mean square of one frame of samples around zero. */
export function levelOf(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let at = 0; at < samples.length; at += 1) sum += (samples[at] ?? 0) ** 2
  return Math.sqrt(sum / samples.length)
}
