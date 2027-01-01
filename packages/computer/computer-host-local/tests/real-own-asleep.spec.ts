/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: an application that draws every part of itself, and brings its
// window up over that of the person as soon as it is woken. It is left to rest, and hears the keys and the pointer all the same.
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { SURFACE } from '@omne-harness/computer-testbed/apps'
import {
  EDGES,
  MAY_ADD_A_SCREEN,
  TRIAL_APPS,
  trialLog,
} from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { given, trials } from './own.ts'

const log = trialLog('surface')
type Told = Readonly<{
  kind: 'up' | 'key' | 'press'
  held: readonly string[]
  at: readonly [number, number] | null
  code: number
}>
const F4 = 118
const RIGHT = 124

it(
  'gets keys with what is held, and where the pointer is, without being woken again',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    const { came, seen, waysOff } = await trials(
      [SURFACE.name],
      async ({ agent, desktop, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${SURFACE.name}.app`)])
        await sleep(3_000)
        execFileSync('/usr/bin/open', ['-a', 'Finder'])
        await sleep(1_000)
        const lies = spawn(EDGES, ['over', SURFACE.name])
        await sleep(1_500)
        const own = await agent('draws', SURFACE.name)
        const { allowed, window } = own
        const asked = { allowed, window, scope: null, longSide: 1_400 }
        const dense =
          given(await desktop.shot('mine', 'draws', asked)).image.width / own.opened.window.width
        log.forget()
        const does = (name: string, step: ActStep) =>
          noted(name, async () => {
            const { steps } = await own.act(step)
            await sleep(1_800)
            given(await desktop.shot('mine', 'draws', asked))
            return steps
          })
        await noted('there', async () => {
          const hover: ActStep = { do: 'hover', on: [300 * dense, 150 * dense] }
          const { steps } = await own.act(hover, { do: 'press', key: 'f4', held: [] })
          await sleep(1_800)
          given(await desktop.shot('mine', 'draws', asked))
          return steps
        })
        await does('held', { do: 'press', key: 'f4', held: ['cmd', 'shift'] })
        await does('click', { do: 'click', on: [120 * dense, 200 * dense], times: 1, held: [] })
        await does('key', { do: 'press', key: 'right', held: [] })
        lies.kill()
      },
    )
    const told = log.lines().map(line => JSON.parse(line) as Told)
    process.stdout.write(`SAY ${JSON.stringify({ told, raised: seen.raised })}\n`)
    const goes = [{ end: expect.stringMatching(/^(?:done|sent)$/u) }]
    expect(came).toMatchObject({ held: goes, there: [...goes, ...goes], click: goes, key: goes })
    // What wakes it comes to it as a press far off the window.
    const [there, first, press, last] = told
      .slice(told.findIndex(({ kind }) => kind === 'key'))
      .filter(({ kind }) => kind !== 'up')
    expect(first).toMatchObject({ kind: 'key', code: F4, held: ['cmd', 'shift'] })
    expect(there).toMatchObject({ kind: 'key', code: F4, held: [], at: [300, 150] })
    expect(press).toMatchObject({ kind: 'press', held: [] })
    expect(last).toMatchObject({ kind: 'key', code: RIGHT, held: [] })
    for (const { at } of [press!, last!])
      expect(Math.hypot(at![0] - 120, at![1] - 200), 'where it was pressed').toBeLessThan(1.5)
    // Woken once, and never since.
    expect(told.filter(({ kind }) => kind === 'up').length).toBeLessThanOrEqual(1)
    expect(waysOff).toMatchObject([{ way: 'native wake' }])
    expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: [] })
  },
)

it(
  'stays awake for a while between two steps, and rests when none comes',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    const page = trialLog('shell')
    page.forget()
    const { came, seen, waysOff } = await trials(['TrialShell'], async ({ agent, noted }) => {
      execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, 'Trial Shell.app')])
      await sleep(3_500)
      execFileSync('/usr/bin/open', ['-a', 'Finder'])
      await sleep(1_000)
      const lies = spawn(EDGES, ['over', 'Trial Shell'])
      await sleep(1_500)
      const own = await agent('finds', 'Trial Shell')
      const ends = async (step: ActStep) => (await own.act(step)).steps.map(({ end }) => end)
      await noted('asks', () => ends({ do: 'press', key: 'p', held: ['cmd'] }))
      // As long as an agent thinks about what it sees.
      await sleep(6_000)
      await noted('there', () => own.ref(/text field "Finds" .*?ref=(\S+)/u))
      await noted('writes', async () => {
        const on = await own.ref(/text field "Finds" .*?ref=(\S+)/u)
        return ends({ do: 'fill', on, text: 'runbook', where: 'all', finish: 'enter' })
      })
      await sleep(22_000)
      await noted('rests', async () => page.lines().at(-1))
      lies.kill()
    })
    process.stdout.write(
      `SAY ${JSON.stringify(page.lines().filter(line => !line.startsWith('{')))}\n`,
    )
    const goes = [expect.stringMatching(/^(?:done|sent)$/u)]
    expect(came).toMatchObject({ asks: goes, writes: goes, rests: 'rests' })
    expect(came['there']).not.toBe('none')
    const told = page.lines().filter(line => !line.startsWith('{'))
    expect(told.slice(told.indexOf('finds up')).slice(0, 3)).toEqual([
      'finds up',
      'finds found runbook',
      'rests',
    ])
    expect(seen.raised.filter(line => /^TrialShell .* over edges /u.test(line))).toEqual([])
    expect(waysOff).toEqual([])
  },
)

it(
  'writes every letter after the one before it, in a page that is slow to do what it is asked',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const page = trialLog('shell')
    page.forget()
    const { came } = await trials(['TrialShell'], async ({ agent, noted }) => {
      execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, 'Trial Shell.app')])
      await sleep(3_500)
      execFileSync('/usr/bin/open', ['-a', 'Finder'])
      await sleep(1_000)
      const own = await agent('writes', 'Trial Shell')
      await noted('rounds', async () => {
        for (let round = 0; round < 6; round += 1) {
          await own.act({ do: 'press', key: 'p', held: ['cmd'] })
          const on = await own.ref(/text field "Finds" .*?ref=(\S+)/u)
          await own.act({ do: 'fill', on, text: 'runbook', where: 'all', finish: 'stay' })
          await own.act({ do: 'fill', on, text: 'handbook', where: 'all', finish: 'enter' })
        }
        return page.lines().filter(line => line.startsWith('finds found'))
      })
    })
    expect(came).toEqual({ rounds: Array.from({ length: 6 }, () => 'finds found handbook') })
  },
)
