/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: a sheet of cells that is only drawn takes nothing by the
// references of its cells. What the refusal says is enough to do it by sight, and nobody is asked to.
import { setTimeout as sleep } from 'node:timers/promises'
import { BOXES } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, longestInFront, trials, UNSEEN } from './own.ts'

const log = trialLog('boxes')

it(
  'does by sight what was refused by reference, at the place that the refusal names',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    log.forget()
    const { came, seen, person } = await trials(
      [BOXES.name],
      async ({ agent, noted }) => {
        const own = await agent('cells', BOXES.name)
        await noted('cell', async () => {
          const on = await own.ref(/cell "B2" .*?ref=(\S+)/u)
          if (process.env['OMNE_TELL'] === '1') process.stdout.write(await own.read('structure'))
          const text = '47'
          const { steps } = await own.act({ do: 'fill', on, text, where: 'all', finish: 'enter' })
          const [refused] = steps
          if (refused?.end !== 'refused' || refused.seenAt === undefined) return refused
          await own.act({ do: 'click', on: refused.seenAt, times: 1, held: [] })
          for (const key of [...text, 'return']) await own.act({ do: 'press', key, held: [] })
          await sleep(500)
          return log.lines().at(-1)
        })
      },
      { typist: true },
    )
    expect(came).toEqual({ cell: 'cell B2=47' })
    expect(person).toMatchObject({ lost: 0 })
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
