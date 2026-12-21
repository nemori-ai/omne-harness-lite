import type {
  BrowserCookie,
  BrowserStorage,
  BrowserStorageOrigin,
  SeatTrip,
} from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/browser-contract'

export type { BrowserCookie, BrowserStorage, BrowserStorageOrigin }

/** What the host reports of a page; the instance adds what it knows itself. */
export type HostPageEvent = Exclude<PageEvent, { readonly kind: 'person-used' }>

/** The messages between a browser backend and the host program it starts; both ends read them through these parsers. */
export const HOST_PROTOCOL = 3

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

/** The cookie limits are Chromium's own: cookies a browser keeps, a name with its value, one attribute. */
export const HOST_LIMITS = {
  identity: 512,
  target: 128,
  url: 2048,
  message: 500,
  permission: 64,
  cookies: 3300,
  cookieText: 4096,
  cookieAttribute: 1024,
  storageOrigins: 64,
  storageText: 65536,
  storageKeys: 1024,
  proxyRules: 1024,
  proxyBypass: 2048,
  proxyCredential: 512,
} as const

export type HostTrip = Extract<SeatTrip, 'became-active' | 'window-shown'>

export type HostProxy = {
  readonly rules: string
  readonly bypass: string | null
  readonly username: string | null
  readonly password: string | null
}

export type HostCommand =
  | { readonly do: 'open'; readonly identity: string }
  | { readonly do: 'close'; readonly target: string }
  | { readonly do: 'forget'; readonly identity: string }
  | { readonly do: 'seat' }
  | { readonly do: 'show' | 'hide'; readonly target: string }
  | { readonly do: 'export'; readonly identity: string }
  | { readonly do: 'import'; readonly identity: string; readonly cookies: readonly BrowserCookie[] }
  | { readonly do: 'export-storage'; readonly identity: string }
  | {
      readonly do: 'import-storage'
      readonly identity: string
      readonly origins: readonly BrowserStorageOrigin[]
    }
  | { readonly do: 'proxy'; readonly proxy: HostProxy | null }

export type HostRequest = { readonly ask: number; readonly command: HostCommand }

export type HostReply =
  | { readonly to: 'open'; readonly target: string }
  | { readonly to: 'close' }
  | { readonly to: 'forget' }
  | { readonly to: 'seat'; readonly visible: number; readonly unmuted: number }
  | { readonly to: 'show'; readonly shown: boolean }
  | { readonly to: 'hide' }
  | { readonly to: 'export'; readonly cookies: readonly BrowserCookie[] }
  | { readonly to: 'import' }
  | { readonly to: 'export-storage'; readonly origins: readonly BrowserStorageOrigin[] }
  | { readonly to: 'import-storage' }
  | { readonly to: 'proxy' }

export type HostRefusal = 'not-ready' | 'exiting' | 'failed'

export type HostAnswer =
  | { readonly ask: number; readonly reply: HostReply }
  | { readonly ask: number; readonly refused: HostRefusal }

export type HostEvent =
  | { readonly event: 'ready'; readonly protocol: number }
  | { readonly event: 'trip'; readonly which: HostTrip }
  | { readonly event: 'page'; readonly target: string; readonly happened: HostPageEvent }
  | { readonly event: 'window'; readonly target: string }
  | { readonly event: 'cookies'; readonly identity: string }
  | { readonly event: 'storage'; readonly identity: string }

export type HostMessage = HostAnswer | HostEvent

type Fields = Readonly<Record<string, unknown>>

const record = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null ? (value as Fields) : undefined

const text = (value: unknown, limit: number): string | undefined =>
  typeof value === 'string' && value.length <= limit ? value : undefined

const count = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined

const sameSiteOf = (value: unknown): value is BrowserCookie['sameSite'] =>
  value === 'unspecified' || value === 'no_restriction' || value === 'lax' || value === 'strict'

