/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: agents drag in applications that nobody sees while somebody
// goes on pressing with their mouse, and give words another look while somebody writes.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import {
  A_MOMENT_MS,
  CARRIES_FOR_AGENTS,
  comesTo,
  HAS_HIGH_TITLES,
  longestInFront,
  ONLY_BY_HAND,
  pointing,
  trials,
  UNSEEN,
} from './own.ts'
import { helpers } from './real-desktop.ts'
import { trialProgram } from './trial-program.ts'

const APPS = ['Trial Boxes', 'TrialShell', 'TextEdit']
const RICH = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs24 plain words}'
const paperOf = () => {
  const paper = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-drag-'))), 'paper.rtf')
  writeFileSync(paper, RICH)
  return paper
}
const ROUNDS = 4
/** Longer than what is carried stays where it was brought to without being told of there. */
const STANDS_STILL_MS = 600
/** Where the first line of a paper is, from the top of its window. */
const LINE = HAS_HIGH_TITLES ? 107 : 95
const forget = () => {
  const logs = { boxes: trialLog('boxes'), shell: trialLog('shell') }
  for (const log of Object.values(logs)) log.forget()
  return logs
}

it(
  'drags in a window, also what the system itself carries, and every press of the person arrives',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const [logs, paper] = [forget(), paperOf()]
    const presses = trialProgram('clicker.swift')
    let pressed = ''
    const { came, seen } = await trials(
      APPS,
      async ({ desktop, agent, noted }) => {
        const works = async (
          scope: 'boxes' | 'shell',
          app: string,
          own: string,
          card: string,
          slow: string,
          shelf: string,
        ) => {
          const at = await pointing(desktop, await agent(scope, app), scope, logs[scope])
          let byHand = 0
          for (let round = 0; round < ROUNDS; round += 1) {
            // The slide stands at its left end first, and goes to and fro from there.
            const [from, to] = scope === 'shell' ? [0, 60] : round % 2 === 0 ? [-80, 20] : [20, -80]
            await at.drag(at.part(own, from), at.part(own, to))
            const end = await at.drag(at.part(round % 2 === 0 ? slow : card), at.part(shelf))
            if (end === ONLY_BY_HAND) byHand += 1
            await sleep(400)
          }
          const lines = logs[scope].lines()
          const said = [/^(?:slide|knob) /u, /^dropped/u].map(
            what => lines.filter(line => what.test(line)).length,
          )
          return [...said, byHand]
        }
        const text = async (others: readonly Promise<void>[]) => {
          const own = await agent('text', 'TextEdit', paper)
          const { drag } = await pointing(desktop, own, 'text')
          const { width } = own.opened.window
          // From before the first letter, under the title and the bar of the fonts, to the end of the line: nothing is carried.
          await drag([8, LINE], [width - 12, LINE])
          await own.act({ do: 'press', key: 'b', held: ['cmd'] })
          // What others carried meanwhile did not come down here.
          await Promise.all(others)
          await own.act({ do: 'press', key: 's', held: ['cmd'] })
          await sleep(800)
          return /\\b\s?[^}]*plain words\}/u.test(readFileSync(paper, 'latin1'))
        }
        const ends = await presses.begins([])
        const others = [
          noted('boxes', () => works('boxes', 'Trial Boxes', 'Slide', 'Card', 'Card', 'Shelf')),
          noted('shell', () => works('shell', 'Trial Shell', 'knob', 'card', 'heavy', 'shelf')),
        ]
        await noted('text', () => text(others))
        pressed = await ends()
      },
      { clicks: true },
    )
    presses.ends()
    process.stdout.write(
      `${JSON.stringify({ pressed, boxes: logs.boxes.lines(), shell: logs.shell.lines() })}\n`,
    )
    // One was lifted too late: it was given up, and those after it are dragged as before.
    expect(came).toEqual(
      CARRIES_FOR_AGENTS
        ? { boxes: [ROUNDS, ROUNDS, 0], shell: [ROUNDS, ROUNDS - 1, 0], text: true }
        : { boxes: [ROUNDS, 0, ROUNDS], shell: [ROUNDS, 0, expect.any(Number)], text: true },
    )
    const told = JSON.parse(pressed) as Record<'pressed' | 'heard' | 'up', number>
    expect(told.pressed).toBeGreaterThan(100)
    expect(told).toEqual({ pressed: told.pressed, heard: told.pressed, up: told.pressed })
    expect(seen).toMatchObject(UNSEEN)
  },
)

