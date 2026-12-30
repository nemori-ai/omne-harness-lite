import { Worker } from 'node:worker_threads'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { THREAD_HEAP } from './thread-heap.ts'
import { threadEntry } from './worker-code.ts'
import type { ToWriterThread, WriterMessage, WriterThreadData } from './worker/protocol.ts'

export type ThreadTenant = Readonly<{
  hears(message: WriterMessage): void
  fell(): void
}>

/** One thread and the writers that live on it. A writer leaves alone; a thread that falls takes all of its own along. */
export class WriterThread {
  readonly exited: Promise<void>
  readonly #worker: Worker
  readonly #writers = new Map<number, ThreadTenant>()
  #gone = false

  constructor(catalog: SqlMaterialCatalog) {
    const { url, argv } = threadEntry('writer', catalog.workerCode)
    const workerData: WriterThreadData = { catalog }
    this.#worker = new Worker(url, { workerData, argv: [...argv], resourceLimits: THREAD_HEAP })
    this.#worker.on('message', (message: WriterMessage) => this.hears(message))
    this.#worker.on('error', () => undefined)
    this.exited = new Promise(resolve => {
      this.#worker.on('exit', () => {
        this.#gone = true
        const fallen = [...this.#writers.values()]
        this.#writers.clear()
        for (const writer of fallen) writer.fell()
        resolve()
      })
    })
  }

  get gone(): boolean {
    return this.#gone
  }

  get writers(): number {
    return this.#writers.size
  }

  settle(generation: number, writer: ThreadTenant): void {
    this.#writers.set(generation, writer)
  }

  leave(generation: number): void {
    this.#writers.delete(generation)
  }

  hears(message: WriterMessage): void {
    this.#writers.get(message.generation)?.hears(message)
  }

  tell(message: ToWriterThread): void {
    this.#worker.postMessage(message)
  }

  async end(): Promise<void> {
    if (!this.#gone) await this.#worker.terminate()
    await this.exited
  }
}

export type WriterHome = Readonly<{
  thread: WriterThread
  left(): Promise<void>
}>

export function ownThread(catalog: SqlMaterialCatalog): WriterHome {
  const thread = new WriterThread(catalog)
  return { thread, left: () => thread.end() }
}

type ThreadRoom = Readonly<{ mayGrow(): boolean; ended(): void }>

/** The threads that writers of single-owner domains share: a new writer starts one while there may be more, else it joins
 *  the thread with the fewest; the first is always started. One nobody lives on ends once empty for `idleMs`; 0 keeps it. */
export class SharedThreads {
  readonly #catalog: SqlMaterialCatalog
  readonly #room: ThreadRoom
  readonly #idleMs: number
  readonly #threads = new Map<WriterThread, NodeJS.Timeout | undefined>()

  constructor(catalog: SqlMaterialCatalog, idleMs: number, room: ThreadRoom) {
    this.#catalog = catalog
    this.#room = room
    this.#idleMs = idleMs
  }

  count(): number {
    return this.#threads.size
  }

  home(): WriterHome {
    const thread = this.#roomiest() ?? this.#started()
    clearTimeout(this.#threads.get(thread))
    this.#threads.set(thread, undefined)
    return {
      thread,
      left: () => {
        this.#restIfEmpty(thread)
        return Promise.resolve()
      },
    }
  }

  async close(): Promise<void> {
    for (const timer of this.#threads.values()) clearTimeout(timer)
    await Promise.all([...this.#threads.keys()].map(thread => thread.end()))
  }

  #roomiest(): WriterThread | undefined {
    const [best] = [...this.#threads.keys()]
      .filter(thread => !thread.gone)
      .sort((left, right) => left.writers - right.writers)
    return best !== undefined && best.writers > 0 && this.#room.mayGrow() ? undefined : best
  }

  #started(): WriterThread {
    const thread = new WriterThread(this.#catalog)
    this.#threads.set(thread, undefined)
    void thread.exited.then(() => {
      clearTimeout(this.#threads.get(thread))
      this.#threads.delete(thread)
      this.#room.ended()
    })
    return thread
  }

  #restIfEmpty(thread: WriterThread): void {
    if (thread.gone || thread.writers > 0 || this.#idleMs === 0) return
    clearTimeout(this.#threads.get(thread))
    const timer = setTimeout(() => {
      if (thread.writers === 0) void thread.end()
    }, this.#idleMs)
    timer.unref()
    this.#threads.set(thread, timer)
  }
}