function readCookie(value: unknown): BrowserCookie | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  const { name, value: kept, hostOnly, secure, httpOnly, sameSite, expires } = fields
  const domain = text(fields.domain, HOST_LIMITS.cookieAttribute)
  const path = text(fields.path, HOST_LIMITS.cookieAttribute)
  if (typeof name !== 'string' || typeof kept !== 'string') return undefined
  if (name.length + kept.length > HOST_LIMITS.cookieText) return undefined
  if (domain === undefined || path === undefined || !sameSiteOf(sameSite)) return undefined
  if (typeof hostOnly !== 'boolean' || typeof secure !== 'boolean' || typeof httpOnly !== 'boolean')
    return undefined
  const at =
    expires === null ? null : typeof expires === 'number' && expires >= 0 ? expires : undefined
  if (at === undefined) return undefined
  return {
    name,
    value: kept,
    domain,
    hostOnly,
    path,
    secure,
    httpOnly,
    sameSite,
    expires: at,
  }
}

function readCookies(value: unknown): readonly BrowserCookie[] | undefined {
  if (!Array.isArray(value) || value.length > HOST_LIMITS.cookies) return undefined
  const cookies = value.map(readCookie)
  return cookies.every(cookie => cookie !== undefined) ? cookies : undefined
}

function readStorageItems(value: unknown): BrowserStorage | undefined {
  const fields = record(value)
  if (fields === undefined || Array.isArray(fields)) return undefined
  const entries = Object.entries(fields)
  if (entries.length > HOST_LIMITS.storageKeys) return undefined
  let bytes = 0
  const items: Record<string, string> = {}
  for (const [key, kept] of entries) {
    if (typeof kept !== 'string') return undefined
    bytes += key.length + kept.length
    if (bytes > HOST_LIMITS.storageText) return undefined
    items[key] = kept
  }
  return items
}

function readStorageOrigins(value: unknown): readonly BrowserStorageOrigin[] | undefined {
  if (!Array.isArray(value) || value.length > HOST_LIMITS.storageOrigins) return undefined
  const origins: BrowserStorageOrigin[] = []
  for (const each of value) {
    const fields = record(each)
    if (fields === undefined) return undefined
    const origin = text(fields.origin, HOST_LIMITS.url)
    const items = readStorageItems(fields.items)
    if (origin === undefined || items === undefined) return undefined
    origins.push({ origin, items })
  }
  return origins
}

/** Cuts a text the page supplied to what a message may carry. */
export const clip = (value: string, limit: number): string => value.slice(0, limit)

const identityOf = (fields: Fields) => text(fields.identity, HOST_LIMITS.identity)
const targetOf = (fields: Fields) => text(fields.target, HOST_LIMITS.target)
const having = <T, R>(value: T | undefined, make: (value: T) => R): R | undefined =>
  value === undefined ? undefined : make(value)

type Readers<K extends string, R> = Readonly<Record<K, (fields: Fields) => R | undefined>>

const byKind = <K extends string, R>(readers: Readers<K, R>, kind: unknown, fields: Fields) =>
  typeof kind === 'string' && Object.hasOwn(readers, kind) ? readers[kind as K](fields) : undefined

const PROXY_CONTROL = /[\r\n\0]/u
const proxyText = (value: unknown, limit: number): string | null | undefined => {
  if (value === null) return null
  const carried = text(value, limit)
  return carried === undefined || PROXY_CONTROL.test(carried) ? undefined : carried
}

function readProxy(value: unknown): HostProxy | null | undefined {
  if (value === null) return null
  const fields = record(value)
  if (fields === undefined) return undefined
  const rules = proxyText(fields.rules, HOST_LIMITS.proxyRules)
  const bypass = proxyText(fields.bypass, HOST_LIMITS.proxyBypass)
  const username = proxyText(fields.username, HOST_LIMITS.proxyCredential)
  const password = proxyText(fields.password, HOST_LIMITS.proxyCredential)
  if (
    rules === undefined ||
    rules === null ||
    rules.trim() === '' ||
    bypass === undefined ||
    username === undefined ||
    password === undefined
  )
    return undefined
  return { rules, bypass, username, password }
}

