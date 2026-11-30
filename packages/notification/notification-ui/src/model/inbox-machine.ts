import type {
  NotificationProtocol,
  NotificationSummaryBody,
  NotificationViewBody,
} from '@omne-harness/notification-protocol'
import type { ClientOf, ObservationEnd } from '@omne-harness/sdk/core'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { wallNow } from './snooze-times.ts'

type Client = ClientOf<NotificationProtocol>
type Answer<K extends Exclude<keyof Client, 'observe'>> = Awaited<
  ReturnType<NonNullable<Client[K]>>
>
type NotSent = Readonly<{ outcome: 'unavailable' }>
export type ListAnswer = Answer<'list-inbox'> | NotSent
export type MarkAnswer = Answer<'mark'> | NotSent
export type SnoozeAnswer = Answer<'snooze-notification'> | NotSent
export type ReadAnswer = Answer<'read-notification'> | NotSent
export type SourcesAnswer = Answer<'list-sources'> | NotSent
export type InboxEnd = ObservationEnd<NotificationProtocol['observations']['observe-changes']>

export type Entry = NotificationSummaryBody
export type Filter = 'unresolved' | 'all'
export type MarkOperation = 'seen' | 'done' | 'dismiss' | 'restore'
export type Ref = Pick<Entry, 'source' | 'event'>
export type Pending = MarkOperation | 'snooze'

export const keyOf = (ref: Ref): string => JSON.stringify([ref.source, ref.event])
const typeKey = (source: string, type: string): string => JSON.stringify([source, type])

export const PAGE_CAP = 20

export type Read =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{
      kind: 'reading'
      token: number
      collected: readonly Entry[]
      pages: number
      again: boolean
    }>
  | Readonly<{ kind: 'ready'; more: boolean }>
  | Readonly<{ kind: 'failed'; reason: 'unavailable' | 'denied' }>

export type Live =
  | Readonly<{ kind: 'off' }>
  | Readonly<{ kind: 'on' }>
  | Readonly<{ kind: 'retrying'; attempt: number }>
  | Readonly<{ kind: 'denied' }>

/** Why the last thing a person did to one notification did not take effect. */
export type Notice = 'restore-first' | 'superseded' | 'gone' | 'unavailable' | 'unknown' | 'denied'

export type Opened = Readonly<{
  key: string
  token: number
  view: 'reading' | 'gone' | 'unavailable' | NotificationViewBody
}>

export type Catalog = Readonly<{
  labels: Readonly<Record<string, string>>
  types: Readonly<Record<string, string>>
  reading: number | null
}>

export type State = Readonly<{
  filter: Filter
  /** The list as the server last gave it. Marks change only by what the server answered. */
  entries: readonly Entry[]
  read: Read
  live: Live
  generation: number
  tokens: number
  marking: Readonly<Record<string, Pending>>
  notices: Readonly<Record<string, Notice>>
  opened: Opened | null
  catalog: Catalog
}>

export const INITIAL: State = {
  filter: 'unresolved',
  entries: [],
  read: { kind: 'idle' },
  live: { kind: 'off' },
  generation: 0,
  tokens: 0,
  marking: {},
  notices: {},
  opened: null,
  catalog: { labels: {}, types: {}, reading: null },
}

export type Event =
  | Readonly<{ kind: 'watch' | 'unwatch' | 'refresh' | 'close' | 'reread' }>
  | Readonly<{ kind: 'filter'; filter: Filter }>
  | Readonly<{ kind: 'frame'; generation: number; about: 'inbox' | 'catalog' }>
  | Readonly<{ kind: 'observation-ended'; generation: number; denied: boolean }>
  | Readonly<{ kind: 'reconnect-due'; generation: number }>
  | Readonly<{ kind: 'list-answered'; token: number; answer: ListAnswer }>
  | Readonly<{ kind: 'mark'; key: string; operation: MarkOperation }>
  | Readonly<{ kind: 'mark-answered'; key: string; answer: MarkAnswer }>
  | Readonly<{ kind: 'snooze'; key: string; until: Instant | null }>
  | Readonly<{ kind: 'snooze-answered'; key: string; answer: SnoozeAnswer }>
  | Readonly<{ kind: 'open'; key: string }>
  | Readonly<{ kind: 'read-answered'; token: number; answer: ReadAnswer }>
  | Readonly<{ kind: 'sources-answered'; token: number; answer: SourcesAnswer }>

