/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what an application opens beside its window is there for the
// agent as well. A floating panel hides while its application is not the one in use, and what a program begins for some work
// may show a window of its own.
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, TRIAL_APPS, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, agentIn, comesTo, given, longestInFront, trials, UNSEEN } from './own.ts'

const log = trialLog('boxes')
/** The program that it begins for some of its work. */
const CHILD = 'trial-export'
const heard = (what: string) => comesTo(() => log.lines().includes(what))

/** Presses one that opens a window beside its own, and then one in that. */
const pressedIn =
  (own: Awaited<ReturnType<typeof agentIn>>) =>
  async (press: string, title: string, button: string) => {
    const on = await own.ref(new RegExp(`button "${press}" .*?ref=(\\S+)`, 'u'))
    const { windows } = await own.act(
      { do: 'click', on, times: 1, held: [] },
      { do: 'wait', until: 'still', text: null, seconds: 5 },
    )
    const beside = windows.find(one => one.title === title)
    if (beside === undefined) return `no ${title} among ${JSON.stringify(windows)}`
    return (await own.inWindow(beside.window).press(button)).steps[0]!.end
  }

it(
  'has what an application opens beside its window in the hands of the agent, and nowhere else',
  { skip: !MAY_ADD_A_SCREEN, timeout: 90_000 },
  async () => {
    log.forget()
    const { came, seen } = await trials([BOXES.name], async ({ agent, desktop, noted }) => {
      const own = await agent('beside', BOXES.name)
      const inWindow = pressedIn(own)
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

it(
  'has what a program of the person begins at a step of the agent off their screen, and leaves what it began for them',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const { came, seen, waysOff } = await trials(
      [BOXES.name, CHILD],
      async ({ agent, desktop, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${BOXES.name}.app`)])
        await sleep(3_000)
        const own = await agent('begun', BOXES.name)
        await noted('child', async () => [
          await pressedIn(own)('Child', 'Export', 'Finish'),
          await heard('finished'),
        ])
        await desktop.done('mine', 'begun', null)
      },
    )
    expect(came).toEqual({ child: [expect.stringMatching(/^(?:done|sent)$/u), true] })
    expect(waysOff).toEqual([])
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
    const child = seen.shown.find(({ name }) => name === CHILD)
    expect(child?.longest ?? 0).toBeLessThan(500)
  },
)

it(
  'gives one that answers nobody to the person, who goes on with it in the picture',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const mute = join(TRIAL_APPS, 'boxes.log.mute')
    writeFileSync(mute, '')
    const { came, seen, waysOff } = await trials(
      [BOXES.name, CHILD],
      async ({ agent, desktop, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${BOXES.name}.app`)])
        await sleep(3_000)
        const own = await agent('mute', BOXES.name)
        const windows = async () => {
          const [button] = [await own.ref(/button "Child" .*?ref=(\S+)/u)]
          const wait = { do: 'wait', until: 'still', text: null, seconds: 5 } as const
          return (await own.act({ do: 'click', on: button, times: 1, held: [] }, wait)).windows
        }
        await noted('mute', async () => {
          const found = (await windows()).find(({ title }) => title === 'Export')
          if (found === undefined) return 'no Export'
          const at = { allowed: own.allowed, window: found.window }
          const read = given(
            await desktop.read('mine', 'mute', { ...at, what: 'text', scope: null, cursor: null }),
          )
          const picture = await desktop.shot('mine', 'mute', { ...at, scope: null, longSide: 800 })
          const token = { window: found.window, token: 'one', returnAfterMs: null }
          const { name } = given(await desktop.give('mine', 'mute', token))
          await desktop.person.take('mine', name, null)
          const button = { button: 'left', clicks: 1, x: 5_000, y: 6_200, held: [] } as const
          const inputs = [{ act: 'down', ...button } as const, { act: 'up', ...button } as const]
          given(await desktop.person.use('mine', name, { by: 't', number: 1, inputs }))
          return [read.reading, read.content, picture.kind, await heard('finished')]
        })
        await desktop.done('mine', 'mute', null)
      },
    ).finally(() => rmSync(mute))
    expect(came).toEqual({ mute: ['none', '', 'refused', true] })
    expect(waysOff).toEqual([])
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
    const child = seen.shown.find(({ name }) => name === CHILD)
    expect(child?.longest ?? 0).toBeLessThan(500)
  },
)
