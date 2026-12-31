import type {
  Barred,
  Exchange,
  HistoryAnswer,
  NotClear,
  PeopleAnswer,
} from '@omne-harness/im-contract'

export type ImRefusal =
  /** No account is switched on; or two of one platform are, and neither is used. */
  | Readonly<{ kind: 'no-account' | 'accounts-collide' }>
  | Readonly<{ kind: 'no-such-exchange'; exchange: string }>
  /** Who has the exchange, or why it cannot be moved. */
  | Readonly<{ kind: 'barred'; why: Barred; exchange: Exchange }>
  | Readonly<{ kind: 'not-clear'; why: NotClear; exchange: Exchange }>
  | Readonly<{ kind: 'too-long'; max: number }>
  | Readonly<{ kind: 'starts-no-talks' }>
  | Readonly<{ kind: 'platform'; reason: string }>

export type ImOutcome<T> =
  | Readonly<{ kind: 'done'; value: T }>
  | Readonly<{ kind: 'refused'; reason: ImRefusal }>
  | Readonly<{ kind: 'unavailable' }>

/** What became of a message. `waiting`: the platform asked for time, and it goes when that is over. `unknown`: it was given, and nobody can tell yet; it is being looked for and is not sent again. */
export type SentTo = Readonly<{
  exchange: Exchange
  fate: 'sent' | 'waiting' | 'unknown' | 'unsure'
}>
export type ReadBack = Readonly<{
  exchange: Exchange
  history: HistoryAnswer
}>
export type Found = Extract<PeopleAnswer, { kind: 'read' }>

export const UNAVAILABLE = { kind: 'unavailable' } as const
export const done = <T>(value: T) => ({ kind: 'done', value }) as const
export const refused = (reason: ImRefusal) => ({ kind: 'refused', reason }) as const
