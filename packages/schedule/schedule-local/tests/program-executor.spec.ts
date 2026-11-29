import { describe, expect, it } from 'vitest'
import type { ScheduleExecutorJob, ScheduleProgram } from '@omne-harness/schedule-contract'
import { createProgramExecutor } from '@omne-harness/schedule-local'

const job = (programRef: string) =>
  ({
    owner: { kind: 'tenant' },
    jobId: `job-${programRef}`,
    scheduleId: null,
    work: { kind: 'program', programRef, input: {} },
    executionRef: null,
    acceptedAt: '2026-11-28T00:00:00.000Z',
  }) as unknown as ScheduleExecutorJob

const PROGRAMS: Readonly<Record<string, ScheduleProgram>> = {
  nothing: { name: 'nothing', run: async () => null as never },
  throws: {
    name: 'throws',
    run: () => {
      throw new Error('boom')
    },
  },
  fine: { name: 'fine', run: async () => ({ result: true }) },
}

async function ended(name: string) {
  const executor = createProgramExecutor(each => PROGRAMS[each], 'g1')
  const started = await executor.start(job(name))
  expect(started).toMatchObject({ kind: 'started' })
  for (let turn = 0; turn < 50; turn += 1) {
    const now = await executor.inspect(job(name))
    if (now.kind === 'ended') return now
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error(`${name} did not end`)
}

describe("a program run by the executor, which may be a tenant's code", () => {
  it('that answers no result, or throws before it answers, ends as failed with the reason, and nothing is left unhandled', async () => {
    expect(await ended('nothing')).toEqual({
      kind: 'ended',
      report: 'failed',
      result: false,
      reason: 'the program answered no result',
    })
    expect(await ended('throws')).toEqual({
      kind: 'ended',
      report: 'failed',
      result: false,
      reason: 'boom',
    })
    expect(await ended('fine')).toEqual({
      kind: 'ended',
      report: 'succeeded',
      result: true,
      reason: 'done',
    })
  })
})
