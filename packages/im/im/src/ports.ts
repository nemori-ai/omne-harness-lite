import type {
  AccountAccess,
  AccountFault,
  BriefShows,
  ImProvider,
  Look,
  NotBegun,
  PlainJson,
  Service,
  ServiceAnswer,
} from '@omne-harness/im-contract'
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
  unread(tenant: string, session: string, requests: readonly string[]): Promise<StoreRead<boolean>>
  named(tenant: string, request: string): string
  /** Opens it: somebody attends it, it asks before it speaks, and it reaches nothing but what is shown to it. The same request opens one. */
  open(
    tenant: string,
    input: Pick<Opened, 'request' | 'shows'> & Readonly<{ title: string }>,
  ): Promise<'open' | 'refused' | 'unknown'>
  /** Ends the round of a conversation that answers, where it waits for the person to let a draft go. `unread`: only a round that has not read these requests; null: whichever goes on. `settled`: none such goes on any more; `going`: one does, look again. */
  callsOff(
    tenant: string,
    input: Readonly<{ session: string; unread: readonly string[] | null }>,
  ): Promise<'settled' | 'going' | 'unknown'>
  /** The same for a conversation that makes something for a colleague: it may write where it works, and is not held to what is shown. `isApart`: in a copy of the workspace, of which nothing lands until `letsLand`. */
  opensJob(
    tenant: string,
    input: Readonly<{ request: string; shows: BriefShows; title: string; isApart: boolean }>,
  ): Promise<'open' | NotBegun | 'unknown'>
  letsLand(tenant: string, session: string): Promise<'let' | 'unknown'>
  rests(tenant: string, session: string): Promise<'going' | 'rests' | 'failed' | 'gone' | 'unknown'>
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
export interface Services {
  list(tenant: string): Promise<StoreRead<readonly Service[]>>
  /** Asks one action once, with exactly these arguments. What goes wrong is told by its kind alone: the words of a service may say more than was opened. */
  ask(
    tenant: string,
    look: Pick<Look, 'tool' | 'action' | 'seen'>,
    args: Readonly<Record<string, PlainJson>>,
  ): Promise<ServiceAnswer>
}
export interface Notices {
  tell(tenant: string, owed: Owed): Promise<'settled' | 'unknown'>
}
export interface Changes {
  changed(tenant: string): void
}
export type { AccountFault, NotBegun }
