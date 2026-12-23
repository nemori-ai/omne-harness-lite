import type { ServerResponse } from 'node:http'
import { OPEN_GATE, type OutboundGate } from '../pipeline/answer.ts'
import type { Clock } from '../settle/settle.ts'

const HEARTBEAT = ': heartbeat\n\n'
const END = Symbol('end')
const HEADERS = Symbol('headers')
type Chunk =
  | Readonly<{ text: string; frameBytes: number; free: boolean }>
  | typeof END
  | typeof HEADERS
const encoder = new TextEncoder()

export class SseStream {
  readonly #res: ServerResponse
  readonly #heartbeatMs: number
  readonly #clock: Clock
  readonly #pass: OutboundGate
  readonly #queue: Chunk[] = []
  readonly #closeListeners: (() => void)[] = []
  readonly #writtenWaiters: (() => void)[] = []
  #writing = false
  #opened = false
  #ending = false
  #closed = false
  #cancelHeartbeat: (() => void) | undefined
  #queuedFrameBytes = 0
  readonly finished: Promise<void>
  #resolveFinished: () => void = () => {}

  constructor(
    res: ServerResponse,
    heartbeatMs: number,
    clock: Clock,
    pass: OutboundGate = OPEN_GATE,
  ) {
    this.#res = res
    this.#heartbeatMs = heartbeatMs
    this.#clock = clock
    this.#pass = pass
    this.finished = new Promise(resolve => {
      this.#resolveFinished = resolve
    })
    // A client that left earlier already emitted `close`; a listener added now would never fire.
    // So the stream starts closed: a registration on it releases at once and no heartbeat is armed.
    if (res.destroyed || res.writableEnded || res.socket?.destroyed === true) this.#onClosed()
    else res.once('close', () => this.#onClosed())
  }

  get closed(): boolean {
    return this.#closed
  }

  get queuedFrameBytes(): number {
    return this.#queuedFrameBytes
  }

  written(): Promise<void> {
    if (this.#closed || this.#queuedFrameBytes === 0) return Promise.resolve()
    return new Promise(resolve => this.#writtenWaiters.push(resolve))
  }

  open(status: number, firstEvent?: string, headers: Readonly<Record<string, string>> = {}): void {
    if (this.#opened) throw new TypeError('server-entry: SSE stream opened twice')
    this.#opened = true
    if (this.#closed) return
    this.#res.writeHead(status, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    })
    if (firstEvent !== undefined) {
      this.#event(firstEvent)
      return
    }
    this.#enqueue(HEADERS)
  }

  /** `free`: it does not wait at the gate; what was given before it still goes first. */
  event(text: string, free = false): void {
    if (!this.#opened) throw new TypeError('server-entry: SSE event before the first event')
    this.#event(text, free)
  }

  end(): void {
    if (this.#ending) return
    this.#ending = true
    this.#enqueue(END)
  }

  onClose(listener: () => void): void {
    if (this.#closed) listener()
    else this.#closeListeners.push(listener)
  }

  #event(text: string, free = false): void {
    const chunk = `data: ${text}\n\n`
    this.#enqueue({ text: chunk, frameBytes: encoder.encode(chunk).byteLength, free })
  }

  #enqueue(chunk: Chunk): void {
    if (this.#closed) return
    if (chunk !== END && chunk !== HEADERS) this.#queuedFrameBytes += chunk.frameBytes
    this.#queue.push(chunk)
    this.#pump()
  }

  #pump(): void {
    if (this.#writing || this.#closed) return
    const next = this.#queue.shift()
    if (next === undefined) return
    this.#clearHeartbeat()
    this.#writing = true
    const pass = next !== END && next !== HEADERS && next.free ? OPEN_GATE : this.#pass
    void pass().then(
      () => this.#write(next),
      () => this.#res.destroy(),
    )
  }

  #write(next: Chunk): void {
    if (this.#closed) return
    if (next === END) {
      this.#res.end(() => this.#onClosed())
      return
    }
    const written = (frameBytes: number): void => {
      this.#writing = false
      if (this.#closed) return
      this.#queuedFrameBytes -= frameBytes
      if (this.#queuedFrameBytes === 0) this.#settleWritten()
      this.#armHeartbeat()
      this.#pump()
    }
    if (next === HEADERS) {
      this.#res.flushHeaders()
      written(0)
      return
    }
    this.#res.write(next.text, () => written(next.frameBytes))
  }

  #armHeartbeat(): void {
    this.#clearHeartbeat()
    if (this.#queue.length > 0 || this.#ending) return
    this.#cancelHeartbeat = this.#clock.schedule(this.#heartbeatMs, () => {
      this.#cancelHeartbeat = undefined
      this.#enqueue({ text: HEARTBEAT, frameBytes: 0, free: false })
    })
  }

  #clearHeartbeat(): void {
    this.#cancelHeartbeat?.()
    this.#cancelHeartbeat = undefined
  }

  #settleWritten(): void {
    for (const resolve of this.#writtenWaiters.splice(0)) resolve()
  }

  #onClosed(): void {
    if (this.#closed) return
    this.#closed = true
    this.#clearHeartbeat()
    this.#queue.length = 0
    this.#queuedFrameBytes = 0
    this.#settleWritten()
    this.#resolveFinished()
    const listeners = this.#closeListeners.splice(0)
    for (const listener of listeners) listener()
  }
}
