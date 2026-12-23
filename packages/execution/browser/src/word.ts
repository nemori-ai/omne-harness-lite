/** What the agent of a tab is still to be told, under what name, and whether it stopped for what it was told. */
export type Word = Readonly<{ owed: string | null; interrupted: boolean }>

export const NOTHING_OWED: Word = Object.freeze({ owed: null, interrupted: false })

export const cutWord = (name: string): Word => ({ owed: name, interrupted: false })

export const heardWord = (word: Word, name: string, interrupted: boolean): Word =>
  word.owed === name ? { owed: null, interrupted } : word

/** The tab is the agent's again. One that may have stopped for the person is told: not known to have heard counts. */
export const backWord = (word: Word, name: string): Word =>
  word.interrupted || word.owed !== null ? cutWord(name) : NOTHING_OWED