export type Effect =
  | Readonly<{ kind: 'observe'; generation: number }>
  | Readonly<{ kind: 'stop-observing' }>
  | Readonly<{ kind: 'reconnect-later'; generation: number; attempt: number }>
  | Readonly<{ kind: 'list'; token: number; filter: Filter; after: number | null }>
  | Readonly<{ kind: 'mark'; key: string; ref: Ref; operation: MarkOperation }>
  | Readonly<{ kind: 'snooze'; key: string; ref: Ref; until: Instant | null }>
  | Readonly<{ kind: 'read'; token: number; ref: Ref }>
  | Readonly<{ kind: 'sources'; token: number }>

export type Step = Readonly<{ state: State; effects: readonly Effect[] }>

const still = (state: State): Step => ({ state, effects: [] })

/** Reads the list from its start. A read already under way reads once more when it ends. */
function reload(state: State): Step {
  if (state.read.kind === 'reading')
    return still({ ...state, read: { ...state.read, again: true } })
  return restart(state)
}

function restart(state: State): Step {
  const token = state.tokens + 1
  const read: Read = { kind: 'reading', token, collected: [], pages: 1, again: false }
  return {
    state: { ...state, tokens: token, read },
    effects: [{ kind: 'list', token, filter: state.filter, after: null }],
  }
}

/** A refused read shows nothing. Any other failure keeps what was read before. */
function listFailed(state: State, outcome: string): State {
  const denied = outcome === 'denied' || outcome === 'not-found'
  return {
    ...state,
    entries: denied ? [] : state.entries,
    read: { kind: 'failed', reason: denied ? 'denied' : 'unavailable' },
  }
}

const finished = (again: boolean, state: State): Step => (again ? restart(state) : still(state))

function listAnswered(state: State, event: Extract<Event, { kind: 'list-answered' }>): Step {
  const { read } = state
  if (read.kind !== 'reading' || read.token !== event.token) return still(state)
  const { answer } = event
  if (answer.outcome !== 'succeeded') return finished(read.again, listFailed(state, answer.outcome))
  const collected = [...read.collected, ...answer.body.entries]
  const { next } = answer.body
  if (next !== null && read.pages < PAGE_CAP)
    return {
      state: { ...state, read: { ...read, collected, pages: read.pages + 1 } },
      effects: [{ kind: 'list', token: read.token, filter: state.filter, after: next }],
    }
  const ready: State = {
    ...state,
    entries: collected,
    read: { kind: 'ready', more: next !== null },
  }
  return finished(read.again, ready)
}

/** Whether an observation ended because the login may not watch this tenant. Any other end is retried. */
export const deniedEnd = (end: InboxEnd): boolean =>
  (end.kind === 'ended' && end.reason === 'denied') ||
  (end.kind === 'refused' && end.outcome === 'denied')

function observationEnded(
  state: State,
  event: Extract<Event, { kind: 'observation-ended' }>,
): Step {
  if (event.generation !== state.generation || state.live.kind === 'off') return still(state)
  if (event.denied)
    return still({
      ...state,
      live: { kind: 'denied' },
      entries: [],
      read: { kind: 'failed', reason: 'denied' },
    })
  const attempt = state.live.kind === 'retrying' ? state.live.attempt + 1 : 1
  const retrying: State = { ...state, live: { kind: 'retrying', attempt } }
  const later: Effect = { kind: 'reconnect-later', generation: state.generation, attempt }
  const read = state.read.kind === 'idle' ? restart(retrying) : still(retrying)
  return { state: read.state, effects: [later, ...read.effects] }
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  const { [key]: _, ...rest } = record
  return rest
}

