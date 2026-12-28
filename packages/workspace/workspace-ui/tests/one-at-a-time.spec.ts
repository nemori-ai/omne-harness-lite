import { expect, it } from 'vitest'
import { oneAtATime } from '../src/model/one-at-a-time.ts'

it('asked again at the very moment one is over, there is still never more than one at a time', async () => {
  let [running, most, runs] = [0, 0, 0]
  let last: Promise<void> | undefined
  const read = oneAtATime(async () => {
    runs += 1
    running += 1
    most = Math.max(most, running)
    await Promise.resolve()
    running -= 1
    if (runs === 1) last = spread()
  })
  /** Asks once in each of the moments that follow. */
  async function spread() {
    for (let moment = 0; moment < 6; moment += 1) {
      await Promise.resolve()
      void read()
    }
  }
  const first = read()
  void read()
  await first
  await last
  await read()
  expect(most).toBe(1)
})
