import v8 from 'node:v8'
import { expect, it } from 'vitest'
import { isLasting } from '../src/lasting.ts'
import { collectGarbage } from './garbage.ts'

const PARTS = 200_000

async function heap(): Promise<number> {
  await collectGarbage()
  return v8.getHeapStatistics().used_heap_size
}

it('keeps nothing for the parts of a value it was asked about, however many there are', async () => {
  const parts = Object.freeze(Array.from({ length: PARTS }, (_, at) => Object.freeze({ at })))
  const before = await heap()
  expect(isLasting(parts)).toBe(true)
  expect((await heap()) - before).toBeLessThan(1_000_000)
  expect(isLasting(parts[0])).toBe(true)
})
