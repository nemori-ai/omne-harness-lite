/** @module-tag slow */
// Slow: a person presses for a window an agent is at, which lies under theirs, in the Dock, or of a hidden application.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

const STAYS_MS = 2_500

describe('a window the person takes over', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('comes before them from wherever it is, and stays there', { timeout: 120_000 }, async () => {
    const stage = new Stage()
    const { helper, desktop, refOf } = realDesktop(join(stage.directory, 'stopped.json'))
    try {
      const subject = await stage.subject({ trial: 'subject', seconds: 110, left: 340, top: 120 })
      const person = await stage.person({ trial: 'person', seconds: 110, left: 320, top: 100 })
      const witness = stage.hand('witness', { seconds: 100 })
      await witness.first('keyboard-answers')
      const inFront = () =>
        witness
          .lines()
          .filter(({ kind }) => kind === 'front')
          .at(-1)?.['pid']
      let orders = 100
      const order = ({ window, pid }: typeof subject, what: object) => {
        writeFileSync(`${window.log}.order`, JSON.stringify({ n: (orders += 1), ...what }))
        process.kill(pid, 'SIGUSR2')
      }
      const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
      if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
      const { window } = opened.value.window
      const listed = await desktop.person.windows('mine')
      const key = listed.kind === 'given' ? listed.value.windows[0]!.window : ''

      const acting = async () => {
        const on = await refOf('s', window, 'text field')
        const fill = { do: 'fill', on, where: 'all', finish: 'leave' } as const
        const steps: ActStep[] = Array.from('abcdefgh', text => ({ ...fill, text }))
        return desktop.act('mine', 's', { allowed: APP, window, steps, look: false })
      }
      const cases = {
        under: () => {},
        'in the Dock': () => order(subject, { minimized: true }),
        hidden: () => order(subject, { hide: true }),
        'under, an agent at it': () => void acting(),
      }
      const times: number[] = []
      const came: Record<string, unknown> = {}
      for (const [name, ready] of Object.entries(cases)) {
        ready()
        await sleep(name.includes('agent') ? 400 : 1_200)
        const begun = Date.now()
        const took = await desktop.person.take('mine', key, null)
        const ms = Date.now() - begun
        times.push(ms)
        const first = inFront() === subject.pid
        await sleep(STAYS_MS)
        came[name] = { took: took.kind, first, stays: inFront() === subject.pid }
        process.stdout.write(`${name}: ${String(ms)} ms\n`)
        expect((await desktop.person.giveBack('mine', key, 'done')).kind).toBe('given')
        order(person, { steal: true })
        await sleep(1_200)
        expect(inFront(), 'the person went back to their own window').toBe(person.pid)
      }
      const well = { took: 'given', first: true, stays: true }
      expect(Math.max(...times)).toBeLessThan(1_000)
      expect(came).toEqual(Object.fromEntries(Object.keys(cases).map(name => [name, well])))
    } finally {
      await helper.close()
      await stage.close()
    }
  })
})
