import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { PageEvent } from '@omne-harness/execution-environment-contract'
import type { ConnectionTransport } from 'puppeteer-core'
import {
  HOST_DATA_SWITCH,
  HOST_EXIT,
  HOST_PROTOCOL,
  readHostMessage,
  type HostCommand,
  type HostRefusal,
  type HostReply,
  type HostTrip,
} from './host-protocol.ts'

export const HOST_READY_MS = 30_000
export const HOST_STOP_MS = 2_000

/** What the starter of a host hears from it besides answers. */
export type HostListener = {
  readonly trip: (which: HostTrip) => void
  readonly page: (target: string, happened: PageEvent) => void
  readonly window: (target: string) => void
  readonly cookies: (identity: string) => void
  readonly log: (line: string) => void
}

export type HostEnded = { readonly code: number | null; readonly signal: NodeJS.Signals | null }

const INHERITED = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'NODE_OPTIONS']

const exitReason = (ended: HostEnded): string => {
  const named = Object.entries(HOST_EXIT).find(([, code]) => code === ended.code)?.[0]
  return named === undefined ? `exit ${JSON.stringify(ended)}` : `exit ${named}`
}

/** A started host program: its process, its channel and its pipe. Only its starter commands it. */
export class HostProcess {
  readonly child: ChildProcess
  readonly ended: Promise<HostEnded>
  readonly #asked = new Map<number, (answer: HostReply | HostRefusal | undefined) => void>()
  #rawCdpWrite: Writable | undefined
  #rawCdpId = 900_000_000
  #rawCdpPending: {
    readonly id: number
    readonly settle: (raw: string | undefined) => void
  } | null = null
  #ask = 1

  private constructor(child: ChildProcess, data: string, listener: HostListener) {
    this.child = child
    this.ended = new Promise(resolve =>
      child.once('exit', (code, signal) => {
        for (const settle of this.#asked.values()) settle(undefined)
        this.#asked.clear()
        void rm(data, { recursive: true, force: true })
          .catch((failure: unknown) =>
            listener.log(`the data directory ${data} was not removed: ${String(failure)}`),
          )
          .then(() => resolve({ code, signal }))
      }),
    )
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) if (line.trim() !== '') listener.log(line)
    })
    child.on('message', raw => this.#heard(raw, listener))
  }

  #heard(raw: unknown, listener: HostListener): void {
    const message = readHostMessage(raw)
    if (message === undefined) return
    if (!('event' in message)) {
      this.#asked.get(message.ask)?.('reply' in message ? message.reply : message.refused)
      this.#asked.delete(message.ask)
    } else if (message.event === 'trip') listener.trip(message.which)
    else if (message.event === 'page') listener.page(message.target, message.happened)
    else if (message.event === 'window') listener.window(message.target)
    else if (message.event === 'cookies') listener.cookies(message.identity)
  }

  /** Starts the host and waits for it to be ready; anything else is a reason it is not available. */
  static async start(
    executable: string,
    dataRoot: string,
    listener: HostListener,
    signal: AbortSignal,
  ): Promise<HostProcess | { readonly unavailable: string }> {
    const data = await mkdtemp(join(dataRoot, 'host-'))
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !INHERITED.includes(name)),
    )
    const child = spawn(executable, ['--remote-debugging-pipe', `--${HOST_DATA_SWITCH}=${data}`], {
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe', 'ipc'],
      env,
    })
    const host = new HostProcess(child, data, listener)
    const ready = await new Promise<string | undefined>(resolve => {
      const timer = setTimeout(() => resolve('the host was not ready in time'), HOST_READY_MS)
      const settle = (why: string | undefined) => {
        clearTimeout(timer)
        resolve(why)
      }
      child.on('message', raw => {
        const message = readHostMessage(raw)
        if (message === undefined || !('event' in message) || message.event !== 'ready') return
        settle(
          message.protocol === HOST_PROTOCOL
            ? undefined
            : `the host speaks protocol ${String(message.protocol)}, not ${String(HOST_PROTOCOL)}`,
        )
      })
      child.once('error', failure => settle(`the host did not start: ${failure.message}`))
      void host.ended.then(ended => settle(`the host ended while starting: ${exitReason(ended)}`))
      signal.addEventListener('abort', () => settle('starting was given up'), { once: true })
    })
    if (ready === undefined) return host
    await host.stop()
    return { unavailable: ready }
  }

  get running(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null
  }

  /** One command; undefined when the host is gone before it answers. */
  ask(command: HostCommand): Promise<HostReply | HostRefusal | undefined> {
    if (!this.running || !this.child.connected) return Promise.resolve(undefined)
    const ask = this.#ask++
    return new Promise(resolve => {
      this.#asked.set(ask, resolve)
      this.child.send({ ask, command }, failure => {
        if (failure === null) return
        this.#asked.delete(ask)
        resolve(undefined)
      })
    })
  }

  sendRawCdp(sessionId: string, method: string): Promise<string | undefined> {
    if (!this.running || this.#rawCdpWrite === undefined || this.#rawCdpPending !== null)
      return Promise.resolve(undefined)
    const id = this.#rawCdpId++
    const frame = JSON.stringify({ id, method, params: {}, sessionId })
    return new Promise(resolve => {
      this.#rawCdpPending = { id, settle: resolve }
      this.#rawCdpWrite?.write(`${frame}\0`)
    })
  }

  transport(): ConnectionTransport {
    const write = this.child.stdio[3] as Writable
    const read = this.child.stdio[4] as Readable
    this.#rawCdpWrite = write
    const transport: ConnectionTransport = {
      send: message => write.write(`${message}\0`),
      close: () => {},
    }
    let pending = ''
    read.setEncoding('utf8')
    read.on('data', (chunk: string) => {
      pending += chunk
      for (let end = pending.indexOf('\0'); end >= 0; end = pending.indexOf('\0')) {
        const message = pending.slice(0, end)
        pending = pending.slice(end + 1)
        if (
          this.#rawCdpPending !== null &&
          message.startsWith(`{"id":${String(this.#rawCdpPending.id)}`)
        ) {
          const { settle } = this.#rawCdpPending
          this.#rawCdpPending = null
          settle(message)
          continue
        }
        transport.onmessage?.(message)
      }
    })
    void this.ended.then(() => {
      if (this.#rawCdpPending !== null) {
        const { settle } = this.#rawCdpPending
        this.#rawCdpPending = null
        settle(undefined)
      }
      transport.onclose?.()
    })
    return transport
  }

  /** Closing the channel ends the host; one that does not end in time is killed by its process id. */
  async stop(): Promise<HostEnded> {
    if (this.running) {
      if (this.child.connected) this.child.disconnect()
      const late = setTimeout(() => this.child.kill('SIGKILL'), HOST_STOP_MS)
      await this.ended
      clearTimeout(late)
    }
    return this.ended
  }
}
