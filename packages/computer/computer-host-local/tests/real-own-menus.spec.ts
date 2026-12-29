/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: agents open menus in applications that nobody sees, all the
// while somebody writes in a window of their own. What was chosen, the applications say; what was written, that window does.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { PersonInput, StepReport } from '@omne-harness/computer-contract'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, given, longestInFront, trials, UNSEEN } from './own.ts'
import { trialProgram } from './trial-program.ts'

const hasOf = (step: StepReport | undefined): readonly string[] =>
  step !== undefined && 'has' in step ? (step.has ?? []) : []

it(
  'chooses from the menus of elements, and the person writes on meanwhile',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const [boxesLog, shellLog] = [trialLog('boxes'), trialLog('shell')]
    for (const log of [boxesLog, shellLog]) log.forget()
    const paper = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-menus-'))), 'paper.rtf')
    writeFileSync(paper, '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs24 plain words}')
    const apps = ['Trial Boxes', 'TrialShell', 'TextEdit']
    const { came, seen, person } = await trials(
      apps,
      async ({ agent, noted }) => {
        const boxes = async () => {
          const { ref, act } = await agent('boxes', 'Trial Boxes')
          const ends: string[] = []
          for (let round = 0; round < 6; round += 1) {
            const [here, few] = [
              await ref(/static text "Press me the other way" .*?ref=(\S+)/u),
              await ref(/pop up button "Few" .*?ref=(\S+)/u),
            ]
            const menu = async (on: string, ...path: string[]) => {
              const [step] = (await act({ do: 'menu', on, path })).steps
              ends.push(step!.end)
              return step
            }
            await menu(here, 'Stamp')
            await menu(here, 'More', 'Deep')
            await menu(few, round % 2 === 0 ? 'Two' : 'Three')
            const none = await menu(here, 'Nothing')
            expect(hasOf(none)).toEqual(['Mark', 'Stamp', 'More'])
          }
          return [...new Set(ends)].sort()
        }
        const shell = async () => {
          const { ref, act } = await agent('shell', 'Trial Shell')
          await sleep(800)
          const chosen = () =>
            shellLog.lines().filter(line => /^(?:marked|few) /u.test(line)).length
          const choose = async (which: RegExp, name: string) => {
            const before = chosen()
            const tries = []
            // Refused, it changed nothing: an agent looks again and does it once more.
            for (let end = 'refused'; end === 'refused' && tries.length < 4;) {
              const [step] = (await act({ do: 'menu', on: await ref(which), path: [name] })).steps
              tries.push(step!)
              end = step!.end
            }
            await sleep(100)
            return { tries, isChosen: chosen() === before + 1 }
          }
          const steps = []
          for (let round = 0; round < 6; round += 1) {
            steps.push(await choose(/button "Menu" .*?ref=(\S+)/u, 'Stamp'))
            const next = round % 2 === 0 ? 'two' : 'three'
            steps.push(await choose(/pop up button "Few" .*?ref=(\S+)/u, next))
          }
          return steps.filter(({ isChosen }) => !isChosen)
        }
        const text = async () => {
          const { ref, act } = await agent('text', 'TextEdit', paper)
          const on = await ref(/text area .*?ref=(\S+)/u)
          const [, asked] = (
            await act({ do: 'select', on, text: 'plain' }, { do: 'menu', on, path: ['?'] })
          ).steps
          const font = hasOf(asked).find(name => /^(?:Font|字体)$/u.test(name)) ?? 'Font'
          const [step] = (await act({ do: 'menu', on, path: [font, '?'] })).steps
          const bold = hasOf(step).find(name => /^(?:Bold|粗体)$/u.test(name)) ?? 'Bold'
          await act({ do: 'menu', on, path: [font, bold] })
          await act({ do: 'press', key: 's', held: ['cmd'] })
          await sleep(800)
          // Copying is what no command does here, by whatever menu.
          const copy = hasOf(asked).find(name => /^(?:Copy|拷贝|复制)$/u.test(name)) ?? 'Copy'
          const [kept] = (await act({ do: 'menu', on, path: [copy] })).steps
          return { kept, isBold: /\\b\s?[^}]*plain/u.test(readFileSync(paper, 'latin1')) }
        }
        await Promise.all([noted('boxes', boxes), noted('shell', shell), noted('text', text)])
      },
      { typist: true },
    )
    process.stdout.write(
      `${JSON.stringify({ boxes: boxesLog.lines(), shell: shellLog.lines(), person })}\n`,
    )
    expect(came).toEqual({
      boxes: expect.not.arrayContaining(['unknown', 'not-done']),
      shell: [],
      text: {
        kept: expect.objectContaining({ end: 'refused', why: 'touches-person' }),
        isBold: true,
      },
    })
    const told = boxesLog.lines()
    const count = (wanted: string) => told.filter(line => line === wanted).length
    expect(['marked Stamp', 'marked Deep', 'pick Two', 'pick Three'].map(count)).toEqual([
      6, 6, 3, 3,
    ])
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(200)
    expect(person!.stuck, 'Shift is up when they let it go').not.toHaveProperty('held')
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)

