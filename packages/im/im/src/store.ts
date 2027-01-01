import type { Brief, Exchange } from '@omne-harness/im-contract'
import type { StoreAnswer, StoreRead, WriteCommand, WriteResult } from './command.ts'
import type { AccountNote, Opened, Owed, Sending, Word } from './records.ts'
import type { ShownCard } from './shown-card.ts'

export type Heeded = Readonly<{
  isKnown: boolean
  exchange: Exchange | null
  quoted: string | null
}>
export type Owing = Readonly<{
  exchanges: readonly string[]
  sendings: readonly string[]
  notices: readonly Owed[]
  next: string | null
}>
/** `isUnsettled`: nobody knows yet whether our word to a group is there, nor which thread its answers hang on. */
export type GoingOn = Readonly<{
  exchange: Exchange
  sent: readonly string[]
  isUnsettled: boolean
}>

/** The last one of a page: two may have been touched at the same moment. */
export type PageMark = Pick<Exchange, 'lastAt' | 'id'>

export interface ImStore {
  heeds(
    tenant: string,
    asked: Readonly<{
      account: string
      id: string
      keys: readonly string[]
      quotes: string | null
    }>,
  ): Promise<StoreRead<Heeded>>
  exchange(tenant: string, id: string): Promise<StoreRead<Exchange | null>>
  byKey(tenant: string, key: string): Promise<StoreRead<Exchange | null>>
  /** The words of an exchange that are still kept, in their order. */
  words(tenant: string, exchange: string): Promise<StoreRead<readonly Word[]>>
  word(tenant: string, account: string, id: string): Promise<StoreRead<Word | null>>
  sending(tenant: string, id: string): Promise<StoreRead<Sending | null>>
  account(tenant: string, id: string): Promise<StoreRead<AccountNote>>
  answeredBy(tenant: string, session: string): Promise<StoreRead<readonly Exchange[]>>
  /** The sessions that have an exchange going on of this kind of home. */
  sessions(tenant: string, home: 'reply' | 'work'): Promise<StoreRead<readonly string[]>>
  /** What is not over on an account, or in one place of it, with what the assistant sent there of late. */
  goingOn(
    tenant: string,
    account: string,
    place: string | null,
  ): Promise<StoreRead<readonly GoingOn[]>>
  page(
    tenant: string,
    before: PageMark | null,
    limit: number,
  ): Promise<StoreRead<readonly Exchange[]>>
  cards(
    tenant: string,
    account: string,
    ofThese: readonly string[],
  ): Promise<StoreRead<readonly ShownCard[]>>
  card(
    tenant: string,
    account: string,
    by: Readonly<{ mark: string }> | Readonly<{ message: string }>,
  ): Promise<StoreRead<ShownCard | null>>
  brief(tenant: string, id: string): Promise<StoreRead<Brief | null>>
  briefs(tenant: string): Promise<StoreRead<readonly Brief[]>>
  /** Whether a session was opened to answer in the name of the person, however it ended. */
  opened(tenant: string, session: string): Promise<StoreRead<Opened | null>>
  /** Those of them that were not put away. */
  answering(tenant: string): Promise<StoreRead<readonly string[]>>
  /** What goes on and is answered in the name of the person. */
  answered(tenant: string): Promise<StoreRead<readonly Exchange[]>>
  owing(tenant: string, now: string): Promise<StoreRead<Owing>>
  write(tenant: string, command: WriteCommand): Promise<StoreAnswer<WriteResult>>
  /** Lets go of the ids of messages nobody can send again, and of what became of ours. */
  forgets(tenant: string, before: string): Promise<StoreAnswer<number>>
}
