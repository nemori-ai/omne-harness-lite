import type { AgentProtocol } from '@omne-harness/agent-protocol'
import { defaultBackoff } from '@omne-harness/client-assembly'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf, ObservationEnd } from '@omne-harness/sdk/core'
import {
  stepLoop,
  UNREAD,
  type LoopEvent,
  type LoopRead,
  type LoopRefusal,
  type LoopView,
} from './loop-machine.ts'

export type AgentClient = ClientOf<AgentProtocol>
type FramesEnd = ObservationEnd<AgentProtocol['observations']['observe-session-loop']>
type Schedule = (ms: number, run: () => void) => () => void

export type LoopDriverDeps = Readonly<{
  client: AgentClient
  tenant: TenantId
  session: string
  schedule?: Schedule
}>

function refusalOf(end: FramesEnd): LoopRefusal | null {
  if (end.kind === 'refused')
    return end.outcome === 'denied' || end.outcome === 'not-found' ? end.outcome : null
  return end.kind === 'ended' && end.reason === 'denied' ? 'denied' : null
}

const timeout: Schedule = (ms, run) => {
  const handle = setTimeout(run, ms)
  return () => clearTimeout(handle)
}

/** Keeps one session's loop view while somebody watches it: frames as they come, a read when the basis changed, the frames again after a while when they end. */
export class LoopDriver {
  #view: LoopView = UNREAD
  #listeners = new Set<() => void>()
  #watching: AbortController | null = null
  #cancel: (() => void) | null = null
  #attempt = 0
  #reading = false
  #changedSince = false
  readonly #deps: LoopDriverDeps

  constructor(deps: LoopDriverDeps) {
    this.#deps = deps
  }

  get view(): LoopView {
    return this.#view
  }

  /** Watches while the returned function has not been called; the last one to stop stops the frames. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    if (this.#listeners.size === 1) this.#open()
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0) this.#close()
    }
  }

  dispatch(event: LoopEvent): void {
    const [view, effect] = stepLoop(this.#view, event)
    if (view !== this.#view) {
      this.#view = view
      for (const listener of this.#listeners) listener()
    }
    if (effect === 'read') void this.#read()
    if (effect === 'reopen') this.#reopenLater()
  }

  /** One read is out at a time; what changed while it was out is read by one more after it. */
  async #read(): Promise<void> {
    this.#changedSince = true
    if (this.#reading) return
    this.#reading = true
    try {
      while (this.#changedSince && this.#watching !== null) {
        this.#changedSince = false
        const answer = await this.#asked()
        if (this.#watching !== null) this.dispatch({ kind: 'read', answer })
      }
    } finally {
      this.#reading = false
    }
  }

  async #asked(): Promise<LoopRead> {
    const { client, tenant, session } = this.#deps
    try {
      return await client['read-session-loop']({ tenant, session })
    } catch {
      return { outcome: 'uncertain' }
    }
  }

  #open(): void {
    const controller = new AbortController()
    this.#watching = controller
    void this.#follow(controller)
  }

  async #follow(controller: AbortController): Promise<void> {
    const { client, tenant, session } = this.#deps
    const frames = client.observe['observe-session-loop'](
      { tenant, session },
      { signal: controller.signal },
    )
    this.dispatch({ kind: 'opened' })
    try {
      for (;;) {
        const next = await frames.next()
        if (controller.signal.aborted) return
        if (next.done === true) {
          this.dispatch({ kind: 'ended', refusal: refusalOf(next.value) })
          return
        }
        this.#attempt = 0
        this.dispatch({ kind: 'frame', frame: next.value })
      }
    } catch {
      if (!controller.signal.aborted) this.dispatch({ kind: 'ended', refusal: null })
    }
  }

  #reopenLater(): void {
    const schedule = this.#deps.schedule ?? timeout
    this.#cancel?.()
    this.#cancel = schedule(defaultBackoff.delayMs(this.#attempt), () => {
      this.#cancel = null
      if (this.#watching === null) return
      this.#attempt += 1
      this.#open()
    })
  }

  #close(): void {
    this.#watching?.abort()
    this.#watching = null
    this.#cancel?.()
    this.#cancel = null
  }
}
