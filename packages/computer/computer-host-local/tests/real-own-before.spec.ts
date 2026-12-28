/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: an agent works in a window that the person has open, while they
// write in one of theirs. Theirs lies over a part of it, and stays there.
import { execFileSync, spawn } from 'node:child_process'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import {
  EDGES,
  MAY_ADD_A_SCREEN,
  TRIAL_APPS,
  trialLog,
} from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, comesTo, longestInFront, pointing, trials } from './own.ts'

const log = trialLog('boxes')
const heard = (what: RegExp) => comesTo(() => log.lines().some(line => what.test(line)))

it(
  'presses and drags in a window of the person, and leaves it under what lies over it',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    log.forget()
    const { came, seen, person } = await trials(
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
    expect(came).toMatchObject({ presses: [GOES, GOES], slides: GOES, drags: [GOES, true] })
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(50)
    const [ours, edges] = [BOXES.name, basename(EDGES)]
    expect(seen.raised.filter(line => line.startsWith(`${ours} `) && line.includes(edges))).toEqual(
      [],
    )
    expect(seen.windowsMoved).toBe(0)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)

it(
  'does without a button whose new window came over the person, and goes on with the others',
  { skip: !MAY_ADD_A_SCREEN, timeout: 90_000 },
  async () => {
    log.forget()
    const { came } = await trials([BOXES.name], async ({ agent, desktop, noted }) => {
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
    expect(came).toEqual({ within: [GOES, GOES], beyond: [GOES, 'touches-person'], after: GOES })
  },
)
