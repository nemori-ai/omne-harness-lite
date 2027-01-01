import type { Heard, ImProvider, Press } from '@omne-harness/im-contract'
import type { StoreRead } from './command.ts'
import type { AccountInUse } from './ports.ts'

/** Somebody on a platform, as an account bound elsewhere is named: the platform with the workspace it is of. */
export type Somebody = Readonly<{ platform: string; account: string }>
export type OtherThanWords = 'binding' | 'card' | 'spilt'
/** What tells the person themselves from whoever else writes, and takes what only they can give. */
export interface Person {
  /** Read anew each time; what was bound a moment ago may be taken off by now. */
  isThem(tenant: string, who: Somebody): Promise<StoreRead<boolean>>
  /** What a message is besides words: a code to bind an account with, or the answer to a card, both in private alone; `spilt`: a code that others may have seen, and that is void by now. */
  readsAs(tenant: string, account: string, heard: Heard): Promise<StoreRead<OtherThanWords | null>>
  takes(
    tenant: string,
    word: OtherThanWords,
    from: Readonly<{ account: string; who: Somebody; heard: Heard }>,
  ): Promise<StoreRead<string | null>>
}
export type DeskOn = Readonly<{
  use: AccountInUse
  boundAs: string
  provider: ImProvider
  signal: AbortSignal
  says(person: string, text: string): void
}>
/** Where the person is reached while they are not at the application: what waits for them is shown there, and what they press counts. */
export interface PersonDesk extends Person {
  opens(tenant: string, on: DeskOn): () => Promise<void>
  asks(tenant: string, account: string): Promise<StoreRead<readonly string[]>>
  /** Rejects where it has to come again. */
  pressed(tenant: string, on: Pick<DeskOn, 'use'>, press: Press): Promise<void>
}
