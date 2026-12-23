import type { Duplex } from 'node:stream'
import type {
  BrowserCookie,
  BrowserStorage,
  BrowserStorageOrigin,
  LivePicture,
  PageFace,
  PageNews,
  PagePlace,
  PageQuestion,
  PageSize,
  PersonInput,
  SeatTrip,
} from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/browser-contract'

export type { BrowserCookie, BrowserStorage, BrowserStorageOrigin }

export type HostPageEvent = Exclude<PageEvent, { readonly kind: 'person-used' }>

/** The messages between a browser backend and the host program it starts; both ends read them through these parsers. */
export const HOST_PROTOCOL = 7

export const HOST_PROTOCOL_KEY = 'OmneHostProtocol'

export const HOST_DATA_SWITCH = 'omne-host-data'

export const HOST_EXIT = {
  disconnected: 0,
  engine: 93,
  failed: 94,
  noDataDirectory: 95,
  tripped: 96,
  noChannel: 99,
} as const
export type HostExit = keyof typeof HOST_EXIT

export const HOST_LIMITS = {
  identity: 512,
  target: 128,
  url: 2048,
  message: 500,
  permission: 64,
  title: 500,
  fileName: 200,
  copied: 1_000_000,
  options: 500,
  optionLabel: 200,
  selection: 10_000,
  path: 4096,
  pictureHead: 1024,
  picture: 16_777_216,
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

export type PageBox = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type PageTreeNode = {
  readonly node: number
  readonly role: string
  readonly name: string
  readonly states: readonly string[]
  readonly value: string | null
  readonly secret: boolean
  readonly parent: number | null
  /** The document a frame shows when only its own script can read it. */
  readonly frame?: string
}

export type PagePoint = { readonly x: number; readonly y: number }

export type PageProbe = {
  readonly kind: 'disabled' | 'select' | 'editable' | 'combobox' | 'other'
  readonly x: number
  readonly y: number
  /** What a click there would reach instead; absent when the way is clear, null when nothing is there. */
  readonly obscuredBy?: number | null
}

export type PageDirection = 'up' | 'down' | 'top' | 'bottom'

export type PageMeasure = {
  readonly y: number
  readonly width: number
  readonly height: number
  readonly clientHeight: number
  readonly totalHeight: number
}

export type PageCalm = {
  readonly blank: boolean
  readonly loading: boolean
  readonly busy: boolean
  readonly quietMs: number
}

/** What the driver asks of the script the host runs beside each page; points are in pixels of the viewport. */
export type PageScript = {
  document(): string
  tree(): readonly PageTreeNode[]
  alive(node: number): boolean
  origin(node: number): string | null
  probe(node: number): PageProbe | null
  take(node: number): boolean
  empty(): void
  typed(node: number, secret: boolean): void
  choose(node: number, option: string): boolean
  choiceOf(node: number, option: string): number | null
  scroll(direction: PageDirection, node: number | null): boolean
  reveal(node: number): boolean
  box(node: number): PageBox | null
  hit(x: number, y: number): number | (PagePoint & { readonly frame: string }) | null
  frames(): readonly string[]
  /** Where a point of such a frame is in this document's viewport, brought into view. */
  through(frame: string, x: number, y: number): Omit<PageProbe, 'kind'> | null
  text(node: number | null): string
  says(wanted: string): boolean
  canvasShare(): number
  challenge(): 'turnstile' | 'recaptcha' | 'hcaptcha' | null
  viewport(): PageMeasure
  calm(): PageCalm
}

export type HostInput =
  | { readonly act: 'move' | 'click'; readonly x: number; readonly y: number }
  | { readonly act: 'text'; readonly text: string }
  | { readonly act: 'key'; readonly key: string }

export type HostDestination =
  | { readonly url: string }
  | { readonly go: 'back' | 'forward' | 'reload' }

export type HostArrival = 'arrived' | 'failed' | 'unknown'

/** The answer of the person as the host takes it: files by where they are. */
export type HostSaid = Readonly<{
  text?: string
  index?: number
  value?: string
  paths?: readonly string[]
  path?: string
}>

export type HostPageCommand =
  | ({ readonly do: 'load'; readonly target: string } & HostDestination)
  | {
      readonly do: 'ask'
      readonly target: string
      readonly frame: string | null
      readonly method: keyof PageScript
      readonly args: readonly unknown[]
    }
  | ({ readonly do: 'input'; readonly target: string } & HostInput)
  | { readonly do: 'leaving' | 'facts' | 'halt'; readonly target: string }
  | ({ readonly do: 'picture'; readonly target: string; readonly scale: number } & PageBox)

export type HostCommand =
  | HostPageCommand
  | { readonly do: 'open'; readonly identity: string }
  | { readonly do: 'close'; readonly target: string }
  | { readonly do: 'forget'; readonly identity: string }
  | { readonly do: 'seat' }
  | { readonly do: 'watch'; readonly target: string; readonly width: number | null }
  | { readonly do: 'seen'; readonly target: string; readonly number: number }
  | { readonly do: 'attend'; readonly target: string; readonly attended: boolean }
  | { readonly do: 'use'; readonly target: string; readonly inputs: readonly PersonInput[] }
  | ({ readonly do: 'resize'; readonly target: string } & PageSize)
  | {
      readonly do: 'answer'
      readonly target: string
      readonly to: number
      readonly answer: HostSaid | null
    }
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

const NOTHING = [
  'close',
  'forget',
  'halt',
  'watch',
  'seen',
  'attend',
  'use',
  'resize',
  'answer',
  'import',
  'import-storage',
  'proxy',
] as const
type HostNothing = (typeof NOTHING)[number]

export type HostReply =
  | { readonly to: 'open'; readonly target: string }
  | { readonly to: 'seat'; readonly visible: number; readonly unmuted: number }
  | { readonly to: 'facts'; readonly url: string; readonly title: string }
  | { readonly to: HostNothing }
  | { readonly to: 'export'; readonly cookies: readonly BrowserCookie[] }
  | { readonly to: 'export-storage'; readonly origins: readonly BrowserStorageOrigin[] }
  | { readonly to: 'load'; readonly outcome: HostArrival }
  | { readonly to: 'ask'; readonly value: unknown }
  | { readonly to: 'input'; readonly known: boolean }
  | { readonly to: 'leaving'; readonly leaving: boolean }
  | { readonly to: 'picture'; readonly png: string }

export type HostRefusal = 'not-ready' | 'exiting' | 'failed'

export type HostAnswer =
  | { readonly ask: number; readonly reply: HostReply }
  | { readonly ask: number; readonly refused: HostRefusal }

export type HostEvent =
  | { readonly event: 'ready'; readonly protocol: number }
  | { readonly event: 'trip'; readonly which: HostTrip }
  | { readonly event: 'page'; readonly target: string; readonly happened: HostPageEvent }
  | { readonly event: 'live'; readonly target: string; readonly news: HostNews }
  | { readonly event: 'opened'; readonly target: string; readonly by: string }
  | { readonly event: 'cookies'; readonly identity: string }
  | { readonly event: 'storage'; readonly identity: string }

/** Where the agent points is known to the driver, and pictures come on a channel of their own. */
export type HostNews = Exclude<PageNews, { readonly kind: 'agent' | 'picture' }>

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

const identityOf = (fields: Fields) => text(fields.identity, HOST_LIMITS.identity)
const targetOf = (fields: Fields) => text(fields.target, HOST_LIMITS.target)
const having = <T, R>(value: T | undefined, make: (value: T) => R): R | undefined =>
  value === undefined ? undefined : make(value)

type Readers<K extends string, R> = Readonly<Record<K, (fields: Fields) => R | undefined>>

const byKind = <K extends string, R>(readers: Readers<K, R>, kind: unknown, fields: Fields) =>
  typeof kind === 'string' && Object.hasOwn(readers, kind) ? readers[kind as K](fields) : undefined

const REPLIES: Readers<HostReply['to'], HostReply> = {
  open: fields => having(targetOf(fields), target => ({ to: 'open', target })),
  ...(Object.fromEntries(NOTHING.map(to => [to, () => ({ to })])) as Readonly<
    Record<HostNothing, () => HostReply>
  >),
  seat: fields => {
    const visible = count(fields.visible)
    const unmuted = count(fields.unmuted)
    return visible === undefined || unmuted === undefined
      ? undefined
      : { to: 'seat', visible, unmuted }
  },
  facts: ({ url, title }) =>
    typeof url === 'string' && typeof title === 'string' ? { to: 'facts', url, title } : undefined,
  export: fields => {
    const cookies = readCookies(fields.cookies)
    return cookies === undefined ? undefined : { to: 'export', cookies }
  },
  'export-storage': fields => {
    const origins = readStorageOrigins(fields.origins)
    return origins === undefined ? undefined : { to: 'export-storage', origins }
  },
  load: ({ outcome }) =>
    outcome === 'arrived' || outcome === 'failed' || outcome === 'unknown'
      ? { to: 'load', outcome }
      : undefined,
  ask: fields => ('value' in fields ? { to: 'ask', value: fields.value } : undefined),
  input: ({ known }) => (typeof known === 'boolean' ? { to: 'input', known } : undefined),
  leaving: ({ leaving }) => (typeof leaving === 'boolean' ? { to: 'leaving', leaving } : undefined),
  picture: ({ png }) => (typeof png === 'string' ? { to: 'picture', png } : undefined),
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

const size = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const truth = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined

type Whole<T> = { readonly [K in keyof T]: T[K] | undefined }
/** The fields of a message when every one of them was read. */
const whole = <T extends object>(fields: Whole<T>): T | undefined =>
  Object.values(fields).includes(undefined) ? undefined : (fields as T)

const readPlace = (value: unknown): PagePlace | undefined => {
  const { x, y, width, height } = record(value) ?? {}
  return whole<PagePlace>({ x: size(x), y: size(y), width: size(width), height: size(height) })
}

type Option = { readonly label: string; readonly disabled: boolean }
function readOptions(value: unknown): readonly Option[] | undefined {
  if (!Array.isArray(value) || value.length > HOST_LIMITS.options) return undefined
  const options = value.map(each => {
    const { label, disabled } = record(each) ?? {}
    return whole<Option>({
      label: text(label, HOST_LIMITS.optionLabel),
      disabled: truth(disabled),
    })
  })
  return options.every(option => option !== undefined) ? options : undefined
}

type QuestionOf<K extends PageQuestion['kind']> = Extract<PageQuestion, { readonly kind: K }>

const said =
  <K extends 'alert' | 'confirm' | 'prompt'>(kind: K) =>
  (fields: Fields) =>
    whole<{ kind: K; message: string; given: string }>({
      kind,
      message: text(fields.message, HOST_LIMITS.message),
      given: text(fields.given, HOST_LIMITS.message),
    })

const QUESTIONS: Readers<PageQuestion['kind'], PageQuestion> = {
  alert: said('alert'),
  confirm: said('confirm'),
  prompt: said('prompt'),
  leave: () => ({ kind: 'leave' }),
  option: fields =>
    whole<QuestionOf<'option'>>({
      kind: 'option',
      place: readPlace(fields.place),
      options: readOptions(fields.options),
      chosen: size(fields.chosen),
    }),
  value: ({ place, type, value, min, max, step }) =>
    whole<QuestionOf<'value'>>({
      kind: 'value',
      place: readPlace(place),
      type: text(type, HOST_LIMITS.permission),
      value: text(value, HOST_LIMITS.permission),
      min: text(min, HOST_LIMITS.permission),
      max: text(max, HOST_LIMITS.permission),
      step: text(step, HOST_LIMITS.permission),
    }),
  menu: ({ place, text: chosen, edits, link, image }) => {
    const menu = whole<QuestionOf<'menu'>>({
      kind: 'menu',
      place: readPlace(place),
      text: text(chosen, HOST_LIMITS.selection),
      edits: truth(edits),
    })
    const to = text(link, HOST_LIMITS.url)
    const picture = text(image, HOST_LIMITS.url)
    return menu === undefined
      ? undefined
      : {
          ...menu,
          ...(to === undefined ? {} : { link: to }),
          ...(picture === undefined ? {} : { image: picture }),
        }
  },
  files: ({ several, directories }) =>
    whole<QuestionOf<'files'>>({
      kind: 'files',
      several: truth(several),
      directories: truth(directories),
    }),
  download: ({ name, bytes, url }) =>
    whole<QuestionOf<'download'>>({
      kind: 'download',
      name: text(name, HOST_LIMITS.fileName),
      bytes: count(bytes),
      url: text(url, HOST_LIMITS.url),
    }),
}

type NewsOf<K extends HostNews['kind']> = Extract<HostNews, { readonly kind: K }>

const NEWS: Readers<HostNews['kind'], HostNews> = {
  face: fields => {
    const { url, title, loading, back, forward, width, height } = record(fields.face) ?? {}
    const face = whole<PageFace>({
      url: text(url, HOST_LIMITS.url),
      title: text(title, HOST_LIMITS.title),
      loading: truth(loading),
      back: truth(back),
      forward: truth(forward),
      width: size(width),
      height: size(height),
    })
    return having(face, face => ({ kind: 'face', face }))
  },
  cursor: ({ cursor }) =>
    having(text(cursor, HOST_LIMITS.permission), cursor => ({ kind: 'cursor', cursor })),
  caret: ({ place }) =>
    place === null
      ? { kind: 'caret', place: null }
      : having(readPlace(place), place => ({ kind: 'caret', place })),
  asked: ({ ask, question }) => {
    const fields = record(question)
    return whole<NewsOf<'asked'>>({
      kind: 'asked',
      ask: count(ask),
      question: fields === undefined ? undefined : byKind(QUESTIONS, fields.kind, fields),
    })
  },
  settled: ({ ask }) => having(count(ask), ask => ({ kind: 'settled', ask })),
  copied: fields =>
    having(text(fields.text, HOST_LIMITS.copied), copied => ({ kind: 'copied', text: copied })),
  saved: fields =>
    whole<NewsOf<'saved'>>({
      kind: 'saved',
      path: text(fields.path, HOST_LIMITS.path),
      whole: truth(fields.whole),
    }),
  failed: ({ why }) => having(text(why, HOST_LIMITS.message), why => ({ kind: 'failed', why })),
  closed: () => ({ kind: 'closed' }),
}

function readHostNews(value: unknown): HostNews | undefined {
  const fields = record(value)
  return fields === undefined ? undefined : byKind(NEWS, fields.kind, fields)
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
  live: fields => {
    const target = targetOf(fields)
    const news = readHostNews(fields.news)
    return target === undefined || news === undefined ? undefined : { event: 'live', target, news }
  },
  opened: fields => {
    const target = targetOf(fields)
    const by = text(fields.by, HOST_LIMITS.target)
    return target === undefined || by === undefined ? undefined : { event: 'opened', target, by }
  },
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
  return reply === undefined ? { ask, refused: 'failed' } : { ask, reply }
}

type PictureHead = Omit<LivePicture, 'bytes'> & { readonly target: string }

function readPictureHead(bytes: Buffer): PictureHead | undefined {
  let fields: Fields | undefined
  try {
    fields = record(JSON.parse(bytes.toString('utf8')))
  } catch {
    return undefined
  }
  if (fields === undefined) return undefined
  const { codec } = fields
  return whole<PictureHead>({
    target: targetOf(fields),
    number: count(fields.number),
    codec: codec === null ? null : text(codec, HOST_LIMITS.permission),
    width: count(fields.width),
    height: count(fields.height),
  })
}

/** Hands on each picture of a stream: the length of its head, the length of its body, both in four bytes, then the two.
 * A stream that says a length no picture has can not be read any further and is let go. */
export function eachPicture(
  stream: Duplex,
  heard: (target: string, picture: LivePicture) => void,
): void {
  const LENGTHS = 8
  let parts: Buffer[] = []
  let held = 0
  let wanted = LENGTHS
  const read = (whole: Buffer): number | undefined => {
    const head = whole.readUInt32LE(0)
    const body = whole.readUInt32LE(4)
    if (head > HOST_LIMITS.pictureHead || body > HOST_LIMITS.picture) return undefined
    const end = LENGTHS + head + body
    if (whole.length < end) return end
    const known = readPictureHead(whole.subarray(LENGTHS, LENGTHS + head))
    if (known !== undefined) {
      const { target, ...picture } = known
      heard(target, { ...picture, bytes: new Uint8Array(whole.subarray(LENGTHS + head, end)) })
    }
    parts = whole.length === end ? [] : [whole.subarray(end)]
    held = whole.length - end
    return LENGTHS
  }
  stream.on('data', (chunk: Buffer) => {
    parts.push(chunk)
    held += chunk.length
    while (held >= wanted) {
      const next = read(Buffer.concat(parts))
      if (next === undefined) return void stream.destroy()
      wanted = next
    }
  })
}

/** Hands on each whole line of a stream as the JSON it holds; a line that holds none is dropped. */
export function eachMessage(stream: Duplex, heard: (message: unknown) => void): void {
  let pending: string[] = []
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    const lines = chunk.split('\n')
    const rest = lines.pop() ?? ''
    for (const line of lines) {
      const whole = pending.join('') + line
      pending = []
      try {
        heard(JSON.parse(whole))
      } catch {
        continue
      }
    }
    pending.push(rest)
  })
}
