// pnpm run own-screen [-- --calm <seconds>] [--displays 2560x1440,1920x1080] [--only real-own-work]: the trials that add the screen of the agents to this machine. It waits until
// nobody touched the keyboard or the pointer for that long, takes about three minutes, and ends at once when somebody does.
// Where the machine has no display on, or others are named, such as no wire goes to stand for those of the person.
// Before the first: `node scripts/build.ts --own-screen` here, `node scripts/build.ts --trial` in computer-helper.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { appPath, BOXES, ENGINE } from '../src/apps.ts'
import { DISPLAYS, SCREEN_ALLOWED, TRIAL_APPS } from '../src/outside.ts'

const TRIALS = [
  'real-own-edge',
  'real-own-boxes',
  'real-own-work',
  'real-own-screen',
  'real-own-return',
  'real-fronted',
  'real-own-over',
  'real-own-menus',
  'real-own-hover',
  'real-own-drag',
]
// pnpm hands its own `--` on.
const args = process.argv.slice(2).filter(arg => arg !== '--')
const { values } = parseArgs({
  args,
  options: {
    calm: { type: 'string', default: '180' },
    displays: { type: 'string' },
    only: { type: 'string' },
  },
})
const idleSeconds = () => {
  const told = execFileSync('ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8' })
  return Number(/"HIDIdleTime" = (\d+)/u.exec(told)?.[1] ?? 0) / 1e9
}
/** Written when the last trials ended with nobody there: the keys they sent themselves count as somebody's too. */
const ENDED = '/tmp/omne-own-screen-ended'
const nobodySince = () => {
  if (!existsSync(ENDED)) return false
  const now = /* wall-clock: operation-timing -- the age of a file on this disk */ Date.now()
  const seconds = (now - statSync(ENDED).mtimeMs) / 1_000
  return seconds < 1_800 && idleSeconds() > seconds - 1
}
const calm = async (seconds: number) => {
  while (idleSeconds() < seconds && !nobodySince()) await sleep(1_000)
}

/** What the system puts up by itself while no display is on; it goes as soon as another comes. */
const NO_DISPLAY = 0x756e6b6e
type Display = Readonly<{ id: number; vendor: number; at: readonly number[] }>
async function personsDisplays(named: string | undefined) {
  const holds = spawn(DISPLAYS, [], { stdio: ['pipe', 'pipe', 'inherit'] })
  const told = createInterface({ input: holds.stdout })[Symbol.asyncIterator]()
  const asked = async (line: string) => {
    holds.stdin.write(`${line}\n`)
    return JSON.parse(String((await told.next()).value)) as readonly Display[]
  }
  const now = await asked('look')
  const isNone = now.every(({ vendor }) => vendor === NO_DISPLAY)
  const wanted = named ?? (isNone ? '2560x1440' : undefined)
  if (wanted === undefined) return void holds.stdin.end()
  let all = now
  for (const size of wanted.split(',')) all = await asked(`add ${size.replace('x', ' ')}`)
  process.stdout.write(`displays that stand for those of the person: ${JSON.stringify(all)}\n`)
  return { end: () => holds.stdin.end() }
}

/** Another checkout may be at the tests of the desktop application, whose windows come to the front: these wait for them, and
 * where `SCREEN_ALLOWED` is there others may wait for these. */
const othersDone = async () => {
  const isAtIt = () =>
    spawnSync('/usr/bin/pgrep', [
      '-f',
      '(apps/desktop/out/test/.*/Contents/MacOS/omne|electron/dist/Electron.app/Contents/MacOS/Electron) .*--(inspect|remote-debugging-port)',
    ]).status === 0
  for (let quiet = 0; quiet < 5; quiet += 1) {
    if (isAtIt()) quiet = -1
    await sleep(1_000)
  }
}

/** Those copied to that place, and the programs a trial builds for itself, are nobody's but ours. One that has a menu open
 * may not end when it is asked to, and one that a broken trial left would stand in the way of the next. */
const endTrialApps = () => {
  for (const ours of [`${TRIAL_APPS}/`, '/trial-program-.*/OMNE Trial Helper.app/'])
    spawnSync('/usr/bin/pkill', ['-KILL', '-f', ours])
}

mkdirSync(TRIAL_APPS, { recursive: true })
for (const app of [BOXES, ENGINE]) {
  const place = join(TRIAL_APPS, basename(appPath(app)))
  rmSync(place, { recursive: true, force: true })
  execFileSync('cp', ['-cR', appPath(app), place])
}
await calm(Number(values.calm))
rmSync(ENDED, { force: true })
const say = (what: string) => process.stdout.write(`${what}\n`)
say('at the screen now')
writeFileSync(SCREEN_ALLOWED, '')
const displays = await personsDisplays(values.displays)
const failed: string[] = []
try {
  for (const name of values.only?.split(',') ?? TRIALS) {
    // The keys of a trial count as somebody's for a moment.
    while (idleSeconds() < 3) await sleep(500)
    await othersDone()
    endTrialApps()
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
  displays?.end()
  endTrialApps()
  // Whoever is there within these seconds came while the trials were on.
  await sleep(3_000)
  if (idleSeconds() > 2) writeFileSync(ENDED, '')
}
say(`done with the screen; failed: ${failed.join(' ') || 'none'}`)
process.exitCode = failed.length === 0 ? 0 : 1