const COMMANDS: Readers<HostCommand['do'], HostCommand> = {
  open: fields => having(identityOf(fields), identity => ({ do: 'open', identity })),
  forget: fields => having(identityOf(fields), identity => ({ do: 'forget', identity })),
  export: fields => having(identityOf(fields), identity => ({ do: 'export', identity })),
  close: fields => having(targetOf(fields), target => ({ do: 'close', target })),
  show: fields => having(targetOf(fields), target => ({ do: 'show', target })),
  hide: fields => having(targetOf(fields), target => ({ do: 'hide', target })),
  seat: () => ({ do: 'seat' }),
  import: fields => {
    const identity = identityOf(fields)
    const cookies = readCookies(fields.cookies)
    return identity === undefined || cookies === undefined
      ? undefined
      : { do: 'import', identity, cookies }
  },
  'export-storage': fields =>
    having(identityOf(fields), identity => ({ do: 'export-storage', identity })),
  'import-storage': fields => {
    const identity = identityOf(fields)
    const origins = readStorageOrigins(fields.origins)
    return identity === undefined || origins === undefined
      ? undefined
      : { do: 'import-storage', identity, origins }
  },
  proxy: fields => {
    const proxy = readProxy(fields.proxy)
    return proxy === undefined ? undefined : { do: 'proxy', proxy }
  },
}

function readCommand(value: unknown): HostCommand | undefined {
  const fields = record(value)
  return fields === undefined ? undefined : byKind(COMMANDS, fields.do, fields)
}

export function readHostAsk(value: unknown): number | undefined {
  return count(record(value)?.ask)
}

export function readHostRequest(value: unknown): HostRequest | undefined {
  const fields = record(value)
  const ask = count(fields?.ask)
  const command = readCommand(fields?.command)
  return ask === undefined || command === undefined ? undefined : { ask, command }
}

const REPLIES: Readers<HostReply['to'], HostReply> = {
  open: fields => having(targetOf(fields), target => ({ to: 'open', target })),
  close: () => ({ to: 'close' }),
  forget: () => ({ to: 'forget' }),
  seat: fields => {
    const visible = count(fields.visible)
    const unmuted = count(fields.unmuted)
    return visible === undefined || unmuted === undefined
      ? undefined
      : { to: 'seat', visible, unmuted }
  },
  show: fields =>
    typeof fields.shown === 'boolean' ? { to: 'show', shown: fields.shown } : undefined,
  hide: () => ({ to: 'hide' }),
  export: fields => {
    const cookies = readCookies(fields.cookies)
    return cookies === undefined ? undefined : { to: 'export', cookies }
  },
  import: () => ({ to: 'import' }),
  'export-storage': fields => {
    const origins = readStorageOrigins(fields.origins)
    return origins === undefined ? undefined : { to: 'export-storage', origins }
  },
  'import-storage': () => ({ to: 'import-storage' }),
  proxy: () => ({ to: 'proxy' }),
}

function readReply(value: unknown): HostReply | undefined {
  const fields = record(value)
  return fields === undefined ? undefined : byKind(REPLIES, fields.to, fields)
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

const EVENTS: Readers<HostEvent['event'], HostEvent> = {
  ready: fields => having(count(fields.protocol), protocol => ({ event: 'ready', protocol })),
  trip: fields =>
    TRIPS.has(fields.which) ? { event: 'trip', which: fields.which as HostTrip } : undefined,
  page: fields => {
    const target = targetOf(fields)
    const happened = readPageEvent(fields.happened)
    return target === undefined || happened === undefined
      ? undefined
      : { event: 'page', target, happened }
  },
  window: fields => having(targetOf(fields), target => ({ event: 'window', target })),
  cookies: fields => having(identityOf(fields), identity => ({ event: 'cookies', identity })),
  storage: fields => having(identityOf(fields), identity => ({ event: 'storage', identity })),
}

export function readHostMessage(value: unknown): HostMessage | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  if ('event' in fields) return byKind(EVENTS, fields.event, fields)
  const ask = count(fields.ask)
  if (ask === undefined) return undefined
  if (REFUSALS.has(fields.refused)) return { ask, refused: fields.refused as HostRefusal }
  const reply = readReply(fields.reply)
  return reply === undefined ? undefined : { ask, reply }
}
