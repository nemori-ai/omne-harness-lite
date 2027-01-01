import type { CardFace, Press } from './card.ts'
import type { Heard, Place, Speaker } from './heard.ts'
import type { FindAnswer, SendAnswer } from './sending.ts'

export type ImAbout = Readonly<{
  hearsUnaddressed: boolean
  topics: boolean
  history: boolean
  startsTalks: boolean
  buttons: boolean
  speaksAs: 'assistant' | 'person'
  maxChars: number
  carriesId: boolean
}>
export type Self = Readonly<{ id: string; name: string; bot: string | null; team: string | null }>

export type AccountForm = Readonly<{
  title: string
  keys: readonly Readonly<{ item: string; title: string; hint: string }>[]
  steps: readonly Readonly<{ says: string; link: string | null }>[]
}>
export type AccountFault = Readonly<{
  kind: 'key-missing' | 'key-refused' | 'permission-missing' | 'unreachable' | 'taken-away'
  what: string | null
}>
export type Checked =
  | Readonly<{ kind: 'ready'; self: Self }>
  | Readonly<{ kind: 'fault'; faults: readonly AccountFault[] }>

export type AccountAccess = Readonly<{
  account: string
  options: Readonly<Record<string, string>>
  keys: Readonly<Record<string, string>>
  signal: AbortSignal
}>
export type LinkState = 'linked' | 'away'
export type LinkInput = AccountAccess &
  Readonly<{
    cursor: string | null
    /** Resolves once it is written down, and only then is the platform told that it arrived; rejects when it could not be. */
    taken(heard: Heard, cursor: string | null): Promise<void>
    pressed(press: Press): Promise<void>
    moved(place: string, now: 'out' | 'in'): Promise<void>
    /** Where something goes on, with what the assistant sent there of late: what was said while nobody listened is asked for by name. No place: only the messages are known. */
    goingOn(): Promise<
      readonly Readonly<{ place: string | null; topic: string | null; sent: readonly string[] }>[]
    >
    state(now: LinkState): void
    lost(fault: AccountFault): void
  }>
export type ImLink = Readonly<{
  cursor(): string | null
  close(): Promise<void>
}>

export type SendInput = AccountAccess &
  Readonly<{
    id: string
    to: Readonly<{ place: Place | null; person: string | null; topic: string | null }>
    text: string
  }>
export type CardInput = AccountAccess & Readonly<{ id: string; person: string; face: CardFace }>
export type RecardInput = AccountAccess & Readonly<{ message: string; face: CardFace }>
export type FindInput = SendInput & Readonly<{ since: string; byText: boolean }>
export type Shown = Readonly<{ id: string; from: Speaker; text: string; at: string }>
export type HistoryInput = AccountAccess &
  Readonly<{ place: Place; topic: string | null; before: string | null; limit: number }>
export type HistoryAnswer =
  | Readonly<{ kind: 'read'; messages: readonly Shown[]; more: string | null }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
/** By words of a name; who is in a group; or whom, or which group, an id means, and nobody where it means nothing. */
export type PeopleFind =
  | Readonly<{ name: string }>
  | Readonly<{ group: string }>
  | Readonly<{ id: string }>
export type PeopleInput = AccountAccess & Readonly<{ find: PeopleFind }>
export type Person = Readonly<{ id: string; name: string; title: string | null; outside: boolean }>
export type Group = Place & Readonly<{ outside: boolean }>
export type PeopleAnswer =
  | Readonly<{ kind: 'read'; people: readonly Person[]; groups: readonly Group[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What was said since the cursor, the oldest first, and the cursor to give next time. Null the first time: from now on. */
export type PullInput = AccountAccess & Readonly<{ cursor: string | null }>
export type Pulled = Readonly<{ heard: readonly Heard[]; cursor: string | null }>

/** What one platform is reached by. It never tries a message again by itself, and it holds nothing once it is closed. Exactly one of `connect` and `pull` is there. */
export type ImProvider = Readonly<{
  about: ImAbout
  form: AccountForm
  check(on: AccountAccess): Promise<Checked>
  connect?(on: LinkInput): Promise<ImLink>
  pull?(from: PullInput): Promise<Pulled>
  send(input: SendInput): Promise<SendAnswer>
  find(input: FindInput): Promise<FindAnswer>
  card?(input: CardInput): Promise<SendAnswer>
  recard?(input: RecardInput): Promise<void>
  history?(input: HistoryInput): Promise<HistoryAnswer>
  people(input: PeopleInput): Promise<PeopleAnswer>
}>
