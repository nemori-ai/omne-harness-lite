// One guest for one task: made from a base, thrown away after it. Nothing of this machine is shared with it.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const TART = process.env['COMPUTER_BENCH_TART'] ?? 'tart'
const tart = (...args: readonly string[]) => spawnSync(TART, args, { encoding: 'utf8' })

export type Ran = Readonly<{ status: number | null; out: string; err: string }>

/** Now and then what was run is over and the line to the guest stays open: so it says itself that it is. */
const LINGERS_MS = 1_000
const TAIL = 32
const OVER = '=== over: '
const saysOver = (script: string): string =>
  `(\n${script}\n)\nover=$?; print -r -- "${OVER}$over"; exit $over`
const OVER_AT_THE_END = new RegExp(`${OVER}(\\d+)\\n$`, 'u')

const NOT_REACHED = 'Failed to connect to the VM using its control socket'

function ended(at: ChildProcess): Promise<Pick<Ran, 'status' | 'err'>> {
  let err = ''
  at.stderr!.on('data', chunk => (err += String(chunk)))
  return new Promise(done => at.once('close', status => done({ status, err })))
}

/** After the login a program of the system has the front and keeps it. Whoever sits down has the Finder there. */
const DESKTOP_IS_THERE = `pgrep -x Dock && osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.apple.finder").firstObject.activateWithOptions(0)' && sleep 0.5 && lsappinfo info "$(lsappinfo front)" | grep -q 'bundleID="com.apple.finder"'`

export class Guest {
  readonly name: string
  #isUp = false

  private constructor(name: string) {
    this.name = name
  }

  static async from(base: string, name: string): Promise<Guest> {
    const cloned = tart('clone', base, name)
    if (cloned.status !== 0) throw new Error(`no guest from ${base}: ${cloned.stderr}`)
    const guest = new Guest(name)
    try {
      await guest.#up()
    } catch (failure) {
      guest.ends()
      throw failure
    }
    return guest
  }

  async #up(): Promise<void> {
    const args = ['run', this.name, '--no-graphics', '--no-audio', '--no-clipboard']
    const machine = spawn(TART, args, { stdio: 'ignore', detached: true })
    machine.unref()
    this.#isUp = true
    for (let looks = 0; looks < 240; looks += 1) {
      if (machine.exitCode !== null)
        throw new Error(`the guest ended with ${String(machine.exitCode)}`)
      if ((await this.run(DESKTOP_IS_THERE, { seconds: 10 })).status === 0) return
      await sleep(1_000)
    }
    throw new Error('nobody was logged in after four minutes')
  }

  /** As whoever is logged in there. What takes longer than it may is ended here, and is told by no status. */
  run(
    script: string,
    { input = '', seconds = 120 }: Readonly<{ input?: string | Buffer; seconds?: number }> = {},
  ): Promise<Ran> {
    return this.#reached(async () => {
      const at = this.#starts(saysOver(script))
      let out = ''
      at.stdout!.on('data', chunk => {
        out += String(chunk)
        if (OVER_AT_THE_END.test(out.slice(-TAIL)))
          setTimeout(() => at.kill('SIGKILL'), LINGERS_MS).unref()
      })
      const late = setTimeout(() => at.kill('SIGKILL'), seconds * 1_000)
      at.stdin!.on('error', () => undefined)
      at.stdin!.end(input)
      const { status, err } = await ended(at)
      clearTimeout(late)
      const over = OVER_AT_THE_END.exec(out.slice(-TAIL))
      return over === null
        ? { status, out, err }
        : { status: Number(over[1]), out: out.slice(0, -over[0].length), err }
    })
  }

  #starts = (script: string) => spawn(TART, ['exec', '-i', this.name, 'zsh', '-lc', script])

  /** Now and then the guest is not reached at first. Then nothing of it was run, and it may be asked again. */
  async #reached(asks: () => Promise<Ran>): Promise<Ran> {
    for (let more = 10; ; more -= 1) {
      const ran = await asks()
      if (ran.status === 0 || more === 0 || !ran.err.includes(NOT_REACHED)) return ran
      await sleep(1_000)
    }
  }

  async must(script: string, more?: Parameters<Guest['run']>[1]): Promise<string> {
    const { status, out, err } = await this.run(script, more)
    if (status !== 0)
      throw new Error(
        `in the guest, ${String(status)}: ${script.slice(0, 200)}\n${err}${out}`.slice(0, 3_000),
      )
    return out
  }

  /** `to` is a path in the home of whoever is logged in. */
  async put(file: string, to: string): Promise<void> {
    const place = `~/${quoted(to)}`
    const input = readFileSync(file)
    await this.must(`mkdir -p "$(dirname ${place})" && cat > ${place}`, { input, seconds: 300 })
  }
  async takes(script: string, file: string): Promise<void> {
    const said = await this.must(`(${script}) | base64`, { seconds: 300 })
    writeFileSync(file, Buffer.from(said, 'base64'))
  }

  /** The address of this machine as the guest sees it. */
  async host(): Promise<string> {
    const found = /gateway: ([\d.]+)/u.exec(await this.must('route -n get default'))?.[1]
    if (found === undefined) throw new Error('the guest has no way out')
    return found
  }

  ends(): void {
    if (this.#isUp) tart('stop', '--timeout', '5', this.name)
    this.#isUp = false
    tart('delete', this.name)
  }
}

export const quoted = (text: string): string => `'${text.replaceAll("'", String.raw`'\''`)}'`
