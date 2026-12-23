import { judgePart } from '@omne-harness/message'
import { decodeDispatchId, type ModelFault } from '@omne-harness/model-contract'
import type { ExecutionRef, JobHandle, TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { instance, op, proof, unbox } from './memory-fixture.ts'
import { invocationReference } from './reference-input.ts'
import { eventually, runtimeFixture } from './runtime-fixture.ts'

const JOB: JobHandle = {
  id: 'batch-1',
  poll: 'https://openrouter.ai/api/alpha/batches/batch-1',
  result: null,
  cancel: null,
}
const SUBMITTED: TransportFact = { kind: 'submitted', job: JOB }
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 19) + seconds * 1000).toISOString()
const failed = (cause: ModelFault['cause'], diagnostic: string): TransportFact => ({
  kind: 'ended',
  termination: { kind: 'failed', fault: { cause, diagnostic, upstreamStatus: null } as ModelFault },
})
const answer = (said: string): TransportFact[] => {
  const part = judgePart({
    kind: 'text',
    id: 'answer',
    text: said,
    visibility: { toHuman: true, toModel: true },
  })
  if ('rejected' in part || part.ok.kind !== 'text') throw new Error('invalid text block')
  return [
    { kind: 'block-open', index: '0', content: 'text', mode: 'append' },
    { kind: 'block-delta', index: '0', delta: said },
    { kind: 'block-seal', index: '0', block: part.ok },
    { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
  ]
}
/** The upstream took the connection and says nothing: whether the batch arrived is not known. */
function silent() {
  const closed = Promise.withResolvers<void>()
  const end = { done: true as const, value: undefined }
  const facts: AsyncIterable<TransportFact> = {
    [Symbol.asyncIterator]: () => ({ next: () => closed.promise.then(() => end) }),
  }
  return { facts, close: closed.resolve }
}
async function* streamed(facts: readonly TransportFact[]) {
  yield* facts
}

/** A call that goes through the batch interface first and gives it five seconds; the job is asked every second. */
function world() {
  const asked: unknown[] = []
  const f = runtimeFixture({ batchFollowIntervalMs: 1000 }, undefined, undefined, undefined, {
    decide: async input => {
      asked.push(input.failure)
      const { position, failure } = input
      const source = proof(position.operation, 'retry')
      return {
        ok: { kind: 'decided', position, decision: { kind: 'stop', fault: failure }, source },
      }
    },
    inspect: async () => ({
      failure: { kind: 'unavailable', dependency: 'test-policy', diagnostic: 'not-used' },
    }),
  })
  const adapter = f.options.evidence[0]
  if (!adapter) throw new Error('missing evidence adapter')
  adapter.receive = input => ({
    ok: { window: input.window, batchDigest: input.batchDigest, paused: true, noPrefetch: true },
  })
  const admit = {
    ...f.admit,
    request: { ...f.admit.request, batchFirst: { waitMs: '5000' } },
  }
  const { call } = admit
  const channel = f.channel(call)
  const look = async () =>
    unbox(
      await f.provider.runtime.calls.inspect({
        ...admit,
        reference: invocationReference({ ...admit, admission: admit.operation }),
      }),
    )
  return {
    f,
    asked,
    admit,
    channel,
    async submit(facts: readonly TransportFact[] = [SUBMITTED]) {
      unbox(await f.provider.runtime.calls.admit(admit))
      await f.start(call)
      channel.push(facts)
    },
    /** The job is waited for: nothing of the submission is read any more. */
    followed: () => eventually(() => f.controls.clock.pending() >= 1),
    settled: () => eventually(() => f.results.has(call)),
    records: async () => unbox(await f.provider.runtime.calls.dispatches(admit)),
    /** The result of the settled call, as its consumer reads it. */
    async said() {
      const found = await look()
      if (found.kind !== 'found' || found.state.phase !== 'settled') throw new Error('not settled')
      const result = found.state.settlement.version
      const { commands } = f.dependencies
      const read = unbox(await commands.acquireRead({ ...admit, operation: op('said'), result }))
      if (read.kind !== 'started' || read.value.kind !== 'reading') throw new Error('no result')
      return JSON.stringify(read.value.page.parts)
    },
    /** Lets go of the result, then of the material: nothing of the call still waits for an answer. */
    async released(execution: ExecutionRef) {
      const { commands } = f.dependencies
      const found = await look()
      if (found.kind !== 'found' || found.state.phase !== 'settled') throw new Error('not settled')
      const basis = { kind: 'refused', refusal: 'denied' } as const
      const result = found.state.settlement.version
      unbox(await commands.abandon({ ...admit, operation: op('let-go'), result, basis }))
      return unbox(await commands.advanceCleanup({ ...execution, operation: op('clean') }))
    },
    async termination() {
      const found = await look()
      if (found.kind !== 'found' || found.state.phase !== 'settled') throw new Error('not settled')
      return found.state.settlement.termination
    },
  }
}

const COMPLETED = { kind: 'completed', reason: 'stop' }

describe('a call that goes through the batch interface first', () => {
  it('takes the result of the batch, and sends nothing else', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed(answer('by batch')) })
      w.f.controls.clock.advanceTo(at(1))
      await w.settled()
      expect(await w.termination()).toEqual(COMPLETED)
      expect(w.channel.batches).toEqual([true])
      expect(await w.records()).toMatchObject([{ batch: true, job: JOB, terminal: COMPLETED }])
      expect(await w.said()).toContain('by batch')
    } finally {
      await w.f.dispose()
    }
  })

  it.each([
    ['the submission is refused', 'input-rejected'],
    ['the batch fails', 'upstream-unavailable'],
    ['the batch has expired', 'output-unavailable'],
  ] as const)(
    'goes the normal way at once when %s, without asking the retry policy',
    async (_when, cause) => {
      const w = world()
      try {
        const over = failed(cause, 'the batch gives nothing')
        if (cause === 'input-rejected') await w.submit([over, ...answer('directly')])
        else {
          await w.submit()
          await w.followed()
          w.channel.push(answer('directly'))
          w.f.jobAnswers.push({ kind: 'finished', facts: streamed([over]) })
          w.f.controls.clock.advanceTo(at(1))
        }
        await w.settled()
        expect(await w.termination()).toEqual(COMPLETED)
        expect(w.channel.batches).toEqual([true, false])
        expect(w.asked).toEqual([])
        const [batch, normal, ...more] = await w.records()
        expect(more).toEqual([])
        expect(batch).toMatchObject({ batch: true, terminal: { fault: { cause } } })
        expect(normal).toMatchObject({ terminal: COMPLETED })
        expect(normal).not.toHaveProperty('batch')
      } finally {
        await w.f.dispose()
      }
    },
  )

  it('goes the normal way when the upstream ends its own batch, though nobody here stopped the call', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.channel.push(answer('directly'))
      const termination = { kind: 'interrupted', stop: 'confirmed' } as const
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed([{ kind: 'ended', termination }]) })
      w.f.controls.clock.advanceTo(at(1))
      await w.settled()
      expect(await w.termination()).toEqual(COMPLETED)
      expect(await w.records()).toMatchObject([
        { batch: true, terminal: { fault: { diagnostic: 'job-cancelled-upstream' } } },
        { terminal: COMPLETED },
      ])
    } finally {
      await w.f.dispose()
    }
  })

  it('gives the batch up when its time has passed: asks it once more, asks it to stop, goes the normal way', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.channel.push(answer('directly'))
      w.f.controls.clock.advanceTo(at(6))
      await w.settled()
      expect(w.f.jobAsks).toHaveLength(1)
      expect(w.f.cancels).toEqual([JOB.id])
      expect(await w.termination()).toEqual(COMPLETED)
      expect(await w.records()).toMatchObject([
        { batch: true, account: null, terminal: { fault: { diagnostic: 'job-deadline' } } },
        { terminal: COMPLETED },
      ])
    } finally {
      await w.f.dispose()
    }
  })

  it('takes a batch that finished by the time it is asked last', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed(answer('just in time')) })
      w.f.controls.clock.advanceTo(at(6))
      await w.settled()
      expect(w.channel.batches).toEqual([true])
      expect(w.f.cancels).toEqual([])
      expect(await w.termination()).toEqual(COMPLETED)
    } finally {
      await w.f.dispose()
    }
  })

  it('never submits again what may have arrived: a submission lost with its process goes the normal way', async () => {
    const w = world()
    const lost = silent()
    try {
      w.channel.streams = [lost.facts, streamed(answer('directly'))]
      unbox(await w.f.provider.runtime.calls.admit(w.admit))
      await w.f.start(w.admit.call)
      await eventually(() => w.channel.starts === 1)
      unbox(await w.f.restart(w.admit.call, instance('restart')))
      expect(w.channel.batches).toEqual([true, false])
      const [batch, normal] = await w.records()
      expect(batch).toMatchObject({ batch: true, terminal: { fault: { cause: 'runtime-lost' } } })
      expect(batch?.account).toBeNull()
      expect(normal).toMatchObject({ terminal: COMPLETED })
      expect(w.asked).toEqual([])
      const { tenant, call } = w.admit
      const taken = { tenant, call, instance: instance('restart'), generation: '2' }
      expect(await w.released(taken)).toMatchObject({ cleanup: 'released' })
    } finally {
      lost.close()
      await w.f.dispose()
    }
  })

  it('goes the normal way when the submission has no answer and its own process lets go of it', async () => {
    const w = world()
    try {
      w.channel.startThrows = true
      unbox(await w.f.provider.runtime.calls.admit(w.admit))
      await w.f.start(w.admit.call)
      await w.settled()
      w.channel.startThrows = false
      w.channel.push(answer('directly'))
      unbox(await w.f.restart(w.admit.call, instance('restart')))
      expect(w.channel.batches).toEqual([true, false])
      expect((await w.records())[0]).toMatchObject({
        terminal: { fault: { cause: 'runtime-lost' } },
      })
    } finally {
      await w.f.dispose()
    }
  })

  it('takes a submitted batch over by its handle from a new process', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed(answer('by batch')) })
      unbox(await w.f.restart(w.admit.call, instance('restart')))
      expect(w.channel.batches).toEqual([true])
      expect(await w.termination()).toEqual(COMPLETED)
      // The process it was taken from still waits its interval: one more answer lets it see the call went on, and leave.
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed(answer('by batch')) })
      w.f.controls.clock.advanceTo(at(2))
    } finally {
      await w.f.dispose()
    }
  })

  it.each([
    ['stops', { kind: 'interrupted', stop: 'confirmed' }],
    [
      'fails',
      {
        kind: 'failed',
        fault: { cause: 'upstream-unavailable', diagnostic: 'x', upstreamStatus: null },
      },
    ],
  ] as const)(
    'sends nothing more once it was cancelled, though the batch then %s',
    async (_how, termination) => {
      const w = world()
      try {
        await w.submit()
        await w.followed()
        unbox(
          await w.f.provider.runtime.calls.cancel({ ...w.admit, operation: op('cancel-batch') }),
        )
        w.f.jobAnswers.push({ kind: 'finished', facts: streamed([{ kind: 'ended', termination }]) })
        w.f.controls.clock.advanceTo(at(1))
        await w.settled()
        expect(w.f.cancels).toEqual([JOB.id])
        expect(w.channel.batches).toEqual([true])
      } finally {
        await w.f.dispose()
      }
    },
  )

  it('goes the normal way when the batch breaks off, and gives nothing of what it had begun to say', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      w.channel.push(answer('directly'))
      const over = failed('upstream-protocol', 'the answer breaks off')
      const begun = answer('by batch').slice(0, -1)
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed([...begun, over]) })
      w.f.controls.clock.advanceTo(at(1))
      await w.settled()
      expect(await w.termination()).toEqual(COMPLETED)
      expect(w.channel.batches).toEqual([true, false])
      const [batch] = await w.records()
      const said = await w.said()
      expect(said).toContain('directly')
      expect(said).not.toContain('by batch')
      expect(batch).toMatchObject({ terminal: { fault: { diagnostic: 'the answer breaks off' } } })
    } finally {
      await w.f.dispose()
    }
  })

  it('may not go the normal way while its batch still runs', async () => {
    const w = world()
    try {
      await w.submit()
      await w.followed()
      const { commands } = w.f.dependencies
      const { state, request } = unbox(await commands.loadRecovery(w.admit))
      if (request.kind !== 'llm') throw new Error('not a chat')
      const early = await commands.prepareDispatch({
        tenant: w.admit.tenant,
        call: w.admit.call,
        instance: instance(w.admit.call),
        generation: '1',
        expected: state.revision,
        operation: op('early'),
        dispatch: unbox(decodeDispatchId('mdisp_early')),
        supplier: request.suppliers[0],
        policyDecision: null,
      })
      expect(early).toMatchObject({
        failure: { kind: 'invalid', field: 'dispatch', reason: 'batch-not-given-up' },
      })
      w.f.jobAnswers.push({ kind: 'finished', facts: streamed(answer('by batch')) })
      w.f.controls.clock.advanceTo(at(1))
      await w.settled()
    } finally {
      await w.f.dispose()
    }
  })

  it('asks the retry policy about the failure of the normal dispatch, not of the batch', async () => {
    const w = world()
    try {
      const over = failed('input-rejected', 'the batch gives nothing')
      await w.submit([over, failed('upstream-unavailable', 'http-503')])
      await w.settled()
      expect(w.channel.batches).toEqual([true, false])
      expect(w.asked).toMatchObject([{ diagnostic: 'http-503' }])
      expect(await w.termination()).toMatchObject({ fault: { diagnostic: 'http-503' } })
    } finally {
      await w.f.dispose()
    }
  })
})
