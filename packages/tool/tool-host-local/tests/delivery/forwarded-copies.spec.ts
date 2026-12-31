import { expect, it, vi } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { fixture } from './fixture.ts'
import { createLocalToolResultDelivery } from '../../src/result-delivery.ts'
import { callHostDomain } from '../../src/host-domains.ts'

it('settles what the call forwarded once its result is saved, and only then releases the delivery', async () => {
  const f = await fixture()
  const phases: string[] = []
  const forwardedCopies = vi.fn(async () => {
    const host = await f.store.read(callHostDomain(f.access.tenant, 'delivery', f.access.call))
    if (host.kind !== 'complete') throw new Error('delivery domain unreadable')
    for (const row of host.records)
      if (row.kind === 'host' && typeof row.host.value === 'object' && row.host.value !== null)
        phases.push(String(Reflect.get(Reflect.get(row.host.value, 'phase') ?? {}, 'kind')))
    return 'released' as const
  })
  expect(await f.drive(createLocalToolResultDelivery({ ...f.input, forwardedCopies }))).toEqual(
    succeed({ pending: 0 }),
  )
  expect(forwardedCopies).toHaveBeenCalledTimes(1)
  expect(forwardedCopies).toHaveBeenCalledWith({
    ...f.access,
    request: f.call.request,
    terminal: { kind: 'completed' },
  })
  expect(phases).toEqual(['saved'])
})

it('what cannot be settled now keeps the task of the delivery, waits longer each time and warns, and then the delivery is over', async () => {
  const f = await fixture()
  let now = 0
  const warned: string[] = []
  const answers = ['unavailable', 'throws', 'released'] as const
  let tries = 0
  const forwardedCopies = vi.fn(async () => {
    const answer = answers[tries++] ?? 'released'
    if (answer === 'throws') throw new Error('offline')
    return answer
  })
  const worker = createLocalToolResultDelivery({
    ...f.input,
    forwardedCopies,
    pacing: { initialMs: 10, maxMs: 1_000 },
    now: () => now,
    warn: message => warned.push(message),
  })
  const drivesUntil = async (at: number) => {
    for (; now < at; now += 5) expect(await f.drive(worker)).toEqual(succeed({ pending: 1 }))
  }
  await drivesUntil(10)
  expect(tries).toBe(1)
  expect(worker.pacedEntries()).toBe(1)
  await drivesUntil(30)
  expect(tries).toBe(2)
  expect(warned.map(message => /in (\d+) ms/u.exec(message)?.[1])).toEqual(['10', '20'])
  expect(f.input.commands.releaseDelivery).not.toHaveBeenCalled()
  expect(await f.drive(worker)).toEqual(succeed({ pending: 0 }))
  expect(f.input.commands.releaseDelivery).toHaveBeenCalledTimes(1)
  expect(tries).toBe(3)
  expect(worker.pacedEntries()).toBe(0)
  expect(f.pushes).toHaveLength(1)
})

it('another worker settles what the one before it could not', async () => {
  const f = await fixture()
  const forwardedCopies = vi.fn(async () => 'unavailable' as const)
  await f.drive(createLocalToolResultDelivery({ ...f.input, forwardedCopies }))
  const settles = vi.fn(async () => 'released' as const)
  const next = createLocalToolResultDelivery({ ...f.input, forwardedCopies: settles })
  expect(await f.drive(next)).toEqual(succeed({ pending: 0 }))
  expect(settles).toHaveBeenCalledTimes(1)
  expect(f.pushes).toHaveLength(1)
})
