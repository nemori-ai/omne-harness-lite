/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what an application opens beside its window is there for the
// agent as well. A floating panel hides while its application is not the one in use, and what a program begins for some work
// may show a window of its own.
import { BOXES } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, comesTo, longestInFront, trials, UNSEEN } from './own.ts'

const log = trialLog('boxes')
const heard = (what: string) => comesTo(() => log.lines().includes(what))

it(
  'has what an application opens beside its window in the hands of the agent, and nowhere else',
  { skip: !MAY_ADD_A_SCREEN, timeout: 90_000 },
  async () => {
    log.forget()
    const { came, seen } = await trials([BOXES.name], async ({ agent, desktop, noted }) => {
      const own = await agent('beside', BOXES.name)
      const inWindow = async (press: string, title: string, button: string) => {
        const on = await own.ref(new RegExp(`button "${press}" .*?ref=(\\S+)`, 'u'))
        const { windows } = await own.act(
          { do: 'click', on, times: 1, held: [] },
          { do: 'wait', until: 'still', text: null, seconds: 5 },
        )
        const beside = windows.find(one => one.title === title)
        if (beside === undefined) return `no ${title} among ${JSON.stringify(windows)}`
        return (await own.inWindow(beside.window).press(button)).steps[0]!.end
      }
      await noted('panel', async () => [
        await inWindow('Tools', 'Tools', 'Inside'),
        await heard('inside'),
      ])
      await noted('child', async () => [
        await inWindow('Child', 'Export', 'Finish'),
        await heard('finished'),
      ])
      await desktop.done('mine', 'beside', null)
    })
    expect(came).toEqual({
      panel: [expect.stringMatching(/^(?:done|sent)$/u), true],
      child: [expect.stringMatching(/^(?:done|sent)$/u), true],
    })
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
