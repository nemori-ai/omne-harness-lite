// Programs of the trials that need the permissions of the system. The system gives them to what started a program: begun by
// the system itself, each has those of the trial helper, and whoever runs the tests needs none.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildTrial } from '../../computer-helper/scripts/build.ts'

export function trialProgram(main: string) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'trial-program-')))
  const executable = buildTrial(place, main)
  const told = join(place, 'told')
  return {
    executable,
    /** What it said until it ended; `front`: it is one that a person opens. */
    said(args: readonly string[], { front = false, withinMs = 30_000 } = {}): string {
      rmSync(told, { force: true })
      const app = dirname(dirname(dirname(executable)))
      const how = [...(front ? [] : ['-g']), '-W', '-n', '--stdout', told]
      execFileSync('/usr/bin/open', [...how, app, '--args', ...args], { timeout: withinMs })
      return readFileSync(told, 'utf8').trim()
    },
    ends: () => rmSync(place, { recursive: true, force: true }),
  }
}
