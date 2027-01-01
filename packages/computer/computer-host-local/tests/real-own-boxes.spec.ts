/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: two applications that do what is hard to keep out of the way:
// boxes of their own, windows in the middle of the main screen, coming to the front. Eight agents work at once.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import {
  A_MOMENT_MS,
  CALCULATOR,
  comesToHold,
  longestInFront,
  trials,
  UNSEEN,
  type agentIn,
} from './own.ts'

/** The pages that were last told that nobody can see them. */
const unseen = (lines: readonly string[]) => {
  const last = new Map(
    lines.flatMap(line => {
      const [, how, page] = /^(covered|seen) (\w+)/u.exec(line) ?? []
      return how === undefined ? [] : [[page, how] as const]
    }),
  )
  return [...last.values()].filter(how => how === 'covered').length
}
const [boxesLog, shellLog] = [trialLog('boxes'), trialLog('shell')]
const count = (lines: readonly string[], wanted: string) =>
  lines.filter(line => line === wanted).length

/** Presses what brings up a box, and answers in the box. */
async function answers(own: Awaited<ReturnType<typeof agentIn>>, name: string, answer: string) {
  const { windows } = await own.press(name)
  await sleep(500)
  const box = windows[0]?.window
  if (box === undefined) throw new Error(`no box was told of after ${name}`)
  // By its words: a panel may list so much that its buttons are not in the first part that is read.
  await own.inWindow(box).read('text')
  const on = { called: answer, role: 'button' }
  await own.inWindow(box).act({ do: 'click', on, times: 1, held: [] })
  await sleep(500)
}

it(
  'keeps boxes, new windows and what comes forward out of the way of the person',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    for (const log of [boxesLog, shellLog]) log.forget()
    const papers = realpathSync(mkdtempSync(join(tmpdir(), 'own-boxes-')))
    const apps = ['TextEdit', 'Calculator', 'Dictionary', 'Trial Boxes', 'TrialShell']
    const writers = ['one', 'two', 'three', 'four']
    const { came, seen } = await trials(apps, async ({ agent, noted }) => {
      const boxes = async () => {
        const own = await agent('boxes', 'Trial Boxes')
        await answers(own, 'Ask', 'Yes')
        await own.press('New')
        await sleep(300)
        await answers(own, 'Panel', 'Cancel')
        await own.press('Front')
        await sleep(300)
        // It came forward for a moment, and is acted in as before.
        const { steps } = await own.press('New')
        await sleep(600)
        return steps.map(({ end }) => end)
      }
      const shell = async () => {
        const own = await agent('shell', 'Trial Shell')
        await sleep(1_000)
        const on = await own.ref(/text field "Line" .*?ref=(\S+)/u)
        await own.act({ do: 'fill', on, text: '苹果', where: 'all', finish: 'leave' })
        await answers(own, 'Ask', 'Yes')
        // Each comes in the same place and as large as the one before it, that lies covered from then on.
        for (let at = 0; at < 3; at += 1) await own.press('New')
        await sleep(800)
        await own.act({ do: 'scroll', on: null, by: 'down', pages: 1 })
        await sleep(300)
        return unseen(shellLog.lines())
      }
      const writes = (name: string) => async () => {
        const file = join(papers, `${name}.txt`)
        writeFileSync(file, 'old\n')
        const own = await agent(name, 'TextEdit', file)
        let right = 0
        for (let at = 0; at < 5; at += 1) {
          const text = `${name} 第 ${String(at)} 遍\n`
          await own.act(
            {
              do: 'fill',
              on: await own.ref(/text area .*?ref=(\S+)/u),
              text,
              where: 'all',
              finish: 'stay',
            },
            { do: 'press', key: 's', held: ['cmd'] },
          )
          if (await comesToHold(file, text)) right += 1
        }
        return right
      }
      const counts = async () => {
        const own = await agent('sum', 'Calculator')
        for (const name of ['1', '2', CALCULATOR.add, '3', '0', CALCULATOR.equals])
          await own.press(name)
        return own.ref(/"[^"\d]*(42)"/u)
      }
      const word = async () => {
        const own = await agent('word', 'Dictionary')
        const on = await own.ref(/text field .*?ref=(\S+)/u)
        await own.act({ do: 'fill', on, text: 'harness', where: 'all', finish: 'enter' })
        await sleep(1_000)
        return own.ref(/(harness)/u)
      }
      await Promise.all([
        noted('boxes', boxes),
        noted('shell', shell),
        noted('sum', counts),
        noted('word', word),
        ...writers.map(name => noted(name, writes(name))),
      ])
    })
    const [box, page] = [boxesLog.lines(), shellLog.lines()]
    process.stdout.write(`${JSON.stringify({ box, page })}\n`)
    expect(came).toEqual({
      boxes: ['done'],
      shell: 0,
      sum: '42',
      word: 'harness',
      ...Object.fromEntries(writers.map(name => [name, 5])),
    })
    expect(box).toEqual(expect.arrayContaining(['ask yes', 'front', 'panel cancel']))
    expect(page).toEqual(expect.arrayContaining(['line 苹果', 'scrolled', 'ask 0']))
    expect([count(box, 'new'), count(page, 'new')]).toEqual([2, 3])
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
