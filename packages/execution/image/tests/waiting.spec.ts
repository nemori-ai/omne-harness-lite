import sharp from 'sharp'
import { expect, it } from 'vitest'
import { imageBudget, open, type ImageBudget, type OpenResult } from '@omne-harness/image'

// A picture that finds the decodes taken waits its turn, and its caller can stop waiting (#2404).

const ONE = 8 * 4 * 4

function budget(maxConcurrentDecodes: number, maxInFlightBytes: number): ImageBudget {
  const created = imageBudget({
    formats: ['image/png'],
    maxWidth: 64,
    maxHeight: 64,
    maxDecodedBytes: ONE,
    maxConcurrentDecodes,
    maxInFlightBytes,
  })
  if (created.kind !== 'budget') throw new Error(created.reason)
  return created.budget
}

const picture = () =>
  sharp({ create: { width: 8, height: 4, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    .png()
    .toBuffer()

async function opened(result: Promise<OpenResult>) {
  const answer = await result
  if (answer.kind !== 'opened') throw new Error(`not opened: ${answer.reason}`)
  return answer
}

/** Whether the promise is still pending after the work already queued has run. */
async function waiting(result: Promise<unknown>): Promise<boolean> {
  const pending = Symbol('pending')
  await new Promise(resolve => setTimeout(resolve, 20))
  return (await Promise.race([result, Promise.resolve(pending)])) === pending
}

it('opens a picture that found every decode taken once one of them closes', async () => {
  const bytes = await picture()
  const gate = budget(1, ONE)
  const first = await opened(open({ bytes, budget: gate }))
  const second = open({ bytes, budget: gate })
  expect(await waiting(second)).toBe(true)
  expect(gate.heldReservation()).toEqual({ count: 1, bytes: ONE })
  await first.handle.close()
  const next = await opened(second)
  expect(gate.heldReservation()).toEqual({ count: 1, bytes: ONE })
  await next.handle.close()
  expect(gate.heldReservation()).toEqual({ count: 0, bytes: 0 })
})

it('waits for in-flight bytes the same way as for a decode', async () => {
  const bytes = await picture()
  const gate = budget(2, ONE)
  const first = await opened(open({ bytes, budget: gate }))
  const second = open({ bytes, budget: gate })
  expect(await waiting(second)).toBe(true)
  await first.handle.close()
  await (await opened(second)).handle.close()
  expect(gate.heldReservation()).toEqual({ count: 0, bytes: 0 })
})

it('answers cancelled to a caller that stops waiting, takes nothing for it, and lets the next one in', async () => {
  const bytes = await picture()
  const gate = budget(1, ONE)
  const first = await opened(open({ bytes, budget: gate }))
  const stop = new AbortController()
  const given = open({ bytes, budget: gate, signal: stop.signal })
  const behind = open({ bytes, budget: gate })
  stop.abort()
  expect(await given).toEqual({ kind: 'rejected', reason: 'cancelled' })
  expect(gate.heldReservation()).toEqual({ count: 1, bytes: ONE })
  await first.handle.close()
  await (await opened(behind)).handle.close()
  expect(gate.heldReservation()).toEqual({ count: 0, bytes: 0 })
})

it('answers cancelled at once to a caller that had stopped before it asked', async () => {
  const bytes = await picture()
  const gate = budget(1, ONE)
  const stop = new AbortController()
  stop.abort()
  expect(await open({ bytes, budget: gate, signal: stop.signal })).toEqual({
    kind: 'rejected',
    reason: 'cancelled',
  })
  expect(gate.heldReservation()).toEqual({ count: 0, bytes: 0 })
})

it('refuses at once a picture that could never fit in the in-flight bytes', async () => {
  const bytes = await picture()
  const gate = budget(2, ONE - 1)
  expect(await open({ bytes, budget: gate })).toEqual({
    kind: 'rejected',
    reason: 'in-flight-bytes',
  })
})
