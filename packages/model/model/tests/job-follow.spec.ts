import { judgeContentBlock } from '@omne-harness/content-block'
import { describe, expect, it } from 'vitest'
import type { JobHandle } from '@omne-harness/model-contract/provider'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { runtimeFixture, eventually } from './runtime-fixture.ts'
import { callId, instance, op, unbox } from './memory-fixture.ts'

const JOB: JobHandle = {
  id: 'job-1',
  poll: 'https://queue.fal.run/jobs/job-1/status',
  result: 'https://queue.fal.run/jobs/job-1',
  cancel: 'https://queue.fal.run/jobs/job-1/cancel',
}
const SEALED_BLOCK = (() => {
  const judged = judgeContentBlock({
    kind: 'image',
    id: 'image-0',
    visibility: { toHuman: true, toModel: true },
    mediaType: 'image/png',
    inline: 'aGk=',
  })
  if ('rejected' in judged) throw new Error('fixture block')
  return judged.ok
})()
const SEALED: TransportFact = { kind: 'block-seal', index: '0', block: SEALED_BLOCK }
const DONE: TransportFact = {
  kind: 'ended',
  termination: { kind: 'completed', reason: 'stop' },
}
function finished(facts: readonly TransportFact[] = [SEALED, DONE]) {
  return (async function* () {
    yield* facts
  })()
}
const SUBMITTED: TransportFact = { kind: 'submitted', job: JOB }

it('waits the interval, then takes the finished job as the call result', async () => {
  const f = runtimeFixture()
  try {
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    f.jobAnswers.push({ kind: 'finished', facts: finished() })
    f.channel(f.admit.call).push([SUBMITTED])
    f.channel(f.admit.call).finish()
    await eventually(() => f.controls.clock.pending() >= 1)
    expect(f.jobAsks).toHaveLength(0)
    f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
    await eventually(() => f.jobAsks.length >= 1)
    await eventually(() => f.results.has(f.admit.call))
    expect(f.results.get(f.admit.call)).toEqual({ ok: undefined })
    expect(
      f.preserveInputs.some(input => input.facts.some(fact => fact.kind === 'submitted')),
    ).toBe(true)
    expect(f.preserveInputs.some(input => input.facts.some(fact => fact.kind === 'ended'))).toBe(
      true,
    )
  } finally {
    await f.dispose()
  }
})

