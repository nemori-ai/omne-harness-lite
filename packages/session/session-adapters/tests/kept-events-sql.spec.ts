import { expect, it } from 'vitest'
import { decodeActionId, type PendingCall } from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { readExecutionInterpretation } from '../src/cordis/journal-state.ts'
import { ok, operation } from './fixtures/common-journal.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const EVENTS = 'execution-record.events'
const eventReads = (s: SqlScene): number =>
  (s.controls?.reads ?? []).filter(handler => handler === EVENTS).length

function reader(s: SqlScene, cold: boolean) {
  const storage = cold ? { ...s.storage, database: {} } : s.storage
  const lookup = { lookup: () => Promise.resolve({ kind: 'ready' as const, domain: s.domain }) }
  return (after: number) =>
    readExecutionInterpretation(
      { storage, tenantDomainLookup: lookup },
      {
        tenant: s.access.tenant,
        session: s.access.session,
        execution: s.execution,
        after: String(after),
      },
    )
}

it('the events a provider of this process published are read back as the store reads them, without a read', async () => {
  const s = await sqlScene('kept-events')
  try {
    const journal = s.view.journal
    const { authority } = ok(await journal.open(s.openInput))
    const load = async () => ok(await journal.load({ ...s.access, execution: s.execution }))
    const commit = async (id: string, change: object) => {
      const loaded = await load()
      ok(
        await journal.commit({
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
    const warm = reader(s, false)
    const cold = reader(s, true)
    let cursor = 0
    // A reader whose cursor only moves on, as the interpretation's does.
    const step = async () => {
      const before = eventReads(s)
      const answer = await warm(cursor)
      const reads = eventReads(s) - before
      const read = await cold(cursor)
      expect(answer).toEqual(read)
      if (read.kind !== 'read' || read.execution === null) throw new Error('no events')
      const through = Number(read.execution.emittedThrough)
      for (let after = cursor; after <= through; after += 1)
        expect(await warm(after)).toEqual(await cold(after))
      cursor = through
      return reads
    }
    const result = sampleReceivedModelResult(s.access.tenant, 'kept-events')
    if (result.delivery.producer !== 'model' || result.delivery.key.kind !== 'result')
      throw new Error('fixture: a Model result entry')
    const { key } = result.delivery
    const pending: Extract<PendingCall, { kind: 'model' }> = {
      kind: 'model',
      purpose: 'main',
      action: ok(decodeActionId('action')),
      reference: key.reference,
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
    await step()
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
    await commit('processed', {
      checkpoint: { ...(await load()).checkpoint, calls: [] },
      events: [
        {
          kind: 'producer',
          result: {
            producer: {
              kind: 'model',
              call: ok(resolveModelInvocationRef(key.reference, s.access.tenant)).call,
            },
            version: key.result,
            delivery: null,
            source: evidence('produced'),
          },
          consumption: result.consumption,
        },
      ],
    })
    expect(await step()).toBe(0)
    const other = s.fresh()
    const loaded = await load()
    ok(
      await other.journal.commit({
        ...s.access,
        execution: s.execution,
        operation: operation('by-another'),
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
      }),
    )
    expect(await step()).toBe(0)
  } finally {
    await s.close()
  }
})
