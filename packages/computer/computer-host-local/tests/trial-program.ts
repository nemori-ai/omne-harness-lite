// Programs of the trials that need the permissions of the system. The system gives them to what started a program: begun by
// the system itself, each has those of the trial helper, and whoever runs the tests needs none.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildTrial } from '../../computer-helper/scripts/build.ts'

export function trialProgram(main: string) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'trial-program-')))
  const executable = buildTrial(place, main)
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
