import { expect, it, vi } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import type { LedgerCommitInput } from '@omne-harness/tool'
import type { ToolTask } from '@omne-harness/tool-contract/provider'
import { decodeToolDeliveryId, decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { createLocalToolResultDelivery } from '../../src/result-delivery.ts'
import { evidence, operationId } from '../coordinator-values.ts'
import { fixture, ok } from './fixture.ts'

type Fixture = Awaited<ReturnType<typeof fixture>>

function phasesWritten(f: Fixture): string[] {
  const phases: string[] = []
  const commit = f.store.commit.bind(f.store)
  vi.spyOn(f.store, 'commit').mockImplementation(async (input: LedgerCommitInput) => {
    for (const write of input.writes) {
      if (write.kind !== 'put' || write.record.kind !== 'host') continue
      const phase = (write.record.host.value as { phase?: { kind?: string } }).phase?.kind
      if (phase !== undefined) phases.push(phase)
    }
    return commit(input)
  })
  return phases
}

const asked = (f: Fixture) => ({ ...f.access, signal: new AbortController().signal })

function gate() {
  let open = (): void => undefined
  const opened = new Promise<void>(resolve => {
    open = resolve
  })
  return { open, opened }
}

it('pushes the result ahead and writes no release: the whole run releases what it saved', async () => {
  const f = await fixture()
  const phases = phasesWritten(f)
  const worker = createLocalToolResultDelivery(f.input)
  await worker.pushAhead(asked(f))
  expect(f.pushes).toHaveLength(1)
  expect(phases).toEqual(['frozen', 'saved'])
  expect(f.input.commands.releaseDelivery).not.toHaveBeenCalled()
  expect(await f.drive(worker)).toEqual(succeed({ pending: 0 }))
  expect(f.pushes).toHaveLength(1)
  expect(f.input.commands.releaseDelivery).toHaveBeenCalledTimes(1)
  expect(phases).toEqual(['frozen', 'saved', 'release-unknown', 'released', 'done'])
})

it('another worker releases a result that was only pushed ahead, and pushes it no second time', async () => {
  const f = await fixture()
  await createLocalToolResultDelivery(f.input).pushAhead(asked(f))
  expect(await f.drive()).toEqual(succeed({ pending: 0 }))
  expect(f.pushes).toHaveLength(1)
  expect(f.input.commands.releaseDelivery).toHaveBeenCalledTimes(1)
})

it('a whole run that comes while the push ahead is on its way waits for it and then releases', async () => {
  const f = await fixture()
  const held = gate()
  vi.mocked(f.receiver.push).mockImplementationOnce(async input => {
    await held.opened
    return f.receive(input)
  })
  const worker = createLocalToolResultDelivery(f.input)
  const ahead = worker.pushAhead(asked(f))
  await vi.waitFor(() => expect(f.receiver.push).toHaveBeenCalledTimes(1))
  const whole = f.drive(worker)
  held.open()
  expect(await whole).toEqual(succeed({ pending: 0 }))
  await ahead
  expect(f.receiver.push).toHaveBeenCalledTimes(1)
  expect(f.input.commands.releaseDelivery).toHaveBeenCalledTimes(1)
})

it('two whole runs asked at once are one run: the second takes the answer of the first', async () => {
  const alone = await fixture()
  const single = vi.spyOn(alone.store, 'read')
  expect(await alone.drive()).toEqual(succeed({ pending: 0 }))
  const f = await fixture()
  const reads = vi.spyOn(f.store, 'read')
  const worker = createLocalToolResultDelivery(f.input)
  const answers = await Promise.all([f.drive(worker), f.drive(worker)])
  expect(answers).toEqual([succeed({ pending: 0 }), succeed({ pending: 0 })])
  expect(reads).toHaveBeenCalledTimes(single.mock.calls.length)
})

it('a whole run asked after another started waits for it and runs itself: the earlier run read the store before it was asked', async () => {
  const alone = await fixture()
  const single = vi.spyOn(alone.store, 'read')
  expect(await alone.drive()).toEqual(succeed({ pending: 0 }))
  const f = await fixture()
  const reads = vi.spyOn(f.store, 'read')
  const held = gate()
  vi.mocked(f.receiver.push).mockImplementationOnce(async input => {
    await held.opened
    return f.receive(input)
  })
  const worker = createLocalToolResultDelivery(f.input)
  const first = f.drive(worker)
  await vi.waitFor(() => expect(f.receiver.push).toHaveBeenCalledTimes(1))
  const second = f.drive(worker)
  held.open()
  expect(await first).toEqual(succeed({ pending: 0 }))
  expect(await second).toEqual(succeed({ pending: 0 }))
  expect(reads.mock.calls.length).toBeGreaterThan(single.mock.calls.length)
  expect(f.receiver.push).toHaveBeenCalledTimes(1)
})

it('an asker that gives up while it waits for the run on its way is told the delivery waits', async () => {
  const f = await fixture()
  const held = gate()
  vi.mocked(f.receiver.push).mockImplementationOnce(async input => {
    await held.opened
    return f.receive(input)
  })
  const worker = createLocalToolResultDelivery(f.input)
  const whole = f.drive(worker)
  await vi.waitFor(() => expect(f.receiver.push).toHaveBeenCalledTimes(1))
  const leaving = new AbortController()
  const second = worker.drive({ ...f.access, signal: leaving.signal })
  await Promise.resolve()
  leaving.abort()
  expect(await second).toMatchObject({
    failure: { kind: 'unavailable', dependency: 'delivery-wait' },
  })
  held.open()
  expect(await whole).toEqual(succeed({ pending: 0 }))
})

it('a push ahead that comes while the whole run is on its way does nothing and does not wait', async () => {
  const f = await fixture()
  const held = gate()
  vi.mocked(f.receiver.push).mockImplementationOnce(async input => {
    await held.opened
    return f.receive(input)
  })
  const worker = createLocalToolResultDelivery(f.input)
  const whole = f.drive(worker)
  await vi.waitFor(() => expect(f.receiver.push).toHaveBeenCalledTimes(1))
  await worker.pushAhead(asked(f))
  held.open()
  expect(await whole).toEqual(succeed({ pending: 0 }))
  expect(f.receiver.push).toHaveBeenCalledTimes(1)
})

it('pushes nothing ahead while the call owes its placeholder', async () => {
  const f = await fixture()
  const delivery = ok(decodeToolDeliveryId('d0'))
  const task: ToolTask = {
    kind: 'placeholder',
    operation: operationId('background-move'),
    state: 'pending',
    diagnostic: null,
    delivery,
    consumer: f.call.request.consumer,
    source: { kind: 'control', operation: operationId('background-move') },
    evidence: evidence('placeholder'),
  }
  const committed = await f.store.commit({
    domain: f.domain,
    expected: ok(decodeToolRevision('1')),
    revision: ok(decodeToolRevision('2')),
    writes: [{ kind: 'put', record: { kind: 'task', task } }],
  })
  expect(committed.kind).toBe('committed')
  const phases = phasesWritten(f)
  await createLocalToolResultDelivery(f.input).pushAhead(asked(f))
  expect(f.receiver.push).not.toHaveBeenCalled()
  expect(phases).toEqual([])
})

it('a push ahead that the receiver does not take leaves the result owed to the whole run', async () => {
  const f = await fixture()
  vi.mocked(f.receiver.push).mockImplementationOnce(async () =>
    f.fail({ kind: 'unavailable', dependency: 'consumer', diagnostic: 'busy' }),
  )
  const phases = phasesWritten(f)
  const worker = createLocalToolResultDelivery({ ...f.input, now: () => 0 })
  await worker.pushAhead(asked(f))
  expect(phases).toEqual(['frozen'])
  expect(f.input.commands.releaseDelivery).not.toHaveBeenCalled()
})
