import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Touch } from '@omne-harness/computer'
import { LINE_START, stepLine, type LineEffect, type LineEvent } from './line-state.ts'
import { HelperReader, PROTOCOL, type HelperMessage } from './wire.ts'

export class HelperLost extends Error {}
/** This one question had no answer in its time; the helper and the other questions go on. */
export class HelperLate extends HelperLost {}
export class HelperFailed extends Error {}

export type Heard = Readonly<{ answer: unknown; bytes?: Uint8Array }>
export type HelperLaunch = (socket: string, token: string) => Promise<void>

/** Not started by this process: the system gives a permission to whatever started a program, and so to all this server runs. */
export const launchBySystem =
  (app: string, box?: string): HelperLaunch =>
  async (socket, token) => {
    const kept = box === undefined ? [] : ['--box', box]
    const told = ['--socket', socket, '--token', token, ...kept]
    const opening = promisify(execFile)('/usr/bin/open', ['-g', '-n', app, '--args', ...told])
    // The error of a command holds the whole command, and so the token.
    await opening.catch(({ stderr, code }: Readonly<{ stderr?: string; code?: unknown }>) => {
      throw new Error(stderr || `open: ${String(code)}`)
    })
  }

const DEFAULT_IDLE_MS = 30 * 60_000

export type HelperOptions = Readonly<{
  launch: HelperLaunch
  readyMs?: number
  idleMs?: number
  probeMs?: number
  log?: (line: string) => void
}>

const PROBE = 'ping'
const DEFAULT_PROBE_MS = 5_000
const SILENT = 'it does not answer at all'

type Waiting = Readonly<{
  what: string
  timer: NodeJS.Timeout
  give: (heard: Heard) => void
  fail: (error: Error) => void
}>
type LineOptions = Pick<HelperOptions, 'probeMs' | 'log'> & Readonly<{ gone: () => void }>
export type HelperEvent =
  | Readonly<{ kind: 'here'; boxed: readonly string[] }>
  | Readonly<{ kind: 'lost' }>
  | Readonly<{ kind: 'pressed'; lock: string }>
  | Readonly<{ kind: 'lift'; locks: readonly string[] }>
export type Seen = Extract<HelperMessage, Readonly<{ event: 'picture' | 'over' }>> | 'lost'
type Accepted = Readonly<{ line: Line; boxed: readonly string[] }>

class Line {
  private readonly socket: Socket
  private readonly options: LineOptions
  private readonly waiting = new Map<number, Waiting>()
  private state = LINE_START

  constructor(socket: Socket, options: LineOptions) {
    this.socket = socket
    this.options = options
  }

  ask(what: string, input: object, waitMs: number): Promise<Heard> {
    return new Promise((give, fail) => {
      const ask = this.state.asked + 1
      this.waiting.set(ask, { what, give, fail, timer: this.clock(ask, waitMs) })
      this.step({ kind: 'ask' })
      if (!this.gone) this.say(ask, what, input)
    })
  }

  heard(message: Exclude<HelperMessage, Readonly<{ event: unknown }>>): void {
    const waiting = this.settled(message.ask)
    const wanted = this.step({ kind: 'heard', ask: message.ask }).some(each => each.do === 'answer')
    if (!wanted || waiting === undefined) return
    if ('failed' in message) waiting.fail(new HelperFailed(message.failed))
    else waiting.give(message)
  }

  get busy(): boolean {
    return this.state.open.length > 0
  }
  get gone(): boolean {
    return this.state.gone
  }

  end(because: string): void {
    this.step({ kind: 'end' }, because)
  }

  private clock(ask: number, waitMs: number): NodeJS.Timeout {
    return setTimeout(() => this.step({ kind: 'late', ask }), waitMs)
  }

  private say(ask: number, what: string, input: object): void {
    this.socket.write(`${JSON.stringify({ ...input, ask, do: what })}\n`)
  }

  private settled(ask: number): Waiting | undefined {
    const waiting = this.waiting.get(ask)
    clearTimeout(waiting?.timer)
    this.waiting.delete(ask)
    return waiting
  }

  private step(event: LineEvent, because = SILENT): readonly LineEffect[] {
    const { state, effects } = stepLine(this.state, event)
    this.state = state
    for (const effect of effects) {
      if (effect.do === 'late') {
        const late = this.settled(effect.ask)
        late?.fail(new HelperLate(`${late.what} had no answer in its time`))
      }
      if (effect.do === 'probe') this.probe(effect.ask)
      if (effect.do === 'cut') this.cut(effect.lost, because)
    }
    return effects
  }

