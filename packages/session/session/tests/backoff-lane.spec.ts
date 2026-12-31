// The wait between two tries of the advance does not hold the session's lane: what the other side needs to give way,
// a cancel on its way to the Agent, goes out meanwhile (#2873 N4-1).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { AgentDrivePort, WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { turn } from './fixtures/control-fixture.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness, type HarnessOptions } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

async function service(options: Partial<HarnessOptions> = {}): Promise<Harness> {
  const h = await harness({ backend: memoryBackend, advance: true, ...options })
  open.push(h)
  await h.create()
  return h
}

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

async function activeRun(h: Harness) {
  const { run } = await read(h)
  if (run.kind !== 'active') throw new Error('no active Run')
  return run
}

const cancel = async (h: Harness, run: Awaited<ReturnType<typeof activeRun>>) =>
  succeeded(
    await h.faces('intake').work.cancelRun({
      ...h.access(),
      operation: operationId(`cancel-${run.run}`),
      run: run.run,
      urgency: 'graceful',
    }),
    'cancel',
  )

async function notice(h: Harness, ...kinds: string[]): Promise<void> {
  const { revision, source } = await read(h)
  h.instance.committed({ tenant: TENANT_A, session: h.access().session, revision, source, kinds })
}

/** One Run the Agent took and still holds its seat for: every later invoke is answered busy until `leave`. */
async function occupied(h: Harness) {
  await h.accept('input-1')
  await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
  const held = await activeRun(h)
  const original = h.drive.invoke.bind(h.drive)
  let left = false
  const invoke = vi.fn<AgentDrivePort['invoke']>(async input =>
    left ? original(input) : fail({ kind: 'busy' }),
  )
  h.drive.invoke = invoke
  succeeded(
    await h.faces('intake').work.accept({
      ...h.access(),
      operation: operationId('accept-input-2'),
      value: { ...ordinaryInput('input-2'), afterRun: true },
    }),
    'accept input-2',
  )
  await turn()
  return {
    held,
    invoke,
    leave: () => {
      left = true
    },
  }
}

const DELAYS = [1000, 5000, 30000] as const

describe('the seat of a cancelled Run is given back while the next Run waits for it', () => {
  it('the cancel reaches the Agent within the first delay although the advance came to the lane first', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: DELAYS } } })
    const agent = await occupied(h)
    const controlled = vi.fn<AgentDrivePort['control']>(async input => {
      agent.leave()
      return succeed({ revision: '2', evidence: evidence(input.operation) })
    })
    h.drive.control = controlled
    // The control is held off until the next Run was refused the seat once: the advance has the lane by then.
    const { workPrincipals } = h.dependencies
    let asked = 0
    Object.assign(h.dependencies, {
      workPrincipals: {
        forSession: async (request: Parameters<typeof workPrincipals.forSession>[0]) => {
          if (request.actor === 'coordinator' && asked++ === 0)
            await vi.waitFor(() => expect(agent.invoke).toHaveBeenCalledTimes(1))
          return workPrincipals.forSession(request)
        },
      },
    })

    await cancel(h, agent.held)
    await vi.waitFor(() => expect(controlled).toHaveBeenCalledTimes(1))
    expect(controlled.mock.calls[0]?.[0].execution).toBe(agent.held.execution.execution)
    h.clock.controls.advance(DELAYS[0])
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-2']))
    const operations = agent.invoke.mock.calls.map(([input]) => input.operation)
    expect(new Set(operations).size).toBe(1)
  })

  it('an execution event read through while the seat is refused tries again at once, from the first delay', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: DELAYS } } })
    const agent = await occupied(h)
    await cancel(h, agent.held)
    await vi.waitFor(() => expect(agent.invoke).toHaveBeenCalledTimes(1))
    await turn()
    h.clock.controls.advance(DELAYS[0])
    await vi.waitFor(() => expect(agent.invoke).toHaveBeenCalledTimes(2))
    await turn()
    agent.leave()
    await notice(h, 'history.annotated')
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-2']))
    expect(agent.invoke).toHaveBeenCalledTimes(3)
    expect(h.diagnostics().filter(item => item.reason === 'wait-cancelled')).toEqual([])
  })

  it('an execution event does not cut the wait on an Agent that is away', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: DELAYS } } })
    const invoke = vi.fn<AgentDrivePort['invoke']>(async () =>
      fail({ kind: 'unavailable', diagnostic: 'down' }),
    )
    h.drive.invoke = invoke
    await h.accept('input-1')
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    await turn()
    await notice(h, 'history.annotated')
    await turn()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('a cancel that lands while a try is under way is seen before the next wait', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: DELAYS } } })
    const answer = Promise.withResolvers<void>()
    const original = h.drive.invoke.bind(h.drive)
    let first: string | undefined
    const invoke = vi.fn<AgentDrivePort['invoke']>(async input => {
      first ??= input.execution
      if (input.execution !== first) return original(input)
      await answer.promise
      return fail({ kind: 'busy' })
    })
    h.drive.invoke = invoke
    await h.accept('input-1')
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    const run = await activeRun(h)
    await h.accept('input-2')
    await cancel(h, run)
    answer.resolve()
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-2']))
    expect(invoke.mock.calls.filter(([input]) => input.execution === first)).toHaveLength(1)
  })

  it('a cancel that lands while an input is handed in is seen before the next wait; the input goes to the next Run', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: DELAYS } } })
    await h.accept('input-1')
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
    const run = await activeRun(h)
    const answer = Promise.withResolvers<void>()
    const submit = vi.fn<AgentDrivePort['submit']>(async () => {
      await answer.promise
      return fail({ kind: 'busy' })
    })
    h.drive.submit = submit
    await h.accept('input-2')
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    await cancel(h, run)
    answer.resolve()
    await vi.waitFor(async () => expect((await activeRun(h)).initial).toEqual(['input-2']))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(h.diagnostics()).toContainEqual(
      expect.objectContaining({ step: 'submit', run: run.run, reason: 'advance-withdrawn' }),
    )
  })
})

describe('what one more try costs', () => {
  const readsOf = (h: Harness) => h.view.calls().filter(call => call.method === 'readWork').length

  it.each(['invoke', 'submit'] as const)('%s: one read of the session', async step => {
    const h = await service({ policy: { advance: { retryDelaysMs: [10, 10, 10, 10, 10] } } })
    const tried = vi.fn(async () => fail({ kind: 'unavailable' as const, diagnostic: 'down' }))
    if (step === 'submit') {
      await h.accept('input-1')
      await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
    }
    h.drive[step] = tried
    await h.accept('input-2')
    await vi.waitFor(() => expect(tried).toHaveBeenCalledTimes(1))
    await turn()
    const before = readsOf(h)
    for (const count of [2, 3, 4]) {
      h.clock.controls.advance(10)
      await vi.waitFor(() => expect(tried).toHaveBeenCalledTimes(count))
      await turn()
    }
    expect(readsOf(h) - before).toBe(3)
  })
})
