import { setImmediate as yieldTurn } from 'node:timers/promises'
import type {
  Access,
  AgentClock,
  AgentExecutionId,
  ExecutionRevision,
  Failure,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { AgentDependencies } from '../construction.ts'
import { diagnosticOf } from '../diagnostic.ts'
import {
  reconciliationDelayAt,
  reconciliationPacer,
  type ReconciliationPacer,
} from '../reconciliation.ts'

type Reads<P> = Pick<AgentDependencies<P, ContentBlock>, 'journal' | 'cards' | 'clock'>
type Waited = 'elapsed' | 'cancelled' | Failure

export const clockDefect = (error: unknown): Failure => ({
  kind: 'unavailable',
  owner: '@omne-harness/agent#defect',
  diagnostic: diagnosticOf(error),
})

/** Waits `ms` on the assembled clock: until its now plus `ms`. A clock that cannot tell the time answers its failure. */
export async function waitOn(clock: AgentClock, ms: number, signal: AbortSignal): Promise<Waited> {
  const now = await clock.now()
  if ('failure' in now) return now.failure
  const at = new Date(Date.parse(now.ok) + ms)
  if (!Number.isFinite(at.getTime()) || at.getUTCFullYear() > 9999)
    return {
      kind: 'unavailable',
      owner: 'agentClock',
      diagnostic: 'check time exceeds the UTC instant range',
    }
  const waited = await clock.waitUntil(at.toISOString(), signal)
  return 'failure' in waited ? waited.failure : waited.ok
}

/** How an idle drive waits: until the record moves, a person replies, it is poked, the fallback check is due or it ends. */
export class ChangeWait<P> {
  private readonly deps: Reads<P>
  private readonly access: Access<P>
  private readonly execution: AgentExecutionId
  private readonly pacer: ReconciliationPacer
  private readonly delaysMs: readonly number[]
  /** Whether each callee still holds the call it took: the check a quiet wait makes instead of a read. */
  private readonly held: () => Promise<boolean>
  private cursor: string | null = null
  private poked: (() => void) | null = null
  private missed = false
  awaitsPerson = false
  wakeAt: string | null = null
  revision: ExecutionRevision | null = null

  constructor(
    deps: Reads<P>,
    access: Access<P>,
    execution: AgentExecutionId,
    delaysMs: readonly number[],
    held: () => Promise<boolean>,
  ) {
    this.deps = deps
    this.access = access
    this.execution = execution
    this.pacer = reconciliationPacer(delaysMs)
    this.delaysMs = delaysMs
    this.held = held
  }

  private delay(): number {
    return this.revision === null
      ? reconciliationDelayAt(this.delaysMs, 0)
      : this.pacer.delayAt(this.revision)
  }

  poke(): void {
    if (this.poked === null) this.missed = true
    else this.poked()
  }

  async until(signal: AbortSignal): Promise<Failure | null> {
    if (signal.aborted) return null
    if (this.missed) {
      this.missed = false
      return null
    }
    const wait = new AbortController()
    const stop = () => wait.abort()
    let deaf = false
    let failed: Failure | null = null
    this.poked = stop
    signal.addEventListener('abort', stop, { once: true })
    // At each check the wait goes on while every callee still holds its call; it reads nothing.
    const checks = async (): Promise<Failure | null> => {
      for (;;) {
        const due = await this.due(wait.signal)
        if (due !== 'elapsed') return due === 'cancelled' ? null : due
        this.pacer.timerWoke()
        // A check due at once, as with a zero delay, still lets the process take a turn before the next.
        await yieldTurn()
        const held = await this.held().catch(() => false)
        if (!held || deaf || wait.signal.aborted) return null
      }
    }
    checks()
      .catch((error: unknown) => clockDefect(error))
      .then(failure => {
        failed = failure
        stop()
      })
    if (this.wakeAt !== null)
      this.deps.clock
        .waitUntil(this.wakeAt, wait.signal)
        .catch((error: unknown) => ({ failure: clockDefect(error) }))
        .then(waited => ('ok' in waited ? stop() : undefined))
    if (this.awaitsPerson) this.replied(wait).catch(() => undefined)
    try {
      const pages = this.deps.journal.output.events({
        ...this.access,
        execution: this.execution,
        after: this.cursor,
        signal: wait.signal,
      })
      let heard = false
      for await (const page of pages) {
        if (!('ok' in page) || page.ok.kind !== 'page') {
          deaf = true
          break
        }
        this.cursor = page.ok.next
        heard = page.ok.events.length > 0
        if (heard) break
      }
      // No news from the stream: wait for a check that finds a call let go, a poke or the end.
      if (!heard && !wait.signal.aborted)
        await new Promise(resolve => wait.signal.addEventListener('abort', resolve, { once: true }))
    } catch (error) {
      if (!wait.signal.aborted) throw error
    } finally {
      stop()
      signal.removeEventListener('abort', stop)
      this.poked = null
    }
    return failed
  }

  private due(signal: AbortSignal): Promise<Waited> {
    return waitOn(this.deps.clock, this.delay(), signal)
  }

  private async replied(wait: AbortController): Promise<void> {
    for await (const _ of this.deps.cards.changes({ ...this.access, signal: wait.signal }))
      return wait.abort()
  }
}
