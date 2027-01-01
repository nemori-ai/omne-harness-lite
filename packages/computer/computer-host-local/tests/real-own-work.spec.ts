/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: agents work at once in applications of the system that nobody
// sees. What came of it, the disk and the windows say.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { PersonInput } from '@omne-harness/computer-contract'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import {
  A_MOMENT_MS,
  CALCULATOR,
  comesToHold,
  given,
  longestInFront,
  trials,
  UNSEEN,
} from './own.ts'

it(
  'works in several applications at once where nobody sees them',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'own-work-')))
    const paper = (name: string) => {
      const file = join(place, `${name}.txt`)
      writeFileSync(file, 'old\n')
      return file
    }
    const apps = ['TextEdit', 'Calculator', 'Dictionary']
    const { came, seen } = await trials(apps, async ({ desktop, agent, noted }) => {
      const writes = (name: string) => async () => {
        const file = paper(name)
        const { ref, act, read } = await agent(name, 'TextEdit', file)
        const on = await ref(/text area .*?ref=(\S+)/u)
        const text = `${name} 写的 🍎\nsecond line\n`
        const { steps } = await act(
          { do: 'fill', on, text, where: 'all', finish: 'stay' },
          { do: 'press', key: 's', held: ['cmd'] },
        )
        if (await comesToHold(file, text)) return true
        return { steps, on, holds: readFileSync(file, 'utf8'), shows: await read('text') }
      }
      const counts = async () => {
        const { press, read } = await agent('sum', 'Calculator')
        for (const name of ['1', '2', CALCULATOR.add, '3', '0', CALCULATOR.equals])
          await press(name)
        return (await read('text')).includes('42')
      }
      const looksUp = async () => {
        const { ref, act, read } = await agent('word', 'Dictionary')
        const on = await ref(/text field .*?ref=(\S+)/u)
        await act({ do: 'fill', on, text: 'harness', where: 'all', finish: 'enter' })
        await sleep(1_500)
        return /harness/iu.test(await read('text'))
      }
      const takenOver = async () => {
        const file = paper('person')
        await agent('person', 'TextEdit', file)
        const { windows } = given(await desktop.person.windows('mine'))
        const { window } = windows.find(({ title }) => title.startsWith('person'))!
        const watch = given(await desktop.person.watch('mine', window, 800))
        await desktop.person.take('mine', window, null)
        const inputs: PersonInput[] = [
          { act: 'down', button: 'left', clicks: 1, x: 5_000, y: 5_000, held: [] },
          { act: 'up', button: 'left', clicks: 1, x: 5_000, y: 5_000, held: [] },
          { act: 'key', key: 'a', held: ['cmd'] },
          { act: 'text', text: '人在画面里写的' },
          { act: 'key', key: 's', held: ['cmd'] },
        ]
        const used = given(await desktop.person.use('mine', window, { by: 't', number: 1, inputs }))
        let pictures = 0
        for (const until = Date.now() + 1_500; Date.now() < until;) {
          const { sights } = given(await desktop.person.sights('mine', watch))
          pictures += sights.filter(({ kind }) => kind === 'picture').length
        }
        await desktop.person.giveBack('mine', window, 'done')
        return { used, isLive: pictures > 0, saved: readFileSync(file, 'utf8') }
      }
      await Promise.all([noted('one', writes('one')), noted('sum', counts), noted('word', looksUp)])
      // In one application two agents, each with a paper of its own.
      await Promise.all([noted('two', writes('two')), noted('three', writes('three'))])
      await noted('person', takenOver)
    })
    expect(came).toEqual({
      one: true,
      two: true,
      three: true,
      sum: true,
      word: true,
      person: { used: 'done', isLive: true, saved: '人在画面里写的' },
    })
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
