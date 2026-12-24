import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { LivePicture, PersonInput } from '@omne-harness/browser'
import { eachMessage, eachPicture } from '@omne-harness/browser-host-local/host-protocol'
import {
  HOST_DATA_SWITCH,
  readHostMessage,
  type HostCommand,
  type HostEvent,
  type HostNews,
  type HostPageEvent,
  type HostRefusal,
  type HostReply,
  type PageScript,
} from '@omne-harness/browser-host-local/host-protocol'
import { PRODUCT_NAME, appDir, appPath } from '../../scripts/build.ts'

const SOURCES = ['src', 'native', 'scripts']

function newest(path: string): number {
  const stat = statSync(path)
  if (!stat.isDirectory()) return stat.mtimeMs
  return Math.max(stat.mtimeMs, ...readdirSync(path).map(name => newest(join(path, name))))
}

/** The packaged host, made again when its sources or the protocol changed after it was made. */
export function packagedHost(): { readonly app: string; readonly executable: string } {
  const executable = join(appPath, 'Contents', 'MacOS', PRODUCT_NAME)
  const asOf = existsSync(executable) ? statSync(executable).mtimeMs : 0
  const protocol = join(appDir, 'node_modules', '@omne-harness', 'browser-host-local', 'dist')
  if (Math.max(...SOURCES.map(path => newest(join(appDir, path))), newest(protocol)) > asOf)
    execFileSync(process.execPath, ['scripts/build.ts'], { cwd: appDir, stdio: 'inherit' })
  if (!existsSync(executable)) throw new Error('making the host left no app in out/')
  return { app: appPath, executable }
}

/** The same host with its page scripts told from the start that nothing is held back: only what the host itself keeps from a page is left. */
export function hostWithOpenPages(): { readonly executable: string; remove(): void } {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'omne-agent-browser-open-')))
  const app = join(directory, `${PRODUCT_NAME}.app`)
  cpSync(packagedHost().app, app, { recursive: true })
  const script = join(app, 'Contents', 'Resources', 'isolated.js')
  writeFileSync(script, `globalThis.__omneStart.sealed = false;\n${readFileSync(script, 'utf8')}`)
  return {
    executable: join(app, 'Contents', 'MacOS', PRODUCT_NAME),
    remove: () => rmSync(directory, { recursive: true, force: true }),
  }
}

export type LaunchOptions = {
  readonly channel?: boolean
  readonly dataDirectory?: boolean
  readonly args?: readonly string[]
}

export type Ended = { readonly code: number | null; readonly signal: NodeJS.Signals | null }

type Answer = HostReply | HostRefusal

export class LaunchedHost {
  readonly child: ChildProcess
  readonly events: HostEvent[] = []
  readonly pictures: (LivePicture & { readonly target: string; readonly at: number })[] = []
  readonly output: string[] = []
  readonly ended: Promise<Ended>
  readonly ready: Promise<void>
  readonly data: string
  readonly #asked = new Map<number, (answer: Answer) => void>()
  #ask = 1

  constructor(executable: string, options: LaunchOptions = {}) {
    const { channel = true, dataDirectory = true, args = [] } = options
    this.data = realpathSync(mkdtempSync(join(tmpdir(), 'omne-agent-browser-test-')))
    this.child = spawn(
      executable,
      [...(dataDirectory ? [`--${HOST_DATA_SWITCH}=${this.data}`] : []), ...args],
      {
        stdio: ['ignore', 'pipe', 'pipe', channel ? 'pipe' : 'ignore', channel ? 'pipe' : 'ignore'],
        env: { HOME: this.data, CFFIXED_USER_HOME: this.data, TMPDIR: this.data },
      },
    )
    for (const stream of [this.child.stdout, this.child.stderr])
      stream?.on('data', (chunk: Buffer) => this.output.push(chunk.toString()))
    this.ended = new Promise(resolve =>
      this.child.once('exit', (code, signal) => resolve({ code, signal })),
    )
    if (channel)
      eachPicture(this.child.stdio[4] as unknown as Duplex, (target, picture) => {
        this.pictures.push({ ...picture, target, at: performance.now() })
        void this.ask({ do: 'seen', target, number: picture.number })
      })
    this.ready = new Promise((resolve, reject) => {
      if (channel)
        eachMessage(this.channel, raw => {
          const message = readHostMessage(raw)
          if (message === undefined) return
          if ('event' in message) {
            this.events.push(message)
            if (message.event === 'ready') resolve()
          } else
            this.#asked.get(message.ask)?.('reply' in message ? message.reply : message.refused)
        })
      void this.ended.then(ended =>
        reject(new Error(`the host ended before it was ready: ${JSON.stringify(ended)}`)),
      )
    })
    this.ready.catch(() => {})
  }

