/** @module-tag slow */
// Slow: watches a window that lies under the one of the person, while it changes, while it rests, and while it is acted in.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep, WindowPicture } from '@omne-harness/computer-contract'
import { countKeys, judgeSeat } from '@omne-harness/computer-testbed'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, helpers, ofPrograms, provenBy, realDesktop } from './real-desktop.ts'

/** Milliseconds of a processor the helper has used so far. */
function used(): number {
  const time = execFileSync('/bin/ps', ['-o', 'time=', '-p', String(helpers()[0])], {
    encoding: 'utf8',
  })
  return time
    .trim()
    .split(':')
    .reduce((sum, part) => sum * 60_000 + Number(part) * 1000, 0)
}

describe('a window watched live', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'comes sixty times a second while it changes, costs next to nothing at rest, and is no reason to think the person was disturbed',
    { timeout: 90_000 },
    async context => {
      const stage = new Stage()
      const { helper, desktop, refOf } = realDesktop()
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 80, left: 340, top: 120 })
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: 80,
          left: 320,
          top: 100,
        })
        const witness = stage.hand('witness', { seconds: 70 })
        const from = (await witness.first('keyboard-answers')).t
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text field')
        const listed = await desktop.person.windows('mine')
        const key = listed.kind === 'given' ? listed.value.windows[0]!.window : ''
        const watched = await desktop.person.watch('mine', key, 920)
        if (watched.kind === 'refused') throw new Error(JSON.stringify(watched.refusal))
        const pictures: (WindowPicture & { at: number })[] = []
        let over = false
        const watching = (async () => {
          while (!over) {
            const answer = await desktop.person.sights('mine', watched.value)
            if (answer.kind === 'refused' || answer.value.over !== null) return
            for (const sight of answer.value.sights)
              if (sight.kind === 'picture') pictures.push({ ...sight.picture, at: Date.now() })
          }
        })()
        const during = async (ms: number) => {
          const [first, before, begun] = [pictures.length, used(), Date.now()]
          await sleep(ms)
          const took = Date.now() - begun
          const came = pictures.slice(first)
          return {
            perSecond: (came.length * 1000) / took,
            share: (used() - before) / took,
            largest: Math.max(0, ...came.map(({ bytes }) => bytes.length)),
          }
        }
        let orders = subject.window.lines().length
        const tick = (on: boolean) => {
          writeFileSync(
            `${subject.window.log}.order`,
            JSON.stringify({ n: (orders += 1), tick: on }),
          )
          process.kill(subject.pid, 'SIGUSR2')
        }
        await sleep(1500)
        const rest = await during(4000)
        tick(true)
        await sleep(500)
        const changing = await during(4000)
        const typing = stage.hand('person', { person: pid, keys: 60 })
        await typing.first('typed')
        const fill = { do: 'fill', on: field, where: 'all', finish: 'leave' } as const
        const steps: ActStep[] = ['one', 'two', 'three'].map(text => ({ ...fill, text }))
        const acted = await desktop.act('mine', 's', { allowed: APP, window, steps, look: false })
        const lines = await typing.done()
        tick(false)
        over = true
        await desktop.person.unwatch('mine', watched.value)
        await watching
        const verdict = judgeSeat({
          lines: witness.lines(),
          window: person.lines(),
          person: pid,
          from,
          to: lines.at(-1)!.t,
        })
        const [whole] = pictures
        process.stdout.write(
          `${JSON.stringify({ rest, changing, whole: [whole?.codec, whole?.width, whole?.height, whole?.bytes.length], acted, verdict })}\n`,
        )
        expect(whole).toMatchObject({ number: 1, codec: expect.stringMatching(/^avc1/u) })
        expect(pictures.map(({ number }) => number)).toEqual(pictures.map((_, at) => at + 1))
        expect(changing.perSecond).toBeGreaterThan(50)
        expect(rest.perSecond).toBeLessThan(2)
        expect(rest.share).toBeLessThan(0.08)
        expect(acted).toMatchObject({
          kind: 'given',
          value: { steps: steps.map(() => ({ end: 'done' })) },
        })
        expect(ofPrograms(verdict)).toEqual([])
        provenBy(verdict, context)
        expect(countKeys(lines, person.lines())).toMatchObject({ sent: 60, lost: [], strange: [] })
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
