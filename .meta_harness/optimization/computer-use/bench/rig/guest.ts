// One guest for one task: made from a base, thrown away after it. Nothing of this machine is shared with it.
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const TART = process.env['COMPUTER_BENCH_TART'] ?? 'tart'
const tart = (...args: readonly string[]) => spawnSync(TART, args, { encoding: 'utf8' })

export type Ran = Readonly<{ status: number | null; out: string; err: string }>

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
      if ((await this.run('pgrep -x Dock && pgrep -x Finder', { seconds: 10 })).status === 0) return
      await sleep(1_000)
    }
    throw new Error('nobody was logged in after four minutes')
  }

  /** As whoever is logged in there. What takes longer than it may is ended here, and is told by no status. */
  run(script: string, { input = '', seconds = 120 } = {}): Promise<Ran> {
    return new Promise(done => {
      const at = spawn(TART, ['exec', '-i', this.name, 'zsh', '-lc', script])
      let [out, err] = ['', '']
      at.stdout.on('data', chunk => (out += String(chunk)))
      at.stderr.on('data', chunk => (err += String(chunk)))
      const over = setTimeout(() => at.kill('SIGKILL'), seconds * 1_000)
      at.once('close', status => {
        clearTimeout(over)
        done({ status, out, err })
      })
      at.stdin.on('error', () => undefined)
      at.stdin.end(input)
    })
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
  put(file: string, to: string): Promise<void> {
    return this.#streams(`mkdir -p "$(dirname ~/${quoted(to)})" && cat > ~/${quoted(to)}`, at =>
      createReadStream(file).pipe(at.stdin!),
    )
  }
  takes(script: string, file: string): Promise<void> {
    return this.#streams(script, at => {
      at.stdin!.end()
      at.stdout!.pipe(createWriteStream(file))
    })
  }
  #streams(script: string, joins: (at: ReturnType<typeof spawn>) => void): Promise<void> {
    return new Promise((done, fail) => {
      const at = spawn(TART, ['exec', '-i', this.name, 'zsh', '-lc', script])
      let err = ''
      at.stderr.on('data', chunk => (err += String(chunk)))
      at.once('close', status =>
        status === 0 ? done() : fail(new Error(err || `ended with ${String(status)}`)),
      )
      joins(at)
    })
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
