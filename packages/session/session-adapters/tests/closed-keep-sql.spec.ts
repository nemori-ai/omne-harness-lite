import { expect, it } from 'vitest'
import { decodeActionId, type PendingCall } from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { evidence } from '@omne-harness/session-contract/testing'
import { ok, operation } from './fixtures/common-journal.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const ITEMS = 'execution-record.items'
const itemReads = (s: SqlScene): number =>
  (s.controls?.reads ?? []).filter(handler => handler === ITEMS).length

// An execution that took a received entry: its entries are closed items of the store.
async function withEntry(name: string) {
  const s = await sqlScene(name)
  const journal = s.view.journal
  const { authority } = ok(await journal.open(s.openInput))
  const load = async () => ok(await journal.load({ ...s.access, execution: s.execution }))
  const commit = async (id: string, change: object, view = s.view) => {
    const loaded = await load()
    ok(
      await view.journal.commit({
        ...s.access,
        execution: s.execution,
        operation: operation(id),
        authority,
        expected: loaded.revision,
        checkpoint: loaded.checkpoint,
        state: { kind: 'advancing' },
        events: [],
        effects: [],
        caller: { kind: 'none' },
        replyAdmission: null,
        handoff: null,
        finish: null,
        ...change,
      }),
    )
  }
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
  await commit('wait', {
    checkpoint: { ...(await load()).checkpoint, calls: [pending] },
    state: { kind: 'waiting', waits },
    events: [{ kind: 'waiting', waits }],
    effects: [{ action: pending.action, pending, authority }],
  })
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
  return { s, commit, entries }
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
  const { s, commit, entries } = await withEntry('kept-foreign')
  try {
    const other = s.fresh()
    const first = ok(await entries(other))
    await commit('foreign', {})
    const before = itemReads(s)
    expect(ok(await entries(other))).toEqual(first)
    expect(itemReads(s)).toBeGreaterThan(before)
  } finally {
    await s.close()
  }
})
