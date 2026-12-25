/** @module-tag slow */
// Slow: a window a person has where the system does not list it, and with something of its application hung on it.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { helperEyes } from '../src/index.ts'
import { APP, realDesktop } from './real-desktop.ts'

/** The system shows another desktop with a movement of its own. */
const MOVES_MS = 2_500

describe('a window the person has', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'stays theirs on another desktop, and comes with what hangs on it',
    { timeout: 120_000 },
    async () => {
      const stage = new Stage()
      let made = realDesktop(join(stage.directory, 'stopped.json'))
      const orders = new Map<number, number>()
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 110, left: 340, top: 120 })
        const person = await stage.person({ trial: 'person', seconds: 110, left: 320, top: 100 })
        const order = ({ window, pid }: typeof subject, what: object) => {
          orders.set(pid, (orders.get(pid) ?? 100) + 1)
          writeFileSync(`${window.log}.order`, JSON.stringify({ n: orders.get(pid), ...what }))
          process.kill(pid, 'SIGUSR2')
        }
        const { desktop } = made
        await desktop.open('mine', 's', { allowed: APP, window: null })
        const theirs = async () => {
          const listed = await desktop.person.windows('mine')
          return listed.kind === 'given' ? listed.value.windows : []
        }
        const [first] = await theirs()
        const { window } = first!
        const at = window.lastIndexOf('|')
        const [run, number] = [window.slice(0, at), window.slice(at + 1)]

        order(subject, { sheet: true })
        await sleep(1_000)
        const begun = Date.now()
        expect((await desktop.person.take('mine', window, null)).kind).toBe('given')
        process.stdout.write(`came with a sheet on it in ${String(Date.now() - begun)} ms\n`)
        const front = await helperEyes(made.helper).whereabouts()
        expect(front).toMatchObject({ run, number })
        order(subject, { sheet: false })
        await sleep(600)

        await desktop.person.lock('mine', { window })
        order(person, { steal: true })
        await sleep(1_000)
        order(person, { full: true })
        await sleep(MOVES_MS + 10_000)
        expect(await theirs()).toEqual([
          expect.objectContaining({ window, hold: expect.objectContaining({ locked: true }) }),
        ])
        await made.helper.close()
        made = realDesktop(join(stage.directory, 'stopped.json'))
        const eyes = helperEyes(made.helper)
        await eyes.readiness()
        const unlisted = await eyes.windows(run)
        expect([unlisted, await eyes.mayBeThere(run, number)]).toEqual([[], true])

        order(person, { full: true })
        await sleep(MOVES_MS)
        expect(await eyes.windows(run)).toEqual([expect.objectContaining({ number })])
        order(subject, { shut: true })
        await sleep(600)
        expect([await eyes.windows(run), await eyes.mayBeThere(run, number)]).toEqual([[], false])
      } finally {
        await made.helper.close()
        await stage.close()
      }
    },
  )
})
