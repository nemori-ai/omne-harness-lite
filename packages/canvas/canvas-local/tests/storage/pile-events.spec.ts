// @module-tag slow
// Opens a real SQLite storage with its worker threads, closes it and opens the same directory again.
import { afterEach, describe, expect, it } from 'vitest'
import { createCanvas } from '@omne-harness/canvas'
import {
  context,
  fakeAuthority,
  fakeClock,
  fakeKinds,
  fakeMovers,
  tenantOf,
} from '@omne-harness/canvas/testing'
import type { KindName } from '@omne-harness/canvas-contract'
import { POLICY } from '../fixture.ts'
import { openSqlWorld, temporaryRoot, type SqlWorld } from './world.ts'

const open: SqlWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(world => world.close()))
})

const TENANT = tenantOf('tenant-1')
const piled = {
  canvas: 'main',
  revision: 2,
  pile: 'p1',
  what: 'piled',
  name: null,
  by: { kind: 'human' },
  when: fakeClock().now(),
}

function canvasOver(world: SqlWorld) {
  const kinds = fakeKinds()
  kinds.declare({ name: 'media.object' as KindName, label: 'm', summary: 'm', reference: 'm' })
  const ports = { authority: fakeAuthority(), movers: fakeMovers(), kinds, clock: fakeClock() }
  return createCanvas({ store: world.store, ...ports, config: POLICY })
}

describe('the pile events in SQLite', () => {
  it('are written in the commit of the write and are still owed after the storage is opened again', async () => {
    const root = temporaryRoot()
    let commits = 0
    const first = await openSqlWorld({
      root,
      wrap: storage => ({
        ...storage,
        commit: input => {
          commits += 1
          return storage.commit(input)
        },
      }),
    })
    const canvas = canvasOver(first)
    const ctx = context()
    await canvas.place(ctx, { canvas: 'main', reference: { kind: 'media.object', ref: 'a' } })
    expect(await canvas.pile(ctx, { canvas: 'main', pile: 'p1', items: ['i1'] })).toEqual({
      kind: 'done',
      value: { revision: 2 },
    })
    expect(commits).toBe(2)
    expect(await first.store.pendingPileEvents(TENANT, 10)).toEqual({
      kind: 'read',
      value: [piled],
    })
    await first.close()

    const again = await openSqlWorld({ root })
    open.push(again)
    expect(await again.store.pendingPileEvents(TENANT, 10)).toEqual({
      kind: 'read',
      value: [piled],
    })
    expect(await again.store.settlePileEvents(TENANT, { events: [piled] as never })).toEqual({
      kind: 'committed',
      value: null,
    })
    expect(await again.store.pendingPileEvents(TENANT, 10)).toEqual({ kind: 'read', value: [] })
  })
})
