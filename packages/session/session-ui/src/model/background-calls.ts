import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-background-calls' | 'stop-call'>
type Answered = Extract<
  Awaited<ReturnType<Client['list-background-calls']>>,
  { outcome: 'succeeded' }
>['body']
export type BackgroundCallItem = Answered['calls'][number]

/** What the pane shows: the list as Session answered it last, or why it could not be read. */
export type BackgroundCallsView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'listed'; calls: readonly BackgroundCallItem[] }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** Calls of the session are in the background, as the list was last read. */
export const hasCalls = (view: BackgroundCallsView): boolean =>
  view.kind === 'listed' && view.calls.length > 0

// What a stop that did not land says, in words: a result nobody knows is said as such, never as a stop.
const STOP_SAID: Readonly<Record<string, string>> = {
  unknown: '不知道停没停下，可以再停一次。',
  unavailable: '连不上服务，停止没有发出去。',
}

type Entry = {
  view: BackgroundCallsView
  withdrawn: ReadonlySet<string>
  listeners: Set<() => void>
  timer: number | null
}

const NONE: ReadonlySet<string> = new Set()

// The calls whose result archiving withdrew; the same set while the answer names the same calls.
function withdrawnOf(answer: Answered, before: ReadonlySet<string>): ReadonlySet<string> {
  const calls = (answer.settled ?? []).flatMap(item =>
    item.settlement === 'withdrawn' ? [item.producer.call] : [],
  )
  const same = calls.length === before.size && calls.every(call => before.has(call))
  return same ? before : new Set(calls)
}

// One poll per session while anything shows it; Session is the authority, this keeps a projection.
export class BackgroundCallsStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client
  private readonly every: number

  constructor(client: Client, every = 2000) {
    this.client = client
    this.every = every
  }

  read(tenant: string, session: string): BackgroundCallsView {
    return this.entries.get(`${tenant}\u0000${session}`)?.view ?? { kind: 'unread' }
  }

  /** The calls of the session whose result archiving withdrew, by call reference, as last read. */
  withdrawn(tenant: string, session: string): ReadonlySet<string> {
    return this.entries.get(`${tenant}\u0000${session}`)?.withdrawn ?? NONE
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = `${tenant}\u0000${session}`
    const entry = this.entries.get(key) ?? {
      view: { kind: 'unread' },
      withdrawn: NONE,
      listeners: new Set(),
      timer: null,
    }
    this.entries.set(key, entry)
    entry.listeners.add(listener)
    if (entry.timer === null) {
      void this.refresh(tenant, session)
      entry.timer = window.setInterval(() => void this.refresh(tenant, session), this.every)
    }
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size > 0 || entry.timer === null) return
      window.clearInterval(entry.timer)
      this.entries.delete(key)
    }
  }

  async refresh(tenant: string, session: string): Promise<void> {
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() => this.client['list-background-calls']({ tenant: owner, session }))
    const entry = this.entries.get(`${tenant}\u0000${session}`)
    if (entry === undefined) return
    entry.view =
      answer.outcome === 'succeeded'
        ? { kind: 'listed', calls: answer.body.calls }
        : { kind: 'unreadable', reason: answer.outcome }
    if (answer.outcome === 'succeeded') entry.withdrawn = withdrawnOf(answer.body, entry.withdrawn)
    for (const listener of entry.listeners) listener()
  }

  /** What came of a stop: null when it was taken, the row then says it stops; otherwise why not. */
  async stop(tenant: string, session: string, call: BackgroundCallItem): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `停止没有送达：${TENANT_UNREAD}`
    const answer = await notSent(() =>
      this.client['stop-call']({
        tenant: owner,
        session,
        controlId: crypto.randomUUID(),
        producer: call.producer,
      }),
    )
    await this.refresh(tenant, session)
    if (answer.outcome === 'succeeded') return null
    return STOP_SAID[answer.outcome] ?? refused(answer.outcome, '停止没有送达：').text
  }
}
