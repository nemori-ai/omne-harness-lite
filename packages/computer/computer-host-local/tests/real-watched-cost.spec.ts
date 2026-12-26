/** @module-tag slow */
// Slow: the same steps in turn with nobody looking and with somebody who looks, in a window that changes all the time.
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep, WindowSight } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop, type Done } from './real-desktop.ts'

const ROUNDS = 12
const middle = (all: readonly number[]) =>
  all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]!

describe('an agent somebody watches', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'is no slower for it by more than a tenth, and is shown where it is at work',
    { timeout: 150_000 },
    async () => {
      const stage = new Stage()
      const done: Done[] = []
      const { helper, desktop, refOf } = realDesktop(undefined, one => done.push(one))
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 140, left: 340, top: 120 })
        await stage.person({ trial: 'person', seconds: 140, left: 320, top: 100 })
        const [places] = subject.window.lines().filter(({ kind }) => kind === 'places')
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text field')
        const listed = await desktop.person.windows('mine')
        const key = listed.kind === 'given' ? listed.value.windows[0]!.window : ''
        const orders = subject.window.lines().length
        writeFileSync(`${subject.window.log}.order`, JSON.stringify({ n: orders + 1, tick: true }))
        process.kill(subject.pid, 'SIGUSR2')
        const took = { alone: [] as number[], watched: [] as number[] }
        const sent = { alone: [] as number[], watched: [] as number[] }
        const marks: WindowSight[] = []
        for (let round = 0; round < ROUNDS * 2; round += 1) {
          const how = round % 2 === 0 ? 'alone' : 'watched'
          let who = 0
          let over = false
          let looking: Promise<void> | undefined
          if (how === 'watched') {
            const watch = await desktop.person.watch('mine', key, 920)
            if (watch.kind === 'refused') throw new Error(JSON.stringify(watch.refusal))
            who = watch.value
            looking = (async () => {
              while (!over) {
                const answer = await desktop.person.sights('mine', who)
                if (answer.kind === 'refused' || answer.value.over !== null) return
                marks.push(...answer.value.sights.filter(({ kind }) => kind === 'agent'))
              }
            })()
            await sleep(700)
          } else await sleep(700)
          const fill = { do: 'fill', on: field, where: 'all', finish: 'leave' } as const
          const steps: ActStep[] = ['one', 'two', 'three'].map(text => ({
            ...fill,
            text: `${text} ${String(round)}`,
          }))
          const [first, begun] = [done.length, performance.now()]
          const acted = await desktop.act('mine', 's', { allowed: APP, window, steps, look: false })
          took[how].push(performance.now() - begun)
          for (const { from, to } of done.slice(first)) sent[how].push((to - from) / 1e6)
          expect(acted).toMatchObject({ value: { steps: steps.map(() => ({ end: 'done' })) } })
          over = true
          if (how === 'watched') await desktop.person.unwatch('mine', who)
          await looking
        }
        const told = {
          batch: [middle(took.alone), middle(took.watched)],
          step: [middle(sent.alone), middle(sent.watched)],
        }
        process.stdout.write(`${JSON.stringify({ told, places, mark: marks.at(-1) })}\n`)
        for (const [alone, watched] of Object.values(told))
          expect(watched! / alone!).toBeLessThan(1.1)
        expect(marks.length).toBeGreaterThan(ROUNDS)
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
