import type {
  ImAccountView,
  ImBriefView,
  ImExchangeView,
  ImFoundView,
  ImMessageView,
  ImPlatformView,
  ImServiceView,
  imProtocol,
} from '@omne-harness/im-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

import type { LookWritten } from './looks.ts'

export type ImClient = ClientOf<typeof imProtocol>
export type Schedule = (delayMs: number, run: () => void) => () => void
export type ImDriverDeps = Readonly<{
  client: ImClient
  tenant: TenantId
  newId?: () => string
  schedule?: Schedule
  retryMs?: number
}>

export type Talk = Readonly<{
  messages: readonly ImMessageView[]
  before: string | null
  read: 'loading' | 'read' | 'unavailable'
}>
export type Briefs = Readonly<{
  list: readonly ImBriefView[]
  most: number
  model: string | null
}>
export type BriefWritten = Omit<ImBriefView, 'id' | 'target' | 'version' | 'looks'> &
  Readonly<{ version: string | null; looks?: readonly LookWritten[] }>
export type NotWritten =
  | 'changed'
  | 'empty'
  | 'too-long'
  | 'no-account'
  | 'no-workspace'
  | 'no-look'
  | 'denied'
  | 'not-done'
  | 'unknown'
export type Refused = 'no-brief' | 'cause-stands' | 'gone' | 'denied' | 'not-done' | 'unknown'
/** What was read last stays while it cannot be read anew. `moving`: the exchange a move of the person is on its way for. */
export type ImState = Readonly<{
  read: 'loading' | 'read' | 'unavailable'
  accounts: readonly ImAccountView[]
  platforms: readonly ImPlatformView[]
  exchanges: readonly ImExchangeView[]
  briefs: Briefs | null
  before: string | null
  talks: Readonly<Record<string, Talk>>
  moving: string | null
  refused: Readonly<{ exchange: string; why: Refused }> | null
  connecting: string | null
}>
export type Connected =
  | Readonly<{ kind: 'connected'; account: string }>
  | Readonly<{ kind: Exclude<Refused, 'no-brief' | 'cause-stands'> }>

const NOTHING: ImState = {
  read: 'loading',
  accounts: [],
  platforms: [],
  exchanges: [],
  briefs: null,
  before: null,
  talks: {},
  moving: null,
  refused: null,
  connecting: null,
}
const unsent = { outcome: 'unsent' } as const
const sent = <T>(call: () => Promise<T>): Promise<T | typeof unsent> =>
  Promise.resolve()
    .then(call)
    .catch(() => unsent)
const timeout: Schedule = (delayMs, run) => {
  const handle = setTimeout(run, delayMs)
  return () => clearTimeout(handle)
}
const failedAs = (outcome: string): Exclude<Refused, 'no-brief' | 'cause-stands'> => {
  if (outcome === 'denied') return 'denied'
  if (outcome === 'not-found') return 'gone'
  return outcome === 'unknown' || outcome === 'unsent' ? 'unknown' : 'not-done'
}

const briefsOf = ({
  briefs: list,
  most,
  model,
}: Readonly<{
  briefs: readonly ImBriefView[]
  most: number
  model: string | null
}>): Briefs => ({ list, most, model })

/** The IM of one tenant as the page holds it: read again whenever the server says it changed, and never guessed. */
export class ImDriver {
  #state: ImState = NOTHING
  readonly #deps: ImDriverDeps
  readonly #listeners = new Set<() => void>()
  #watching: AbortController | null = null
  #retry: (() => void) | null = null

  constructor(deps: ImDriverDeps) {
    this.#deps = deps
  }

  getState = (): ImState => this.#state

