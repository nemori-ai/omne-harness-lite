import { Worker } from 'node:worker_threads'
import { threadEntry } from './worker-code.ts'
import { THREAD_HEAP } from './thread-heap.ts'
import type { StatementDelta } from './worker/statements.ts'
import type {
  WalState,
  WorkerEnv,
  WorkerEnvelope,
  WorkerEvent,
  WorkerRequest,
  WriteSetNote,
} from './worker/protocol.ts'

export class WorkerExited extends Error {}

/** The caller stops observing after `ms`; the request ends only with the reply or the Worker exit,
 *  so what it holds goes back with that, never with the observation. */
export async function observeReply<T>(
  send: () => Promise<T>,
  ms: number,
  expire: () => void,
): Promise<T> {
  const observation = setTimeout(expire, ms)
  try {
    return await send()
  } finally {
    clearTimeout(observation)
  }
}

type Waiter = Readonly<{
  resolve(reply: unknown): void
  reject(error: Error): void
  began?: (() => void) | undefined
}>

const MAY_WRITE: ReadonlySet<WorkerRequest['kind']> = new Set(['open', 'register_batch', 'commit'])

export class WriterClient {
  readonly exited: Promise<void>
  private readonly worker: Worker
  private readonly generation: number
  private readonly waiting = new Map<number, Waiter>()
  private readonly closingFlag = new Int32Array(new SharedArrayBuffer(4))
  private nextId = 1
  private ended = false
  private closeRequested = false
  private readonly onWrite: (answered: Promise<unknown>) => void

  constructor(
    env: Omit<WorkerEnv, 'closingFlag'>,
    onUnexpectedExit: () => void,
    onWalState: (state: WalState) => void = () => undefined,
    onWrite: (answered: Promise<unknown>) => void = () => undefined,
    onStatements: (deltas: readonly StatementDelta[]) => void = () => undefined,
    onWriteSet: (note: WriteSetNote) => void = () => undefined,
  ) {
    this.onWrite = onWrite
    this.generation = env.generation
    const workerData: WorkerEnv = {
      ...env,
      closingFlag: this.closingFlag.buffer as SharedArrayBuffer,
    }
    const { url, argv } = threadEntry('writer', env.catalog.workerCode)
    this.worker = new Worker(url, { workerData, argv: [...argv], resourceLimits: THREAD_HEAP })
    this.worker.on('message', (envelope: WorkerEnvelope | WorkerEvent) => {
      if (envelope.generation !== this.generation) return
      if ('event' in envelope) {
        if (envelope.event === 'wal') onWalState(envelope.state)
        else if (envelope.event === 'read-began') this.waiting.get(envelope.id)?.began?.()
        else onWriteSet(envelope.writeSet)
        return
      }
      if (envelope.statements !== undefined) onStatements(envelope.statements)
      if (envelope.writeSet !== undefined) onWriteSet(envelope.writeSet)
      const waiter = this.waiting.get(envelope.id)
      this.waiting.delete(envelope.id)
      waiter?.resolve(envelope.reply)
    })
    this.exited = new Promise(resolve => {
      const finish = (): void => {
        if (this.ended) return
        this.ended = true
        for (const waiter of this.waiting.values()) waiter.reject(new WorkerExited('worker exited'))
        this.waiting.clear()
        if (!this.closeRequested) onUnexpectedExit()
        resolve()
      }
      this.worker.on('exit', finish)
      this.worker.on('error', () => undefined)
    })
  }

  /** `began` is called once a read starts: its code is loaded and nothing is before it any more. */
  request<T>(request: WorkerRequest, began?: () => void): Promise<T> {
    if (this.ended) return Promise.reject(new WorkerExited('worker exited'))
    const id = this.nextId
    this.nextId += 1
    const answered = new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: reply => resolve(reply as T), reject, began })
      this.worker.postMessage({ id, request })
    })
    if (MAY_WRITE.has(request.kind)) this.onWrite(answered)
    return answered
  }

  markClosing(): void {
    Atomics.store(this.closingFlag, 0, 1)
  }

  async close(): Promise<void> {
    this.closeRequested = true
    this.markClosing()
    if (!this.ended) await this.request({ kind: 'close' }).catch(() => undefined)
    await this.exited
  }

  get hasExited(): boolean {
    return this.ended
  }
}
