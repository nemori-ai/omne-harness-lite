/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what hangs on a window and takes its keys, one that its
// application draws and the one to save in, which a program of the system draws.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, TRIAL_APPS, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, comesTo, longestInFront, trials, UNSEEN } from './own.ts'

const log = trialLog('boxes')

it(
  'writes in what hangs on a window, also where the system draws it, and keeps what is there',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const name = randomUUID().slice(0, 8)
    const { came, seen, person } = await trials(
      [BOXES.name],
      async ({ agent, noted }) => {
        const own = await agent('boxes', BOXES.name)
        const does = (what: string, opener: string, how: () => Promise<unknown>) =>
          noted(what, async () => {
            await own.press(opener)
            await sleep(1_500)
            await how()
            await sleep(1_000)
            return log.lines().at(-1)
          })
        const writes = async (text: string, finish: 'stay' | 'enter') => {
          const on = await own.ref(/text field [^\n]*?ref=(\S+)[^\n]* focused/u)
          return own.act({ do: 'fill', on, text, where: 'all', finish })
        }
        await does('own', 'Rename', () => writes('plum', 'enter'))
        await does('system', 'Store', async () => {
          await writes(`${name}.txt`, 'stay')
          await own.act({ do: 'press', key: 'return', held: [] })
        })
        await does('letters', 'Store', async () => {
          await own.act({ do: 'press', key: 'a', held: ['cmd'] })
          await own.act(...[...name].map(key => ({ do: 'press', key, held: [] }) as const))
          await own.press('Save')
          // There is one of that name: asked on a sheet of its own.
          await sleep(1_000)
          await own.press('Replace')
        })
      },
      { typist: true },
    )
    const keptAs = (ending: string) =>
      expect.stringMatching(new RegExp(`^kept .*/${name}${ending}$`, 'u'))
    // Up to macOS 14 the panel keeps a name as it was written, and from 15 on it adds what was left out.
    expect(came).toEqual({
      own: 'named plum',
      system: keptAs('\\.txt'),
      letters: keptAs('(?:\\.txt)?'),
    })
    expect(log.lines().filter(line => line.startsWith('kept'))).toHaveLength(2)
    expect(person).toMatchObject({ lost: 0 })
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)

it(
  'goes to a folder in the panel to save in, which has a window of its own for that',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'panel-')))
    const { came, seen } = await trials([BOXES.name], async ({ agent, noted }) => {
      const own = await agent('folder', BOXES.name)
      const press = (key: string, ...held: ('cmd' | 'shift')[]) =>
        own.act({ do: 'press', key, held })
      await own.press('Store')
      await sleep(1_500)
      await noted('goes', async () => {
        await press('g', 'cmd', 'shift')
        await sleep(1_500)
        await own.read('text')
        await own.act(...[...place].map(key => ({ do: 'press', key, held: [] }) as const))
        await sleep(1_000)
        const { steps } = await press('return')
        await sleep(1_500)
        return steps[0]!.end
      })
      await noted('keeps', async () => {
        await own.press('Save')
        return comesTo(() => log.lines().includes(`kept ${join(place, 'draft.txt')}`))
      })
    })
    expect(came).toEqual({ goes: 'done', keeps: true })
    expect(readdirSync(place)).toEqual(['draft.txt'])
    expect(seen).toMatchObject(UNSEEN)
  },
)

it(
  'writes in the panel to save in of an application that the person has open, and every key of theirs arrives',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const name = randomUUID().slice(0, 8)
    const { came, seen, person } = await trials(
      [BOXES.name],
      async ({ agent, noted }) => {
        execFileSync('/usr/bin/open', ['-g', join(TRIAL_APPS, `${BOXES.name}.app`)])
        await sleep(2_500)
        const own = await agent('theirs', BOXES.name)
        await own.press('Store')
        await sleep(1_500)
        await noted('kept', async () => {
          await own.act({ do: 'press', key: 'a', held: ['cmd'] })
          await own.act(...[...name].map(key => ({ do: 'press', key, held: [] }) as const))
          // An agent thinks for longer than a step is watched, and what they write goes on.
          await sleep(12_000)
          await own.press('Save')
          return comesTo(() => log.lines().some(line => line.includes(`/${name}`)))
        })
      },
      { typist: true },
    )
    expect(came).toEqual({ kept: true })
    expect(person).toMatchObject({ lost: 0, wrong: '' })
    expect(person!.typed).toBeGreaterThan(50)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
