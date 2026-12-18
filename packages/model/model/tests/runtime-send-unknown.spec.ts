// A send whose outcome stays unknown in a process that keeps running: the send boundary has let it
// go, so nothing more of it reaches this process. The call ends as runtime-lost without a second
// dispatch, and its place in the tenant share comes back once its result is acknowledged (#2403).
import { expect, it } from 'vitest'
import { invocationReference } from './reference-input.ts'
import { eventually, runtimeFixture } from './runtime-fixture.ts'
import { callId, op, proof, unbox } from './memory-fixture.ts'

it('ends a call whose sending stayed unknown as runtime-lost in the same process, sends nothing again, and gives its place back once acknowledged', async () => {
  const share = 1
  const f = runtimeFixture({}, undefined, undefined, undefined, undefined, [], share)
  try {
    f.channel(f.admit.call).startThrows = true
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    await eventually(() => f.results.has(f.admit.call))
    for (let drive = 0; drive < 3; drive += 1) await f.drive()
    const found = unbox(
      await f.provider.runtime.calls.inspect({
        ...f.admit,
        reference: invocationReference({ ...f.admit, admission: f.admit.operation }),
      }),
    )
    if (found.kind !== 'found') throw new Error('missing accepted call')
    const current = found.state
    expect(current.phase).toBe('settled')
    if (current.phase !== 'settled') return
    expect(current.settlement.termination).toMatchObject({
      kind: 'failed',
      fault: { cause: 'runtime-lost' },
    })
    expect(
      unbox(
        await f.provider.runtime.calls.dispatches({
          principal: f.principal,
          tenant: f.tenant,
          call: f.admit.call,
        }),
      ),
    ).toMatchObject([{ send: 'unknown', terminal: { fault: { cause: 'runtime-lost' } } }])
    expect(f.channel(f.admit.call).starts).toBe(1)
    const second = { ...f.admit, call: callId('second'), operation: op('admit-second') }
    expect(await f.provider.runtime.calls.admit(second)).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'model-capacity' },
    })
    const result = current.settlement.version
    unbox(
      await f.dependencies.commands.handoff({
        ...f.admit,
        operation: op('ack'),
        result,
        evidence: { kind: 'processed', completion: proof(`${f.admit.call}/${result}`, 'consumer') },
      }),
    )
    expect(unbox(await f.provider.runtime.calls.admit(second)).call).toBe(callId('second'))
  } finally {
    await f.dispose()
  }
})
