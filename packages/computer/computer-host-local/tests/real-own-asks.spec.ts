/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what an application asks in a sheet or a list of choices comes
// up while a window of the person lies over it. The window it hangs on comes up with it, which
// is the doing of that control and of no other.
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import {
  EDGES,
  MAY_ADD_A_SCREEN,
  TRIAL_APPS,
  trialLog,
} from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { given, RAISES_WHAT_OPENS, trials } from './own.ts'

type Own = Awaited<ReturnType<Parameters<Parameters<typeof trials>[1]>[0]['agent']>>
const log = trialLog('boxes')
const GOES = expect.stringMatching(/^(?:done|sent)$/u)

const called = (name: string): ActStep => ({
  do: 'click',
  on: { called: name, role: 'button' },
  times: 1,
  held: [],
})

/** In a window that the person has open, with one of theirs over a part of it: what became of each, and what is off since. */
async function asked(
  app: string,
  program: string,
  tries: (own: Own) => Readonly<Record<string, () => ReturnType<Own['act']>>>,
) {
  return trials([program], async ({ agent, desktop, noted }) => {
    execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${app}.app`)])
    await sleep(3_500)
    execFileSync('/usr/bin/open', ['-a', 'Finder'])
    await sleep(1_000)
    const lies = spawn(EDGES, ['over', app])
    await sleep(1_500)
    const own = await agent('asks', app)
    for (const [name, what] of Object.entries(tries(own)))
      await noted(name, async () => {
        const { steps } = await what()
        await sleep(1_500)
        await own.read('text')
        const ends = steps.map(step => (step.end === 'refused' ? step.why : step.end))
        return [...ends, given(await desktop.waysOff('mine')).map(({ way }) => way)]
      })
    lies.kill()
    await desktop.done('mine', 'asks', null)
  })
}
it(
  'does without the button that opened a sheet, and goes on in the sheet and beside it',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    log.forget()
    const { came, seen } = await asked(BOXES.name, BOXES.name, own => ({
      'both at once': () => own.act(called('Rename'), called('Leave')),
      leave: () => own.press('Leave'),
      sheet: () => own.press('Sheet'),
      keep: () => own.press('Keep'),
      'sheet again': () => own.press('Sheet'),
      new: () => own.press('New'),
    }))
    if (!RAISES_WHAT_OPENS) {
      // Nothing came over the person, so nothing is done without: the sheet is answered at once, and opened again.
      expect(came).toEqual({
        'both at once': [GOES, GOES, []],
        leave: ['stale', []],
        sheet: [GOES, []],
        keep: [GOES, []],
        'sheet again': [GOES, []],
        new: [GOES, []],
      })
      expect(seen.raised.filter(line => line.startsWith(`${BOXES.name} `))).toEqual([])
      return
    }
    const one = ['native click · button · Rename']
    const both = [...one, 'native click · button · Sheet']
    expect(came).toEqual({
      'both at once': [GOES, 'not-done', one],
      leave: [GOES, one],
      sheet: [GOES, both],
      keep: [GOES, both],
      'sheet again': ['touches-person', both],
      new: [GOES, both],
    })
  },
)

it(
  'chooses from a list in a window and in a page, and nothing is off for it',
  { skip: !MAY_ADD_A_SCREEN, timeout: 150_000 },
  async () => {
    const page = trialLog('shell')
    page.forget()
    const all = []
    for (const [app, program, plain, spaced, like] of [
      [BOXES.name, BOXES.name, 'Two', 'Top rated', 'Top priced'],
      ['Trial Shell', 'TrialShell', 'two', 'top rated', 'top priced'],
    ] as const) {
      const { came } = await asked(app, program, own => {
        const picks = (option: string) => async () => {
          const on = await own.ref(/pop up button "Few" .*?ref=(\S+)/u)
          return own.act({ do: 'pick', on, option })
        }
        return {
          plain: picks(plain),
          spaced: picks(spaced),
          like: picks(like),
          again: picks(spaced),
        }
      })
      all.push(came)
    }
    const each = {
      plain: ['done', []],
      spaced: ['done', []],
      like: ['done', []],
      again: ['done', []],
    }
    expect(all).toEqual([each, each])
    // At a space some engines open the list, and bring the window up with it.
    expect(page.lines()).not.toContain('space')
  },
)
