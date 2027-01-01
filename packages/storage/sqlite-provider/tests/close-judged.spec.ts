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
function standing(...names: string[]) {
  const live = new Set(names.length === 0 ? ['r1', 'r2', 'r3', 'r4'] : names)
  let hidden = false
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
        (hidden ? [] : [...live]).map(leaseName => ({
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
    hide: () => void (hidden = true),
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
      waitsFor: 'workers',
      residuals: [{ workerRole: 'reader', leaseName: 'r4' }],
    })
  })

  it('is incomplete with no residual while the last sync has no answer, and throws when it is unknown', async () => {
    const provider = standing()
    const closing = provider.close()
    after(1, () => provider.exit('r1', 'r2', 'r3', 'r4'))
    advance(DEADLINE_MS)
    expect(await closing).toMatchObject({
      kind: 'incomplete',
      residuals: [],
      waitsFor: 'last-sync',
    })
    const again = provider.close()
    after(1, () => provider.sync({ kind: 'unknown', diagnostic: 'sync_failed' }))
    advance(0)
    await expect(again).rejects.toThrow('sync_failed')
  })

  it('says which one it waits for where no residual can be named: a thread that has not ended, not the last sync', async () => {
    const provider = standing('a thread that serves no domain')
    provider.hide()
    const closing = provider.close()
    advance(DEADLINE_MS)
    expect(await closing).toMatchObject({
      kind: 'incomplete',
      residuals: [],
      waitsFor: 'workers',
    })
  })

  it('takes turns for 50 ms and the turn under way, however long the turns are', async () => {
    const provider = standing()
    const closing = provider.close()
    let answered = false
    void closing.then(() => (answered = true))
    advance(DEADLINE_MS)
    const due = performance.now()
    const work = () => {
      if (answered) return
      advance(20)
      setImmediate(work)
    }
    setImmediate(work)
    expect(await closing).toMatchObject({ kind: 'incomplete' })
    expect(performance.now() - due).toBeLessThanOrEqual(50 + 20)
  })

  it('says how long after the one deadline each call was judged, the turns included', async () => {
    const provider = standing()
    const closing = provider.close()
    const deadline = performance.now() + DEADLINE_MS
    const clock = vi.spyOn(performance, 'now').mockReturnValue(deadline + 612.4)
    advance(DEADLINE_MS)
    setImmediate(() => clock.mockReturnValue(deadline + 630))
    expect(await closing).toMatchObject({ kind: 'incomplete', lateMs: 630 })
    clock.mockReturnValue(deadline + 1000)
    const again = provider.close()
    advance(0)
    expect(await again).toMatchObject({ kind: 'incomplete', lateMs: 1000 })
  })
})