it(
  'puts down what it carries also where the machine stands still for a while just before',
  { skip: !MAY_ADD_A_SCREEN || !CARRIES_FOR_AGENTS, timeout: 200_000 },
  async () => {
    const log = forget().shell
    const { came, seen } = await trials(['TrialShell'], async ({ desktop, agent, noted }) => {
      await noted('shell', async () => {
        const { drag, part } = await pointing(
          desktop,
          await agent('shell', 'Trial Shell'),
          'shell',
          log,
        )
        const [helper] = helpers()
        const since = (before: number, line: string) => log.lines().slice(before).includes(line)
        const ends: boolean[] = []
        for (let round = 0; round < ROUNDS; round += 1) {
          const before = log.lines().length
          const carried = drag(
            () => part('card'),
            () => part('shelf'),
          )
          await expect
            .poll(() => since(before, 'over shelf'), { interval: 5, timeout: 8_000 })
            .toBe(true)
          process.kill(helper!, 'SIGSTOP')
          await sleep(STANDS_STILL_MS)
          process.kill(helper!, 'SIGCONT')
          await carried
          ends.push(await comesTo(() => since(before, 'dropped card')))
          await sleep(400)
        }
        return ends
      })
    })
    expect(came).toEqual({ shell: Array.from({ length: ROUNDS }, () => true) })
    expect(seen).toMatchObject(UNSEEN)
  },
)

it(
  'gives words another look, and neither the writing of the person nor what they copied changes',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const [logs, paper] = [forget(), paperOf()]
    const { came, seen, person } = await trials(
      APPS,
      async ({ agent, noted }) => {
        const boxes = async () => {
          const { ref, act } = await agent('boxes', 'Trial Boxes')
          const on = await ref(/text area "Rich" .*?ref=(\S+)/u)
          await act({ do: 'fill', on, text: 'plain words', where: 'all', finish: 'stay' })
          const [, step] = (
            await act({ do: 'select', on, text: 'plain' }, { do: 'menu', on, path: ['?'] })
          ).steps
          const names = step !== undefined && 'has' in step ? (step.has ?? []) : []
          const font = names.find(name => /^(?:Font|字体)$/u.test(name)) ?? 'Font'
          await act({ do: 'menu', on, path: [font, font === 'Font' ? 'Bold' : '粗体'] })
          await sleep(400)
          return logs.boxes.lines().at(-1)
        }
        const shell = async () => {
          const { ref, act } = await agent('shell', 'Trial Shell')
          await sleep(800)
          const on = await ref(/text (?:area|field) "Rich" .*?ref=(\S+)/u)
          await act({ do: 'select', on, text: 'plain' }, { do: 'press', key: 'b', held: ['cmd'] })
          await sleep(400)
          return logs.shell.lines().findLast(line => line.startsWith('rich'))
        }
        const text = async () => {
          const { ref, act } = await agent('text', 'TextEdit', paper)
          const on = await ref(/text area .*?ref=(\S+)/u)
          await act(
            { do: 'select', on, text: 'plain' },
            { do: 'press', key: 'b', held: ['cmd'] },
            { do: 'press', key: 's', held: ['cmd'] },
          )
          await sleep(800)
          return /\\b\s?[^}]*plain/u.test(readFileSync(paper, 'latin1'))
        }
        await Promise.all([noted('boxes', boxes), noted('shell', shell), noted('text', text)])
      },
      { typist: true },
    )
    expect(came).toEqual({
      boxes: 'rich b:plain| words',
      shell: 'rich <b>plain</b> words',
      text: true,
    })
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(50)
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
