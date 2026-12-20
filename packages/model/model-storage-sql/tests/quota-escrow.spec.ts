// Random interleavings of two slots against one share. Duplicated messages, lost messages and a
// slot process death must not raise the tenant's total above its share, nor let a slot admit more
// than its own grant, nor lose a permit the tenant took back.

import { describe, expect, test } from 'vitest'
import {
  dispatchFactEffortMigration,
  dispatchFactsMigration,
  modelMigration,
  quotaMigration,
  stagedPartMigration,
  requestChunkMigration,
} from '@omne-harness/model-storage-sql'
import participant from '../src/commit.ts'
import {
  admit,
  applyAsk,
  applyGive,
  finish,
  givenBack,
  promise,
  rehold,
  slotQuotaOf,
  tenantQuotaOf,
  type QuotaMessage,
  type SlotQuota,
  type TenantQuota,
} from '../src/quota-escrow.ts'

type World = Readonly<{ tenant: TenantQuota; slots: Readonly<Record<string, SlotQuota>> }>

/** A slot's local view follows from the tenant's grant and the promises it made. */
function check(world: World): void {
  const total = Object.values(world.tenant.allocated).reduce((sum, value) => sum + value, 0)
  expect(total).toBeLessThanOrEqual(world.tenant.share)
  for (const [slot, quota] of Object.entries(world.slots)) {
    expect(quota.promised).toBeGreaterThanOrEqual(0)
    expect(quota.inUse).toBeGreaterThanOrEqual(0)
    expect(quota.inUse + quota.promised).toBeLessThanOrEqual(
      world.tenant.allocated[slot] ?? quota.allocated,
    )
  }
}

function slotOf(world: World, slot: string): SlotQuota {
  const quota = world.slots[slot]
  if (quota === undefined) throw new Error(`no slot ${slot}`)
  return quota
}

function withSlot(world: World, slot: string, quota: SlotQuota): World {
  return { ...world, slots: { ...world.slots, [slot]: quota } }
}

// The smallest runs give the smallest paths; each draw is reproducible from its seed.
function random(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0
    return (state >>> 0) / 4294967296
  }
}

describe('the quota escrow', () => {
  test('random ask, give, admit and finish interleavings keep the bounds, and lost or duplicated asks change nothing twice', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const draw = random(seed)
      const share = 1 + Math.floor(draw() * 4)
      let world: World = {
        tenant: tenantQuotaOf(share),
        slots: { a: slotQuotaOf(0), b: slotQuotaOf(0) },
      }
      const outstanding = new Map<string, QuotaMessage[]>()
      let next = 0
      for (let step = 0; step < 60; step += 1) {
        const pick = draw()
        const slot = pick < 0.5 ? 'a' : 'b'
        if (pick < 0.25) {
          const number = `ask-${slot}-${String(next)}`
          next += 1
          const message: QuotaMessage = { kind: 'ask', number, slot }
          const tenant = applyAsk(world.tenant, message)
          const queued = outstanding.get(slot) ?? []
          outstanding.set(slot, [...queued, message])
          const granted = (tenant.allocated[slot] ?? 0) - (world.tenant.allocated[slot] ?? 0)
          world = {
            tenant,
            slots: {
              ...world.slots,
              [slot]: {
                ...slotOf(world, slot),
                allocated: slotOf(world, slot).allocated + granted,
              },
            },
          }
          // The same number arriving again changes nothing.
          expect(applyAsk(world.tenant, message)).toEqual(world.tenant)
        } else if (pick < 0.35) {
          const queued = outstanding.get(slot) ?? []
          const message = queued[0]
          const before = slotOf(world, slot)
          if (message !== undefined && before.allocated - before.promised - before.inUse > 0) {
            outstanding.set(slot, queued.slice(1))
            const after = applyGive(world.tenant, { kind: 'give', number: message.number, slot })
            const promised = promise(before)
            const settled = givenBack(promised, { kind: 'give', number: message.number, slot })
            world = {
              tenant: after,
              slots: {
                ...world.slots,
                [slot]: { ...settled, allocated: after.allocated[slot] ?? 0 },
              },
            }
          }
        } else if (pick < 0.7) {
          const quota = slotOf(world, slot)
          const result = admit(quota)
          if (result.kind === 'admitted') world = withSlot(world, slot, result.next)
        } else if (pick < 0.9) {
          const quota = slotOf(world, slot)
          if (quota.inUse > 0) world = withSlot(world, slot, finish(quota))
        } else {
          const quota = slotOf(world, slot)
          world = withSlot(world, slot, rehold(quota, Math.ceil(quota.inUse * draw())))
        }
        check(world)
      }
    }
  })

  test('givenBack reduces the slot allocation as well as its promise so the returned permit cannot be admitted twice', () => {
    const promised = promise(slotQuotaOf(1))
    const settled = givenBack(promised, { kind: 'give', number: 'g-1', slot: 'a' })
    expect(settled).toEqual({ allocated: 0, promised: 0, inUse: 0, applied: ['give:g-1'] })
    expect(admit(settled)).toEqual({ kind: 'full' })
  })

  test('a second holder frees the permits its predecessor left in use', () => {
    let quota = slotQuotaOf(1)
    const admitted = admit(quota)
    if (admitted.kind !== 'admitted') throw new Error('expected a free permit')
    quota = admitted.next
    expect(admit(quota).kind).toBe('full')
    quota = rehold(quota, 1)
    expect(admit(quota).kind).toBe('admitted')
  })

  test('the tenant never grants past the share, however many asks arrive', () => {
    let tenant = tenantQuotaOf(2)
    for (const slot of ['a', 'b', 'a', 'b', 'a']) {
      tenant = applyAsk(tenant, {
        kind: 'ask',
        number: `n-${slot}-${String(tenant.applied.length)}`,
        slot,
      })
    }
    expect(Object.values(tenant.allocated).reduce((sum, value) => sum + value, 0)).toBe(2)
  })

  test('a give the tenant applies once cannot take an allocation below zero or below what was promised', () => {
    let tenant = tenantQuotaOf(1)
    tenant = applyAsk(tenant, { kind: 'ask', number: 'm-1', slot: 'a' })
    tenant = applyGive(tenant, { kind: 'give', number: 'm-1', slot: 'a' })
    expect(tenant.allocated['a']).toBe(0)
    expect(applyGive(tenant, { kind: 'give', number: 'm-1', slot: 'a' })).toEqual(tenant)
  })
})