  /** Keeps the page fresh while somebody looks at it; the last one to let go stops the watching. */
  subscribe = (listener: () => void): (() => void) => {
    const own = () => listener()
    this.#listeners.add(own)
    if (this.#listeners.size === 1) void this.#watch()
    return () => {
      this.#listeners.delete(own)
      if (this.#listeners.size > 0) return
      this.#watching?.abort()
      this.#watching = null
      this.#retry?.()
      this.#retry = null
    }
  }

  async read(): Promise<void> {
    const { client, tenant } = this.#deps
    const [accounts, page, briefs] = await Promise.all([
      sent(() => client['read-accounts']({ tenant })),
      sent(() => client['list-exchanges']({ tenant, before: null })),
      sent(() => client['read-briefs']({ tenant })),
    ])
    if (accounts.outcome !== 'succeeded' || page.outcome !== 'succeeded')
      return this.#set({ read: 'unavailable' })
    const { exchanges, before } = page.body
    const latest = new Set(exchanges.map(({ id }) => id))
    const held = this.#state.exchanges
    const older = held.filter(({ id }) => !latest.has(id))
    // Whoever paged further back keeps what they see, as long as nothing can be missing in between.
    const hasOlder = before !== null && older.length > 0 && older.length < held.length
    this.#set({
      read: 'read',
      ...accounts.body,
      ...(briefs.outcome === 'succeeded' ? { briefs: briefsOf(briefs.body) } : {}),
      exchanges: hasOlder ? [...exchanges, ...older] : exchanges,
      before: hasOlder ? this.#state.before : before,
    })
    await Promise.all(Object.keys(this.#state.talks).map(id => this.showTalk(id)))
  }

  async readEarlier(): Promise<void> {
    const { before } = this.#state
    if (before === null) return
    const { client, tenant } = this.#deps
    const page = await sent(() => client['list-exchanges']({ tenant, before }))
    if (page.outcome !== 'succeeded') return this.#set({ read: 'unavailable' })
    const known = new Set(this.#state.exchanges.map(({ id }) => id))
    const more = page.body.exchanges.filter(({ id }) => !known.has(id))
    this.#set({ exchanges: [...this.#state.exchanges, ...more], before: page.body.before })
  }

  async showTalk(exchange: string, before: string | null = null): Promise<void> {
    const held = this.#state.talks[exchange] ?? { messages: [], before: null, read: 'loading' }
    this.#talk(exchange, held)
    const { client, tenant } = this.#deps
    const answer = await sent(() => client['read-exchange']({ tenant, exchange, before }))
    const now = this.#state.talks[exchange]
    if (now === undefined) return
    if (answer.outcome !== 'succeeded') return this.#talk(exchange, { ...now, read: 'unavailable' })
    const page = answer.body
    const known = new Set(page.messages.map(({ id }) => id))
    const others = now.messages.filter(({ id }) => !known.has(id))
    const isLatest = before === null
    this.#talk(exchange, {
      messages: isLatest ? [...others, ...page.messages] : [...page.messages, ...others],
      before: isLatest && others.length > 0 ? now.before : page.before,
      read: 'read',
    })
  }
  hideTalk(exchange: string): void {
    const { [exchange]: _gone, ...talks } = this.#state.talks
    this.#set({ talks })
  }

  async move(exchange: string, to: 'take-over' | 'hand-back'): Promise<void> {
    if (this.#state.moving !== null) return
    this.#set({ moving: exchange, refused: null })
    const { client, tenant } = this.#deps
    const answer = await sent(() => client[to]({ tenant, exchange }))
    if (answer.outcome === 'succeeded') {
      const moved = answer.body.exchange
      const exchanges = this.#state.exchanges.map(each => (each.id === exchange ? moved : each))
      return this.#set({ moving: null, exchanges })
    }
    const why = answer.outcome === 'conflict' ? answer.body.reason : failedAs(answer.outcome)
    this.#set({ moving: null, refused: { exchange, why } })
    await this.read()
  }

  async connect(platform: string): Promise<Connected> {
    this.#set({ connecting: platform })
    const { client, tenant, newId = () => crypto.randomUUID() } = this.#deps
    const operation = newId()
    const answer = await sent(() => client['connect-platform']({ tenant, platform, operation }))
    this.#set({ connecting: null })
    await this.read()
    if (answer.outcome === 'succeeded') return { kind: 'connected', account: answer.body.account }
    const made = this.#state.accounts.find(each => each.platform === platform)
    return made === undefined
      ? { kind: failedAs(answer.outcome) }
      : { kind: 'connected', account: made.account }
  }

  /** Null: it stands as written; else why it does not. */
  async writeBrief(written: BriefWritten): Promise<NotWritten | null> {
    const { client, tenant } = this.#deps
    return this.#settled(await sent(() => client['write-brief']({ tenant, ...written })))
  }
  async removeBrief({ id, version }: ImBriefView): Promise<NotWritten | null> {
    const { client, tenant } = this.#deps
    return this.#settled(await sent(() => client['remove-brief']({ tenant, id, version })))
  }
  async findWhom(name: string): Promise<readonly ImFoundView[] | null> {
    const { client, tenant } = this.#deps
    const answer = await sent(() => client['find-whom']({ tenant, name }))
    return answer.outcome === 'succeeded' ? answer.body.found : null
  }

  async readServices(): Promise<readonly ImServiceView[] | null> {
    const { client, tenant } = this.#deps
    const answer = await sent(() => client['read-services']({ tenant }))
    return answer.outcome === 'succeeded' ? answer.body.services : null
  }

  async #settled(
    answer: Readonly<{ outcome: string; body?: unknown }>,
  ): Promise<NotWritten | null> {
    await this.read()
    if (answer.outcome === 'succeeded') return null
    if (answer.outcome === 'conflict') {
      const { reason, look } = answer.body as Readonly<{ reason: NotWritten; look?: unknown }>
      return look === undefined ? reason : 'no-look'
    }
    const why = failedAs(answer.outcome)
    return why === 'gone' ? 'not-done' : why
  }

  async #watch(): Promise<void> {
    const controller = new AbortController()
    this.#watching = controller
    const { signal } = controller
    const { client, tenant, schedule = timeout, retryMs = 5_000 } = this.#deps
    let framed = false
    try {
      for await (const _frame of client.observe['observe-im']({ tenant }, { signal })) {
        if (signal.aborted) break
        framed = true
        await this.read()
      }
    } catch {
      // The frames are gone; the page reads once and tries again below.
    }
    if (signal.aborted || this.#watching !== controller) return
    if (!framed) await this.read()
    this.#retry = schedule(retryMs, () => {
      this.#retry = null
      if (this.#listeners.size > 0) void this.#watch()
    })
  }

  #talk(exchange: string, talk: Talk): void {
    this.#set({ talks: { ...this.#state.talks, [exchange]: talk } })
  }
  #set(change: Partial<ImState>): void {
    this.#state = { ...this.#state, ...change }
    for (const listener of this.#listeners) listener()
  }
}
