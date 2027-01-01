import type { AccountAccess, AccountFault, ImProvider } from '@omne-harness/im-contract'
import type { Opened, Owed } from './records.ts'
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
  /** The conversation this request opens, whether it is there yet or not. */
  named(tenant: string, request: string): string
  /** Opens it: somebody attends it, it asks before it speaks, and it reaches nothing but what is shown to it. The same request opens one. */
  open(
    tenant: string,
    input: Pick<Opened, 'request' | 'title' | 'shows'>,
  ): Promise<'open' | 'refused' | 'unknown'>
  /** Ends the round of a conversation that answers, where it waits for the person to let a draft go. `unread`: only a round that has not read these requests; null: whichever goes on. `settled`: none such goes on any more; `going`: one does, look again. */
  callsOff(
    tenant: string,
    input: Readonly<{ session: string; unread: readonly string[] | null }>,
  ): Promise<'settled' | 'going' | 'unknown'>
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
export interface Notices {
  tell(tenant: string, owed: Owed): Promise<'settled' | 'unknown'>
}
/** Everybody who shows what is going on here is told that it may have changed. */
export interface Changes {
  changed(tenant: string): void
}
export type { AccountFault }
