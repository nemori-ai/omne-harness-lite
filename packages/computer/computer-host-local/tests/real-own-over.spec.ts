/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: a person works in the picture of a window from which menus,
// lists and boxes come up. Where those are, the window server says; what was chosen, the application does.
import { setTimeout as sleep } from 'node:timers/promises'
import type { PastWindow, PersonInput } from '@omne-harness/computer-contract'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, comesTo, given, longestInFront, trials, UNSEEN } from './own.ts'

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
type Listed = Readonly<{ window: string; run: string | null; layer: number; bounds: Rect }>
/** What the system draws a menu or a box by is clear all around it, so far at most. */
const CLEAR = 76
const LINE = 24
const seenOf = ({ bounds: { x, y, width, height } }: Listed): Rect => ({
  x: x + CLEAR,
  y: y + CLEAR,
  width: width - 2 * CLEAR,
  height: height - 2 * CLEAR,
})
/** What the picture shows of the screen of the agents, by the window in it. */
const shownIn = (window: Rect, past: PastWindow | null): Rect => {
  const { left, top, right, bottom } = past ?? { left: 0, top: 0, right: 0, bottom: 0 }
  const [wide, high] = [window.width / 10_000, window.height / 10_000]
  return {
    x: window.x - left * wide,
    y: window.y - top * high,
    width: window.width + (left + right) * wide,
    height: window.height + (top + bottom) * high,
  }
}
const middle = ({ x, y, width, height }: Rect) => [x + width / 2, y + height / 2] as const
const holds = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x + 1 &&
  outer.y <= inner.y + 1 &&
  outer.x + outer.width >= inner.x + inner.width - 1 &&
  outer.y + outer.height >= inner.y + inner.height - 1

