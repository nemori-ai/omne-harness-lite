import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import {
  HOST_DATA_SWITCH,
  readHostMessage,
  type HostCommand,
  type HostEvent,
  type HostRefusal,
  type HostReply,
} from '@omne-harness/browser-host-local/host-protocol'
import { PRODUCT_NAME, appDir } from '../../scripts/build.ts'
import { PipeCdp } from './cdp.ts'

const SOURCES = ['src', 'scripts', 'electron-builder.mjs']

function newest(path: string): number {
  const stat = statSync(path)
  if (!stat.isDirectory()) return stat.mtimeMs
  return Math.max(stat.mtimeMs, ...readdirSync(path).map(name => newest(join(path, name))))
}

function packagedApp(): string | undefined {
  const out = join(appDir, 'out')
  if (!existsSync(out)) return undefined
  return readdirSync(out)
    .filter(name => name.startsWith('mac'))
    .map(name => join(out, name, `${PRODUCT_NAME}.app`))
    .find(path => existsSync(path))
}

/** The packaged host, packed again when its sources or the protocol changed after it was packed. */
export function packagedHost(): { readonly app: string; readonly executable: string } {
  let app = packagedApp()
  const asOf =
    app === undefined ? 0 : statSync(join(app, 'Contents', 'Resources', 'app.asar')).mtimeMs
  const protocol = join(appDir, 'node_modules', '@omne-harness', 'browser-host-local', 'dist')
  if (Math.max(...SOURCES.map(path => newest(join(appDir, path))), newest(protocol)) > asOf) {
    execFileSync(process.execPath, ['scripts/build.ts'], { cwd: appDir, stdio: 'inherit' })
    execFileSync('pnpm', ['run', 'package'], { cwd: appDir, stdio: 'inherit' })
    app = packagedApp()
  }
  if (app === undefined) throw new Error('packing the host left no app in out/')
  return { app, executable: join(app, 'Contents', 'MacOS', PRODUCT_NAME) }
}

const INHERITED = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'NODE_OPTIONS']

export type LaunchOptions = {
  readonly pipe?: boolean
  readonly channel?: boolean
  readonly dataDirectory?: boolean
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
}

export type Ended = { readonly code: number | null; readonly signal: NodeJS.Signals | null }

export class LaunchedHost {
  readonly child: ChildProcess
  readonly cdp: PipeCdp | undefined
  readonly events: HostEvent[] = []
  readonly ended: Promise<Ended>
  readonly ready: Promise<void>
  readonly output: string[] = []
  readonly #data: string
  readonly #asked = new Map<number, (answer: HostReply | HostRefusal) => void>()
  #ask = 1

  constructor(executable: string, options: LaunchOptions = {}) {
    const { pipe = true, channel = true, dataDirectory = true, args = [], env = {} } = options
    this.#data = realpathSync(mkdtempSync(join(tmpdir(), 'omne-agent-browser-test-')))
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !INHERITED.includes(name)),
    )
    this.child = spawn(
      executable,
      [
        ...(pipe ? ['--remote-debugging-pipe'] : []),
        ...(dataDirectory ? [`--${HOST_DATA_SWITCH}=${this.#data}`] : []),
        ...args,
      ],
      {
        stdio: [
          'ignore',
          'pipe',
          'pipe',
          pipe ? 'pipe' : 'ignore',
          pipe ? 'pipe' : 'ignore',
          channel ? 'ipc' : 'ignore',
        ],
        env: { ...inherited, ...env },
      },
    )
    this.child.stdout?.on('data', (chunk: Buffer) => this.output.push(chunk.toString()))
    this.child.stderr?.on('data', (chunk: Buffer) => this.output.push(chunk.toString()))
    this.cdp = pipe
      ? new PipeCdp(this.child.stdio[3] as Writable, this.child.stdio[4] as Readable)
      : undefined
    this.ended = new Promise(resolve =>
      this.child.once('exit', (code, signal) => resolve({ code, signal })),
    )
    this.ready = new Promise((resolve, reject) => {
      this.child.on('message', raw => {
        const message = readHostMessage(raw)
        if (message === undefined) return
        if ('event' in message) {
          this.events.push(message)
          if (message.event === 'ready') resolve()
        } else this.#asked.get(message.ask)?.('reply' in message ? message.reply : message.refused)
      })
      void this.ended.then(ended =>
        reject(new Error(`the host ended before it was ready: ${JSON.stringify(ended)}`)),
      )
    })
    this.ready.catch(() => {})
  }

  ask(command: HostCommand): Promise<HostReply | HostRefusal> {
    const ask = this.#ask++
    return new Promise(resolve => {
      this.#asked.set(ask, resolve)
      this.child.send({ ask, command })
    })
  }

  async stop(): Promise<Ended> {
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill('SIGTERM')
      const late = setTimeout(() => this.child.kill('SIGKILL'), 5_000)
      await this.ended
      clearTimeout(late)
    }
    rmSync(this.#data, { recursive: true, force: true })
    return this.ended
  }
}
