// pnpm run own-screen [-- --calm <seconds>]: the trials that add the screen of the agents to this machine. It waits until
// nobody touched the keyboard or the pointer for that long, takes about three minutes, and ends at once when somebody does.
// Before the first: `node scripts/build.ts --own-screen` here, `node scripts/build.ts --trial` in computer-helper.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { appPath, BOXES, ENGINE } from '../src/apps.ts'
import { SCREEN_ALLOWED, TRIAL_APPS } from '../src/outside.ts'

const TRIALS = [
  'real-own-boxes',
  'real-own-work',
  'real-own-screen',
  'real-own-return',
  'real-fronted',
]
// pnpm hands its own `--` on.
const args = process.argv.slice(2).filter(arg => arg !== '--')
const { values } = parseArgs({ args, options: { calm: { type: 'string', default: '180' } } })
const idleSeconds = () => {
  const told = execFileSync('ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8' })
  return Number(/"HIDIdleTime" = (\d+)/u.exec(told)?.[1] ?? 0) / 1e9
}
const calm = async (seconds: number) => {
  while (idleSeconds() < seconds) await sleep(1_000)
}

mkdirSync(TRIAL_APPS, { recursive: true })
for (const app of [BOXES, ENGINE]) {
  const place = join(TRIAL_APPS, basename(appPath(app)))
  rmSync(place, { recursive: true, force: true })
  execFileSync('cp', ['-cR', appPath(app), place])
}
await calm(Number(values.calm))
const say = (what: string) => process.stdout.write(`${what}\n`)
say('at the screen now')
writeFileSync(SCREEN_ALLOWED, '')
const failed: string[] = []
try {
  for (const name of TRIALS) {
    // The keys of a trial count as somebody's for a moment.
    await calm(3)
    const run = ['exec', 'vitest', 'run', '--mode', 'slow', '--typecheck.enabled=false']
    const { status } = spawnSync('pnpm', [...run, `tests/${name}.spec.ts`], {
      cwd: resolve(import.meta.dirname, '../../computer-host-local'),
      env: { ...process.env, OMNE_OWN_SCREEN: '1' },
      stdio: 'inherit',
    })
    if (status !== 0) failed.push(name)
  }
} finally {
  rmSync(SCREEN_ALLOWED, { force: true })
}
say(`done with the screen; failed: ${failed.join(' ') || 'none'}`)
process.exitCode = failed.length === 0 ? 0 : 1
