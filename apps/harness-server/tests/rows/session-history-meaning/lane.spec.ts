import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import { testingTenant } from '@omne-harness/session-contract/testing'
import type { SqliteHistoryMeaning } from '@omne-harness/session-search-sqlite'
import {
  createMeaningLane,
  type MeaningLaneOptions,
} from '../../../src/rows/session-history-meaning/lane.ts'

const ALICE = testingTenant('org_h1st0rymean1ane00000000000', 'acc_h1st0rymean1ane00000000000')
const BOB = testingTenant('org_h1st0rymean1ane00000000001', 'acc_h1st0rymean1ane00000000001')

function standing(over: Partial<MeaningLaneOptions> = {}) {
  const on = new Set<TenantId>()
  const passes: PromiseWithResolvers<void>[] = []
  const finds = {
    nearest: vi.fn(),
    follow: vi.fn((_tenant: TenantId) => {
      const pass = Promise.withResolvers<void>()
      passes.push(pass)
      return pass.promise
    }),
    drop: vi.fn(async (_tenant: TenantId) => {}),
    close: vi.fn(async () => {}),
  } satisfies SqliteHistoryMeaning
  const openings: PromiseWithResolvers<SqliteHistoryMeaning>[] = []
  const open = vi.fn((_signal: AbortSignal) => {
    const opening = Promise.withResolvers<SqliteHistoryMeaning>()
    openings.push(opening)
    return opening.promise
  })
  const clock = { now: 0 }
  const giveUp = vi.fn()
  const report = vi.fn()
  const lane = createMeaningLane({
    isOn: async tenant => on.has(tenant),
    isHere: async () => true,
    open,
    giveUp,
    settleMs: 100,
    retryMs: 1000,
    now: () => clock.now,
    report,
    ...over,
  })
  const settled = () => vi.advanceTimersByTimeAsync(0)
  const kindOf = async (tenant: TenantId) => {
    const { kind } = await lane.standing(tenant)
    await settled()
    return kind
  }
  return { on, finds, passes, open, openings, clock, giveUp, report, lane, settled, kindOf }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('finding by meaning, once a person turns it on', () => {
  it('brings, opens and follows nothing for who has it off (SH-19)', async () => {
    const s = standing()
    expect(await s.kindOf(ALICE)).toBe('off')
    s.lane.nudge(ALICE)
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.open).not.toHaveBeenCalled()
    expect(s.giveUp).toHaveBeenCalledExactlyOnceWith(ALICE)
  })

  it('is being prepared until the model is there and all was read once, and finds what it has meanwhile', async () => {
    const s = standing()
    s.on.add(ALICE)
    expect(await s.lane.standing(ALICE)).toEqual({ kind: 'preparing' })
    await s.settled()
    expect(await s.kindOf(ALICE)).toBe('preparing')
    expect(s.open).toHaveBeenCalledOnce()
    s.openings[0]!.resolve(s.finds)
    await s.settled()
    expect(s.finds.follow).toHaveBeenCalledWith(ALICE)
    expect(await s.lane.standing(ALICE)).toEqual({ kind: 'preparing', finds: s.finds })
    s.passes[0]!.resolve()
    await s.settled()
    expect(await s.lane.standing(ALICE)).toEqual({ kind: 'ready', finds: s.finds })
  })

  it('takes in what is said later, once for what comes together', async () => {
    const s = standing()
    s.on.add(ALICE)
    s.lane.nudge(ALICE)
    s.lane.nudge(ALICE)
    await vi.advanceTimersByTimeAsync(99)
    expect(s.open).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    s.openings[0]!.resolve(s.finds)
    await s.settled()
    expect(s.finds.follow).toHaveBeenCalledTimes(1)
    s.lane.nudge(ALICE)
    await vi.advanceTimersByTimeAsync(100)
    expect(s.finds.follow).toHaveBeenCalledTimes(2)
  })

  it('says it cannot when the model is not to be had, and tries again after a while', async () => {
    const s = standing()
    s.on.add(ALICE)
    await s.kindOf(ALICE)
    s.openings[0]!.reject(new Error('answered 404'))
    await s.settled()
    expect(await s.kindOf(ALICE)).toBe('failed')
    expect(s.report).toHaveBeenCalledWith('the model cannot be had', expect.any(Error))
    expect(s.open).toHaveBeenCalledOnce()
    s.clock.now = 1000
    await s.kindOf(ALICE)
    expect(s.open).toHaveBeenCalledTimes(2)
    expect(await s.kindOf(ALICE)).toBe('preparing')
  })

  it('gives up what it held of a tenant that turns it off, once, and of no other', async () => {
    const s = standing()
    s.on.add(ALICE).add(BOB)
    await s.kindOf(ALICE)
    s.openings[0]!.resolve(s.finds)
    await s.settled()
    s.passes[0]!.resolve()
    s.on.delete(ALICE)
    expect([await s.kindOf(ALICE), await s.kindOf(ALICE)]).toEqual(['off', 'off'])
    expect(s.finds.drop).toHaveBeenCalledExactlyOnceWith(ALICE)
    expect(await s.kindOf(BOB)).toBe('preparing')
    s.on.add(ALICE)
    expect(await s.kindOf(ALICE)).toBe('preparing')
    expect(s.finds.follow).toHaveBeenLastCalledWith(ALICE)
  })

  it('leaves the files to the process that writes for the tenant', async () => {
    const s = standing({ isHere: async () => false })
    s.on.add(ALICE)
    expect(await s.kindOf(ALICE)).toBe('preparing')
    expect(s.open).not.toHaveBeenCalled()
  })

  it('says what went wrong and goes on when messages cannot be taken in or the setting cannot be read', async () => {
    const s = standing()
    s.on.add(ALICE)
    await s.kindOf(ALICE)
    s.openings[0]!.resolve(s.finds)
    await s.settled()
    s.passes[0]!.reject(new Error('disk'))
    await s.settled()
    expect(s.report).toHaveBeenCalledWith('messages are not taken in', expect.any(Error))
    expect(await s.kindOf(ALICE)).toBe('failed')
    s.passes[1]!.resolve()
    await s.settled()
    expect(await s.kindOf(ALICE)).toBe('ready')
    const blind = standing({ isHere: () => Promise.reject(new Error('no answer')) })
    await blind.kindOf(ALICE)
    expect(blind.report).toHaveBeenCalledWith('its setting cannot be read', expect.any(Error))
  })

  it('closes what is open, or opens, when it is stopped, and starts nothing after', async () => {
    const s = standing()
    s.on.add(ALICE)
    s.lane.nudge(BOB)
    await s.kindOf(ALICE)
    await s.lane.close()
    expect(s.open.mock.calls[0]![0].aborted).toBe(true)
    s.openings[0]!.resolve(s.finds)
    await s.settled()
    expect(s.finds.close).toHaveBeenCalledOnce()
    s.lane.nudge(ALICE)
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.finds.follow).not.toHaveBeenCalled()
    const open = standing()
    open.on.add(ALICE)
    await open.kindOf(ALICE)
    open.openings[0]!.resolve(open.finds)
    await open.settled()
    await open.lane.close()
    expect(open.finds.close).toHaveBeenCalledOnce()
  })
})
