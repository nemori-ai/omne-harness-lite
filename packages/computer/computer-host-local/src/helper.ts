import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { HelperReader, PROTOCOL, type HelperMessage } from './wire.ts'

/** The helper went, or never came, or did not answer in time. What it was asked last may have been done or not. */
export class HelperLost extends Error {}
export class HelperFailed extends Error {}

export type Heard = Readonly<{ answer: unknown; bytes?: Uint8Array }>
export type HelperLaunch = (socket: string, token: string) => Promise<void>

/** Not started by this process: the system gives a permission to whatever started a program, and so to all this server runs. */
export const launchBySystem =
  (app: string): HelperLaunch =>
  async (socket, token) => {
    const told = ['--socket', socket, '--token', token]
    const opening = promisify(execFile)('/usr/bin/open', ['-g', '-n', app, '--args', ...told])
    // The error of a command holds the whole command, and so the token.
    await opening.catch(({ stderr, code }: Readonly<{ stderr?: string; code?: unknown }>) => {
      throw new Error(stderr || `open: ${String(code)}`)
    })
  }

/** While it is there no other server of this login user can use the desktop. */
const DEFAULT_IDLE_MS = 30 * 60_000

export type HelperOptions = Readonly<{
  launch: HelperLaunch
  readyMs?: number
  idleMs?: number
  log?: (line: string) => void
}>

type Waiting = Readonly<{ give: (heard: Heard) => void; fail: (error: Error) => void }>

class Line {
  private readonly socket: Socket
  private readonly waiting = new Map<number, Waiting>()
  private asked = 0
  gone = false

  constructor(socket: Socket) {
    this.socket = socket
  }

  heard(message: HelperMessage): void {
    if ('event' in message) return
    const waiting = this.waiting.get(message.ask)
    this.waiting.delete(message.ask)
    if ('failed' in message) waiting?.fail(new HelperFailed(message.failed))
    else waiting?.give(message)
  }

  ask(what: string, input: object, waitMs: number): Promise<Heard> {
    const ask = (this.asked += 1)
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => this.end(`${what} had no answer in ${waitMs} ms`), waitMs)
      const settled =
        <T>(settle: (value: T) => void) =>
        (value: T) => {
          clearTimeout(late)
          settle(value)
        }
      this.waiting.set(ask, { give: settled(resolve), fail: settled(reject) })
      if (this.gone) this.end('it is gone')
      else this.socket.write(`${JSON.stringify({ ...input, ask, do: what })}\n`)
    })
  }

  get busy(): boolean {
    return this.waiting.size > 0
  }

  end(because: string): void {
    this.gone = true
    this.socket.destroy()
    for (const waiting of this.waiting.values()) waiting.fail(new HelperLost(because))
    this.waiting.clear()
  }
}

export class Helper {
  private readonly options: HelperOptions
  private line: Line | undefined
  private starting: Promise<Line> | undefined
  private idle: NodeJS.Timeout | undefined

  constructor(options: HelperOptions) {
    this.options = options
  }

  async ask(what: string, input: object, waitMs: number): Promise<Heard> {
    clearTimeout(this.idle)
    const line = this.line?.gone === false ? this.line : await this.started()
    try {
      return await line.ask(what, input, waitMs)
    } finally {
      this.rest(line)
    }
  }

  private rest(line: Line): void {
    clearTimeout(this.idle)
    if (line.busy) return
    const { idleMs = DEFAULT_IDLE_MS } = this.options
    this.idle = setTimeout(() => line.end('nobody asked it anything for long'), idleMs).unref()
  }

  async close(): Promise<void> {
    await this.starting?.catch(() => undefined)
    this.line?.end('closed')
  }

  private started(): Promise<Line> {
    this.starting ??= this.start()
      .then(line => (this.line = line))
      .finally(() => (this.starting = undefined))
    return this.starting
  }

  private async start(): Promise<Line> {
    // Only this login user can enter the directory, so only their programs can find the socket.
    const place = await mkdtemp(join(tmpdir(), 'omne-computer-'))
    const token = randomBytes(16).toString('hex')
    const server = createServer()
    try {
      const path = join(place, 's')
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject).listen(path, resolve)
      })
      const line = this.ready(server, token)
      line.catch(() => undefined)
      await this.options.launch(path, token)
      return await line
    } catch (error) {
      if (error instanceof HelperLost) throw error
      this.options.log?.(`the computer helper did not start: ${String(error)}`)
      throw new HelperLost('it did not start')
    } finally {
      server.close()
      await rm(place, { recursive: true, force: true })
    }
  }

  private ready(server: ReturnType<typeof createServer>, token: string): Promise<Line> {
    const { readyMs = 15_000, log } = this.options
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new HelperLost('it did not come')), readyMs)
      server.on('connection', socket => {
        const line = new Line(socket)
        const end = (because: string) => {
          if (!line.gone) log?.(`the computer helper is gone: ${because}`)
          line.end(because)
        }
        const reader = new HelperReader(message => {
          if (!('event' in message)) return line.heard(message)
          if (message.token !== token || message.protocol !== PROTOCOL)
            return end(`it is not the one that was started, or speaks ${message.protocol}`)
          clearTimeout(late)
          resolve(line)
        })
        socket.on('data', chunk => {
          try {
            reader.push(chunk as Buffer)
          } catch (error) {
            end(`it sent what cannot be read: ${String(error)}`)
          }
        })
        socket.on('error', error => end(error.message))
        socket.on('close', () => end('it closed its line'))
      })
    })
  }
}
