import { describe, expect, it } from 'vitest'
import type { Termination } from '@omne-harness/model-contract'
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
