import type { Heard, Place, Speaker } from './heard.ts'
import type { FindAnswer, SendAnswer } from './sending.ts'

/** What one platform can do. What it cannot is said here, and never pretended. */
export type ImAbout = Readonly<{
  /** Hears what does not name the assistant. */
  hearsUnaddressed: boolean
  topics: boolean
  history: boolean
  /** Can speak to somebody who has not spoken first. */
  startsTalks: boolean
  buttons: boolean
  speaksAs: 'assistant' | 'person'
  maxChars: number
  /** A message can carry an id of ours that comes back when it is read. */
  carriesId: boolean
}>
/** Who the assistant is on the platform, as the platform itself says. */
export type Self = Readonly<{ id: string; name: string; bot: string | null; team: string | null }>

/** What is wrong with an account, for the person to mend: which key, or which permission. */
export type AccountFault = Readonly<{
  kind: 'key-missing' | 'key-refused' | 'permission-missing' | 'unreachable' | 'taken-away'
  /** The key or the permission it is about; none for the platform itself. */
  what: string | null
}>
export type Checked =
  | Readonly<{ kind: 'ready'; self: Self }>
  | Readonly<{ kind: 'fault'; faults: readonly AccountFault[] }>

/** One account in use: what the person filled in for this platform. The keys live in memory for as long as it is used. */
export type AccountAccess = Readonly<{
  account: string
  options: Readonly<Record<string, string>>
  keys: Readonly<Record<string, string>>
  signal: AbortSignal
}>
export type LinkState = 'linked' | 'away'
export type LinkInput = AccountAccess &
  Readonly<{
    /** Where the last one that was taken down is; null: from now on. */
    cursor: string | null
    /** Resolves once it is written down, and only then is the platform told that it arrived; rejects when it could not be. */
    taken(heard: Heard, cursor: string | null): Promise<void>
    /** The assistant is no more in a place, or is again. */
    moved(place: string, now: 'out' | 'in'): Promise<void>
    /** Where something goes on, with what the assistant sent there of late: what was said while nobody listened is asked for by name. */
    goingOn(): Promise<
      readonly Readonly<{ place: string; topic: string | null; sent: readonly string[] }>[]
    >
    state(now: LinkState): void
    /** It will not come back by itself: something of the account has to be mended. */
    lost(fault: AccountFault): void
  }>
export type ImLink = Readonly<{ close(): Promise<void> }>

export type SendInput = AccountAccess &
  Readonly<{
    /** Ours, random, and nothing else: whoever can see the message may see it. */
    id: string
    to: Readonly<{ place: Place | null; person: string | null; topic: string | null }>
    text: string
  }>
export type FindInput = SendInput & Readonly<{ since: string; byText: boolean }>
export type Shown = Readonly<{ id: string; from: Speaker; text: string; at: string }>
export type HistoryInput = AccountAccess &
  Readonly<{ place: Place; topic: string | null; before: string | null; limit: number }>
export type HistoryAnswer =
  | Readonly<{ kind: 'read'; messages: readonly Shown[]; more: string | null }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
export type PeopleInput = AccountAccess &
  Readonly<{ find: Readonly<{ name: string }> | Readonly<{ group: string }> }>
export type Person = Readonly<{ id: string; name: string; title: string | null; outside: boolean }>
export type PeopleAnswer =
  | Readonly<{ kind: 'read'; people: readonly Person[]; groups: readonly Place[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What one platform is reached by. It never tries a message again by itself, and it holds nothing once it is closed. */
export type ImProvider = Readonly<{
  about: ImAbout
  check(on: AccountAccess): Promise<Checked>
  connect(on: LinkInput): Promise<ImLink>
  send(input: SendInput): Promise<SendAnswer>
  find(input: FindInput): Promise<FindAnswer>
  history?(input: HistoryInput): Promise<HistoryAnswer>
  people(input: PeopleInput): Promise<PeopleAnswer>
}>
