// @module-tag slow
// Opens a real SQLite storage with its worker threads.
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  longRunReconcilingKey,
  longRunsKey,
  longRunTellingKey,
} from '@omne-harness/long-run-cordis-contract/cordis'
import {
  createLongRunLocalApplication,
  type LongRunLocalOptions,
} from '@omne-harness/long-run-local'
import { createLongRunLocalPlugin } from '@omne-harness/long-run-local/cordis'
import { createWorld, LINE, TENANT } from '@omne-harness/long-run/testing'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { openSqlWorld, temporaryRoot, type SqlWorld } from './storage/world.ts'

const open: SqlWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(world => world.close()))
})

async function setting(root = temporaryRoot()) {
  const sql = await openSqlWorld({ root })
  open.push(sql)
  const world = createWorld()
  let fire = (): void => {}
  const isOwner = { value: true }
  const { store: _store, clock, hints: _hints, limits: _limits, ...ports } = world.deps
  const options: LongRunLocalOptions = {
    policy: { reconcileIntervalMs: 1_000 },
    sql: { storage: sql.storage, bind: sql.bind, tenants: async () => [TENANT] },
    ports: { ...ports, owns: async () => isOwner.value },
    clock,
    timers: {
      after(_ms, run) {
        fire = run
        return () => void (fire = () => {})
      },
    },
  }
  return { sql, world, options, isOwner, tick: () => fire() }
}
const START = { session: LINE, operation: 'open', call: 'c', asks: [{ says: '元旦再核' }] }
const settled = () => new Promise(resolve => setTimeout(resolve, 150))

describe('the books of one machine', () => {
  it('are there after the process ended, and an operation that comes again is found', async () => {
    const root = temporaryRoot()
    const first = await setting(root)
    const one = await createLongRunLocalApplication(first.options)
    await one.longRuns.open(first.world.caller, START)
    await one.close()
    expect(await one.longRuns.open(first.world.caller, START)).toEqual({
      kind: 'basis-unavailable',
    })
    expect(await one.telling.told(TENANT, LINE)).toEqual({ kind: 'unavailable' })
    await open.pop()?.close()

    const second = await setting(root)
    const two = await createLongRunLocalApplication(second.options)
    expect(await two.longRuns.open(second.world.caller, START)).toMatchObject({ recalled: true })
    expect(await two.telling.told(TENANT, LINE)).toMatchObject({ value: { open: { yours: 1 } } })
    await two.close()
  })

  it('that wait for a time are looked at when it comes, by the process that looks after the tenant', async () => {
    const { world, options, isOwner, tick } = await setting()
    const { longRuns, close } = await createLongRunLocalApplication(options)
    await longRuns.open(world.caller, START)
    const wait = { for: 'time', until: '2027-01-01T09:00:00Z' } as const
    await longRuns.wait(world.caller, {
      session: LINE,
      operation: 'w',
      hands: [{ ask: 'R1', wait }],
    })
    tick()
    await settled()
    expect(world.told).toEqual([])
    world.set.now = '2027-01-01T09:00:01Z'
    isOwner.value = false
    tick()
    await settled()
    expect(world.told).toEqual([])
    isOwner.value = true
    tick()
    await settled()
    tick()
    await settled()
    expect(world.told).toMatchObject([{ about: 'due' }])
    await close()
  })

  it('refuse to load on a policy they cannot run on', async () => {
    const { options } = await setting()
    await expect(createLongRunLocalApplication({ ...options, policy: {} })).rejects.toThrow()
  })
})

it('binds the three services of long runs on Cordis, and takes them away with the plugin', async () => {
  const { sql, world, options } = await setting()
  const ctx = new Context()
  ctx.provide(storageKey, sql.storage)
  const { sql: given, ...rest } = options
  const fiber = ctx.plugin(createLongRunLocalPlugin(), {
    ...rest,
    sql: { bind: given.bind, tenants: given.tenants },
  })
  await fiber.await()
  expect(await ctx.get(longRunsKey)?.open(world.caller, START)).toMatchObject({ kind: 'done' })
  expect([ctx.get(longRunTellingKey), ctx.get(longRunReconcilingKey)]).not.toContain(undefined)
  await fiber.dispose()
  expect([ctx.get(longRunsKey, false), ctx.get(longRunTellingKey, false)]).toEqual([
    undefined,
    undefined,
  ])
})
