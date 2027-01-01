import type { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import { testingTenant } from '@omne-harness/session-contract/testing'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { systemTime, type TimeSource } from '@omne-harness/time-source'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import type { ToolInstant } from '@omne-harness/tool-contract/provider'
import { holdRunTime } from '../../../src/entry/time.ts'
import { createBodySweep, createDueTenants } from '../../../src/rows/tool-runtime/body-sweep.ts'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import { startSweepRunner } from '../../../src/rows/tool-runtime/sweep-runner.ts'

const START = Date.parse('2026-11-10T00:00:00.000Z')
const HOUR = 3_600_000
const INTERVAL = 1000
const tenant = testingTenant('org_app1st0rage000000000000000', 'acc_app1st0rage000000000000000')
const instant = (ms: number) => new Date(ms).toISOString() as ToolInstant
/** Lets the promises of a round run to their end. */
const settled = () => new Promise<void>(resolve => setImmediate(resolve))

const runners: { close(): Promise<void> }[] = []
afterEach(async () => {
  await Promise.all(runners.splice(0).map(runner => runner.close()))
})

async function world(over: Readonly<{ during?: (at: number) => void }> = {}) {
  const time = simulatedTime({ wall: START })
  const { source } = time
  const woken: number[] = []
  const note = (fire: () => void) => () => {
    woken.push(source.now() - START)
    fire()
  }
  const counted: TimeSource = {
    ...source,
    after: (ms, fire) => source.after(ms, note(fire)),
    at: (at, fire) => source.at(at, note(fire)),
  }
  const due = createDueTenants()
  const swept: number[] = []
  const warned: string[] = []
  let down = false
  const sweep = createBodySweep<unknown>({
    domains: {
      enumerate: async () => ({ kind: 'ready', revision: '1', entries: [] }),
    } as unknown as TenantDomains<unknown>,
    scanner: 'scanner',
    clock: { now: () => instant(source.now()) },
    sweep: async () => {
      swept.push(source.now() - START)
      over.during?.(source.now() - START)
      if (down) throw new Error('the store is gone')
      return succeed({ reclaimed: 0, removed: 0 })
    },
    dueIndex: async () => ({ kind: 'complete', entries: [] }),
    due,
    limit: 10,
    warn: message => void warned.push(message),
  })
  const runner = startSweepRunner({
    sweep,
    due,
    time: counted,
    intervalMs: INTERVAL,
    report: () => undefined,
    warn: error => void warned.push(String(error)),
  })
  runners.push(runner)
  await settled()
  const forward = async (ms: number, step = INTERVAL) => {
    for (let gone = 0; gone < ms; gone += step) {
      time.advance(Math.min(step, ms - gone))
      await settled()
    }
  }
  return {
    time,
    swept,
    warned,
    forward,
    note: (of: TenantId, ms: number) => due.note(of, instant(START + ms)),
    woken,
    storeIsDown: (now: boolean) => void (down = now),
  }
}

it('with nothing due it waits for nothing: no timer is held, and an hour wakes nobody', async () => {
  const w = await world()
  expect(w.time.pending()).toBe(0)
  await w.forward(HOUR)
  expect(w.woken).toEqual([])
})

it('wakes once, at the instant the only entry comes due', async () => {
  const w = await world()
  w.note(tenant, HOUR / 2 + 123)
  await settled()
  await w.forward(HOUR)
  expect(w.swept).toHaveLength(1)
  expect(w.woken).toEqual([HOUR / 2 + 123])
  expect(w.time.pending()).toBe(0)
})

it('takes an entry noted for an earlier time than the one it waits for', async () => {
  const w = await world()
  w.note(tenant, 50_000)
  await settled()
  w.note(tenant, 20_000)
  await settled()
  await w.forward(60_000)
  expect(w.swept).toEqual([20_000])
})

it('keeps an entry that is noted while a round runs', async () => {
  const other = testingTenant('org_app2st0rage000000000000000', 'acc_app2st0rage000000000000000')
  let note: ((at: number) => void) | undefined
  const w = await world({ during: at => note?.(at) })
  note = at => {
    note = undefined
    w.note(tenant, at + 7000)
    w.note(other, at + 9000)
  }
  w.note(tenant, 5000)
  await settled()
  await w.forward(30_000)
  expect(w.swept).toEqual([5000, 12_000, 14_000])
})

it('sweeps together what comes due within the interval after a sweep', async () => {
  const w = await world()
  await w.forward(5000)
  for (let gone = 0; gone < 3000; gone += 50) {
    w.note(tenant, 5000 + gone)
    await settled()
    await w.forward(50, 50)
  }
  await w.forward(INTERVAL, 50)
  expect(w.swept).toEqual([5000, 6000, 7000, 8000])
  expect(w.time.pending()).toBe(0)
})

it('says a sweep that broke, and comes again for the tenant', async () => {
  const w = await world()
  w.storeIsDown(true)
  w.note(tenant, 5000)
  await settled()
  await w.forward(5000)
  w.storeIsDown(false)
  await w.forward(60_000)
  expect(w.warned).toHaveLength(1)
  expect(w.swept).toEqual([5000, 6000])
})

it('on a clock sixty times as fast sweeps at the simulated instant', async () => {
  const w = await world()
  w.time.run({ speed: 60, follow: systemTime() })
  w.note(tenant, 6000)
  await vi.waitFor(() => expect(w.swept).toHaveLength(1))
  expect(w.swept[0]).toBeGreaterThanOrEqual(6000)
  w.time.run('manual')
})

it('gives the clocks of the tool runtime the time of this run', async () => {
  const root = {} as Context
  Object.assign(root, { root })
  const time = simulatedTime({ wall: START })
  holdRunTime(root, { source: time.source, protocol: 'simulated' } as never)
  const { clock, bodyClock } = toolRuntimeHolder(root)
  time.advance(HOUR)
  expect([clock.now(), bodyClock.now()]).toEqual([instant(START + HOUR), instant(START + HOUR)])
  const waited = clock.waitUntil(instant(START + 2 * HOUR), new AbortController().signal)
  expect(time.pending()).toBe(1)
  time.advance(HOUR)
  expect(await waited).toBe('elapsed')
  const begun = await clock.begin({ operation: 'op' } as never)
  time.advance(1500)
  if (!('ok' in begun)) throw new Error('no marker')
  expect(await clock.elapsed(begun.ok.marker)).toMatchObject({ ok: { milliseconds: '1500' } })
})
