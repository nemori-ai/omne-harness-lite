import type { Brief, DraftsOnly } from './brief.ts'
import type { Exchange, HomeKind } from './exchange.ts'
import type {
  AccountFault,
  AccountForm,
  HistoryAnswer,
  PeopleAnswer,
  PeopleFind,
} from './provider.ts'
import type { NotClear } from './sending.ts'
import type { Barred } from './step.ts'

export type ImRefusal =
  | Readonly<{ kind: 'no-account' | 'accounts-collide' }>
  | Readonly<{ kind: 'no-such-exchange'; exchange: string }>
  | Readonly<{ kind: 'no-such-target'; id: string }>
  | Readonly<{ kind: 'barred'; why: Barred; exchange: Exchange }>
  | Readonly<{ kind: 'not-clear'; why: NotClear; exchange: Exchange }>
  | Readonly<{ kind: 'too-long'; max: number }>
  | Readonly<{ kind: 'starts-no-talks' }>
  /** The conversation is the one that answers in the name of the person: it speaks nowhere else. */
  | Readonly<{ kind: 'answers-only' }>
  | Readonly<{ kind: 'answers-nobody' }>
  | Readonly<{ kind: 'drafts-only'; why: DraftsOnly }>
  | Readonly<{ kind: 'platform'; reason: string }>

export type ImOutcome<T> =
  | Readonly<{ kind: 'done'; value: T }>
  | Readonly<{ kind: 'refused'; reason: ImRefusal }>
  | Readonly<{ kind: 'unavailable' }>
export type ImRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

/** `waiting`: the platform asked for time, and it goes when that is over. `unknown`: it was given and is being looked for. Neither is sent again. */
export type SentTo = Readonly<{
  exchange: Exchange
  fate: 'sent' | 'waiting' | 'unknown' | 'unsure'
}>
export type ExchangePage = Readonly<{ exchanges: readonly Exchange[]; before: string | null }>
export type ReadBack = Readonly<{ exchange: Exchange; history: HistoryAnswer }>
export type Found = Extract<PeopleAnswer, { kind: 'read' }>

/** By id alone: the name a person reads is asked of the platform, so a card cannot name one and send to another. */
export type Target = Readonly<{ person: string }> | Readonly<{ group: string }>
export type Said = Readonly<{ id: string; session: string; text: string }>
export type Preview = Readonly<{
  account: string
  exchange: Exchange | null
  to: string
  outside: boolean
  /** What a colleague said there last; null where nothing was, or it cannot be read now. */
  answers: string | null
  text: string
}>

export type AccountStanding = Readonly<{
  state: 'linking' | 'linked' | 'away' | 'fault' | 'collides'
  faults: readonly AccountFault[]
  name: string | null
  since: string
  /** What an account of the person there is bound under. Null: nobody is taken for the person on it. */
  boundAs?: string | null
}>
export type AccountView = Readonly<{
  account: string
  platform: string
  standing: AccountStanding | null
}>
export type PlatformView = Readonly<{ platform: string; form: AccountForm }>

/** The register of talks on an IM, for whoever acts in it: the sessions of a tenant and the person. */
export interface ImExchanges {
  send(tenant: string, said: Said & Readonly<{ target: Target }>): Promise<ImOutcome<SentTo>>
  follow(tenant: string, said: Said & Readonly<{ exchange: string }>): Promise<ImOutcome<SentTo>>
  /** Says something in the one exchange this conversation answers. `isShown`: the person read it before it goes. */
  answer(tenant: string, said: Said & Readonly<{ isShown: boolean }>): Promise<ImOutcome<SentTo>>
  preview(
    tenant: string,
    said: Readonly<{ text: string }> &
      (
        | Readonly<{ target: Target }>
        | Readonly<{ exchange: string }>
        | Readonly<{ answers: string }>
      ),
  ): Promise<ImOutcome<Preview>>
  takeOver(tenant: string, id: string): Promise<ImOutcome<Exchange>>
  handBack(tenant: string, id: string): Promise<ImOutcome<Exchange>>
  finish(tenant: string, id: string, by: string): Promise<ImOutcome<Exchange>>
  read(
    tenant: string,
    id: string,
    page: Readonly<{ before: string | null; limit: number; by: string | null }>,
  ): Promise<ImOutcome<ReadBack>>
  people(tenant: string, find: PeopleFind, by: string | null): Promise<ImOutcome<Found>>
  mine(tenant: string, session: string): Promise<ImOutcome<readonly Exchange[]>>
  page(tenant: string, before: string | null, limit: number): Promise<ImOutcome<ExchangePage>>
  /** The sessions with something going on; nothing is read for a tenant without an account. */
  sessions(tenant: string, home: HomeKind): Promise<ImRead<readonly string[]>>
  /** The conversations that were opened to answer in the name of the person. */
  answering(tenant: string): Promise<ImRead<readonly string[]>>
  /** Those that may say nothing now the person did not read, and why. */
  draftsOnly(
    tenant: string,
  ): Promise<ImRead<readonly Readonly<{ session: string; why: DraftsOnly }>[]>>
}
export type BriefGiven = Pick<Brief, 'account' | 'whom' | 'name' | 'says' | 'shows'>
export interface ImBriefs {
  list(tenant: string): Promise<ImRead<readonly Brief[]>>
  /** `changed`: somebody wrote it since it was read at `version`. */
  put(
    tenant: string,
    given: BriefGiven & Readonly<{ version: number }>,
  ): Promise<
    Readonly<{ kind: 'put'; brief: Brief }> | Readonly<{ kind: 'changed' | 'unavailable' }>
  >
  /** From now on nobody is answered there; what goes on is stopped. */
  remove(
    tenant: string,
    id: string,
    version: number,
  ): Promise<Readonly<{ kind: 'removed' | 'changed' | 'unavailable' }>>
}
export interface ImAccounts {
  list(tenant: string): Promise<ImRead<readonly AccountView[]>>
  platforms(tenant: string): readonly PlatformView[]
}
