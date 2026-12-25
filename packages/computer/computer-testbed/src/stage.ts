import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { appPath, HAND, MODERN, PERSON, SUBJECT } from './apps.ts'
import { readLog, type Line } from './log.ts'

/** These tests put windows on the screen of whoever sits at this machine: they run only when somebody said they may. */
export const MAY_USE_THE_SCREEN = process.env['OMNE_TESTBED_SCREEN'] === '1'

type Options = Readonly<Record<string, string | number>>
type Signal = 'TERM' | 'USR1' | 'STOP' | 'CONT'

const literally = (words: string): string => words.replaceAll(/[\\^$.|?*+()[\]{}]/g, '\\$&')
const pidsWith = (words: string): readonly number[] => {
  try {
    const found = execFileSync('pgrep', ['-f', '--', literally(words)], { encoding: 'utf8' })
    return found.split('\n').filter(Boolean).map(Number)
  } catch {
    return []
  }
}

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
    const how = front ? ['-W', '-n'] : ['-g', '-F', '-W', '-n']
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

  async stop(withinMs = 6000): Promise<void> {
    this.send('TERM')
    await this.over
    // It may still be letting go of a key, or be only just starting: one that never wrote a word is waited for.
    let unborn = existsSync(this.log) ? 0 : 1500 / 50
    for (let left = withinMs / 50; left > 0 && (unborn > 0 || this.isRunning()); left -= 1) {
      this.send(left <= 20 ? 'KILL' : 'TERM')
      unborn -= 1
      await sleep(50)
    }
    try {
      rmSync(`${this.log}.profile`, { recursive: true, force: true, maxRetries: 5 })
    } catch {
      return
    }
  }

  private isRunning(): boolean {
    return pidsWith(`--log ${this.log}`).length > 0
  }

  signal(name: Signal): void {
    this.send(name)
  }

  private send(name: Signal | 'KILL'): void {
    try {
      execFileSync('pkill', [`-${name}`, '-f', '--', literally(`--log ${this.log}`)])
    } catch {
      return
    }
  }
}

export class Stage {
  readonly directory: string
  private readonly running: Running[] = []
  private over = false

  constructor(directory = mkdtempSync(join(tmpdir(), 'omne-testbed-'))) {
    this.directory = realpathSync(directory)
  }

  private start(
    app: string,
    name: string,
    options: Options,
    front = false,
    shell?: string,
  ): Running {
    if (this.over) throw new Error('the trial is over: nothing more is started')
    const before = this.running.filter(({ log }) =>
      log.startsWith(join(this.directory, name)),
    ).length
    const file = before === 0 ? name : `${name}-${String(before + 1)}`
    const one = new Running(app, join(this.directory, `${file}.jsonl`), options, front, shell)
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

  async subject(options: Options = {}): Promise<Readonly<{ window: Running; pid: number }>> {
    const window = this.start(appPath(SUBJECT), 'subject', { x: 700, ...options })
    return { window, pid: Number((await window.first('ready'))['pid']) }
  }

  async modern(options: Options = {}): Promise<Readonly<{ window: Running; pid: number }>> {
    const window = this.start(appPath(MODERN), 'modern', options)
    return { window, pid: Number((await window.first('ready'))['pid']) }
  }

  async web(
    electron: string,
    options: Options = {},
    shell: 'shell' | 'bench-shell' = 'shell',
  ): Promise<Readonly<{ window: Running; pid: number }>> {
    const page = join(import.meta.dirname, '..', 'native', shell)
    const window = this.start(page, 'web', options, false, electron)
    return { window, pid: Number((await window.first('ready', 30_000))['pid']) }
  }

  hand(mode: string, options: Options = {}): Running {
    return this.start(appPath(HAND), `hand-${mode}`, { mode, ...options })
  }

  /** From here on nothing more is started, and a program the system is only just starting finds this file and leaves. */
  seal(): void {
    this.over = true
    writeFileSync(join(this.directory, 'over'), '')
  }

  left(): readonly number[] {
    return pidsWith(`--log ${this.directory}/`)
  }

  /** Those that send keys end first: with the windows gone, a key would go to whatever comes forward. The guard ends last. */
  async close(): Promise<void> {
    this.seal()
    const isOf = (modes: string) => (one: Running) =>
      new RegExp(`hand-(?:${modes})[^/]*$`).test(one.log)
    const [sends, guards] = [isOf('act|person'), isOf('guard')]
    await Promise.all(this.running.filter(sends).map(one => one.stop()))
    const rest = this.running.filter(one => !sends(one) && !guards(one))
    await Promise.all(rest.map(one => one.stop()))
    await Promise.all(this.running.filter(guards).map(one => one.stop(30_000)))
  }
}