it(
  'opens a menu again that a press of the person closed, wherever they pressed',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const log = trialLog('boxes')
    log.forget()
    const presses = trialProgram('clicker.swift')
    const names = Array.from({ length: 12 }, (_, nth) => (nth % 2 === 0 ? 'Two' : 'Three'))
    const { came, seen } = await trials(
      ['Trial Boxes'],
      async ({ agent, noted }) => {
        const ends = await presses.begins(['hardly-rests'])
        await noted('boxes', async () => {
          const { ref, act } = await agent('boxes', 'Trial Boxes')
          const steps: StepReport[] = []
          for (const name of names) {
            const on = await ref(/pop up button "Few" .*?ref=(\S+)/u)
            steps.push(...(await act({ do: 'menu', on, path: [name] })).steps)
          }
          return steps.filter(({ end }) => end === 'refused')
        })
        await ends()
      },
      { clicks: true },
    )
    presses.ends()
    expect(came).toEqual({ boxes: [] })
    expect(log.lines().filter(line => line.startsWith('pick '))).toEqual(
      names.map(name => `pick ${name}`),
    )
    expect(seen).toMatchObject(UNSEEN)
  },
)

/** How often a menu is opened, how long it stands open, and how long none does. The first is longer than anything is watched
 * after what was done last; in the others a key goes down with a menu open and comes up without, and the other way about. */
const ROUNDS = [
  [3, 3_000, 400],
  [20, 350, 350],
] as const

it(
  'keeps the keys with the person however long a menu stands open',
  { skip: !MAY_ADD_A_SCREEN, timeout: 100_000 },
  async () => {
    const log = trialLog('boxes')
    log.forget()
    const { seen, person } = await trials(
      ['Trial Boxes'],
      async ({ desktop, agent }) => {
        const { opened } = await agent('boxes', 'Trial Boxes')
        await sleep(900)
        const [{ window: key } = { window: '' }] = given(
          await desktop.person.windows('mine'),
        ).windows
        await desktop.person.take('mine', key, null)
        const { width, height } = opened.window
        const places = JSON.parse(log.lines().find(line => line.startsWith('{'))!) as Record<
          string,
          [number, number]
        >
        const [x, y] = places['Here']!
        const at = {
          x: Math.round((x / width) * 10_000),
          y: Math.round((y / height) * 10_000),
          held: [],
        }
        let number = 0
        const use = async (...inputs: PersonInput[]) => {
          number += 1
          given(await desktop.person.use('mine', key, { by: 't', number, inputs }))
        }
        const button = { button: 'right', clicks: 1, ...at } as const
        for (const [rounds, openMs, shutMs] of ROUNDS)
          for (let round = 0; round < rounds; round += 1) {
            await use({ act: 'down', ...button }, { act: 'up', ...button })
            await sleep(openMs)
            await use({ act: 'key', key: 'escape', held: [] })
            await sleep(shutMs)
          }
      },
      { typist: true, shiftMs: 500 },
    )
    const opened = ROUNDS.reduce((sum, [rounds]) => sum + rounds, 0)
    expect(log.lines().filter(line => line === 'menu opens true')).toHaveLength(opened)
    expect(person!.stuck, 'Shift is up when they let it go').not.toHaveProperty('held')
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(80)
    expect(seen).toMatchObject(UNSEEN)
  },
)