function pend(state: State, key: string, pending: Pending, effect: (ref: Ref) => Effect): Step {
  const entry = state.entries.find(item => keyOf(item) === key)
  if (entry === undefined || key in state.marking) return still(state)
  return {
    state: {
      ...state,
      marking: { ...state.marking, [key]: pending },
      notices: without(state.notices, key),
    },
    effects: [effect({ source: entry.source, event: entry.event })],
  }
}

const mark = (state: State, key: string, operation: MarkOperation): Step =>
  pend(state, key, operation, ref => ({ kind: 'mark', key, ref, operation }))

const snooze = (state: State, key: string, until: Instant | null): Step =>
  pend(state, key, 'snooze', ref => ({ kind: 'snooze', key, ref, until }))

const NOTICES = {
  'not-found': 'gone',
  denied: 'denied',
  unknown: 'unknown',
  uncertain: 'unknown',
  invalid: 'unavailable',
  'basis-unavailable': 'unavailable',
  'protocol-rejected': 'unavailable',
  unavailable: 'unavailable',
} as const

function answered(
  state: State,
  { key, answer }: Readonly<{ key: string; answer: MarkAnswer | SnoozeAnswer }>,
): Step {
  if (!(key in state.marking)) return still(state)
  const settled: State = { ...state, marking: without(state.marking, key) }
  if (answer.outcome === 'succeeded' || answer.outcome === 'no-change') {
    const entries = settled.entries.map(entry =>
      keyOf(entry) === key ? { ...entry, marks: answer.body } : entry,
    )
    return still({ ...settled, entries })
  }
  const notice = answer.outcome === 'conflict' ? answer.body.reason : NOTICES[answer.outcome]
  const noted: State = { ...settled, notices: { ...settled.notices, [key]: notice } }
  return notice === 'unavailable' || notice === 'denied' ? still(noted) : reload(noted)
}

function open(state: State, key: string): Step {
  const entry = state.entries.find(item => keyOf(item) === key)
  if (entry === undefined) return still(state)
  const token = state.tokens + 1
  const ref = { source: entry.source, event: entry.event }
  const opened: State = { ...state, tokens: token, opened: { key, token, view: 'reading' } }
  const seen = entry.marks.seenAt === null ? mark(opened, key, 'seen') : still(opened)
  return { state: seen.state, effects: [{ kind: 'read', token, ref }, ...seen.effects] }
}

function reread(state: State): Step {
  const { opened } = state
  if (opened === null || opened.view !== 'unavailable') return still(state)
  const entry = state.entries.find(item => keyOf(item) === opened.key)
  if (entry === undefined) return still(state)
  const token = state.tokens + 1
  return {
    state: { ...state, tokens: token, opened: { ...opened, token, view: 'reading' } },
    effects: [{ kind: 'read', token, ref: { source: entry.source, event: entry.event } }],
  }
}

function readAnswered(state: State, event: Extract<Event, { kind: 'read-answered' }>): Step {
  const { opened } = state
  if (opened === null || opened.token !== event.token) return still(state)
  const { answer } = event
  const view =
    answer.outcome === 'succeeded'
      ? answer.body
      : answer.outcome === 'not-found'
        ? 'gone'
        : 'unavailable'
  return still({ ...state, opened: { ...opened, view } })
}

function readSources(state: State): Step {
  const token = state.tokens + 1
  return {
    state: { ...state, tokens: token, catalog: { ...state.catalog, reading: token } },
    effects: [{ kind: 'sources', token }],
  }
}

function sourcesAnswered(state: State, event: Extract<Event, { kind: 'sources-answered' }>): Step {
  const { catalog } = state
  if (catalog.reading !== event.token) return still(state)
  const { answer } = event
  if (answer.outcome !== 'succeeded')
    return still({ ...state, catalog: { ...catalog, reading: null } })
  const { sources } = answer.body
  const labels = Object.fromEntries(sources.map(source => [source.name, source.label]))
  const types = Object.fromEntries(
    sources.flatMap(source =>
      source.types.map(type => [typeKey(source.name, type.name), type.label]),
    ),
  )
  return still({ ...state, catalog: { labels, types, reading: null } })
}

