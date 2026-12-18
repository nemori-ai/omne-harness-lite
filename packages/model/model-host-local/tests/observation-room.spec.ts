import { decodeModelCallId } from '@omne-harness/model-contract'
import type { ModelObservationLimits } from '@omne-harness/model/commands'
import { expect, it } from 'vitest'
import { until, world } from './support/push-world.ts'

// Observation is derived from driving: a source with no room left for one more call must not
// keep that call from being driven to its end (#2404).

const ROOM_FOR_ONE: ModelObservationLimits = {
  maxSnapshotBytes: 65_536,
  maxDeltaBytes: 65_536,
  maxQueuedFrames: 16,
  maxQueuedBytes: 65_536,
  maxObserversPerTenant: 4,
  maxObservers: 4,
  maxPendingSourceOperations: 4,
  maxRetainedCalls: 1,
  maxRetainedBytes: 1_048_576,
  maxTotalBytes: 4_194_304,
  maxQueueResidenceMs: 30_000,
  checkIntervalMs: 1000,
}

const callOf = (name: string) => {
  const decoded = decodeModelCallId(`mcall_${name}`)
  if ('failure' in decoded) throw new Error('fixture call')
  return decoded.ok
}

it('drives a call to its end while the call before it holds the only observation room', async () => {
  const w = world({ observation: ROOM_FOR_ONE })
  const first = Promise.withResolvers<void>()
  const sending: string[] = []
  w.hooks.acquire = call => {
    sending.push(call)
    return call === callOf('first') ? first.promise : undefined
  }
  await w.services()
  const fiber = await w.load()
  try {
    await w.admit('first')
    await until(() => sending.includes(callOf('first')), 'the first call to be in flight')
    await w.admit('second')
    let settled = false
    for (let tries = 0; tries < 500 && !settled; tries += 1) {
      settled = (await w.settled('second')) === true
      if (!settled) await new Promise(resolve => setTimeout(resolve, 2))
    }
    expect(settled, 'the second call settles while the first is in flight').toBe(true)
    expect(w.messages.filter(line => line.includes('a drive threw'))).toEqual([])
    expect(await w.settled('first')).toBe(false)
  } finally {
    first.resolve()
    await fiber.dispose()
  }
})
