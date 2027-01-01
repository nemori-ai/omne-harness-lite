// pnpm run own-screen [-- --calm <seconds>] [--displays 2560x1440,1920x1080] [--only real-own-work] [--named 'a menu']: the trials that add the screen of the agents to this machine. It waits until
// nobody touched the keyboard or the pointer for that long, takes about three minutes, and ends at once when somebody does.
// Where the machine has no display on, or others are named, such as no wire goes to stand for those of the person.
// Before the first: `node scripts/build.ts --own-screen` here, `node scripts/build.ts --trial` in computer-helper.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { appPath, BOXES, CANVAS, DESKS, EAGER, ENGINE, SURFACE } from '../src/apps.ts'
import { isNone, personsDisplays } from '../src/displays.ts'
import { SCREEN_ALLOWED, TRIAL_APPS } from '../src/outside.ts'

const TRIALS = [
  'real-own-boxes',
  'real-own-work',
  'real-own-screen',
  'real-own-return',
  'real-own-places',
  'real-fronted',
  'real-own-over',
  'real-own-menus',
  'real-own-panels',
  'real-own-beside',
  'real-own-asks',
  'real-own-asleep',
  'real-own-before',
  'real-own-sight',
  'real-own-strokes',
  'real-own-hover',
  'real-own-drag',
  'real-own-displays',
  // The system asks the person about a picture of a whole display, and what it asks with takes the front for a while.
  'real-own-edge',
  'real-own-many',
]
// pnpm hands its own `--` on.
const args = process.argv.slice(2).filter(arg => arg !== '--')
const { values } = parseArgs({
  args,
  options: {
    calm: { type: 'string', default: '180' },
    displays: { type: 'string' },
    only: { type: 'string' },
    named: { type: 'string' },
  },
})
const say = (what: string) => process.stdout.write(`${what}\n`)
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

/** Where the machine has none, or others were asked for. */
async function displaysFor(named: string | undefined) {
  const displays = personsDisplays()
  let all = await displays.look()
  const wanted = named ?? (isNone(all) ? '2560x1440' : undefined)
  if (wanted === undefined) return void (await displays.end())
  for (const size of wanted.split(',')) all = await displays.add(size)
  say(`displays that stand for those of the person: ${JSON.stringify(all)}`)
  return displays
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
for (const app of [BOXES, CANVAS, EAGER, ENGINE, SURFACE, ...DESKS]) {
  const place = join(TRIAL_APPS, basename(appPath(app)))
  rmSync(place, { recursive: true, force: true })
  execFileSync('cp', ['-cR', appPath(app), place])
}
await calm(Number(values.calm))
rmSync(ENDED, { force: true })
say('at the screen now')
writeFileSync(SCREEN_ALLOWED, '')
let displays = await displaysFor(values.displays)
const failed: string[] = []
try {
  for (const name of values.only?.split(',') ?? TRIALS) {
    // The keys of a trial count as somebody's for a moment.
    while (idleSeconds() < 3) await sleep(500)
    await othersDone()
    endTrialApps()
    // That one puts up displays of its own and takes them away again.
    const hasOwn = name === 'real-own-displays'
    if (hasOwn) await displays?.end()
    const run = ['exec', 'vitest', 'run', '--mode', 'slow', '--typecheck.enabled=false']
    const those = values.named === undefined ? [] : ['-t', values.named]
    const { status } = spawnSync('pnpm', [...run, `tests/${name}.spec.ts`, ...those], {
      cwd: resolve(import.meta.dirname, '../../computer-host-local'),
      env: { ...process.env, OMNE_OWN_SCREEN: '1' },
      stdio: 'inherit',
    })
    if (status !== 0) failed.push(name)
    if (hasOwn && displays !== undefined) displays = await displaysFor(values.displays)
  }
} finally {
  rmSync(SCREEN_ALLOWED, { force: true })
  await displays?.end()
  endTrialApps()
  // Whoever is there within these seconds came while the trials were on.
  await sleep(3_000)
  if (idleSeconds() > 2) writeFileSync(ENDED, '')
}
say(`done with the screen; failed: ${failed.join(' ') || 'none'}`)
process.exitCode = failed.length === 0 ? 0 : 1
