import type {
  LongRunLineView,
  longRunProtocol,
  LongRunSaidView,
} from '@omne-harness/long-run-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type LongRunClient = ClientOf<typeof longRunProtocol>
export type Schedule = (delayMs: number, run: () => void) => () => void
export type LineDriverDeps = Readonly<{
  client: LongRunClient
  tenant: TenantId
  session: string
  newId?: () => string
  schedule?: Schedule
  retryMs?: number
}>

type Handoffs = Extract<
  Awaited<ReturnType<LongRunClient['open-line']>>,
  { outcome: 'succeeded' }
>['body']['handoffs']
export type Opened =
  | Readonly<{ kind: 'opened'; handoffs: Handoffs }>
  | Readonly<{ kind: 'archived' | 'not-a-conversation' | 'denied' | 'not-sent' | 'unknown' }>

export type SaidState = Readonly<{
  said: readonly LongRunSaidView[]
  before: number | null
  isReading: boolean
  failed: boolean
}>
/** `line` null: the conversation has none, or none is known of yet. While it cannot be read, what was read last stays. */
export type LineState = Readonly<{
  read: 'loading' | 'read' | 'unavailable'
  line: LongRunLineView | null
  said: SaidState | null
}>

const NOTHING_SAID: SaidState = { said: [], before: null, isReading: true, failed: false }
const unsent = { outcome: 'unsent' } as const
const sent = <T>(call: () => Promise<T>): Promise<T | typeof unsent> =>
  Promise.resolve()
    .then(call)
    .catch(() => unsent)
const timeout: Schedule = (delayMs, run) => {
  const handle = setTimeout(run, delayMs)
  return () => clearTimeout(handle)
}

/** The book of one conversation as the page holds it: read again whenever the server says it changed, and never guessed. */
export class LineDriver {
  #state: LineState = { read: 'loading', line: null, said: null }
  readonly #deps: LineDriverDeps
  readonly #where: Readonly<{ tenant: TenantId; session: string }>
  readonly #listeners = new Set<() => void>()
  #holders = 0
  #watching: AbortController | null = null
  #retry: (() => void) | null = null

  constructor(deps: LineDriverDeps) {
    this.#deps = deps
    this.#where = { tenant: deps.tenant, session: deps.session }
  }

  getState = (): LineState => this.#state
  isHeld = (): boolean => this.#holders > 0

  /** Keeps the book fresh while somebody listens; the last one to let go stops the watching. */
  subscribe = (listener: () => void): (() => void) => {
    const own = () => listener()
    this.#listeners.add(own)
    this.#holders += 1
    if (this.#holders === 1) void this.#watch()
    return () => {
      if (!this.#listeners.delete(own)) return
      this.#holders -= 1
      if (this.#holders > 0) return
      this.#watching?.abort()
      this.#watching = null
      this.#retry?.()
      this.#retry = null
    }
  }

  async open(): Promise<Opened> {
    const operation = (this.#deps.newId ?? (() => crypto.randomUUID()))()
    const body = { ...this.#where, operation }
    const answer = await sent(() => this.#deps.client['open-line'](body as never))
    const opened = openedOf(answer)
    await this.read()
    // An answer that was lost is settled by what stands now.
    return opened.kind === 'unknown' && this.#state.line !== null
      ? { kind: 'opened', handoffs: 'unknown' }
      : opened
  }

  async read(): Promise<void> {
    const answer = await sent(() => this.#deps.client['read-line'](this.#where as never))
    if (answer.outcome !== 'succeeded') return this.#set({ read: 'unavailable' })
    this.#set({ read: 'read', line: answer.body.line })
    if (this.#state.said !== null) await this.#readSaid(null)
  }

  /** The latest words; what was read before them stays below as far as it was read. */
  showSaid = (): Promise<void> =>
    this.#state.said === null ? this.#readSaid(null) : Promise.resolve()
  showEarlier = (): Promise<void> => {
    const { said } = this.#state
    return said === null || said.before === null || said.isReading
      ? Promise.resolve()
      : this.#readSaid(said.before)
  }

  async #readSaid(before: number | null): Promise<void> {
    const held = this.#state.said ?? NOTHING_SAID
    this.#set({ said: { ...held, isReading: true } })
    const body = { ...this.#where, before }
    const answer = await sent(() => this.#deps.client['list-said'](body as never))
    const now = this.#state.said ?? NOTHING_SAID
    if (answer.outcome !== 'succeeded')
      return this.#set({ said: { ...now, isReading: false, failed: true } })
    const page = answer.body
    const known = new Set(page.said.map(({ id }) => id))
    const others = now.said.filter(({ id }) => !known.has(id))
    const isLatest = before === null
    const said = isLatest ? [...page.said, ...others] : [...others, ...page.said]
    this.#set({
      said: {
        said,
        before: isLatest && others.length > 0 ? now.before : page.before,
        isReading: false,
        failed: false,
      },
    })
  }

  /** Reads at each frame; when the frames end while somebody still listens, opens them again after a while. */
  async #watch(): Promise<void> {
    const controller = new AbortController()
    this.#watching = controller
    const { signal } = controller
    let framed = false
    try {
      const frames = this.#deps.client.observe['observe-line'](this.#where as never, { signal })
      for await (const _frame of frames) {
        if (signal.aborted) break
        framed = true
        await this.read()
      }
    } catch {
      // The frames are gone; the page reads once and tries again below.
    }
    if (signal.aborted || this.#watching !== controller) return
    if (!framed) await this.read()
    this.#retry = (this.#deps.schedule ?? timeout)(this.#deps.retryMs ?? 5_000, () => {
      this.#retry = null
      if (this.#holders > 0) void this.#watch()
    })
  }

  #set(change: Partial<LineState>): void {
    this.#state = { ...this.#state, ...change }
    for (const listener of this.#listeners) listener()
  }
}

type OpenAnswer = Awaited<ReturnType<LongRunClient['open-line']>> | typeof unsent
function openedOf(answer: OpenAnswer): Opened {
  switch (answer.outcome) {
    case 'succeeded':
      return { kind: 'opened', handoffs: answer.body.handoffs }
    case 'conflict':
      return { kind: answer.body.reason }
    case 'denied':
      return { kind: 'denied' }
    case 'unknown':
    case 'unsent':
      return { kind: 'unknown' }
    default:
      return { kind: 'not-sent' }
  }
}
