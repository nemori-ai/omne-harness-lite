import { simulatedTime } from '@omne-harness/time-source/simulated'
import type { ContentsAt } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { readingInTurn, type PortContents } from '../../../src/rows/workspace/reading-turns.ts'

const at = { path: 'a' } as unknown as ContentsAt
const settled = () => new Promise(resolve => setImmediate(resolve))

function held(maxConcurrent: number) {
  const time = simulatedTime()
  const under: { end(): void; fail(): void }[] = []
  let most = 0
  const spelled: PortContents['spelled'] = () =>
    new Promise((resolve, reject) => {
      const leave = (then: () => void) => () => {
        under.splice(under.indexOf(one), 1)
        then()
      }
      const one = {
        end: leave(() => resolve({ kind: 'absent' })),
        fail: leave(() => reject(new Error('it broke'))),
      }
      under.push(one)
      most = Math.max(most, under.length)
    })
  const contents = readingInTurn(
    { spelled } as PortContents,
    { maxConcurrent, waitMs: 100 },
    time.source,
  )
  return { ask: () => contents.spelled(at), under, time, most: () => most }
}

it('reads at most so many at once, lets the next in when one ends however it ends, and is empty again', async () => {
  const { ask, under, most } = held(2)
  const asked = Array.from({ length: 5 }, () => ask().catch(() => 'broke'))
  await settled()
  expect(under).toHaveLength(2)
  under[0]!.fail()
  await settled()
  expect(under).toHaveLength(2)
  while (under.length > 0) {
    under[0]!.end()
    await settled()
  }
  expect(await Promise.all(asked)).toEqual(['broke', ...Array(4).fill({ kind: 'absent' })])
  expect(most()).toBe(2)
  const again = [ask(), ask()]
  await settled()
  expect(under).toHaveLength(2)
  while (under.length > 0) under[0]!.end()
  await Promise.all(again)
})

it('answers one that waited too long, and gives its turn to the one behind it', async () => {
  const { ask, under, time } = held(1)
  const first = ask()
  const late = ask()
  await time.advance(99)
  const behind = ask()
  await time.advance(1)
  expect(await late).toMatchObject({ kind: 'unavailable' })
  under[0]!.end()
  await settled()
  under[0]!.end()
  expect(await Promise.all([first, behind])).toEqual([{ kind: 'absent' }, { kind: 'absent' }])
})
