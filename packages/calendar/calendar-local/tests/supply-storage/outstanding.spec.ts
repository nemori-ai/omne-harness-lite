import { instantSchema } from '@omne-harness/calendar-contract'
import { createCalendarSqlSupplyStorage } from '@omne-harness/calendar-local'
import { expect, it } from 'vitest'
import { instant, openWorld, run, scope } from './world.ts'

const probed = (sourceId: string, nextDue: string) => ({
  systemScopeRef: scope,
  calendarId: run().command.address.calendarId,
  operationKey: `probe-${sourceId}`,
  fingerprint: 'a'.repeat(64),
  policyVersion: 'policy-1',
  observation: {
    sourceId,
    observedAt: instant,
    kind: 'failed' as const,
    marker: null,
    authorityCoverageEnd: null,
    reason: null,
  },
  nextDue: instantSchema.parse(nextDue),
})

const nothing = { kind: 'ok', value: { pendingRuns: false, nextDue: null } }

it('answers the earliest due of the sources of its scope, and a prepared run until it is completed', async () => {
  const w = await openWorld()
  try {
    expect(await w.journal.outstanding({ systemScopeRef: scope })).toEqual(nothing)
    const later = probed('fixture-source', '2026-01-03T00:00:00.000Z')
    const sooner = probed('another-source', '2026-01-02T12:00:00.000Z')
    await w.journal.recordProbe(later)
    expect(await w.journal.outstanding({ systemScopeRef: scope })).toEqual({
      kind: 'ok',
      value: { pendingRuns: false, nextDue: later.nextDue },
    })
    await w.journal.recordProbe(sooner)
    expect(await w.journal.outstanding({ systemScopeRef: scope })).toEqual({
      kind: 'ok',
      value: { pendingRuns: false, nextDue: sooner.nextDue },
    })
    const prepared = run()
    await w.journal.prepareRun(prepared)
    expect(await w.journal.outstanding({ systemScopeRef: scope })).toEqual({
      kind: 'ok',
      value: { pendingRuns: true, nextDue: sooner.nextDue },
    })
    const other = createCalendarSqlSupplyStorage({ ...w.options, systemScopeRef: 'other' })
    expect(await other.journal.outstanding({ systemScopeRef: 'other' })).toEqual(nothing)
    await w.journal.completeRun({
      address: prepared.command.address,
      expectedFingerprint: prepared.command.expectedFingerprint,
      kind: 'refused',
      completedAt: instantSchema.parse('2026-01-02T00:00:01.000Z'),
      reason: 'generationConflict',
    })
    expect(await w.journal.outstanding({ systemScopeRef: scope })).toEqual({
      kind: 'ok',
      value: { pendingRuns: false, nextDue: sooner.nextDue },
    })
  } finally {
    await w.close()
  }
})
