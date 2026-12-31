import type { Heard, Place, Speaker } from './heard.ts'
import type { FindAnswer, SendAnswer } from './sending.ts'

/** What one platform can do. What it cannot is said here, and never pretended. */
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
    moved(place: string, now: 'out' | 'in'): Promise<void>
    /** Where something goes on, with what the assistant sent there of late: what was said while nobody listened is asked for by name. */
    goingOn(): Promise<
      readonly Readonly<{ place: string; topic: string | null; sent: readonly string[] }>[]
    >
    state(now: LinkState): void
    lost(fault: AccountFault): void
  }>
export type ImLink = Readonly<{
  /** How far it has heard, whether or not anything was said to the assistant. */
  cursor(): string | null
  close(): Promise<void>
}>

export type SendInput = AccountAccess &
  Readonly<{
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
/** By words of a name; who is in a group; or whom, or which group, an id means: nobody and none where it means nothing. */
export type PeopleFind =
  | Readonly<{ name: string }>
  | Readonly<{ group: string }>
  | Readonly<{ id: string }>
export type PeopleInput = AccountAccess & Readonly<{ find: PeopleFind }>
export type Person = Readonly<{ id: string; name: string; title: string | null; outside: boolean }>
/** `outside`: people of another company read along there. */
export type Group = Place & Readonly<{ outside: boolean }>
export type PeopleAnswer =
  | Readonly<{ kind: 'read'; people: readonly Person[]; groups: readonly Group[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What one platform is reached by. It never tries a message again by itself, and it holds nothing once it is closed. */
export type ImProvider = Readonly<{
  about: ImAbout
  form: AccountForm
  check(on: AccountAccess): Promise<Checked>
  connect(on: LinkInput): Promise<ImLink>
  send(input: SendInput): Promise<SendAnswer>
  find(input: FindInput): Promise<FindAnswer>
  history?(input: HistoryInput): Promise<HistoryAnswer>
  people(input: PeopleInput): Promise<PeopleAnswer>
}>
