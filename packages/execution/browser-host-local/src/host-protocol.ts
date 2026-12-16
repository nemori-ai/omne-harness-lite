import type { SeatTrip } from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/execution-environment-contract'

/** What the host reports of a page; the instance adds what it knows itself. */
export type HostPageEvent = Exclude<PageEvent, { readonly kind: 'person-used' }>

/** The messages between a browser backend and the host program it starts; both ends read them through these parsers. */
export const HOST_PROTOCOL = 1

/** The key of its Info.plist under which a packaged host program declares the protocol it speaks. */
export const HOST_PROTOCOL_KEY = 'OmneHostProtocol'

/** The switch naming the host's own data directory; the backend gives a fresh one on each start. */
export const HOST_DATA_SWITCH = 'omne-host-data'

export const HOST_EXIT = {
  disconnected: 0,
  failed: 94,
  noDataDirectory: 95,
  tripped: 96,
  debugPort: 97,
  noPipe: 98,
  noChannel: 99,
} as const
export type HostExit = keyof typeof HOST_EXIT

export const HOST_LIMITS = {
  identity: 512,
  target: 128,
  url: 2048,
  message: 500,
  permission: 64,
} as const

export type HostTrip = Extract<SeatTrip, 'became-active' | 'window-shown'>

export type HostCommand =
  | { readonly do: 'open'; readonly identity: string }
  | { readonly do: 'close'; readonly target: string }
  | { readonly do: 'forget'; readonly identity: string }
  | { readonly do: 'seat' }

export type HostRequest = { readonly ask: number; readonly command: HostCommand }

export type HostReply =
  | { readonly to: 'open'; readonly target: string }
  | { readonly to: 'close' }
  | { readonly to: 'forget' }
  | { readonly to: 'seat'; readonly visible: number; readonly unmuted: number }

export type HostRefusal = 'not-ready' | 'exiting' | 'failed'

export type HostAnswer =
  | { readonly ask: number; readonly reply: HostReply }
  | { readonly ask: number; readonly refused: HostRefusal }

export type HostEvent =
  | { readonly event: 'ready'; readonly protocol: number }
  | { readonly event: 'trip'; readonly which: HostTrip }
  | { readonly event: 'page'; readonly target: string; readonly happened: HostPageEvent }

export type HostMessage = HostAnswer | HostEvent

type Fields = Readonly<Record<string, unknown>>

const record = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null ? (value as Fields) : undefined

const text = (value: unknown, limit: number): string | undefined =>
  typeof value === 'string' && value.length <= limit ? value : undefined

const count = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined

/** Cuts a text the page supplied to what a message may carry. */
export const clip = (value: string, limit: number): string => value.slice(0, limit)

function readCommand(value: unknown): HostCommand | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  if (fields.do === 'seat') return { do: 'seat' }
  if (fields.do === 'open' || fields.do === 'forget') {
    const identity = text(fields.identity, HOST_LIMITS.identity)
    return identity === undefined ? undefined : { do: fields.do, identity }
  }
  if (fields.do === 'close') {
    const target = text(fields.target, HOST_LIMITS.target)
    return target === undefined ? undefined : { do: 'close', target }
  }
  return undefined
}

export function readHostRequest(value: unknown): HostRequest | undefined {
  const fields = record(value)
  const ask = count(fields?.ask)
  const command = readCommand(fields?.command)
  return ask === undefined || command === undefined ? undefined : { ask, command }
}

const REPLIES: Readonly<Record<HostReply['to'], (fields: Fields) => HostReply | undefined>> = {
  open: fields => {
    const target = text(fields.target, HOST_LIMITS.target)
    return target === undefined ? undefined : { to: 'open', target }
  },
  close: () => ({ to: 'close' }),
  forget: () => ({ to: 'forget' }),
  seat: fields => {
    const visible = count(fields.visible)
    const unmuted = count(fields.unmuted)
    return visible === undefined || unmuted === undefined
      ? undefined
      : { to: 'seat', visible, unmuted }
  },
}

function readReply(value: unknown): HostReply | undefined {
  const fields = record(value)
  if (fields === undefined || typeof fields.to !== 'string' || !Object.hasOwn(REPLIES, fields.to))
    return undefined
  return REPLIES[fields.to as HostReply['to']](fields)
}

const PAGE_EVENT_FIELD: Readonly<
  Record<HostPageEvent['kind'], readonly [field: string, limit: number] | undefined>
> = {
  navigated: ['url', HOST_LIMITS.url],
  'window-refused': ['url', HOST_LIMITS.url],
  'download-refused': ['url', HOST_LIMITS.url],
  'dialog-closed': ['message', HOST_LIMITS.message],
  'permission-refused': ['permission', HOST_LIMITS.permission],
  'copy-refused': undefined,
  'chooser-refused': undefined,
}

export function readPageEvent(value: unknown): HostPageEvent | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  const kind = fields.kind
  if (typeof kind !== 'string' || !Object.hasOwn(PAGE_EVENT_FIELD, kind)) return undefined
  const shape = PAGE_EVENT_FIELD[kind as HostPageEvent['kind']]
  if (shape === undefined) return { kind } as HostPageEvent
  const [field, limit] = shape
  const carried = text(fields[field], limit)
  return carried === undefined ? undefined : ({ kind, [field]: carried } as HostPageEvent)
}

const REFUSALS: ReadonlySet<unknown> = new Set<HostRefusal>(['not-ready', 'exiting', 'failed'])
const TRIPS: ReadonlySet<unknown> = new Set<HostTrip>(['became-active', 'window-shown'])

function readEvent(fields: Fields): HostEvent | undefined {
  if (fields.event === 'ready') {
    const protocol = count(fields.protocol)
    return protocol === undefined ? undefined : { event: 'ready', protocol }
  }
  if (fields.event === 'trip')
    return TRIPS.has(fields.which) ? { event: 'trip', which: fields.which as HostTrip } : undefined
  if (fields.event === 'page') {
    const target = text(fields.target, HOST_LIMITS.target)
    const happened = readPageEvent(fields.happened)
    return target === undefined || happened === undefined
      ? undefined
      : { event: 'page', target, happened }
  }
  return undefined
}

export function readHostMessage(value: unknown): HostMessage | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  if ('event' in fields) return readEvent(fields)
  const ask = count(fields.ask)
  if (ask === undefined) return undefined
  if (REFUSALS.has(fields.refused)) return { ask, refused: fields.refused as HostRefusal }
  const reply = readReply(fields.reply)
  return reply === undefined ? undefined : { ask, reply }
}