function frame(state: State, event: Extract<Event, { kind: 'frame' }>): Step {
  if (event.generation !== state.generation || state.live.kind === 'off') return still(state)
  const live: State = state.live.kind === 'on' ? state : { ...state, live: { kind: 'on' } }
  return event.about === 'inbox' ? reload(live) : readSources(live)
}

function watch(state: State): Step {
  if (state.live.kind !== 'off') return still(state)
  const generation = state.generation + 1
  return {
    state: { ...state, generation, live: { kind: 'on' } },
    effects: [{ kind: 'observe', generation }],
  }
}

function unwatch(state: State): Step {
  if (state.live.kind === 'off') return still(state)
  return { state: { ...state, live: { kind: 'off' } }, effects: [{ kind: 'stop-observing' }] }
}

function reconnectDue(state: State, event: Extract<Event, { kind: 'reconnect-due' }>): Step {
  if (event.generation !== state.generation || state.live.kind !== 'retrying') return still(state)
  const generation = state.generation + 1
  return { state: { ...state, generation }, effects: [{ kind: 'observe', generation }] }
}

type Handlers = {
  readonly [K in Event['kind']]: (state: State, event: Extract<Event, { kind: K }>) => Step
}

const HANDLERS: Handlers = {
  watch,
  unwatch,
  refresh: reload,
  filter: (state, { filter }) =>
    filter === state.filter ? still(state) : restart({ ...state, filter }),
  frame,
  'observation-ended': observationEnded,
  'reconnect-due': reconnectDue,
  'list-answered': listAnswered,
  mark: (state, event) => mark(state, event.key, event.operation),
  'mark-answered': answered,
  snooze: (state, event) => snooze(state, event.key, event.until),
  'snooze-answered': answered,
  open: (state, event) => open(state, event.key),
  close: state => still(state.opened === null ? state : { ...state, opened: null }),
  'read-answered': readAnswered,
  reread,
  'sources-answered': sourcesAnswered,
}

export function step(state: State, event: Event): Step {
  const handle = HANDLERS[event.kind] as (state: State, event: Event) => Step
  return handle(state, event)
}

const newestFirst = (a: Entry, b: Entry) => b.sequence - a.sequence
export const isOpen = (entry: Entry): boolean =>
  entry.marks.resolved === null && entry.marks.supersededBy === null

export function snoozedUntil(entry: Entry, now: number): Instant | null {
  const until = entry.marks.snoozedUntil ?? null
  return until !== null && Date.parse(encodeInstant(until)) > now ? until : null
}

const waiting = (entry: Entry, now: number): boolean =>
  isOpen(entry) && snoozedUntil(entry, now) === null

/** The two sections, newest first; replaced counts as settled, and unresolved omits what is put off. */
export function sectionsOf(
  state: State,
  now: number = wallNow(),
): Readonly<{ open: readonly Entry[]; settled: readonly Entry[] }> {
  const sorted = [...state.entries].sort(newestFirst)
  const open = sorted.filter(state.filter === 'unresolved' ? e => waiting(e, now) : isOpen)
  return { open, settled: sorted.filter(entry => !isOpen(entry)) }
}

export const openCount = (state: State, now: number = wallNow()): number =>
  state.entries.filter(entry => waiting(entry, now)).length

export const labelOf = (state: State, source: string): string | undefined =>
  Object.hasOwn(state.catalog.labels, source) ? state.catalog.labels[source] : undefined

export const typeLabelOf = (state: State, source: string, type: string): string | undefined => {
  const key = typeKey(source, type)
  return Object.hasOwn(state.catalog.types, key) ? state.catalog.types[key] : undefined
}
