import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { appPath, HAND, PERSON, SUBJECT } from './apps.ts'
import { readLog, type Line } from './log.ts'

/** These tests put windows on the screen of whoever sits at this machine: they run only when somebody said they may. */
export const MAY_USE_THE_SCREEN = process.env['OMNE_TESTBED_SCREEN'] === '1'

type Options = Readonly<Record<string, string | number>>

/** One program of the testbed while it runs, and what it wrote. */
export class Running {
  readonly log: string
  private readonly opened: ChildProcess
  private readonly over: Promise<unknown>

  constructor(app: string, log: string, options: Options, front: boolean, shell?: string) {
    this.log = log
    const args = Object.entries({ log, ...options }).flatMap(([name, value]) => [
      `--${name}`,
      String(value),
    ])
    if (shell !== undefined) {
      this.opened = spawn(shell, [app, ...args], { stdio: 'ignore' })
      this.over = new Promise(done => this.opened.once('exit', done))
      return
    }
    const how = front ? ['-W', '-n'] : ['-g', '-W', '-n']
    this.opened = spawn('open', [...how, app, '--args', ...args], { stdio: 'ignore' })
    this.over = new Promise(done => this.opened.once('exit', done))
  }

  lines(): readonly Line[] {
    if (!existsSync(this.log)) return []
    const text = readFileSync(this.log, 'utf8')
    return readLog(text.slice(0, text.lastIndexOf('\n') + 1))
  }

  async first(kind: string, withinMs = 15_000): Promise<Line> {
    for (let left = withinMs / 50; left > 0; left -= 1, await sleep(50)) {
      const found = this.lines().find(line => line.kind === kind)
      if (found !== undefined) return found
      const stopped = this.lines().find(line => line.kind === 'stopped')
      if (stopped !== undefined) throw new Error(`${this.log}: ${JSON.stringify(stopped)}`)
    }
    throw new Error(`${this.log} never had a line of the kind ${kind}`)
  }

  async done(): Promise<readonly Line[]> {
    await this.over
    return this.lines()
  }

  /** Only this run of the program: its log is the one thing no other run has in its arguments. */
  async stop(): Promise<void> {
    this.signal('TERM')
    await this.over
  }

  signal(name: 'TERM' | 'USR1'): void {
    try {
      execFileSync('pkill', [`-${name}`, '-f', this.log])
    } catch {
      // It had ended by itself.
    }
  }
}

export class Stage {
  private readonly directory = realpathSync(mkdtempSync(join(tmpdir(), 'omne-testbed-')))
  private readonly running: Running[] = []

  private start(
    app: string,
    name: string,
    options: Options,
    front = false,
    shell?: string,
  ): Running {
    const one = new Running(app, join(this.directory, `${name}.jsonl`), options, front, shell)
    this.running.push(one)
    return one
  }

  /** The window the person works in: in front, with the keyboard. */
  async person(options: Options = {}): Promise<Readonly<{ window: Running; pid: number }>> {
    const window = this.start(appPath(PERSON), 'person', { front: 'yes', ...options }, true)
    const ready = await window.first('ready')
    if (ready['key'] !== true) throw new Error('the window of the person did not get the keyboard')
    return { window, pid: Number(ready['pid']) }
  }

  /** A window that is not the person's, behind theirs. */
  async subject(options: Options = {}): Promise<Readonly<{ window: Running; pid: number }>> {
    const window = this.start(appPath(SUBJECT), 'subject', { x: 700, ...options })
    return { window, pid: Number((await window.first('ready'))['pid']) }
  }

  /** A window of a web engine; `electron` is its program. */
  async web(
    electron: string,
    options: Options = {},
  ): Promise<Readonly<{ window: Running; pid: number }>> {
    const page = join(import.meta.dirname, '..', 'native', 'shell')
    const window = this.start(page, 'web', options, false, electron)
    return { window, pid: Number((await window.first('ready', 30_000))['pid']) }
  }

  hand(mode: string, options: Options = {}): Running {
    return this.start(appPath(HAND), `hand-${mode}`, { mode, ...options })
  }

  async close(): Promise<void> {
    await Promise.all(this.running.map(one => one.stop()))
  }
}