describe('the durable side of the escrow', () => {
  const portOf = () => {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')
    const db = new DatabaseSync(':memory:')
    const port = {
      execute(sql: string, params: readonly unknown[]) {
        const statement = db.prepare(sql)
        statement.setReadBigInts(true)
        const bound = params as import('node:sqlite').SQLInputValue[]
        if (/^\s*(SELECT|WITH)/iu.test(sql)) {
          const rows = statement.all(...bound)
          const columns = rows[0] === undefined ? [] : Object.keys(rows[0])
          return {
            columns,
            rows: rows.map(row =>
              columns.map(name => (row as Record<string, unknown>)[name] ?? null),
            ),
            changes: 0n,
            lastInsertRowid: null,
          }
        }
        const result = statement.run(...bound)
        return { columns: [], rows: [], changes: BigInt(result.changes), lastInsertRowid: null }
      },
    }
    for (const migration of [
      modelMigration,
      dispatchFactsMigration,
      dispatchFactEffortMigration,
      requestChunkMigration,
      quotaMigration,
      stagedPartMigration,
    ])
      migration.up(port as never)
    return { db, port }
  }

  test('an ask applied twice by number grants one permit, and asks stop at the share', () => {
    const { db, port } = portOf()
    const facts = { intent: 'quota-ask', tenant: 't', slot: 'a', share: 2, message: 'm-1' }
    expect(participant.execute(facts as never, port as never).kind).toBe('participated')
    expect(participant.execute(facts as never, port as never).kind).toBe('participated')
    expect(
      db.prepare('SELECT allocated FROM md_quota WHERE tenant = ? AND slot = ?').get('t', 'a'),
    ).toEqual({ allocated: 1 })
    participant.execute({ ...facts, slot: 'b', message: 'm-2' } as never, port as never)
    participant.execute({ ...facts, slot: 'b', message: 'm-3' } as never, port as never)
    const total = db
      .prepare('SELECT coalesce(sum(allocated), 0) AS n FROM md_quota WHERE tenant = ?')
      .get('t') as { n: number }
    expect(total.n).toBe(2)
  })

  test('a give takes back one permit, once per message number', () => {
    const { db, port } = portOf()
    participant.execute(
      { intent: 'quota-ask', tenant: 't', slot: 'a', share: 1, message: 'm-1' } as never,
      port as never,
    )
    const give = { intent: 'quota-give', tenant: 't', slot: 'a', message: 'g-1' }
    participant.execute(give as never, port as never)
    participant.execute(give as never, port as never)
    expect(
      db.prepare('SELECT allocated FROM md_quota WHERE tenant = ? AND slot = ?').get('t', 'a'),
    ).toEqual({ allocated: 0 })
  })
})