it('asks the upstream to stop when the call is cancelled, then takes the terminal it gives', async () => {
  const f = runtimeFixture()
  try {
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([SUBMITTED])
    f.channel(f.admit.call).finish()
    await eventually(() => f.controls.clock.pending() >= 1)
    unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-job') }))
    f.jobAnswers.push({
      kind: 'finished',
      facts: finished([
        SEALED,
        { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
      ]),
    })
    f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
    await eventually(() => f.cancels.includes(JOB.id))
    await eventually(() => f.results.has(f.admit.call))
    expect(f.results.get(f.admit.call)).toEqual({ ok: undefined })
  } finally {
    await f.dispose()
  }
})

it('records a stop the upstream cannot take as not delivered, and still takes the job to its end', async () => {
  const f = runtimeFixture()
  try {
    f.setCancelAnswer('unsupported')
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([SUBMITTED])
    f.channel(f.admit.call).finish()
    await eventually(() => f.controls.clock.pending() >= 1)
    unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-job') }))
    f.jobAnswers.push({ kind: 'finished', facts: finished([SEALED, DONE]) })
    f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
    await eventually(() => f.cancels.includes(JOB.id))
    await eventually(() => f.results.has(f.admit.call))
    expect(f.results.get(f.admit.call)).toEqual({ ok: undefined })
    expect(
      unbox(await f.provider.runtime.calls.inspect({ ...f.admit, reference: f.reference })),
    ).toMatchObject({
      kind: 'found',
      state: {
        phase: 'settled',
        control: {
          kind: 'requested',
          intent: 'cancel',
          propagation: 'unavailable',
          upstream: 'completed',
        },
      },
    })
  } finally {
    await f.dispose()
  }
})

it('takes a submitted job over by its handle from a new process', async () => {
  const f = runtimeFixture()
  try {
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([SUBMITTED])
    f.channel(f.admit.call).finish()
    await eventually(() => f.controls.clock.pending() >= 1)
    expect(f.jobAsks).toHaveLength(0)
    f.jobAnswers.push({ kind: 'finished', facts: finished() })
    const resumed = f.restart(f.admit.call, instance('restart'))
    await eventually(() => f.jobAsks.length >= 1)
    unbox(await resumed)
    // The replaced process waits on its own interval; one more answer lets it see the call has a
    // newer instance and leave, so the fixture can dispose.
    f.jobAnswers.push({ kind: 'finished', facts: finished() })
    f.controls.clock.advanceTo('2026-10-19T00:00:05.000Z')
  } finally {
    await f.dispose()
  }
})

it('ends the send of a job once it goes on to be followed, so the next call is sent (#2398)', async () => {
  const f = runtimeFixture()
  const jobs = [f.admit, { ...f.admit, call: callId('second'), operation: op('admit-second') }]
  const next = { ...f.admit, call: callId('third'), operation: op('admit-third') }
  try {
    for (const job of jobs) {
      unbox(await f.provider.runtime.calls.admit(job))
      await f.start(job.call)
      f.channel(job.call).push([SUBMITTED])
    }
    await eventually(() => f.controls.clock.pending() >= jobs.length)
    const atHandoff = jobs.map(job => {
      const { returns, closes } = f.channel(job.call)
      return { returns, closes }
    })
    f.jobAnswers.push(
      { kind: 'finished', facts: finished() },
      { kind: 'finished', facts: finished() },
    )
    f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
    await eventually(() => jobs.every(job => f.results.has(job.call)))
    for (const job of jobs) expect(f.results.get(job.call)).toEqual({ ok: undefined })
    unbox(await f.provider.runtime.calls.admit(next))
    f.channel(next.call).ready.resolve()
    await eventually(() => f.channel(next.call).starts === 1 || f.results.has(next.call))
    expect(f.results.get(next.call)).toBeUndefined()
    expect(f.channel(next.call).starts).toBe(1)
    // The submission's stream was closed and its send resources released while the jobs still ran.
    expect(atHandoff).toEqual(jobs.map(() => ({ returns: 1, closes: 1 })))
  } finally {
    await f.dispose()
  }
})

/** The call of the fixture as a generation: sent by the instant given, the upstream given the span from the send. */
const generation = (
  f: ReturnType<typeof runtimeFixture>,
  deadlineMs: string,
  sendBy = '2026-10-19T01:00:00.000Z',
) => ({
  ...f.admit,
  request: {
    kind: 'generation' as const,
    profile: f.admit.request.profile,
    suppliers: f.admit.request.suppliers,
    fallback: false,
    retryPolicy: f.admit.request.retryPolicy,
    parameters: [{ name: 'prompt' as const, value: 'a paper boat' }],
    sendBy,
    deadlineMs,
    source: f.admit.request.source,
  },
})
const settled = async (f: ReturnType<typeof runtimeFixture>) => {
  const found = unbox(
    await f.provider.runtime.calls.inspect({ ...f.admit, reference: f.reference }),
  )
  if (found.kind !== 'found') throw new Error('missing call')
  return found.state
}

describe('a generation job followed past its deadline', () => {
  /** A generation whose deadline from the send falls before the job is first followed. */
  const pastDeadline = (f: ReturnType<typeof runtimeFixture>) => generation(f, '500')

  it('takes the products of a job the upstream finished, and asks it to stop nothing', async () => {
    const f = runtimeFixture()
    try {
      unbox(await f.provider.runtime.calls.admit(pastDeadline(f)))
      await f.start(f.admit.call)
      f.channel(f.admit.call).push([SUBMITTED])
      f.channel(f.admit.call).finish()
      await eventually(() => f.controls.clock.pending() >= 1)
      f.jobAnswers.push({ kind: 'finished', facts: finished() })
      f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
      await eventually(() => f.results.has(f.admit.call))
      expect(f.results.get(f.admit.call)).toEqual({ ok: undefined })
      expect(await settled(f)).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'completed' } },
      })
      expect(f.cancels).toEqual([])
    } finally {
      await f.dispose()
    }
  })

  it('asks the upstream to stop a job still running, and settles the call as failed at the deadline', async () => {
    const f = runtimeFixture()
    try {
      unbox(await f.provider.runtime.calls.admit(pastDeadline(f)))
      await f.start(f.admit.call)
      f.channel(f.admit.call).push([SUBMITTED])
      f.channel(f.admit.call).finish()
      await eventually(() => f.controls.clock.pending() >= 1)
      f.controls.clock.advanceTo('2026-10-19T00:00:01.000Z')
      await eventually(() => f.results.has(f.admit.call))
      expect(f.results.get(f.admit.call)).toEqual({ ok: undefined })
      expect(f.jobAsks).toHaveLength(1)
      expect(f.cancels).toEqual([JOB.id])
      expect(await settled(f)).toMatchObject({
        phase: 'settled',
        settlement: {
          termination: {
            kind: 'failed',
            fault: { cause: 'upstream-unavailable', diagnostic: 'job-deadline' },
          },
        },
      })
    } finally {
      await f.dispose()
    }
  })
})

