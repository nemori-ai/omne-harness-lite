import { expect, it } from 'vitest'
import { decodeActionId, type PendingCall } from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { evidence } from '@omne-harness/session-contract/testing'
import { ok, operation } from './fixtures/common-journal.ts'
import { append, askedOf, issue, nextCall, read } from './fixtures/loop-writes.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const ITEMS = 'execution-record.items'
const itemReads = (s: SqlScene): number =>
  (s.controls?.reads ?? []).filter(handler => handler === ITEMS).length

// An execution that took a received entry: its entries are closed items of the store.
async function withEntry(name: string) {
  const s = await sqlScene(name)
  ok(await s.view.loopJournal.openLoop(s.openInput))
  const publish = async (id: string) =>
    ok(await append(s, id, { append: [askedOf(nextCall(await read(s)), id)] }))
  const result = sampleReceivedModelResult(s.access.tenant, 'kept')
  if (result.delivery.producer !== 'model' || result.delivery.key.kind !== 'result')
    throw new Error('fixture: a Model result entry')
  const pending: Extract<PendingCall, { kind: 'model' }> = {
    kind: 'model',
    purpose: 'main',
    action: ok(decodeActionId('action')),
    reference: result.delivery.key.reference,
    consumption: result.consumption,
    position: result.consumer,
    fixed: evidence('request'),
  }
  const waits = [{ kind: 'producer' as const, pending }]
  await issue(s, 'wait', [pending], { events: [{ kind: 'waiting', waits }] })
  const { material: _material, ...draft } = result
  ok(
    await s.view.received!.commit({
      ...s.access,
      execution: s.execution,
      operation: operation('received'),
      entry: draft,
      material: {
        kind: 'facts',
        schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
        value: { kind: 'string', value: 'delivered' },
      },
    }),
  )
  const entries = (view: Pick<typeof s.view, 'entries'> = s.view) =>
    view.entries.read({ ...s.access, execution: s.execution, after: null, limit: 10 })
  return { s, publish, entries }
}

it('a closed entry read back once is answered by the next call without a read', async () => {
  const { s, entries } = await withEntry('kept-warm')
  try {
    const other = s.fresh()
    const reading = itemReads(s)
    const first = ok(await entries(other))
    expect(itemReads(s)).toBeGreaterThan(reading)
    expect(first).toEqual(ok(await entries()))
    const before = itemReads(s)
    expect(ok(await entries(other))).toEqual(first)
    expect(itemReads(s)).toBe(before)
  } finally {
    await s.close()
  }
})

it('a publication of another provider over the same storage drops what the provider kept', async () => {
  const { s, publish, entries } = await withEntry('kept-foreign')
  try {
    const other = s.fresh()
    const first = ok(await entries(other))
    await publish('foreign')
    const before = itemReads(s)
    expect(ok(await entries(other))).toEqual(first)
    expect(itemReads(s)).toBeGreaterThan(before)
  } finally {
    await s.close()
  }
})
