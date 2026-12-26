import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { LivePicture } from '@omne-harness/browser'
import type { PageEvent } from '@omne-harness/browser-contract'
import {
  HOST_DATA_SWITCH,
  HOST_EXIT,
  HOST_PROTOCOL,
  eachMessage,
  eachPicture,
  readHostMessage,
  type HostCommand,
  type HostNews,
  type HostRefusal,
  type HostReply,
  type HostTrip,
} from './host-protocol.ts'

export const HOST_READY_MS = 30_000
export const HOST_STOP_MS = 2_000

export type HostListener = {
  readonly trip: (which: HostTrip) => void
  readonly page: (target: string, happened: PageEvent) => void
  readonly live: (target: string, news: HostNews) => void
  readonly picture: (target: string, picture: LivePicture) => void
  readonly opened: (target: string, by: string) => void
  readonly cookies: (identity: string) => void
  readonly storage: (identity: string) => void
  readonly log: (line: string) => void
}

export type HostEnded = { readonly code: number | null; readonly signal: NodeJS.Signals | null }

/** What the host inherits: nothing of this server's settings or keys. */
const INHERITED = ['PATH', 'USER', 'LOGNAME', 'LANG', '__CF_USER_TEXT_ENCODING']

const exitReason = (ended: HostEnded): string => {
  const named = Object.entries(HOST_EXIT).find(([, code]) => code === ended.code)?.[0]
  return named === undefined ? `exit ${JSON.stringify(ended)}` : `exit ${named}`
}

/** A started host program: its process, the channel its commands go by and the one pictures come by. Only its starter commands it. */
export class HostProcess {
  readonly child: ChildProcess
  /** The directory that is this host's alone and goes with it. */
  readonly data: string
  readonly ended: Promise<HostEnded>
  readonly #channel: Duplex
  readonly #pictures: Duplex
  readonly #asked = new Map<number, (answer: HostReply | HostRefusal | undefined) => void>()
  #ask = 1

  private constructor(
    child: ChildProcess,
    data: string,
    listener: HostListener,
    ready: (protocol: number) => void,
  ) {
    this.child = child
    this.data = data
    this.#channel = child.stdio[3] as Duplex
    this.#pictures = child.stdio[4] as unknown as Duplex
    for (const line of [this.#channel, this.#pictures]) line.on('error', () => {})
    this.ended = new Promise(resolve =>
      child.once('exit', (code, signal) => {
        void rm(data, { recursive: true, force: true })
          .catch((failure: unknown) =>
            listener.log(`the data directory ${data} was not removed: ${String(failure)}`),
          )
          .then(() => resolve({ code, signal }))
      }),
    )
    // Whoever still waits hears it once the end of the process is known, never as a page that merely failed.
    void this.ended.then(() => {
      for (const settle of this.#asked.values()) settle(undefined)
      this.#asked.clear()
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) if (line.trim() !== '') listener.log(line)
    })
    eachMessage(this.#channel, raw => this.#heard(raw, listener, ready))
    eachPicture(this.#pictures, listener.picture)
  }

  #heard(raw: unknown, listener: HostListener, ready: (protocol: number) => void): void {
    const message = readHostMessage(raw)
    if (message === undefined) return
    if (!('event' in message)) {
      this.#asked.get(message.ask)?.('reply' in message ? message.reply : message.refused)
      this.#asked.delete(message.ask)
    } else if (message.event === 'ready') ready(message.protocol)
    else if (message.event === 'trip') listener.trip(message.which)
    else if (message.event === 'page') listener.page(message.target, message.happened)
    else if (message.event === 'live') listener.live(message.target, message.news)
    else if (message.event === 'opened') listener.opened(message.target, message.by)
    else if (message.event === 'cookies') listener.cookies(message.identity)
    else if (message.event === 'storage') listener.storage(message.identity)
  }

  /** Starts the host and waits for it to be ready; anything else is a reason it is not available. */
  static async start(
    executable: string,
    dataRoot: string,
    listener: HostListener,
    signal: AbortSignal,
  ): Promise<HostProcess | { readonly unavailable: string }> {
    const data = await mkdtemp(join(dataRoot, 'host-'))
    const env = {
      ...Object.fromEntries(INHERITED.map(name => [name, process.env[name]])),
      HOME: data,
      CFFIXED_USER_HOME: data,
      TMPDIR: data,
    }
    const child = spawn(executable, [`--${HOST_DATA_SWITCH}=${data}`], {
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
      env,
    })
    let ready: (protocol: number) => void = () => {}
    const host = new HostProcess(child, data, listener, protocol => ready(protocol))
    const failed = await new Promise<string | undefined>(resolve => {
      const timer = setTimeout(() => resolve('the host was not ready in time'), HOST_READY_MS)
      const settle = (why: string | undefined) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', giveUp)
        resolve(why)
      }
      const giveUp = () => settle('starting was given up')
      ready = protocol =>
        settle(
          protocol === HOST_PROTOCOL
            ? undefined
            : `the host speaks protocol ${String(protocol)}, not ${String(HOST_PROTOCOL)}`,
        )
      child.once('error', failure => settle(`the host did not start: ${failure.message}`))
      void host.ended.then(ended => settle(`the host ended while starting: ${exitReason(ended)}`))
      signal.addEventListener('abort', giveUp, { once: true })
    })
    if (failed === undefined) return host
    await host.stop()
    return { unavailable: failed }
  }

  get running(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null
  }

  ask(command: HostCommand): Promise<HostReply | HostRefusal | undefined> {
    if (!this.running) return this.ended.then(() => undefined)
    const ask = this.#ask++
    return new Promise(resolve => {
      this.#asked.set(ask, resolve)
      this.#channel.write(`${JSON.stringify({ ask, command })}\n`)
    })
  }

  /** Closing the channel ends the host; one that does not end in time is killed by its process id. */
  async stop(): Promise<HostEnded> {
    if (this.running) {
      this.#channel.destroy()
      this.#pictures.destroy()
      const late = setTimeout(() => this.child.kill('SIGKILL'), HOST_STOP_MS)
      await this.ended
      clearTimeout(late)
    }
    return this.ended
  }
}
