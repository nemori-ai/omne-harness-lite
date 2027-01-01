/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what is on the screen of the agents goes back to the person
// when they open it themselves, and is taken out of their way when the helper is killed and its screen goes with it.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DESKS, EAGER } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { describe, expect, it } from 'vitest'
import { A_MOMENT_MS, longestInFront, trials, UNSEEN } from './own.ts'
import { pidsOf } from './real-apps.ts'
import { helpers } from './real-desktop.ts'
import { trialProgram } from './trial-program.ts'

const DESK = DESKS[0]!.name

describe(
  'an application on the screen of the agents',
  { skip: !MAY_ADD_A_SCREEN, timeout: 90_000 },
  () => {
    it('stays there where it takes the front by itself, as it is shown or long after', async () => {
      const file = join(realpathSync(mkdtempSync(join(tmpdir(), 'eager-'))), 'eager.txt')
      writeFileSync(file, '')
      const { came, seen } = await trials([EAGER.name], async ({ agent, noted }) => {
        const own = await agent('work', EAGER.name, file)
        await sleep(8_000)
        await noted('after', () => own.press('Count'))
      })
      expect(seen.msInFront, 'it does take it').toHaveProperty([EAGER.name])
      expect(longestInFront(seen)).toBeLessThan(3 * A_MOMENT_MS)
      expect(seen).toMatchObject(UNSEEN)
      expect(came['after']).toMatchObject({ steps: [{ end: 'sent' }] })
    })

    it('goes to the person who opens it', async () => {
      const { came, seen } = await trials(['Calculator'], async ({ agent, helper, noted }) => {
        const own = await agent('sum', 'Calculator')
        // What comes forward just after it was shown there is no doing of a person.
        await sleep(2_000)
        await helper.ask('person', {}, 1_000)
        execFileSync('open', ['-a', 'Calculator'])
        await sleep(3_000)
        await noted('after', () => own.press('1'))
      })
      expect(seen.shown.map(({ name }) => name)).toEqual(['Calculator'])
      expect(seen.shown[0]!.ms).toBeGreaterThan(2_000)
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: [] })
      // Where the person is, nothing is pressed.
      expect(came['after']).toMatchObject({ steps: [{ end: 'refused', why: 'person-using' }] })
    })

    it('is handed a file at once after an agent let go of it, however long the person writes on', async () => {
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'handed-')))
      const [one, two] = ['one.txt', 'two.txt'].map(name => join(place, name)) as [string, string]
      for (const file of [one, two]) writeFileSync(file, '')
      const { came, seen, person } = await trials(
        [DESK],
        async ({ agent, desktop, helper, noted }) => {
          await agent('first', DESK, one)
          await desktop.done('mine', 'first', null)
          await sleep(1_500)
          const ask = async <T>(what: string, input: object) =>
            (await helper.ask(what, input, 15_000)).answer as T
          const { app } = (await ask<{ app: { name: string; key: string } }[]>('apps', {})).find(
            each => each.app.name === DESK,
          )!
          const { id } = await ask<{ id: string }>('file', { path: two })
          await noted('handed', async () => {
            const from = performance.now()
            const file = { path: two, id }
            const input = { app: app.key, file, batch: 'handed', waitMs: 6_000 }
            const answer = await ask<string | { run: string }>('start', input)
            return typeof answer === 'string' ? answer : performance.now() - from < 5_000
          })
        },
        { typist: true },
      )
      expect(came).toEqual({ handed: true })
      expect(person).toMatchObject({ lost: 0 })
      expect(seen).toMatchObject(UNSEEN)
    })

    it('has what it asks there again after the system took it from its desktop', async () => {
      const astray = trialProgram('astray.swift')
      const file = join(realpathSync(mkdtempSync(join(tmpdir(), 'astray-'))), 'one.txt')
      writeFileSync(file, '')
      const { came, seen } = await trials([DESK], async ({ agent, noted }) => {
        const own = await agent('astray', DESK, file)
        const asks = async () => {
          const { windows } = await own.press('Ask')
          await sleep(500)
          const [question] = windows
          return question && (await own.inWindow(question.window).press('Yes')).steps[0]!.end
        }
        await noted('taken', async () => astray.said(pidsOf(DESK).map(String)))
        await sleep(1_000)
        await noted('asked', async () => {
          const ends = []
          for (let nth = 0; nth < 6; nth += 1) ends.push(await asks())
          return ends
        })
      })
      astray.ends()
      expect(came).toEqual({ taken: 'ready', asked: Array.from({ length: 6 }, () => 'done') })
      // Taken away it shows until it is looked at next, and nothing after that does.
      expect(seen.shown.reduce((most, { ms }) => Math.max(most, ms), 0)).toBeLessThan(150)
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: [] })
    })

    it('is out of the way again soon after the helper was killed', async () => {
      const { came, seen } = await trials(['Chess'], async ({ agent, noted }) => {
        await agent('game', 'Chess')
        await sleep(1_000)
        const [killed] = helpers()
        process.kill(killed!, 'SIGKILL')
        await sleep(6_000)
        await noted('next', async () => helpers().some(pid => pid !== killed))
      })
      expect(came).toEqual({ next: true })
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: [] })
      expect(seen.shown.reduce((most, { ms }) => Math.max(most, ms), 0)).toBeLessThan(2_500)
    })
  },
)
