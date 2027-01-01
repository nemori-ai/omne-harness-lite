/** @module-tag slow */
// Slow: a window is looked at in every way, over and over, while the person types five hundred keys in theirs.
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DesktopScreen } from '@omne-harness/computer-contract'
import { countKeys, judgeSeat } from '@omne-harness/computer-testbed'
import { appPath, FORWARD, SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Helper, helperEyes, launchBySystem, StartUnknown } from '../src/index.ts'
import { ofPrograms, provenBy } from './real-desktop.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/out/trial/OMNE Trial Helper.app')

it(
  'looking touches nothing of the seat: no key of the person is lost, and none comes late',
  { skip: !MAY_USE_THE_SCREEN, timeout: 90_000 },
  async context => {
    const stage = new Stage()
    const helper = new Helper({ launch: launchBySystem(TRIAL) })
    const eyes = helperEyes(helper)
    try {
      await stage.subject({ show: 'controls', rows: 300, seconds: 80 })
      const { pid, window } = await stage.person({ seconds: 80 })
      const witness = stage.hand('witness', { seconds: 60 })
      const from = (await witness.first('keyboard')).t
      const typing = stage.hand('person', { person: pid, keys: 500 })
      await typing.first('typed')
      let looks = 0
      const typed = typing.done().then(lines => ({ lines }))
      for (let over: unknown; over === undefined; looks += 1) {
        const run = (await eyes.apps()).find(({ app }) => app.name === SUBJECT.name)!.run!
        const windows = await eyes.windows(run)
        const shown = typeof windows === 'string' ? undefined : windows[0]
        expect((await eyes.look(shown!.id, null)).kind).toBe('seen')
        expect(typeof (await eyes.picture(shown!.id, null, 1200))).toBe('object')
        const [{ id, pixels }] = (await eyes.screens()) as [DesktopScreen]
        const all = (await eyes.shown()).map(each => each.window)
        expect(await eyes.frame(id, { x: 0, y: 0, ...pixels }, all)).not.toBe('gone')
        over = await Promise.race([typed, Promise.resolve(undefined)])
      }
      const { lines } = await typed
      const verdict = judgeSeat({
        lines: witness.lines(),
        window: window.lines(),
        person: pid,
        from,
        to: lines.at(-1)!.t,
      })
      const keys = countKeys(lines, window.lines())
      process.stdout.write(
        `${looks} looks, pictures of a window and pictures of a screen; ${JSON.stringify(keys)}\n`,
      )
      expect(looks).toBeGreaterThan(10)
      expect(ofPrograms(verdict)).toEqual([])
      expect(keys).toMatchObject({ sent: 500, lost: [], strange: [] })
      expect(keys.latestMs).toBeLessThan(100)
      provenBy(verdict, context)
    } finally {
      await helper.close()
      await stage.close()
    }
  },
)

describe('starting an application', { skip: !MAY_USE_THE_SCREEN }, () => {
  const installed = join(homedir(), 'Applications', `${FORWARD.name}.app`)
  const runs = () => {
    try {
      return execFileSync('pgrep', ['-f', installed], { encoding: 'utf8' }).trim().split('\n')
    } catch {
      return []
    }
  }
  const stopAll = () => {
    for (const pid of runs()) process.kill(Number(pid))
  }
  beforeAll(() => cpSync(appPath(FORWARD), installed, { recursive: true, verbatimSymlinks: true }))
  afterEach(stopAll)
  afterAll(() => rmSync(installed, { recursive: true, force: true }))

  async function world() {
    const stage = new Stage()
    const helper = new Helper({ launch: launchBySystem(TRIAL) })
    const eyes = helperEyes(helper)
    const { pid, window } = await stage.person({ seconds: 60 })
    const { key } = (await eyes.apps()).find(({ app }) => app.name === FORWARD.name)!.app
    const end = async () => {
      await helper.close()
      await stage.close()
    }
    return { stage, helper, eyes, pid, window, key, end }
  }

  it('waits for the hands of the person to rest, and starts nothing while they do not', async () => {
    const { stage, eyes, pid, key, end } = await world()
    try {
      const typing = stage.hand('person', { person: pid, keys: 90 })
      await typing.first('typed')
      // The system tells of a key up to half a second late.
      await sleep(1_000)
      expect(await eyes.start(key, 'o1', 2000)).toBe('person-here')
      expect(runs()).toEqual([])
      await typing.done()
      const started = await eyes.start(key, 'o1', 8000)
      expect(started).toMatchObject({ cameForward: true })
      expect(runs()).toHaveLength(1)
    } finally {
      await end()
    }
  }, 60_000)

  it('gives the front back at once when the application takes it', async () => {
    const { stage, eyes, pid, key, end } = await world()
    try {
      const witness = stage.hand('witness', { seconds: 20 })
      await witness.first('front')
      expect(await eyes.start(key, 'o1', 8000)).toMatchObject({ cameForward: true })
      await sleep(500)
      const fronts = witness.lines().filter(line => line.kind === 'front')
      const taken = fronts.findIndex(line => line['pid'] !== pid)
      // It may be so short that the window of the person never hears of it.
      expect(taken).toBeGreaterThan(-1)
      const back = fronts.slice(taken).find(line => line['pid'] === pid)
      expect(fronts.at(-1)!['pid']).toBe(pid)
      const awayMs = (back!.t - fronts[taken]!.t) / 1e6
      process.stdout.write(`the front was away for ${awayMs.toFixed(0)} ms\n`)
      expect(awayMs).toBeLessThan(500)
    } finally {
      await end()
    }
  }, 60_000)

  it('is in doubt when the helper falls on the way, and never happens twice', async () => {
    const { helper, eyes, key, end } = await world()
    try {
      const starting = eyes.start(key, 'o1', 8000).catch((error: unknown) => error)
      while (runs().length === 0) await sleep(20)
      await helper.close()
      expect(await starting).toBeInstanceOf(StartUnknown)
      await sleep(1500)
      expect(runs()).toHaveLength(1)
    } finally {
      await end()
    }
  }, 60_000)
})
