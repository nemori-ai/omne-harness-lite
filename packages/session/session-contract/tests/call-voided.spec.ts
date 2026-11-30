import { describe, expect, it } from 'vitest'
import type {
  ConsumptionId,
  SessionCallRegistration,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { callOf, callOpen } from '../src/call-settlement.ts'
import { encodeEntry } from '../src/entries.ts'
import type { HistoryEntry } from '../src/faces.ts'
import { compactionCallChangeOf } from '../src/work-entry-state.ts'
import { applyExtended } from '../src/reduce-extended.ts'
import { open } from './scene.ts'

const consumption = 'voided-consumption' as ConsumptionId

async function registered(): Promise<WorkSnapshot> {
  const scene = await open()
  const current = await scene.active()
  const registration: SessionCallRegistration = {
    kind: 'associated',
    binding: {
      producer: { kind: 'model', call: 'voided-model' },
      action: 'voided-action',
      consumer: { owner: 'agent', work: 'w', position: 'p', purpose: 'main' },
      request: evidence('voided-request'),
      initiatingAttempt: current.advance.attempt,
    },
    purpose: 'main',
  }
  const snapshot = { ...current.snapshot }
  const bound = { kind: 'call.bound' as const, consumption, registration, association: null }
  expect(applyExtended(snapshot, bound, evidence('bound'))).toBeNull()
  return snapshot
}

describe('a call whose intent its callee authoritatively excluded', () => {
  it('leaves the open work: no registration, no consumption, nothing waits on it', async () => {
    const snapshot = await registered()
    const call = callOf(snapshot, consumption)
    if (call === null) throw new Error('the call was not registered')
    expect(callOpen(snapshot, call)).toBe(true)
    const voided = { kind: 'call.voided' as const, consumption, basis: evidence('not-accepted') }
    expect(applyExtended(snapshot, voided, evidence('voided'))).toBeNull()
    expect(callOf(snapshot, consumption)).toBeNull()
    expect(snapshot.consumptions.map(item => item.id)).not.toContain(consumption)
    expect((snapshot.callWaits ?? []).map(item => item.consumption)).not.toContain(consumption)
  })

  it('voids a call it never registered without a change: it was never out', async () => {
    const snapshot = await registered()
    const voided = {
      kind: 'call.voided' as const,
      consumption: 'never-bound' as ConsumptionId,
      basis: evidence('not-accepted'),
    }
    const before = structuredClone(snapshot)
    expect(applyExtended(snapshot, voided, evidence('voided'))).toBeNull()
    expect(snapshot).toEqual(before)
  })
})

describe('the compaction protection of a voided call', () => {
  it('reads the void as the change that closes the call', () => {
    const origin = { owner: 'session', via: null, source: evidence('voided-origin') }
    const voided = { kind: 'call.voided' as const, consumption, basis: evidence('not-accepted') }
    const row = { id: '9', revision: '9', ...encodeEntry(voided, origin) } as HistoryEntry
    expect(compactionCallChangeOf(row)).toEqual({ ok: { kind: 'voided', consumption } })
  })
})