it(
  'opens none while the person has a menu open, and leaves theirs as it is whatever else is done',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    const paper = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-menus-'))), 'paper.txt')
    writeFileSync(paper, 'one two')
    const log = trialLog('boxes')
    const holder = trialProgram('menu-open.swift')
    const { came, seen } = await trials(
      ['Trial Boxes', 'TextEdit'],
      async ({ desktop, agent, noted }) => {
        const boxes = await agent('boxes', 'Trial Boxes')
        const text = await agent('text', 'TextEdit', paper)
        await sleep(800)
        const here = await boxes.ref(/static text "Press me the other way" .*?ref=(\S+)/u)
        const stamps = () => boxes.act({ do: 'menu', on: here, path: ['Stamp'] })
        /** What it came to while the person has a menu open, and what became of that menu. */
        const besides = async (work: () => Promise<unknown>) => {
          // Whatever comes right after a step is taken for one that the agent brought.
          await sleep(2_500)
          const ends = await holder.begins([])
          await sleep(1_500)
          const did = await work()
          const told = await ends()
          process.stdout.write(`the menu of the person: ${told}\n`)
          return { did, isLeft: /^(?!.*closed).*open/u.test(told) }
        }
        await noted('a command of the menu bar', () =>
          besides(async () => {
            const ends = []
            for (const path of [
              ['编辑|Edit', '全选|Select All'],
              ['格式|Format', '制作多信息文本|Make Rich Text'],
            ]) {
              const inWords = [0, 1].map(at => path.map(both => both.split('|')[at]!))
              for (const words of inWords)
                ends.push((await text.act({ do: 'menu', path: words, on: null })).steps[0]!.end)
            }
            return ends.filter(end => end !== 'refused').length
          }),
        )
        await noted('a menu', () => besides(async () => (await stamps()).steps[0]))
        await noted('a menu after that', async () => (await stamps()).steps[0]!.end)
        // One that an agent has open gives way to that of the person.
        await noted('theirs after one of an agent', async () => {
          const { windows } = given(await desktop.person.windows('mine'))
          const { window } = windows.find(({ scope }) => scope === 'boxes')!
          await desktop.person.take('mine', window, null)
          const { width, height } = boxes.opened.window
          const places = JSON.parse(log.lines().findLast(line => line.startsWith('{'))!) as Record<
            string,
            [number, number]
          >
          const [x, y] = places['Here']!
          const at = {
            button: 'right',
            clicks: 1,
            x: Math.round((x / width) * 10_000),
            y: Math.round((y / height) * 10_000),
            held: [],
          } as const
          const inputs: PersonInput[] = [
            { act: 'down', ...at },
            { act: 'up', ...at },
          ]
          await desktop.person.use('mine', window, { by: 't', number: 1, inputs })
          await sleep(600)
          return besides(async () => log.lines().at(-1))
        })
      },
      { clicks: true },
    )
    holder.ends()
    expect(came).toEqual({
      'a command of the menu bar': { did: 2, isLeft: true },
      'a menu': { did: { end: 'refused', why: 'one-at-a-time' }, isLeft: true },
      'a menu after that': 'sent',
      'theirs after one of an agent': { did: 'menu closes', isLeft: true },
    })
    expect(seen).toMatchObject(UNSEEN)
  },
)
