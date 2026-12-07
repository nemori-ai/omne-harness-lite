import type { AgentProtocol, SessionLoopFrame } from '@omne-harness/agent-protocol'
import { defaultBackoff } from '@omne-harness/client-assembly'
import type { ClientOf } from '@omne-harness/sdk/core'
import { stepLoop, UNREAD, type LoopEvent, type LoopRead, type LoopView } from './loop-machine.ts'

export type AgentClient = ClientOf<AgentProtocol>
type Schedule = (ms: number, run: () => void) => () => void

export type LoopDriverDeps = Readonly<{
  client: AgentClient
  tenant: string
  session: string
  schedule?: Schedule
}>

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

  async #read(): Promise<void> {
    const { client, tenant, session } = this.#deps
    let answer: LoopRead
    try {
      answer = (await client['read-session-loop']({ tenant, session } as never)) as LoopRead
    } catch {
      answer = { outcome: 'uncertain' }
    }
    if (this.#watching !== null) this.dispatch({ kind: 'read', answer })
  }

  #open(): void {
    const controller = new AbortController()
    this.#watching = controller
    void this.#follow(controller)
  }

  async #follow(controller: AbortController): Promise<void> {
    const { client, tenant, session } = this.#deps
    const frames = client.observe['observe-session-loop']({ tenant, session } as never, {
      signal: controller.signal,
    })
    this.dispatch({ kind: 'opened' })
    try {
      for (;;) {
        const next = await frames.next()
        if (controller.signal.aborted) return
        if (next.done === true) {
          this.dispatch({ kind: 'ended', refused: next.value.kind === 'refused' })
          return
        }
        this.#attempt = 0
        this.dispatch({ kind: 'frame', frame: next.value as SessionLoopFrame })
      }
    } catch {
      if (!controller.signal.aborted) this.dispatch({ kind: 'ended', refused: false })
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