  get channel(): Duplex {
    return this.child.stdio[3] as Duplex
  }

  /** Sends whatever is given as a command, readable or not. */
  send(command: unknown): Promise<Answer> {
    const ask = this.#ask++
    return new Promise(resolve => {
      this.#asked.set(ask, resolve)
      this.channel.write(`${JSON.stringify({ ask, command })}\n`)
    })
  }

  ask(command: HostCommand): Promise<Answer> {
    return this.send(command)
  }

  async open(identity: string): Promise<HostTab> {
    const opened = await this.ask({ do: 'open', identity })
    if (typeof opened === 'string' || opened.to !== 'open') throw new Error(JSON.stringify(opened))
    return new HostTab(this, opened.target)
  }

  async stop(): Promise<Ended> {
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill('SIGTERM')
      const late = setTimeout(() => this.child.kill('SIGKILL'), 5_000)
      await this.ended
      clearTimeout(late)
    }
    rmSync(this.data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    return this.ended
  }
}

/** One page of a launched host, used as its driver uses it. */
export class HostTab {
  readonly host: LaunchedHost
  readonly target: string

  constructor(host: LaunchedHost, target: string) {
    this.host = host
    this.target = target
  }

  async go(url: string): Promise<void> {
    const loaded = await this.host.ask({ do: 'load', target: this.target, url })
    if (typeof loaded === 'string' || loaded.to !== 'load' || loaded.outcome !== 'arrived')
      throw new Error(`${url}: ${JSON.stringify(loaded)}`)
  }

  async page<M extends keyof PageScript>(method: M, ...args: Parameters<PageScript[M]>) {
    const told = await this.host.ask({ do: 'ask', target: this.target, frame: null, method, args })
    if (typeof told === 'string' || told.to !== 'ask') throw new Error(`${method}: ${String(told)}`)
    return told.value as Awaited<ReturnType<PageScript[M]>>
  }

  async title(): Promise<string> {
    const told = await this.host.ask({ do: 'facts', target: this.target })
    if (typeof told === 'string' || told.to !== 'facts') throw new Error(String(told))
    return told.title
  }

  async click(name: string): Promise<void> {
    const node = (await this.page('tree')).find(
      each => each.name === name && (each.role === 'button' || each.role === 'link'),
    )
    const at = node === undefined ? null : await this.page('probe', node.node)
    if (at === null) throw new Error(`nothing called ${name} to click`)
    await this.host.ask({ do: 'input', target: this.target, act: 'click', x: at.x, y: at.y })
  }

  /** What the person does, as whoever has their hands in the page. */
  use(...inputs: readonly PersonInput[]): Promise<Answer> {
    return this.host.ask({ do: 'use', target: this.target, inputs })
  }

  async pressAt(name: string, button: 'left' | 'right' = 'left'): Promise<void> {
    const node = (await this.page('tree')).find(each => each.name === name)
    const at = node === undefined ? null : await this.page('probe', node.node)
    if (at === null) throw new Error(`nothing called ${name} to press`)
    const { width, clientHeight } = await this.page('viewport')
    const point = { fx: at.x / width, fy: at.y / clientHeight }
    await this.use(
      { act: 'down', button, clicks: 1, ...point },
      { act: 'up', button, clicks: 1, ...point },
    )
  }

  told<K extends HostNews['kind']>(kind: K): Extract<HostNews, { readonly kind: K }>[] {
    return this.host.events.flatMap(each =>
      each.event === 'live' && each.target === this.target && each.news.kind === kind
        ? [each.news as Extract<HostNews, { readonly kind: K }>]
        : [],
    )
  }

  heard(kind: HostPageEvent['kind']): HostPageEvent[] {
    return this.host.events.flatMap(each =>
      each.event === 'page' && each.target === this.target && each.happened.kind === kind
        ? [each.happened]
        : [],
    )
  }
}
