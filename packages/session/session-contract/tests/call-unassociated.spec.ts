import { describe, expect, it } from 'vitest'
import type {
  CallBinding,
  ConsumptionId,
  SessionCallRegistration,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, operationId } from '@omne-harness/session-contract/testing'
import { callOf } from '../src/call-settlement.ts'
import { encodeEntry } from '../src/entries.ts'
import type { HistoryEntry } from '../src/faces.ts'
import { compactionCallChangeOf, projectWorkEntries } from '../src/work-entry-state.ts'
import type { EntryId } from '../src/identity.ts'
import { applyExtended } from '../src/reduce-extended.ts'
import { open } from './scene.ts'
import { intentScene } from './call-scene.ts'

const consumption = 'unassociated-consumption' as ConsumptionId
const unassociated = {
  kind: 'call.unassociated' as const,
  consumption,
  basis: evidence('not-accepted'),
}

async function associated(): Promise<{ snapshot: WorkSnapshot; binding: CallBinding }> {
  const scene = await open()
  const current = await scene.active()
  const binding = {
    producer: { kind: 'tool' as const, call: 'tool-call-lost' },
    action: 'unassociated-action',
    consumer: { owner: 'agent', work: 'w', position: 'p', purpose: 'action' },
    request: evidence('unassociated-request'),
    initiatingAttempt: current.advance.attempt,
  }
  const registration: SessionCallRegistration = { kind: 'associated', binding, purpose: 'action' }
  const snapshot = { ...current.snapshot }
  const bound = { kind: 'call.bound' as const, consumption, registration, association: null }
  expect(applyExtended(snapshot, bound, evidence('bound'))).toBeNull()
  snapshot.waiting = [...snapshot.waiting, { kind: 'producer', binding, position: 'p' }]
  return { snapshot, binding }
}

describe('a Tool call whose association Tool answered it never took', () => {
  it('is its intent again: no consumption bound, nothing waits on the producer it named', async () => {
    const { snapshot, binding } = await associated()
    expect(applyExtended(snapshot, unassociated, evidence('unassociated'))).toBeNull()
    const { producer: _producer, ...fields } = binding
    expect(callOf(snapshot, consumption)?.record).toMatchObject({
      registration: { kind: 'tool-intent', ...fields, purpose: 'action' },
      association: null,
    })
    expect(snapshot.consumptions.map(item => item.id)).not.toContain(consumption)
    expect(snapshot.waiting.filter(item => item.kind === 'producer')).toEqual([])
  })

  it('binds the producer of the next association', async () => {
    const { snapshot, binding } = await associated()
    expect(applyExtended(snapshot, unassociated, evidence('unassociated'))).toBeNull()
    const again = { ...binding, producer: { kind: 'tool' as const, call: 'tool-call-again' } }
    const registration: SessionCallRegistration = {
      kind: 'associated',
      binding: again,
      purpose: 'action',
    }
    const bound = {
      kind: 'call.bound' as const,
      consumption,
      registration,
      association: evidence('associated-again'),
    }
    expect(applyExtended(snapshot, bound, evidence('bound-again'))).toBeNull()
    expect(snapshot.consumptions.find(item => item.id === consumption)?.binding).toEqual(again)
    expect(callOf(snapshot, consumption)?.record.association).toEqual(evidence('associated-again'))
  })

  it('takes back nothing of a call it never registered', async () => {
    const { snapshot } = await associated()
    const before = structuredClone(snapshot)
    const other = { ...unassociated, consumption: 'never-bound' as ConsumptionId }
    expect(applyExtended(snapshot, other, evidence('unassociated'))).toBeNull()
    expect(snapshot).toEqual(before)
  })
})

describe('the compaction protection of a call whose association is taken back', () => {
  it('reads the take-back as the change that unbinds the call', () => {
    const origin = { owner: 'session', via: null, source: evidence('unassociated-origin') }
    const row = { id: '9', revision: '9', ...encodeEntry(unassociated, origin) } as HistoryEntry
    expect(compactionCallChangeOf(row)).toEqual({ ok: { kind: 'unassociated', consumption } })
  })
})

describe('the work-entry index of a call whose association is taken back', () => {
  it('forgets the entry that associated it; the entry that registered it stays', async () => {
    const { snapshot } = await associated()
    const call = { consumption, registered: 'r1' as EntryId, waits: [] }
    const before = {
      ...snapshot,
      workEntryIndex: { calls: [{ ...call, association: 'a1' as EntryId }], controls: [] },
    }
    const after = { ...before }
    expect(applyExtended(after, unassociated, evidence('unassociated'))).toBeNull()
    const origin = { owner: 'agent', via: 'same-log', source: evidence('unassociated-origin') }
    const row = { id: '9', revision: '9', ...encodeEntry(unassociated, origin) } as HistoryEntry
    expect(projectWorkEntries(before, after, unassociated, row)?.calls).toEqual([
      { ...call, association: null },
    ])
  })
})

describe('a replay of an association whose call was taken back since', () => {
  it('checks the earlier association as the same call: no conflict, nothing changes', async () => {
    const s = await intentScene()
    const { run } = await s.active()
    expect(await s.associate('associate', s.binding, '2')).toMatchObject({ ok: expect.anything() })
    const taken = await s.project(
      {
        ...s.base,
        run: run.run,
        execution: run.execution.execution,
        revision: '3',
        sequence: '3',
        source: evidence('unassociated-event-3'),
        executionEvidence: evidence('head-3'),
        consequences: [
          { kind: 'call-unassociated', consumption: s.consumption, basis: evidence('not-taken') },
        ],
      },
      operationId('unassociate'),
    )
    expect(taken).toMatchObject({ ok: expect.anything() })
    const again = s.bindingTo('second-invocation')
    expect(await s.associate('associate-again', again, '4')).toMatchObject({
      ok: expect.anything(),
    })
    const before = await s.read()
    const replayed = await s.port.controls.project(
      {
        ...s.base,
        run: run.run,
        execution: run.execution.execution,
        revision: '4',
        sequence: '2',
        source: evidence('association-event-2'),
        executionEvidence: evidence('head-4'),
        consequences: [
          {
            kind: 'call-association',
            consumption: s.consumption,
            binding: s.binding,
            source: evidence('association-source-2'),
          },
        ],
      },
      operationId('replay'),
    )
    // The replay passes its check (no conflict); the store then asks for the original operation.
    expect(replayed).toMatchObject({ failure: { kind: 'invalid', field: 'operation' } })
    expect(await s.read()).toEqual(before)
    expect(await s.bound(again.producer)).toMatchObject({ ok: { consumption: s.consumption } })
  })
})
