import { describe, expect, it } from 'vitest'
import type {
  ConsumptionId,
  SessionCallRegistration,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { boundCall, callOf, callOpen } from '../src/call-settlement.ts'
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
  it('leaves the open work and nothing waits on it; it stays a row its producer still reads (Session SPEC 330, 402)', async () => {
    const snapshot = await registered()
    const call = callOf(snapshot, consumption)
    if (call === null) throw new Error('the call was not registered')
    expect(callOpen(snapshot, call)).toBe(true)
    const basis = evidence('not-accepted')
    const voided = { kind: 'call.voided' as const, consumption, basis }
    expect(applyExtended(snapshot, voided, evidence('voided'))).toBeNull()
    const left = callOf(snapshot, consumption)
    if (left === null) throw new Error('the voided call left no row')
    expect(left.record.voided).toEqual(basis)
    expect(callOpen(snapshot, left)).toBe(false)
    expect((snapshot.callWaits ?? []).map(item => item.consumption)).not.toContain(consumption)
    expect(boundCall(snapshot, { kind: 'model', call: 'voided-model' })).toEqual({
      consumption,
      binding: expect.objectContaining({ action: 'voided-action' }),
    })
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
