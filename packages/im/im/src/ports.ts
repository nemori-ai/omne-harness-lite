import type { AccountAccess, AccountFault, Exchange, ImProvider } from '@omne-harness/im-contract'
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
  inUse(tenant: string): Promise<StoreRead<readonly AccountInUse[]>>
}
export interface Providers {
  of(tenant: string, platform: string): ImProvider | undefined
  /** Whether the deployment itself brought it. Only then may what it hears count as the person's own act. */
  isOfDeployment(tenant: string, platform: string): boolean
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
