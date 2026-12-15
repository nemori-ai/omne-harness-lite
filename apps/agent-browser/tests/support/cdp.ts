import type { Readable, Writable } from 'node:stream'

export type CdpEvent = {
  readonly method: string
  readonly params: Record<string, unknown>
  readonly sessionId?: string
}

type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }

/** The least of the debugging protocol over the host's pipe: messages end in a zero byte. */
export class PipeCdp {
  readonly #write: Writable
  readonly #pending = new Map<number, Pending>()
  readonly #listeners = new Set<(event: CdpEvent) => void>()
  #next = 1
  #buffer = ''

  constructor(write: Writable, read: Readable) {
    this.#write = write
    read.setEncoding('utf8')
    read.on('data', (chunk: string) => {
      this.#buffer += chunk
      for (let end = this.#buffer.indexOf('\0'); end >= 0; end = this.#buffer.indexOf('\0')) {
        const message = JSON.parse(this.#buffer.slice(0, end)) as Record<string, unknown>
        this.#buffer = this.#buffer.slice(end + 1)
        this.#receive(message)
      }
    })
  }

  #receive(message: Record<string, unknown>): void {
    const pending = typeof message.id === 'number' ? this.#pending.get(message.id) : undefined
    if (pending !== undefined) {
      this.#pending.delete(message.id as number)
      if (message.error !== undefined) pending.reject(new Error(JSON.stringify(message.error)))
      else pending.resolve((message.result ?? {}) as Record<string, unknown>)
      return
    }
    if (typeof message.method === 'string')
      for (const listener of this.#listeners) listener(message as unknown as CdpEvent)
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<Record<string, unknown>> {
    const id = this.#next++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      this.#write.write(
        `${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`,
      )
    })
  }

  waitFor(match: (event: CdpEvent) => boolean, ms: number): Promise<CdpEvent> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#listeners.delete(listener)
        reject(new Error(`no matching protocol event within ${ms} ms`))
      }, ms)
      const listener = (event: CdpEvent) => {
        if (!match(event)) return
        clearTimeout(timer)
        this.#listeners.delete(listener)
        resolve(event)
      }
      this.#listeners.add(listener)
    })
  }
}