describe('a job whose products media cannot keep now', () => {
  const quiet = () => new Promise(done => setImmediate(done))
  const UNKEPT = { kind: 'unkept', diagnostic: 'media-down' } as const
  const following = async (f: ReturnType<typeof runtimeFixture>, deadlineMs: string) => {
    unbox(await f.provider.runtime.calls.admit(generation(f, deadlineMs)))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([SUBMITTED])
    f.channel(f.admit.call).finish()
    await eventually(() => f.controls.clock.pending() >= 1)
  }
  const asksAt = async (f: ReturnType<typeof runtimeFixture>, ms: number) => {
    f.controls.clock.advanceTo(new Date(Date.parse('2026-10-19T00:00:00.000Z') + ms).toISOString())
    await quiet()
    return f.jobAsks.length
  }

  it('does not end: it is taken again, and completes the call once media keeps them, from one submission', async () => {
    const f = runtimeFixture()
    try {
      await following(f, '600000')
      f.jobAnswers.push(UNKEPT, { kind: 'finished', facts: finished() })
      expect(await asksAt(f, 1000)).toBe(1)
      expect(f.results.has(f.admit.call)).toBe(false)
      await asksAt(f, 2000)
      await eventually(() => f.results.has(f.admit.call))
      expect(await settled(f)).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'completed' } },
      })
      expect(f.channel(f.admit.call).starts).toBe(1)
      expect(f.cancels).toEqual([])
    } finally {
      await f.dispose()
    }
  })

  it('is taken again after pauses that grow, and grow anew once the upstream said anything else', async () => {
    const f = runtimeFixture()
    try {
      await following(f, '600000')
      f.jobAnswers.push(UNKEPT, UNKEPT, UNKEPT, UNKEPT, { kind: 'running' }, UNKEPT)
      const asked: number[] = []
      for (let second = 1; second <= 70; second += 1) {
        const before = f.jobAsks.length
        const after = await asksAt(f, second * 1000)
        for (let more = before; more < after; more += 1) asked.push(second)
      }
      f.jobAnswers.push({ kind: 'finished', facts: finished() })
      await asksAt(f, 71_000)
      await eventually(() => f.results.has(f.admit.call))
      // One look a second after the submission; then 1, 5, 30 and 30 s; the running job 1 s later, and 1 s anew.
      expect(asked.slice(0, 7)).toEqual([1, 2, 7, 37, 67, 68, 69])
    } finally {
      await f.dispose()
    }
  })

  it('is looked at no later than just past its deadline, ends the call there, and asks the upstream to stop nothing', async () => {
    const f = runtimeFixture()
    try {
      await following(f, '9000')
      f.jobAnswers.push(UNKEPT, UNKEPT, UNKEPT, UNKEPT)
      for (const second of [1, 2, 7]) await asksAt(f, second * 1000)
      expect(f.jobAsks).toHaveLength(3)
      expect(await asksAt(f, 8999)).toBe(3)
      await asksAt(f, 9100)
      await eventually(() => f.results.has(f.admit.call))
      expect(f.jobAsks).toHaveLength(4)
      expect(f.cancels).toEqual([])
      expect(await settled(f)).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'failed', fault: { diagnostic: 'job-deadline' } } },
      })
    } finally {
      await f.dispose()
    }
  })
})

describe('the deadline of a generation, counted from its send', () => {
  it('does not run while the send waits in the host: a job sent late is followed past the span from its admission', async () => {
    const f = runtimeFixture()
    try {
      unbox(await f.provider.runtime.calls.admit(generation(f, '2000')))
      f.controls.clock.advanceTo('2026-10-19T00:00:01.900Z')
      await f.start(f.admit.call)
      f.channel(f.admit.call).push([SUBMITTED])
      f.channel(f.admit.call).finish()
      await eventually(() => f.controls.clock.pending() >= 1)
      f.controls.clock.advanceTo('2026-10-19T00:00:03.000Z')
      await eventually(() => f.jobAsks.length >= 1)
      await eventually(() => f.controls.clock.pending() >= 1 || f.results.has(f.admit.call))
      expect(f.cancels).toEqual([])
      expect(f.results.has(f.admit.call)).toBe(false)
      f.jobAnswers.push({ kind: 'finished', facts: finished() })
      f.controls.clock.advanceTo('2026-10-19T00:00:04.000Z')
      await eventually(() => f.results.has(f.admit.call))
      expect(await settled(f)).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'completed' } },
      })
    } finally {
      await f.dispose()
    }
  })

  it('ends a request held past its send-by instant as not sent, and starts nothing upstream', async () => {
    const f = runtimeFixture()
    try {
      unbox(
        await f.provider.runtime.calls.admit(generation(f, '600000', '2026-10-19T00:00:01.000Z')),
      )
      f.controls.clock.advanceTo('2026-10-19T00:00:02.000Z')
      f.channel(f.admit.call).ready.resolve()
      await eventually(() => f.results.has(f.admit.call))
      expect(f.channel(f.admit.call).starts).toBe(0)
      const [record] = unbox(await f.provider.runtime.calls.dispatches(f.admit))
      expect(record).toMatchObject({
        send: 'not-sent',
        terminal: {
          kind: 'failed',
          fault: { cause: 'upstream-unavailable', diagnostic: 'send-deadline' },
        },
      })
      // How the call ends after it is the retry policy's to decide; this fixture's has no plan.
      expect(await settled(f)).toMatchObject({ phase: 'settled' })
    } finally {
      await f.dispose()
    }
  })
})
