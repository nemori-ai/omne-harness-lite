import { judgeContentBlock } from '@omne-harness/content-block'
import { expect, it } from 'vitest'
import type { JobHandle } from '@omne-harness/model-contract/provider'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { runtimeFixture, eventually } from './runtime-fixture.ts'
import { instance, op, unbox } from './memory-fixture.ts'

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
