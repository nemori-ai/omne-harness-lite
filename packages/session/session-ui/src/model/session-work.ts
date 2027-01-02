import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused } from './notices.ts'
import { notSent } from './session-driver.ts'
import type { Words } from './waiting-words.ts'
import { sameReading } from './same-reading.ts'

type Client = Pick<
  ClientOf<SessionProtocol>,
  'read-pending' | 'read-waiting-calls' | 'take-back-input'
>
type Succeeded<K extends keyof Client> = Extract<
  Awaited<ReturnType<Client[K]>>,
  { outcome: 'succeeded' }
>['body']
export type QueuedInput = Succeeded<'read-pending'>['inputs'][number]
export type WaitingCallItem = Succeeded<'read-waiting-calls'>['calls'][number]

/** What Session answered last, or why it could not be read. Unreadable is never shown as none. */
export type WorkRead<T> =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'read'; items: readonly T[]; more: boolean }>
  | Readonly<{ kind: 'unreadable'; outcome: string }>

/** What came of taking words back; the words themselves while the person may still want them. */
export type TakeBackNote = Readonly<{ text: string; words: Words | null }>

export type SessionWork = Readonly<{
  pending: WorkRead<QueuedInput>
  calls: WorkRead<WaitingCallItem>
  note: TakeBackNote | null
}>

export const UNREAD_WORK: SessionWork = {
  pending: { kind: 'unread' },
  calls: { kind: 'unread' },
  note: null,
}

const TAKEN_BACK = '收回了一句话。'
const NOT_TAKEN_BACK: Readonly<Record<string, string>> = {
  conflict: '这句话已经被读到了，收不回来。',
  archived: '会话已经归档，没有要收回的话。',
  unknown: '不知道收回没有，可以再收一次。',
  unavailable: '连不上服务，没有收回。',
}

const PAGE_LIMIT = 20

type Entry = {
  work: SessionWork
  asked: Record<'pending' | 'calls', number>
  listeners: Set<() => void>
}

type Outcome = Readonly<{ outcome: string }>
type Success<A extends Outcome> = Extract<A, { outcome: 'succeeded' }>

const succeeded = <A extends Outcome>(answer: A): answer is Success<A> =>
  answer.outcome === 'succeeded'

function readOf<A extends Outcome, T>(
  answer: A,
  items: (answer: Success<A>) => Readonly<{ items: readonly T[]; more: boolean }>,
): WorkRead<T> {
  return succeeded(answer)
    ? { kind: 'read', ...items(answer) }
    : { kind: 'unreadable', outcome: answer.outcome }
}

const idsOf = (pending: SessionWork['pending']): readonly string[] | null =>
  pending.kind === 'read' ? pending.items.map(item => item.input) : null

const keyOf = (tenant: string, session: string): string => `${tenant}\u0000${session}`

// Session is the authority: this keeps what its two reads answered, and the newest read wins.
export class SessionWorkStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): SessionWork {
    return this.entries.get(keyOf(tenant, session))?.work ?? UNREAD_WORK
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = keyOf(tenant, session)
    const entry = this.entries.get(key) ?? {
      work: UNREAD_WORK,
      asked: { pending: 0, calls: 0 },
      listeners: new Set(),
    }
    this.entries.set(key, entry)
    entry.listeners.add(listener)
    return () => {
      entry.listeners.delete(listener)
      if (entry.listeners.size === 0) this.entries.delete(key)
    }
  }

  /** Asks for words back, says what came of it, and reads again; `words` are kept for the person when it worked. */
  async takeBack(
    tenant: string,
    session: string,
    input: string,
    words: Words | null,
  ): Promise<boolean> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return false
    const { outcome } = await notSent(() =>
      this.client['take-back-input']({ tenant: owner, session, input }),
    )
    const taken = outcome === 'succeeded'
    this.say(tenant, session, {
      text: taken ? TAKEN_BACK : (NOT_TAKEN_BACK[outcome] ?? refused(outcome, '').text),
      words: taken ? words : null,
    })
    await this.readQueue(tenant, session)
    return taken
  }

  /** The words are back in the composer: nothing is left to say of them. */
  forget(tenant: string, session: string): void {
    this.say(tenant, session, null)
  }

  private say(tenant: string, session: string, note: TakeBackNote | null): void {
    const entry = this.entries.get(keyOf(tenant, session))
    if (entry === undefined) return
    entry.work = { ...entry.work, note }
    for (const listener of entry.listeners) listener()
  }

  async readQueue(tenant: string, session: string): Promise<void> {
    await this.reading(tenant, session, 'pending', async target => {
      const body = { ...target, after: null, limit: PAGE_LIMIT }
      const answer = await notSent(() => this.client['read-pending'](body))
      const pending = readOf(answer, ({ body: page }) => ({
        items: page.inputs,
        more: page.next !== null,
      }))
      return work => {
        // Words sent since are what the person is at now: what became of the ones before is old news.
        const known = idsOf(work.pending)
        const newer = known !== null && (idsOf(pending) ?? []).some(input => !known.includes(input))
        return { ...work, pending, note: newer ? null : work.note }
      }
    })
  }

  async readCalls(tenant: string, session: string): Promise<void> {
    await this.reading(tenant, session, 'calls', async target => {
      const answer = await notSent(() => this.client['read-waiting-calls'](target))
      const calls = readOf(answer, ({ body }) => ({ items: body.calls, more: false }))
      return work => ({ ...work, calls })
    })
  }

  private async reading(
    tenant: string,
    session: string,
    what: keyof Entry['asked'],
    ask: (
      target: Readonly<{ tenant: TenantId; session: string }>,
    ) => Promise<(work: SessionWork) => SessionWork>,
  ): Promise<void> {
    const entry = this.entries.get(keyOf(tenant, session))
    const owner = readTenantText(tenant)
    if (entry === undefined || owner === undefined) return
    entry.asked[what] += 1
    const token = entry.asked[what]
    const told = await ask({ tenant: owner, session })
    if (entry.asked[what] !== token || this.entries.get(keyOf(tenant, session)) !== entry) return
    const work = told(entry.work)
    if (sameReading(entry.work, work)) return
    entry.work = work
    for (const listener of entry.listeners) listener()
  }
}
