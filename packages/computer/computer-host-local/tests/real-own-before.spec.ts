/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: an agent works in a window that the person has open, while they
// write in one of theirs. Theirs lies over a part of it, and stays there.
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import {
  EDGES,
  MAY_ADD_A_SCREEN,
  TRIAL_APPS,
  trialLog,
} from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import {
  A_MOMENT_MS,
  CARRIES_FOR_AGENTS,
  comesTo,
  longestInFront,
  ONLY_BY_HAND,
  overEdges,
  pointing,
  RAISES_WHAT_OPENS,
  trials,
} from './own.ts'

const log = trialLog('boxes')
const heard = (what: RegExp) => comesTo(() => log.lines().some(line => what.test(line)))

it(
  'presses and drags in a window of the person, and leaves it under what lies over it',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    log.forget()
    const { came, seen, person, waysOff } = await trials(
      [BOXES.name],
      async ({ agent, desktop, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${BOXES.name}.app`)])
        await sleep(2_500)
        const over = spawn(EDGES, ['over', BOXES.name])
        await sleep(1_500)
        const own = await agent('before', BOXES.name)
        const at = await pointing(desktop, own, 'before', log)
        await noted('presses', async () => [
          await at.click(at.part('Rich')),
          await at.click(at.part('Rich')),
        ])
        await noted('slides', () => at.drag(at.part('Slide', -80), at.part('Slide', 40)))
        await noted('drags', async () => [
          await at.drag(at.part('Card'), at.part('Shelf')),
          await heard(/^dropped/u),
        ])
        await noted('writes', () => own.act({ do: 'press', key: 'x', held: [] }))
        over.kill()
        await desktop.done('mine', 'before', null)
      },
      { typist: true, isSlow: true },
    )
    const GOES = expect.stringMatching(/^(?:done|sent)$/u)
    const drags = CARRIES_FOR_AGENTS ? [GOES, true] : [ONLY_BY_HAND, false]
    expect(came).toMatchObject({ presses: [GOES, GOES], slides: GOES, drags })
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(50)
    expect(seen.raised.filter(overEdges(BOXES.name))).toEqual([])
    expect(waysOff).toEqual([])
    expect(seen.windowsMoved).toBe(0)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)

it(
  'leaves a page of the person under what lies over it, whatever they had in front last',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    const page = trialLog('shell')
    page.forget()
    const { came, seen, waysOff } = await trials(
      ['TrialShell'],
      async ({ agent, desktop, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, 'Trial Shell.app')])
        await sleep(3_500)
        // It comes to the front as it starts, and they go elsewhere.
        execFileSync('/usr/bin/open', ['-a', 'Finder'])
        await sleep(1_500)
        const over = spawn(EDGES, ['over', 'Trial Shell'])
        await sleep(1_500)
        const own = await agent('page', 'Trial Shell')
        const at = await pointing(desktop, own, 'page', page)
        for (const round of [1, 2, 3])
          await noted(`round ${String(round)}`, async () => {
            // They clicked a window and closed it: what the window server takes to be in front is gone. On a machine where
            // no mouse was used since it started, it goes by the number of the click alone.
            execFileSync(EDGES, ['last'])
            return [await at.click(at.part('row')), await at.click(at.part('line'))]
          })
        over.kill()
        await desktop.done('mine', 'page', null)
      },
    )
    const GOES = expect.stringMatching(/^(?:done|sent)$/u)
    expect(Object.values(came)).toEqual([1, 2, 3].map(() => [GOES, GOES]))
    const rose = seen.raised.filter(line => /^TrialShell .* over edges /u.test(line))
    expect([rose, waysOff]).toEqual([[], []])
  },
)

it(
  'does without a button whose new window came over the person, and goes on with the others',
  { skip: !MAY_ADD_A_SCREEN, timeout: 90_000 },
  async () => {
    log.forget()
    const { came, seen } = await trials([BOXES.name], async ({ agent, desktop, noted }) => {
      execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${BOXES.name}.app`)])
      await sleep(2_500)
      const over = spawn(EDGES, ['over', BOXES.name])
      await sleep(1_500)
      const own = await agent('before', BOXES.name)
      const pressed = async (name: string) => {
        const [step] = (await own.press(name)).steps
        await sleep(1_000)
        return step!.end === 'refused' ? step!.why : step!.end
      }
      // What this one opens lies no further over the person than its window did, and the other's does.
      await noted('within', async () => [await pressed('New'), await pressed('New')])
      await noted('beyond', async () => [await pressed('Panel'), await pressed('Panel')])
      await noted('after', () => pressed('New'))
      over.kill()
      await desktop.done('mine', 'before', null)
    })
    const GOES = expect.stringMatching(/^(?:done|sent)$/u)
    // Where it brings no window up, what opens may still lie over another of the person's, as many as they have open.
    const again = RAISES_WHAT_OPENS
      ? 'touches-person'
      : expect.stringMatching(/^(?:done|sent|touches-person)$/u)
    expect(came).toEqual({ within: [GOES, GOES], beyond: [GOES, again], after: GOES })
    if (!RAISES_WHAT_OPENS) expect(seen.raised.filter(overEdges(BOXES.name))).toEqual([])
  },
)
