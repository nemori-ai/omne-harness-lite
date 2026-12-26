import { Worker } from 'node:worker_threads'
import type { WorkerCode } from '@omne-harness/sql-contract'
import { threadEntry } from './worker-code.ts'
import { THREAD_HEAP } from './thread-heap.ts'
import type {
  ReaderEnv,
  ReaderEnvelope,
  ReaderReply,
  ReaderRequest,
} from './worker/reader-protocol.ts'
import type { StatementDelta } from './worker/statements.ts'
import { WorkerExited } from './writer-client.ts'

type InFlight = {
  readonly seq: number
  readonly token: string
  settled: boolean
  readonly resolve: (reply: ReaderReply) => void
  readonly reject: (error: Error) => void
}

export class ReaderClient {
  readonly exited: Promise<void>
  readonly generation: number
  private readonly worker: Worker
  private current: InFlight | null = null
  private nextSeq = 1
  private ended = false
  private closeRequested = false

  constructor(
    env: ReaderEnv,
    onExit: () => void,
    onStatements: (deltas: readonly StatementDelta[]) => void = () => undefined,
    workerCode?: WorkerCode,
  ) {
    this.generation = env.generation
    const { url, argv } = threadEntry('reader', workerCode)
    this.worker = new Worker(url, {
      workerData: env,
      argv: [...argv],
      resourceLimits: THREAD_HEAP,
    })
    this.worker.on('message', (envelope: ReaderEnvelope) => {
      if (envelope.statements !== undefined) onStatements(envelope.statements)
      this.receive(envelope)
    })
    this.exited = new Promise(resolve => {
      this.worker.on('exit', () => {
        if (this.ended) return
        this.ended = true
        const waiting = this.current
        this.current = null
        if (waiting !== null && !waiting.settled) {
          waiting.settled = true
          waiting.reject(new WorkerExited('worker exited'))
        }
        onExit()
        resolve()
      })
      this.worker.on('error', () => undefined)
    })
  }

  receive(envelope: ReaderEnvelope): boolean {
    const waiting = this.current
    if (
      waiting === null ||
      waiting.settled ||
      envelope.generation !== this.generation ||
      envelope.seq !== waiting.seq ||
      envelope.token !== waiting.token
    )
      return false
    waiting.settled = true
    this.current = null
    waiting.resolve(envelope.reply)
    return true
  }

  call(request: ReaderRequest, token: string): Promise<ReaderReply> {
    if (this.ended) return Promise.reject(new WorkerExited('worker exited'))
    if (this.current !== null) return Promise.reject(new Error('request already in flight'))
    const seq = this.nextSeq
    this.nextSeq += 1
    return new Promise<ReaderReply>((resolve, reject) => {
      this.current = { seq, token, settled: false, resolve, reject }
      this.worker.postMessage({ generation: this.generation, seq, token, request })
    })
  }

  async close(): Promise<void> {
    if (!this.closeRequested && !this.ended) {
      this.closeRequested = true
      this.worker.postMessage({
        generation: this.generation,
        seq: this.nextSeq,
        token: 'close',
        request: { kind: 'close' },
      })
      this.nextSeq += 1
    }
    await this.exited
  }

  get hasExited(): boolean {
    return this.ended
  }
}
