/** @module-tag slow */
// Slow, and only by `pnpm run own-screen --only real-own-hour` in computer-testbed: somebody writes, presses, chooses characters
// and goes from one application to another, and four agents work all the while. OMNE_OWN_SCREEN_MINUTES says for how long.
import { setTimeout as sleep } from 'node:timers/promises'
import { loadOf, MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { works } from './busy.ts'
import { A_MOMENT_MS, longestInFront, UNSEEN } from './own.ts'
import { helpers } from './real-desktop.ts'

const MINUTES = Number(process.env['OMNE_OWN_SCREEN_MINUTES'] ?? 60)
/** Once it has seen all it will be asked for. */
const SETTLED = Math.min(10, Math.floor(MINUTES / 2))

type Sample = Readonly<{ minute: number; helper: number; desktop: number; cpu: number }>
const mean = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0) / all.length

it(
  'is no more of a load after an hour, and the person has not noticed',
  { skip: !MAY_ADD_A_SCREEN, timeout: (MINUTES + 5) * 60_000 },
  async () => {
    const samples: Sample[] = []
    const { seen, person, wrong, done, putOff } = await works(
      async () => {
        const [pid] = helpers()
        let cpu = loadOf(pid!)[0]!.seconds
        for (let minute = 1; minute <= MINUTES; minute += 1) {
          await sleep(60_000)
          expect(helpers(), 'it is the same helper all the while').toEqual([pid])
          globalThis.gc?.()
          const { memory, seconds } = loadOf(pid!)[0]!
          const sample = {
            minute,
            helper: memory,
            desktop: process.memoryUsage().heapUsed / 1_048_576,
            cpu: seconds - cpu,
          }
          cpu = seconds
          samples.push(sample)
          process.stdout.write(`${JSON.stringify(sample)}\n`)
        }
      },
      { typist: true, isBusy: true },
    )
    // One minute may be a third busier than the next, so five of them tell nothing: the first third once it was settled
    // against the last.
    const settled = samples.slice(SETTLED - 1)
    const some = Math.max(1, Math.floor(settled.length / 3))
    const [early, late] = [settled.slice(0, some), settled.slice(-some)]
    const grew = (of: 'helper' | 'cpu') =>
      mean(late.map(one => one[of])) / mean(early.map(one => one[of]))
    process.stdout.write(
      `${JSON.stringify({ done, wrong: wrong.length, helper: grew('helper'), cpu: grew('cpu') })}\n`,
    )
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(MINUTES * 200)
    expect(Math.min(person!.chosen, person!.elsewhere)).toBeGreaterThan(MINUTES * 4)
    expect(seen).toMatchObject(UNSEEN)
    // Their other application is one of theirs, by the name the first has.
    const { 'OMNE Trial Helper': _, ...msInFront } = seen.msInFront
    expect(longestInFront({ ...seen, msInFront })).toBeLessThan(MINUTES * A_MOMENT_MS)
    expect(wrong).toEqual([])
    expect(putOff, 'most of what is dragged finds its time').toBeLessThan(done / 20)
    expect(grew('helper')).toBeLessThan(1.1)
    expect(grew('cpu')).toBeLessThan(1.1)
  },
)