  private probe(ask: number): void {
    const [give, fail] = [() => undefined, () => undefined]
    const timer = setTimeout(() => {
      this.options.log?.(`the computer helper is gone: ${SILENT}`)
      this.step({ kind: 'late', ask })
    }, this.options.probeMs ?? DEFAULT_PROBE_MS)
    this.waiting.set(ask, { what: PROBE, give, fail, timer })
    this.say(ask, PROBE, {})
  }

  private cut(lost: readonly number[], because: string): void {
    this.socket.destroy()
    for (const ask of lost) this.settled(ask)?.fail(new HelperLost(because))
    for (const ask of this.waiting.keys()) this.settled(ask)
    this.options.gone()
  }
}

export class Helper {
  private readonly options: HelperOptions
  private line: Line | undefined
  private starting: Promise<Line> | undefined
  private idle: NodeJS.Timeout | undefined
  private kept = false
  private over = false
  private sentAway = false
  private hears: (event: HelperEvent) => void = () => undefined
  private touched: (touch: Touch) => void = () => undefined
  private sees: (seen: Seen) => void = () => undefined

  constructor(options: HelperOptions) {
    this.options = options
  }

  listen(hears: (event: HelperEvent) => void): void {
    this.hears = hears
  }
  whenSeen(sees: (seen: Seen) => void): void {
    this.sees = sees
  }
  whenTouched(touched: (touch: Touch) => void): void {
    this.touched = touched
  }
  get tidiedUpItself(): boolean {
    return this.sentAway
  }
  get here(): boolean {
    return this.line?.gone === false
  }
  async begin(): Promise<void> {
    if (!this.here) this.rest(await this.started())
  }
  keep(kept: boolean): void {
    this.kept = kept
    if (this.line !== undefined) this.rest(this.line)
  }

  async ask(what: string, input: object, waitMs: number): Promise<Heard> {
    const line = this.line?.gone === false ? this.line : await this.started()
    clearTimeout(this.idle)
    try {
      return await line.ask(what, input, waitMs)
    } finally {
      this.rest(line)
    }
  }

  private rest(line: Line): void {
    clearTimeout(this.idle)
    if (this.starting !== undefined || line.busy || line.gone || this.kept) return
    const { idleMs = DEFAULT_IDLE_MS } = this.options
    this.idle = setTimeout(() => {
      this.sentAway = true
      line.end('nobody asked it anything for long')
    }, idleMs).unref()
  }

  /** For good: whoever is asked after this has no helper, and starts none. */
  async close(): Promise<void> {
    this.over = true
    await this.starting?.catch(() => undefined)
    this.sentAway = true
    this.line?.end('closed')
  }

  private async started(): Promise<Line> {
    if (this.over) throw new HelperLost('closed')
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

  /** It comes by two lines, one to answer on and one for pictures, and is here once both have said whose they are. */
  private ready(server: ReturnType<typeof createServer>, token: string): Promise<Line> {
    const { readyMs = 15_000, log } = this.options
    return new Promise((resolve, reject) => {
      const came = new Set<Socket>()
      const late = setTimeout(() => {
        // Half of one is none: another is started next, and there is never a second beside it.
        for (const socket of came) socket.destroy()
        reject(new HelperLost('it did not come'))
      }, readyMs)
      let accepted: Accepted | undefined
      let pictures: Socket | undefined
      let here = false
      const both = () => {
        if (accepted === undefined || pictures === undefined || here) return
        clearTimeout(late)
        here = true
        this.line = accepted.line
        this.sentAway = false
        this.hears({ kind: 'here', boxed: accepted.boxed })
        resolve(accepted.line)
      }
      const gone = () => {
        pictures?.destroy()
        if (!here) return
        here = false
        this.sees('lost')
        this.hears({ kind: 'lost' })
      }
      server.on('connection', socket => {
        came.add(socket)
        const line = new Line(socket, { ...this.options, gone })
        const end = (because: string) => {
          const mine = pictures === socket ? accepted?.line : line
          if (mine?.gone === false) log?.(`the computer helper is gone: ${because}`)
          mine?.end(because)
          socket.destroy()
        }
        const reader = new HelperReader(message => {
          if (!('event' in message)) return line.heard(message)
          switch (message.event) {
            case 'ready':
            case 'pictures':
              if (message.token !== token || message.protocol !== PROTOCOL)
                return end(`it is not the one that was started, or speaks ${message.protocol}`)
              if (message.event === 'pictures') pictures = socket
              else accepted = { line, boxed: message.boxed ?? [] }
              return both()
            case 'picture':
            case 'over':
              return here && socket === pictures ? this.sees(message) : undefined
            default:
              if (accepted?.line !== line) return end('it spoke before it said who it is')
          }
          if (message.event === 'touched') return this.touched(message)
          this.hears(
            message.event === 'pressed'
              ? { kind: 'pressed', lock: message.lock }
              : { kind: 'lift', locks: message.locks },
          )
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
