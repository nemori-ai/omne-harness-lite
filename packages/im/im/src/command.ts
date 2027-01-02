import type { Brief, Exchange, ImRead, Job } from '@omne-harness/im-contract'
import type { AccountNote, Opened, Owed, Sending, Word } from './records.ts'
import type { ShownCard } from './shown-card.ts'

export type StoreRead<T> = ImRead<T>
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' | 'unknown' }>

/** What one decision writes. All of it stands or none; it stands only on the versions it was decided on. */
export type WriteCommand = Readonly<{
  /** With the version it was read at; zero: there was none. Written one higher. */
  exchange?: Exchange
  keys?: readonly string[]
  /** The exchange a key stands for as this was decided; null: none. */
  expects?: Readonly<{ key: string; exchange: string | null }>
  /** A message that was taken down before makes the whole command a repeat. */
  word?: Word
  rewords?: Word
  ours?: readonly Readonly<{ id: string; account: string; exchange: string; at: string }>[]
  /** Up to which word nothing is kept any more. */
  forgets?: Readonly<{ exchange: string; upTo: number }>
  sending?: Sending
  account?: Readonly<{ id: string; note: Partial<AccountNote> }>
  card?: ShownCard
  brief?: Brief
  unbriefs?: Pick<Brief, 'id' | 'version'>
  opened?: Opened
  job?: Job
  owes?: readonly Owed[]
  settled?: readonly string[]
  /** When the exchange is to be looked after again; null: not until something comes. */
  due?: string | null
}>
export type WriteResult = 'written' | 'stale' | 'repeated'
