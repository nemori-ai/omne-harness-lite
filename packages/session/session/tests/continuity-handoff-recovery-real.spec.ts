// @module-tag slow
// Real SQLite storage, opened once for every point at which a process can be gone.
import { afterEach, expect, it } from 'vitest'
import { ordinaryInput } from '@omne-harness/session-contract/testing'
import { handsOnOnce, mishaps, type HandedOnBy } from './fixtures/handed-on.ts'
import type { Harness } from './fixtures/harness.ts'
import { sqlBackend } from './fixtures/sql.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})
const WAITING = ['first', 'second', 'third'].map(name => String(ordinaryInput(name).input))
const POINTS = (['completed', 'archived'] satisfies HandedOnBy[]).flatMap(by =>
  mishaps(['process-gone']).map(mishap => ({ by, ...mishap })),
)

it.each(POINTS)(
  'a process gone $side step $at of a handoff whose Run was $by is taken over from what is stored',
  async ({ by, ...mishap }) => {
    const { successor, ...seen } = await handsOnOnce(sqlBackend, by, mishap, open)
    expect(seen).toMatchObject({
      wentWrong: true,
      tasks: 0,
      left: [],
      created: [successor],
      waiting: WAITING,
    })
  },
)
