import type {
  AccountAccess,
  AccountFault,
  Exchange,
  Heard,
  ImProvider,
} from '@omne-harness/im-contract'
import type { Owed } from './records.ts'
import type { StoreRead } from './command.ts'

export interface Talks {
  /** Puts words into a session, which wakes it. The same request arrives once. `gone`: nothing reaches it any more. */
  say(
    tenant: string,
    input: Readonly<{
      session: string
      request: string
      text: string
      about: 'message' | 'notice'
    }>,
  ): Promise<'sent' | 'gone' | 'unknown'>
  /** Whether the session has words of these requests it had not read when it made the call it is in. */
  unread(tenant: string, session: string, requests: readonly string[]): Promise<StoreRead<boolean>>
  stands(tenant: string, session: string): Promise<StoreRead<'open' | 'archived' | 'none'>>
}

export type AccountInUse = Pick<AccountAccess, 'account' | 'options' | 'keys'> &
  Readonly<{ platform: string; person: string }>
export interface Accounts {
  /** Every account of a tenant that is held and switched on. */
  inUse(tenant: string): Promise<StoreRead<readonly AccountInUse[]>>
}
export interface Providers {
  of(tenant: string, platform: string): ImProvider | undefined
  /** Whether the deployment itself brought it. Only then may what it hears count as the person's own act. */
  isOfDeployment(tenant: string, platform: string): boolean
}
/** Somebody on a platform, as an account bound elsewhere is named: the platform with the workspace it is of. */
export type Somebody = Readonly<{ platform: string; account: string }>
/** What tells the person themselves from whoever else writes, and takes what only they can give. */
export interface Person {
  /** Read anew each time; what was bound a moment ago may be taken off by now. */
  isThem(tenant: string, who: Somebody): Promise<StoreRead<boolean>>
  /** What a whole private message is besides words: a code to bind an account with, or the answer to a card. */
  readsAs(
    tenant: string,
    account: string,
    heard: Heard,
  ): Promise<StoreRead<'binding' | 'card' | null>>
  /** Does it, and gives what to say back; `unavailable`: it has to come again. */
  takes(
    tenant: string,
    word: 'binding' | 'card',
    from: Readonly<{ account: string; who: Somebody; heard: Heard }>,
  ): Promise<StoreRead<string | null>>
}
/** What the person wrote down about who is answered in their name. */
export interface Briefs {
  covers(
    tenant: string,
    exchange: Pick<Exchange, 'account' | 'place' | 'with'>,
  ): Promise<StoreRead<boolean>>
}
export interface Notices {
  tell(tenant: string, owed: Owed): Promise<'settled' | 'unknown'>
}
/** Everybody who shows what is going on here is told that it may have changed. */
export interface Changes {
  changed(tenant: string): void
}
export type { AccountFault }
