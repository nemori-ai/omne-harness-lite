import { describe, expect, it } from 'vitest'
import { defaultResultPolicy } from '@omne-harness/tool-contract/provider'
import { digestOf } from '../src/evidence.ts'
import { planOwedReleases, settledResultValue } from '../src/ledger-release-plan.ts'
import { decideResumePlan, resumePreparationOperation } from '../src/ledger-resumption.ts'
import { decidePrepared } from '../src/ledger-start.ts'
import { evidence, ok, operationId, principalA, tenantA } from './runtime-values.ts'
import {
  CALL,
  FIRST,
  accepted,
  committed,
  mintOf,
  putsOf,
  resumePrepared,
  revisionOf,
  snapshotOfCall,
  suspendedCall,
  withProcessOutput,
  type CallSnapshot,
  type Record_,
} from './resumption-decider-values.ts'
import { refProcess } from './settlement-values.ts'

// TL-80, the branch where output lives only in the environment of a segment that suspended.

const unreleased = (snapshot: CallSnapshot): CallSnapshot => ({ ...snapshot, releases: new Map() })

function recordOf(snapshot: CallSnapshot) {
  if (snapshot.call === null || snapshot.call.environment === null)
    throw new Error('the call holds no environment')
  return { call: snapshot.call, environment: snapshot.call.environment }
}

function preparedOf(snapshot: CallSnapshot) {
  const preparation = recordOf(snapshot).call.preparations.at(-1)
  if (preparation?.purpose !== 'resume') throw new Error('no resume preparation was planned')
  return {
    tenant: tenantA,
    call: CALL,
    operation: operationId(`${preparation.operation}/prepared`),
    expected: revisionOf(snapshot),
    inputDigest: 'digest-prepared',
    preparation,
    resources: evidence('resume-environment'),
  }
}

function replanned(snapshot: CallSnapshot) {
  const { call } = recordOf(snapshot)
  const current = call.preparations.at(-1)
  const operation = resumePreparationOperation(call.preparations, FIRST)
  if (current === undefined || 'failure' in operation) throw new Error('no resume to plan again')
  const command = {
    tenant: tenantA,
    call: CALL,
    operation: operation.ok,
    expected: revisionOf(snapshot),
    inputDigest: 'digest-replan',
    request: call.request,
    environmentAdoption: current.adoption,
  }
  return committed(decideResumePlan(snapshot, command, mintOf(snapshot)))
}

function prepared(snapshot: CallSnapshot) {
  return committed(decidePrepared(snapshot, preparedOf(snapshot), digestOf, mintOf(snapshot)))
}

function callPut(writes: Parameters<typeof putsOf>[0]) {
  const [put] = putsOf(writes, 'call') as unknown as { call: Record_ }[]
  if (put === undefined) throw new Error('the decision wrote no call')
  return put.call
}

describe('the environment a resume segment leaves behind (TL-80)', () => {
  it('stays owed on the call while output lives only in it, and is not given back yet', async () => {
    const snapshot = withProcessOutput(
      unreleased(await accepted(await suspendedCall())),
      refProcess('held'),
    )
    const { environment } = recordOf(snapshot)
    const decision = prepared(snapshot)
    expect(callPut(decision.writes)).toMatchObject({
      environment: { resources: evidence('resume-environment') },
      retired: [environment],
    })
    expect(putsOf(decision.writes, 'environment-release')).toEqual([])
  })

  it('stays owed as well when the resume segment is planned again', async () => {
    const snapshot = withProcessOutput(
      unreleased(await accepted(await suspendedCall())),
      refProcess('held'),
    )
    const { environment } = recordOf(snapshot)
    const decision = replanned(snapshot)
    expect(callPut(decision.writes)).toMatchObject({ environment: null, retired: [environment] })
    expect(putsOf(decision.writes, 'environment-release')).toEqual([])
  })

  it('is not owed when it was already given back, whatever arrived after', async () => {
    const snapshot = withProcessOutput(await accepted(await suspendedCall()), refProcess('late'))
    const decision = prepared(snapshot)
    expect(callPut(decision.writes)).toMatchObject({ retired: [] })
    expect(putsOf(decision.writes, 'environment-release')).toEqual([])
  })

  it('is neither owed nor given back by leaving when nothing lives only in it: giving back is not the business of leaving', async () => {
    const snapshot = unreleased(await accepted(await suspendedCall()))
    const decision = prepared(snapshot)
    expect(callPut(decision.writes)).toMatchObject({ retired: [] })
    expect(putsOf(decision.writes, 'environment-release')).toEqual([])
  })

  it('is given back when the call is stopped after the resume segment was prepared and before it starts', async () => {
    const built = await suspendedCall()
    const { environment } = recordOf(await resumePrepared(built))
    ok(
      await built.harness.commands.control({
        tenant: tenantA,
        principal: principalA,
        call: CALL,
        operation: operationId('stop-before-the-resume'),
        intent: { kind: 'stop' },
      }),
    )
    const after = await snapshotOfCall(built.harness)
    expect(after.call?.state.phase).toBe('settled')
    expect(after.releases.has(environment.preparation)).toBe(true)
  })
})

describe('settledResultValue: the result a settled call keeps', () => {
  it('is none for a call the ledger does not know, and for one that has not settled', async () => {
    const snapshot = await accepted(await suspendedCall())
    expect(settledResultValue({ ...snapshot, call: null }, defaultResultPolicy)).toEqual({
      ok: null,
    })
    expect(settledResultValue(snapshot, defaultResultPolicy)).toEqual({ ok: null })
  })
})

describe('planOwedReleases: what a call gives back once its output is kept (TL-80)', () => {
  it('plans the environment it holds and each one it owes, every one under its own preparation', async () => {
    const snapshot = unreleased(await accepted(await suspendedCall()))
    const { call, environment } = recordOf(snapshot)
    const [first, resume] = call.preparations
    if (first === undefined || resume === undefined) throw new Error('two preparations expected')
    const owing = {
      ...call,
      environment: { preparation: resume.operation, resources: evidence('resume-environment') },
      retired: [environment],
    }
    const basis = evidence('kept')
    const planned = planOwedReleases(snapshot, owing, basis, basis, mintOf(snapshot))
    if ('failure' in planned) throw new Error(planned.failure.kind)
    expect(planned.ok.map(plan => plan.release.preparation)).toEqual([
      resume.operation,
      first.operation,
    ])
    expect(new Set(planned.ok.map(plan => plan.release.operation)).size).toBe(2)
    const pending = { kind: 'pending', diagnostic: 'environment-release-pending' }
    expect(planned.ok.flatMap(plan => putsOf(plan.writes, 'environment-release'))).toMatchObject([
      { environmentRelease: { progress: pending } },
      { environmentRelease: { progress: pending } },
    ])
  })

  it('plans what is owed even when the call holds no environment at the moment', async () => {
    const snapshot = unreleased(await accepted(await suspendedCall()))
    const { call, environment } = recordOf(snapshot)
    const between = { ...call, environment: null, retired: [environment] }
    const basis = evidence('kept')
    const planned = planOwedReleases(snapshot, between, basis, basis, mintOf(snapshot))
    if ('failure' in planned) throw new Error(planned.failure.kind)
    expect(planned.ok.map(plan => plan.release.preparation)).toEqual([environment.preparation])
  })
})
