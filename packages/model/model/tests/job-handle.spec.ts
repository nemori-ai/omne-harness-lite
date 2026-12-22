import { describe, expect, it } from 'vitest'
import { costLookupOf, type Termination } from '@omne-harness/model-contract'
import type { JobHandle } from '@omne-harness/model-contract/provider'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { reduceFacts } from '../src/commands/state.ts'

const JOB: JobHandle = {
  id: 'job-1',
  poll: 'https://queue.fal.run/jobs/job-1/status',
  result: 'https://queue.fal.run/jobs/job-1',
  cancel: 'https://queue.fal.run/jobs/job-1/cancel',
}
const SUBMITTED: TransportFact = { kind: 'submitted', job: JOB }
const STOPPED: Termination = { kind: 'completed', reason: 'stop' }

function documents(record: Record<string, unknown> = {}, terminal: Termination | null = null) {
  const dispatch = {
    record: {
      dispatch: 'mdisp_job',
      supplier: { adoption: {}, representation: {} },
      intent: 'mop_job',
      send: 'started',
      terminal: null,
      account: null,
      materialization: null,
      ...record,
    },
    blocks: [],
    nextSeq: new Map<string, string>(),
    hadContent: new Set<string>(),
    trims: new Map(),
    diagnostics: [],
    logicalTerminal: terminal,
  }
  return {
    call: {} as unknown as Parameters<typeof reduceFacts>[0],
    dispatch: dispatch as unknown as Parameters<typeof reduceFacts>[1],
  }
}

describe('the job handle of a dispatch', () => {
  it('writes the handle into the record, once, with the save that received it', () => {
    const { call, dispatch } = documents()
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toBeNull()
    expect(dispatch.record.job).toEqual(JOB)
  })

  // The job id is the upstream's identity of the request it took: kept as the request, the cost of
  // a job the deadline settled is still looked up after the fact, as for any other dispatch.
  it('keeps the job id as the request when the response named none', () => {
    const { call, dispatch } = documents()
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toBeNull()
    expect(dispatch.record.request).toBe('job-1')
  })

  it('leaves the cost of a job the deadline settled to be looked up', () => {
    const { call, dispatch } = documents()
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toBeNull()
    const settled = {
      ...dispatch.record,
      terminal: {
        kind: 'failed',
        fault: { cause: 'upstream-unavailable', upstreamStatus: null, diagnostic: 'job-deadline' },
      },
    } as const
    expect(costLookupOf(settled)).toBe('pending')
    const { request: _named, ...unnamed } = settled
    expect(costLookupOf(unnamed)).toBe('no-request-id')
  })

  it('keeps the request the response named over the job id', () => {
    const { call, dispatch } = documents({ request: 'gen-1' })
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toBeNull()
    expect(dispatch.record.request).toBe('gen-1')
  })

  it('keeps the first handle and refuses a second one', () => {
    const { call, dispatch } = documents({ job: { ...JOB, id: 'first' } })
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toEqual({
      kind: 'invalid',
      field: 'job',
      reason: 'duplicate',
    })
    expect(dispatch.record.job).toEqual({ ...JOB, id: 'first' })
  })

  it('refuses a submission after the dispatch has ended', () => {
    const { call, dispatch } = documents({}, STOPPED)
    expect(reduceFacts(call, dispatch, [SUBMITTED])).toEqual({
      kind: 'invalid',
      field: 'facts',
      reason: 'after-terminal',
    })
  })
})
