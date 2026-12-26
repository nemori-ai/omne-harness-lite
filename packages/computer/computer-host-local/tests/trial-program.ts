// Programs of the trials that need the permissions of the system. The system gives them to what started a program: begun by
// the system itself, each has those of the trial helper, and whoever runs the tests needs none.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildTrial } from '../../computer-helper/scripts/build.ts'

/** Compiled once for all the trials of one file: that takes longer than most of them. */
const compiled = new Map<string, Readonly<{ place: string; executable: string }>>()
function builtIn(place: string, main: string): string {
  const known = compiled.get(main)
  if (known === undefined) {
    const kept = realpathSync(mkdtempSync(join(tmpdir(), 'trial-program-')))
    process.once('exit', () => rmSync(kept, { recursive: true, force: true }))
    compiled.set(main, { place: kept, executable: buildTrial(kept, main) })
    return builtIn(place, main)
  }
  execFileSync('cp', ['-cR', `${known.place}/.`, place])
  return join(place, relative(known.place, known.executable))
}

export function trialProgram(main: string) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'trial-program-')))
  const executable = builtIn(place, main)
  const told = join(place, 'told')
  const app = dirname(dirname(dirname(executable)))
  const saidNow = () => (existsSync(told) ? readFileSync(told, 'utf8').trim() : '')
  return {
    executable,
    /** What it said until it ended; `front`: it is one that a person opens. */
    said(args: readonly string[], { front = false, withinMs = 30_000 } = {}): string {
      rmSync(told, { force: true })
      const how = [...(front ? [] : ['-g']), '-W', '-n', '--stdout', told]
      execFileSync('/usr/bin/open', [...how, app, '--args', ...args], { timeout: withinMs })
      return saidNow()
    },
    /** One that goes on beside the trial until it is told to end, and says at the last what it came to. */
    async begins(args: readonly string[]) {
      rmSync(told, { force: true })
      const run = spawn('/usr/bin/open', ['-W', '-n', '--stdout', told, app, '--args', ...args])
      const over = new Promise(done => run.once('exit', done))
      for (let left = 100; left > 0 && !saidNow().startsWith('ready'); left -= 1) await sleep(100)
      return async () => {
        execFileSync('/usr/bin/pkill', ['-TERM', '-f', executable])
        await over
        return saidNow().split('\n').at(-1)!
      }
    },
    ends: () => rmSync(place, { recursive: true, force: true }),
  }
}
