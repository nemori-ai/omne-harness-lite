// @module-tag slow
// Opens a real SQLite storage, closes it, and opens the same directory again.
import { expect, it } from 'vitest'
import type { StoreAnswer, StoreRead } from '@omne-harness/drb'
import type { Actor, DrbId, Instant, TenantId } from '@omne-harness/drb-contract'
import { openSqlWorld, temporaryRoot } from './world.ts'

const T1 = 'tenant-1' as TenantId
const A = 'drb_0000000a' as DrbId
const B = 'drb_0000000b' as DrbId
const BY: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const at = (minute: number) => `2026-11-30T09:0${String(minute)}:00.000Z` as Instant

function committed<T>(answer: StoreAnswer<T>): T {
  if (answer.kind !== 'committed') throw new Error(answer.kind)
  return answer.value
}
function value<T>(read: StoreRead<T>): T {
  if (read.kind !== 'read') throw new Error(read.kind)
  return read.value
}
const creation = (id: DrbId, request: string) => ({
  id,
  tenant: T1,
  title: `Title ${id}`,
  purpose: '',
  scope: '',
  members: [{ ref: { kind: 'workspace', identity: '/w' }, role: { name: 'w', purpose: '' } }],
  sleep: { kind: 'never', reason: 'test' } as const,
  derivedFrom: null,
  by: BY,
  at: at(1),
  request,
  intent: `intent-${request}`,
})

const ADOPTION = {
  drb: A,
  revision: 1,
  roots: [{ directory: '/w', name: 'w', writable: true, scope: { read: ['/w'] }, from: ['m1'] }],
  layer: [{ key: 'workspace:w', source: { kind: 'workspace' }, from: ['m1'] }],
  lacking: [{ from: ['m2'], name: 'docs', reason: 'its disk is away' }],
}

it('keeps the DRBs, their records, the request keys, what keys adopted and what the outbox owes when the storage is opened again', async () => {
  const root = temporaryRoot()
  const first = await openSqlWorld({ root })
  let made: unknown
  try {
    made = committed(await first.store.create(T1, creation(A, 'ra')))
    committed(await first.store.create(T1, creation(B, 'rb')))
    const operation = {
      drb: A,
      member: ['m1'],
      operation: 'send',
      request: 'op-1',
      intent: 'i1',
      by: BY,
      at: at(2),
    }
    expect(committed(await first.store.operation(T1, operation as never))).toEqual({
      kind: 'recorded',
      seq: 2,
    })
    const released = committed(
      await first.store.close(T1, {
        action: 'release',
        id: B,
        confirmed: 'basis',
        current: 'basis',
        seenSeq: 1,
        unsettled: [],
        by: BY,
        at: at(3),
      }),
    )
    expect(released.kind).toBe('closed')
    const adopted = committed(
      await first.store.adopt(T1, { key: 'run-1', adoption: ADOPTION as never }),
    )
    expect(adopted).toEqual({ kind: 'recorded', adoption: ADOPTION })
  } finally {
    await first.close()
  }

  const again = await openSqlWorld({ root })
  try {
    const { store } = again
    const stored = value(await store.around(T1, [A, B]))
    expect(stored.map(drb => [drb.id, drb.life.state])).toEqual([
      [A, 'open'],
      [B, 'released'],
    ])
    expect(value(await store.records(T1, A, 0, 10)).map(entry => entry.what.kind)).toEqual([
      'created',
      'operation',
    ])
    expect(value(await store.adoption(T1, 'run-1'))).toEqual(ADOPTION)
    const later = { ...ADOPTION, revision: 2 }
    expect(committed(await store.adopt(T1, { key: 'run-1', adoption: later as never }))).toEqual({
      kind: 'recalled',
      adoption: ADOPTION,
    })
    expect(value(await store.outbox(T1))).toEqual([
      { id: `unsub:${B}`, kind: 'unsubscribe-members', drb: B, at: at(3) },
      { id: `closed:${B}`, kind: 'source-closed', drb: B, how: 'released', at: at(3) },
    ])
    const recalled = await store.create(T1, { ...creation('drb_0000000c' as DrbId, 'ra') })
    expect(committed(recalled)).toEqual({ ...(made as object), kind: 'recalled' })
    const operation = {
      drb: A,
      member: ['m1'],
      operation: 'send',
      request: 'op-1',
      intent: 'i1',
      by: BY,
      at: at(4),
    }
    expect(committed(await store.operation(T1, operation as never))).toEqual({
      kind: 'recalled',
      seq: 2,
      call: null,
    })
  } finally {
    await again.close()
  }
})