it(
  'shows what comes up over a window, and takes the presses of the person there',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const [boxesLog, shellLog] = [trialLog('boxes'), trialLog('shell')]
    for (const log of [boxesLog, shellLog]) log.forget()
    const apps = ['Trial Boxes', 'TrialShell']
    const { came, seen } = await trials(apps, async ({ desktop, helper, agent, noted }) => {
      const works = async (scope: string, app: string) => {
        const { read } = await agent(scope, app)
        await sleep(800)
        const { windows } = given(await desktop.person.windows('mine'))
        const { window: key, app: of } = windows.find(one => one.scope === scope)!
        const watch = given(await desktop.person.watch('mine', key, 800))
        await desktop.person.take('mine', key, null)
        let [past, pictures, isOver] = [null as PastWindow | null, 0, false]
        const looking = (async () => {
          while (!isOver) {
            const { sights, over } = given(await desktop.person.sights('mine', watch))
            for (const sight of sights)
              if (sight.kind === 'picture') [past, pictures] = [sight.picture.past, pictures + 1]
            if (over !== null) return over
          }
          return null
        })()
        const all = async () =>
          ((await helper.ask('shown', {}, 5_000)).answer as Listed[]).filter(
            ({ run }) => run === of.run,
          )
        const [first] = await all()
        const own = first!.bounds
        let number = 0
        const use = async (...inputs: PersonInput[]) => {
          number += 1
          given(await desktop.person.use('mine', key, { by: 't', number, inputs }))
        }
        /** A press at a place of the screen, told as one in the window. */
        const press = async (x: number, y: number, button: 'left' | 'right' = 'left') => {
          const at = {
            x: Math.round(((x - own.x) / own.width) * 10_000),
            y: Math.round(((y - own.y) / own.height) * 10_000),
            held: [],
          }
          await use(
            { act: 'move', ...at },
            { act: 'down', button, clicks: 1, ...at },
            { act: 'up', button, clicks: 1, ...at },
          )
        }
        /** Presses in the window, and tells what came up and whether the picture has all of it. */
        const opens = async (x: number, y: number, button?: 'left' | 'right') => {
          const nameOf = ({ window, bounds }: Listed) =>
            JSON.stringify([window, bounds.x, bounds.y])
          // The window of a menu that closed may serve for the next one, at another place.
          const before = new Set((await all()).map(nameOf))
          const from = performance.now()
          await press(x, y, button)
          let up: Listed | undefined
          for (let left = 60; left > 0 && up === undefined; left -= 1) {
            await sleep(25)
            up = (await all()).find(one => !before.has(nameOf(one)))
          }
          if (up === undefined) throw new Error('nothing came up')
          // It may grow for a moment.
          for (let was = 0; was !== up.bounds.width;) {
            was = up.bounds.width
            await sleep(40)
            const { window }: Listed = up
            up = (await all()).find(one => one.window === window) ?? up
          }
          const isThere = seenOf(up)
          let isShown = false
          for (let left = 60; left > 0 && !isShown; left -= 1) {
            isShown = holds(shownIn(own, past), isThere)
            if (!isShown) await sleep(25)
          }
          return { up: isThere, isShown, ms: Math.round(performance.now() - from) }
        }
        const ends = async () => {
          isOver = true
          const over = await looking
          await desktop.person.giveBack('mine', key, 'done')
          expect(over, 'the pictures went on to the end').toBeNull()
        }
        return { read, own, press, use, opens, ends, pictures: () => pictures, past: () => past }
      }
      await noted('boxes', async () => {
        const at = await works('boxes', 'Trial Boxes')
        const parts = JSON.parse(boxesLog.lines().find(line => line.startsWith('{'))!) as Record<
          string,
          [number, number]
        >
        const place = (name: string) =>
          [at.own.x + parts[name]![0], at.own.y + parts[name]![1]] as const
        const told = []
        // The second of three, in a list that comes up with the first where the button is or under it.
        const few = await at.opens(...place('Few'))
        await at.use({ act: 'key', key: 'down', held: [] }, { act: 'key', key: 'down', held: [] })
        await at.use({ act: 'key', key: 'return', held: [] })
        await sleep(400)
        told.push(few.isShown)
        const marks = await at.opens(...place('Here'), 'right')
        // The second of its three lines.
        await at.press(...middle(marks.up))
        await sleep(400)
        told.push(marks.isShown)
        // The menu that an item leads to comes up beside it, and is chosen from in the picture as well.
        const again = await at.opens(...place('Here'), 'right')
        const [x, y] = middle(again.up)
        const deeper = await at.opens(x, y + LINE)
        await at.press(...middle(deeper.up))
        await sleep(400)
        told.push(deeper.isShown)
        const box = await at.opens(...place('Ask'))
        await sleep(600)
        await at.use({ act: 'key', key: 'return', held: [] })
        await sleep(400)
        told.push(box.isShown)
        process.stdout.write(`${JSON.stringify({ few, marks, deeper, box })}\n`)
        const isAlone = await comesTo(() => at.past() === null)
        // One is left open, and goes out of sight with its application all the same.
        await at.opens(...place('Ask'))
        await sleep(500)
        await at.ends()
        return { told, isAlone }
      })
      await noted('shell', async () => {
        const at = await works('shell', 'Trial Shell')
        await sleep(500)
        const parts = JSON.parse(shellLog.lines().find(line => line.startsWith('{'))!) as Record<
          string,
          [number, number]
        >
        const place = (name: string) =>
          [at.own.x + parts[name]![0], at.own.y + parts[name]![1]] as const
        const list = await at.opens(...place('few'))
        await at.use({ act: 'key', key: 'down', held: [] }, { act: 'key', key: 'return', held: [] })
        await sleep(400)
        const marks = await at.opens(...place('menu'), 'right')
        await at.press(...middle(marks.up))
        await sleep(400)
        process.stdout.write(`${JSON.stringify({ list, marks })}\n`)
        await at.ends()
        return [list.isShown, marks.isShown]
      })
    })
    process.stdout.write(
      `${JSON.stringify({ boxes: boxesLog.lines(), shell: shellLog.lines() })}\n`,
    )
    expect(came).toEqual({
      boxes: { told: [true, true, true, true], isAlone: true },
      shell: [true, true],
    })
    expect(boxesLog.lines()).toEqual(
      expect.arrayContaining(['marked Stamp', 'marked Deep', 'ask yes']),
    )
    expect(boxesLog.lines().some(line => /^pick (?:Two|Three)$/u.test(line))).toBe(true)
    expect(shellLog.lines()).toEqual(expect.arrayContaining(['few two', 'marked Stamp']))
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
