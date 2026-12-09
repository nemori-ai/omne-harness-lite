import { fail, succeed } from '@omne-harness/operation-result'
import { describe, expect, it, vi } from 'vitest'
import { createLocalToolResultDelivery } from '../../src/result-delivery.ts'
import { fixture, ok } from './fixture.ts'

type Mode = 'unavailable' | 'denied' | 'invalid' | 'throws' | 'saved'

async function scripted(initial: Mode) {
  const f = await fixture()
  let now = 0
  let mode: Mode = initial
  let positionDenied = false
  const warnings: string[] = []
  const push = vi.fn(async (args: Parameters<typeof f.receiver.push>[0]) => {
    if (mode === 'throws') throw new Error('receiver exploded: code 7')
    if (mode === 'unavailable')
      return fail({
        kind: 'unavailable',
        dependency: 'agent-journal',
        diagnostic: 'refused',
      } as const)
    if (mode === 'denied') return fail({ kind: 'denied', action: 'recover' } as const)
    if (mode === 'invalid')
      return fail({ kind: 'invalid', field: 'delivery', reason: 'too-large' } as never)
    return f.receive(args)
  })
  const worker = createLocalToolResultDelivery({
    ...f.input,
    position: {
      access: async () =>
        positionDenied ? fail({ kind: 'denied', action: 'recover' } as const) : succeed(f.access),
      receiver: async () => succeed({ push }),
    },
    pacing: { initialMs: 1000, maxMs: 8000 },
    warn: message => warnings.push(message),
    now: () => now,
  })
  return {
    f,
    push,
    warnings,
    worker,
    drive: () => f.drive(worker),
    at: (value: number) => {
      now = value
    },
    answer: (next: Mode) => {
      mode = next
    },
    denyPosition: () => {
      positionDenied = true
    },
  }
}

describe('a receiver that fails definitively', () => {
  it.each<[Mode, string]>([
    ['denied', 'denied (action recover)'],
    ['invalid', 'invalid (field delivery, reason too-large)'],
    ['throws', 'Error: receiver exploded: code 7'],
  ])(
    '%s: warns with tenant, call, delivery and reason, stays owed, and the next push waits',
    async (mode, reason) => {
      const t = await scripted(mode)

      expect(ok(await t.drive())).toEqual({ pending: 1 })
      expect(t.warnings).toHaveLength(1)
      const [warning] = t.warnings as [string]
      expect(warning).toContain('original-call')
      expect(warning).toContain('delivery-1')
      expect(warning).toContain('tenant')
      expect(warning).toContain('stays owed')
      expect(warning).toContain(reason)
      expect(warning).toContain('the next push is in 1000 ms')

      expect(ok(await t.drive())).toEqual({ pending: 1 })
      expect(t.push).toHaveBeenCalledTimes(1)
      expect(t.warnings).toHaveLength(1)
      expect(t.worker.pacedEntries()).toBe(1)

      t.at(1000)
      expect(ok(await t.drive())).toEqual({ pending: 1 })
      expect(t.push).toHaveBeenCalledTimes(2)
      expect(t.warnings).toHaveLength(2)
      expect(t.warnings[1]).toContain('the next push is in 2000 ms')

      t.answer('saved')
      t.at(3000)
      expect(ok(await t.drive())).toEqual({ pending: 0 })
      expect(t.f.pushes).toHaveLength(1)
      expect(t.warnings).toHaveLength(2)
      expect(t.worker.pacedEntries()).toBe(0)
    },
  )

  it('an exception of the lookup is a definite failure too', async () => {
    const f = await fixture()
    const warnings: string[] = []
    const worker = createLocalToolResultDelivery({
      ...f.input,
      position: {
        ...f.input.position,
        receiver: async () => {
          throw new Error('registry broke')
        },
      },
      warn: message => warnings.push(message),
    })
    expect(ok(await f.drive(worker))).toEqual({ pending: 1 })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('the lookup threw Error: registry broke')
    expect(worker.pacedEntries()).toBe(1)
  })

  it('a failure after unavailable answers goes on doubling the same wait', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    t.at(1000)
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)
    t.answer('throws')
    t.at(3000)
    await t.drive()
    expect(t.warnings.at(-1)).toContain('in 4000 ms')
    expect(t.worker.pacedEntries()).toBe(1)
    t.answer('unavailable')
    await t.drive()
    expect(t.push).toHaveBeenCalledTimes(3)
    t.at(7000)
    await t.drive()
    expect(t.push).toHaveBeenCalledTimes(4)
    expect(t.warnings.at(-1)).toContain('in 8000 ms')
  })

  it('a warning that cannot be written does not change the delivery', async () => {
    const t = await scripted('throws')
    const worker = createLocalToolResultDelivery({
      ...t.f.input,
      position: { ...t.f.input.position, receiver: async () => succeed({ push: t.push }) },
      warn: () => {
        throw new Error('log is closed')
      },
    })
    expect(ok(await t.f.drive(worker))).toEqual({ pending: 1 })
  })
})

describe('the pacing table follows the delivery', () => {
  it('holds an entry only while the delivery is owed: saved releases it', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)
    t.answer('saved')
    t.at(1000)
    expect(ok(await t.drive())).toEqual({ pending: 0 })
    expect(t.worker.pacedEntries()).toBe(0)
  })

  it('releases the entry when the call is revoked', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)

    t.f.revoke()
    const refused = await t.drive()
    expect('failure' in refused && refused.failure.kind).toBe('denied')
    expect(t.worker.pacedEntries()).toBe(0)
  })

  it('releases the entry when the revocation is seen inside the run', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)
    t.denyPosition()
    const refused = await t.drive()
    expect('failure' in refused && refused.failure.kind).toBe('denied')
    expect(t.worker.pacedEntries()).toBe(0)
  })

  it('releases the entry when the delivery is no longer owed', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)

    const other = createLocalToolResultDelivery(t.f.input)
    expect(ok(await t.f.drive(other))).toEqual({ pending: 0 })
    expect(t.f.pushes).toHaveLength(1)

    expect(ok(await t.drive())).toEqual({ pending: 0 })
    expect(t.worker.pacedEntries()).toBe(0)
  })

  it('releases the entry when the executor lets the call go', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    expect(t.worker.pacedEntries()).toBe(1)
    t.worker.release(t.f.access)
    expect(t.worker.pacedEntries()).toBe(0)
  })

  it('empties the table when the worker closes', async () => {
    const t = await scripted('unavailable')
    await t.drive()
    await t.worker.close()
    expect(t.worker.pacedEntries()).toBe(0)
  })
})
