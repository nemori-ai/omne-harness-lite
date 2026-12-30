import type { StatementDelta } from './worker/statements.ts'
import type {
  WalState,
  WorkerEnv,
  WorkerRequest,
  WriteSetNote,
  WriterMessage,
} from './worker/protocol.ts'
import type { WriterHome } from './writer-threads.ts'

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

type WriterEnv = Omit<WorkerEnv, 'closingFlag' | 'catalog'>

export class WriterClient {
  readonly exited: Promise<void>
  private readonly home: WriterHome
  private readonly generation: number
  private readonly waiting = new Map<number, Waiter>()
  private readonly closingFlag = new Int32Array(new SharedArrayBuffer(4))
  private nextId = 1
  private ended = false
  private closeRequested = false
  private readonly onWrite: (answered: Promise<unknown>) => void

  constructor(
    home: WriterHome,
    env: WriterEnv,
    onUnexpectedExit: () => void,
    onWalState: (state: WalState) => void = () => undefined,
    onWrite: (answered: Promise<unknown>) => void = () => undefined,
    onStatements: (deltas: readonly StatementDelta[]) => void = () => undefined,
    onWriteSet: (note: WriteSetNote) => void = () => undefined,
  ) {
    this.home = home
    this.onWrite = onWrite
    this.generation = env.generation
    const { promise, resolve } = Promise.withResolvers<void>()
    this.exited = promise
    const finish = (): void => {
      if (this.ended) return
      this.ended = true
      home.thread.leave(this.generation)
      for (const waiter of this.waiting.values()) waiter.reject(new WorkerExited('worker exited'))
      this.waiting.clear()
      if (!this.closeRequested) onUnexpectedExit()
      void home.left().then(resolve)
    }
    const hears = (message: WriterMessage): void => {
      if ('event' in message) {
        if (message.event === 'wal') onWalState(message.state)
        else if (message.event === 'read-began') this.waiting.get(message.id)?.began?.()
        else if (message.event === 'ended') finish()
        else onWriteSet(message.writeSet)
        return
      }
      if (message.statements !== undefined) onStatements(message.statements)
      if (message.writeSet !== undefined) onWriteSet(message.writeSet)
      const waiter = this.waiting.get(message.id)
      this.waiting.delete(message.id)
      waiter?.resolve(message.reply)
    }
    home.thread.settle(this.generation, { hears, fell: finish })
    const closingFlag = this.closingFlag.buffer as SharedArrayBuffer
    home.thread.tell({ attach: { ...env, closingFlag } })
  }

  /** `began` is called once a read starts: its code is loaded and nothing is before it any more. */
  request<T>(request: WorkerRequest, began?: () => void): Promise<T> {
    if (this.ended) return Promise.reject(new WorkerExited('worker exited'))
    const id = this.nextId
    this.nextId += 1
    const answered = new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: reply => resolve(reply as T), reject, began })
      this.home.thread.tell({ generation: this.generation, id, request })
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
