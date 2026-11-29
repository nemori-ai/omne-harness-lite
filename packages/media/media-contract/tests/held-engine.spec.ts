import { expect, it } from 'vitest'
import { holdEngine } from '@omne-harness/media-contract'
import { createScriptedEngine } from '@omne-harness/media-contract/testing'

const settled = async (work: Promise<unknown>): Promise<boolean> => {
  let done = false
  void work.then(() => (done = true))
  await new Promise(resolve => setImmediate(resolve))
  return done
}

it('a held engine lends no more once closed, tells its leases, and settles when they are all back', async () => {
  const { engine } = createScriptedEngine(async () => ({ kind: 'inconvertible' }))
  const held = holdEngine(engine)
  const [first, second] = [held.lend()!, held.lend()!]
  const gone = held.close()
  expect(held.lend()).toBeNull()
  expect([first.withdrawn.aborted, second.withdrawn.aborted]).toEqual([true, true])
  first.release()
  first.release()
  expect(await settled(gone)).toBe(false)
  second.release()
  expect(await settled(gone)).toBe(true)
})

it('refuses to hold an engine whose declaration does not hold, with what does not', () => {
  const { engine } = createScriptedEngine(async () => ({ kind: 'inconvertible' }), {
    name: 'No Name',
  })
  expect(() => holdEngine(engine)).toThrow(
    'a converter engine is refused: the name "No Name" is not an engine name',
  )
})
