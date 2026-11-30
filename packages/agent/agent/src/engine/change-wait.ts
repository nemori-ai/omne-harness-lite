import type { Access, AgentExecutionId, ExecutionRevision } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { AgentDependencies } from '../construction.ts'
import {
  reconciliationDelayAt,
  reconciliationPacer,
  type ReconciliationPacer,
} from '../loop/reconciliation.ts'

type Reads<P> = Pick<AgentDependencies<P, ContentBlock>, 'journal' | 'cards'>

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
  /** Whether a card is presented: a person's reply comes by the card port, not the record. */
  awaitsPerson = false
  /** The revision the drive last read: the check comes later while it does not move. */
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
    this.poked?.()
  }

  async until(signal: AbortSignal): Promise<void> {
    const wait = new AbortController()
    const stop = () => wait.abort()
    this.poked = stop
    signal.addEventListener('abort', stop, { once: true })
    let timer: ReturnType<typeof setTimeout> | undefined
    // At each check the wait goes on while every callee still holds its call; it reads nothing.
    const arm = () => {
      timer = setTimeout(() => {
        this.pacer.timerWoke()
        this.held().then(held => (held && !wait.signal.aborted ? arm() : stop()), stop)
      }, this.delay())
    }
    arm()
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
        if (!('ok' in page) || page.ok.kind !== 'page') break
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
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      this.poked = null
    }
  }

  private async replied(wait: AbortController): Promise<void> {
    for await (const _ of this.deps.cards.changes({ ...this.access, signal: wait.signal }))
      return wait.abort()
  }
}
