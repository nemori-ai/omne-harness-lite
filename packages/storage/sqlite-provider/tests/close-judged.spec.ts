import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StorageCloseResult, StorageSyncResult } from '@omne-harness/sql-contract'
import { InFlight, ReportLatch, createControl, type CloseDeps } from '../src/close.ts'
import { advance } from './gate.ts'

const DEADLINE_MS = 300
const TENANT = { kind: 'tenant', tenant: 'tenant-a' } as const

afterEach(() => void vi.restoreAllMocks())

/** Runs `event` after `turns` turns of the event loop: what is queued when the timers run. */
function after(turns: number, event: () => void): void {
  setImmediate(() => (turns <= 1 ? event() : after(turns - 1, event)))
}

/** A control over four readers that end when told to, and a last sync that answers when told to. */
function standing() {
  const live = new Set(['r1', 'r2', 'r3', 'r4'])
  const ended = Promise.withResolvers<void>()
  const synced = Promise.withResolvers<StorageSyncResult>()
  const control = createControl({
    config: { closeDeadlineMs: DEADLINE_MS },
    lifecycle: { closing: false },
    admission: { close: () => undefined },
    domains: { closeAll: () => Promise.resolve(), residualWorkers: () => [] },
    durability: { sync: () => synced.promise },
    inFlight: new InFlight(),
    readers: {
      closeAll: () => ended.promise,
      liveReaders: () =>
        [...live].map(leaseName => ({
          domain: 'domain-a',
          scope: TENANT,
          workerGeneration: 1,
          leaseName,
          busy: false,
        })),
    },
    latch: new ReportLatch(),
    readings: { snapshot: () => ({}) },
  } as unknown as CloseDeps)
  return {
    close: (): Promise<StorageCloseResult> => control.close({ initiator: 'assembly' }),
    exit(...names: string[]): void {
      for (const name of names) live.delete(name)
      if (live.size === 0) ended.resolve()
    },
    sync: (answer: StorageSyncResult): void => synced.resolve(answer),
  }
}

describe('what a close answers when its deadline runs before events that had come', () => {
  it('takes in the exits queued behind the deadline: closed, no Worker that ended is called residual', async () => {
    const provider = standing()
    provider.sync({ kind: 'synced' })
    const closing = provider.close()
    for (const [at, name] of ['r1', 'r2', 'r3', 'r4'].entries())
      after(at + 1, () => provider.exit(name))
    advance(DEADLINE_MS)
    expect(await closing).toEqual({ kind: 'closed' })
  })

  it('names only the Workers that did not end', async () => {
    const provider = standing()
    provider.sync({ kind: 'synced' })
    const closing = provider.close()
    after(1, () => provider.exit('r1', 'r2', 'r3'))
    advance(DEADLINE_MS)
    expect(await closing).toMatchObject({
      kind: 'incomplete',
      residuals: [{ workerRole: 'reader', leaseName: 'r4' }],
    })
  })

  it('is incomplete with no residual while the last sync has no answer, and throws when it is unknown', async () => {
    const provider = standing()
    const closing = provider.close()
    after(1, () => provider.exit('r1', 'r2', 'r3', 'r4'))
    advance(DEADLINE_MS)
    expect(await closing).toMatchObject({ kind: 'incomplete', residuals: [] })
    const again = provider.close()
    after(1, () => provider.sync({ kind: 'unknown', diagnostic: 'sync_failed' }))
    advance(0)
    await expect(again).rejects.toThrow('sync_failed')
  })

  it('says how long after the deadline it was judged, and counts a later call from that call', async () => {
    const provider = standing()
    const closing = provider.close()
    const onTime = performance.now() + DEADLINE_MS
    vi.spyOn(performance, 'now').mockReturnValue(onTime + 612.4)
    advance(DEADLINE_MS)
    expect(await closing).toMatchObject({ kind: 'incomplete', lateMs: 612 })
    const again = provider.close()
    advance(0)
    expect(await again).toMatchObject({ kind: 'incomplete', lateMs: 0 })
  })
})
