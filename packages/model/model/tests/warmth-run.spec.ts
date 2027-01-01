import { judgePart } from '@omne-harness/message'
import { dispatchFactOf } from '@omne-harness/model/commands'
import { expect, it } from 'vitest'
import {
  decodeDispatchId,
  type CallState,
  type MaterializationReceipt,
  type ResultPage,
  type ModelCallId,
} from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { eventually, runtimeFixture } from './runtime-fixture.ts'
import { callId, instance, op, proof, unbox } from './memory-fixture.ts'

const MINUTE = 60_000
const POLICY = { marginMs: 2 * MINUTE, spareMs: 15_000, most: 19 }
const sealed = (id: string): TransportFact => {
  const part = judgePart({
    kind: 'text',
    id,
    text: 'said',
    visibility: { toHuman: true, toModel: true },
  })
  if ('rejected' in part || part.ok.kind !== 'text') throw new Error('invalid text block')
  return { kind: 'block-seal', index: '0', block: part.ok }
}
const answer = (id: string): TransportFact[] => [
  { kind: 'block-open', index: '0', content: 'text', mode: 'append' },
  { kind: 'block-delta', index: '0', delta: 'said' },
  sealed(id),
  { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
]

/** An hour-long entry: `wireFor` is what the fixture's transport reports it wrote. */
export const wireFor = (lifetime: string): MaterializationReceipt['wire'] => ({
  prefix: {
    blocks: 4,
    whole: 'b'.repeat(64),
    tools: { blocks: 2, digest: 'a'.repeat(64) },
    system: { blocks: 2, digest: 'a'.repeat(64) },
    marks: [{ at: 4, digest: 'b'.repeat(64), lifetime }],
    bytes: '4000',
  },
  relation: { kind: 'first', why: 'declared' },
})

type Fixture = ReturnType<typeof runtimeFixture>

async function settled(
  f: Fixture,
  wire: MaterializationReceipt['wire'],
  warmth?: Readonly<{ until: string }>,
) {
  f.setWire(wire)
  unbox(
    await f.provider.runtime.calls.admit(warmth === undefined ? f.admit : { ...f.admit, warmth }),
  )
  await f.start(f.admit.call)
  f.channel(f.admit.call).push(answer('first'))
  await eventually(() => f.results.has(f.admit.call))
}

const dispatches = async (f: Fixture, call: ModelCallId = f.admit.call) =>
  unbox(await f.provider.runtime.calls.dispatches({ ...f.admit, call }))

const dispatchesOf = async (
  commands: Pick<Fixture['dependencies']['commands'], 'dispatches'>,
  input: Readonly<{ call: ModelCallId }>,
) => unbox(await commands.dispatches(input as never))

/** What the consumer of the call sees of its outcome: a keep-alive leaves every byte of it alone. */
const settlementOf = (state: CallState) => (state.phase === 'settled' ? state.settlement : null)

const warmthScheduled = (f: Fixture) =>
  f.scheduled.filter(each => each.notBefore !== undefined).map(each => each.notBefore)

it('waits for the instant a kept chain is due at, and sends nothing before it', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'))
    unbox(
      await f.dependencies.commands.keepWarm({
        ...f.admit,
        operation: op('warm'),
        until: '2026-10-19T02:00:00Z',
      }),
    )
    f.scheduled.length = 0
    unbox(await f.drive())
    expect(warmthScheduled(f)).toEqual(['2026-10-19T00:58:00.000Z'])
    expect((await dispatches(f)).length).toBe(1)
  } finally {
    await f.provider.quiesce()
  }
})

it('sends one keep-alive of its own once the instant passed, and leaves the settled result alone', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'))
    unbox(
      await f.dependencies.commands.keepWarm({
        ...f.admit,
        operation: op('warm'),
        until: '2026-10-19T02:00:00Z',
      }),
    )
    const before = settlementOf(unbox(await f.dependencies.commands.loadControl(f.admit)).state)
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    f.channel(f.admit.call).push(answer('kept'))
    unbox(await f.drive())
    const made = await dispatches(f)
    expect(made.map(record => record.keepAlive ?? false)).toEqual([false, true])
    const after = unbox(await f.dependencies.commands.loadControl(f.admit)).state
    expect(settlementOf(after)).toEqual(before)
  } finally {
    await f.provider.quiesce()
  }
})

const WISH = { until: '2026-10-19T02:00:00Z' }

const usedTokens = (input: string, read: string): TransportFact => ({
  kind: 'account',
  event: 'usage',
  value: {
    usage: [
      { name: 'input', state: 'known', lexeme: input, unit: 'token' },
      { name: 'cache-read', state: 'known', lexeme: read, unit: 'token' },
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'test',
    duration: { state: 'unknown' },
    revision: '1',
  },
})

it('puts what a keep-alive used to the consumer of the original call, told apart by its use', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    f.setWire(wireFor('3600'))
    unbox(await f.provider.runtime.calls.admit({ ...f.admit, warmth: WISH }))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([usedTokens('1000', '0'), ...answer('first')])
    await eventually(() => f.results.has(f.admit.call))
    const original = (await dispatches(f))[0]?.account
    expect(original).not.toBeNull()
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    f.channel(f.admit.call).push([usedTokens('5', '995'), ...answer('kept')])
    unbox(await f.drive())

    const { state } = unbox(await f.dependencies.commands.loadControl(f.admit))
    // The fact the store keeps of each dispatch is what usage is counted from.
    const facts = (await dispatches(f)).map(record =>
      dispatchFactOf(
        { state, request: f.admit.request } as unknown as Parameters<typeof dispatchFactOf>[0],
        { record, logicalTerminal: null } as unknown as Parameters<typeof dispatchFactOf>[1],
      ),
    )
    expect(facts.map(fact => [fact.call, fact.consumer, fact.keepAlive ?? false])).toEqual([
      [f.admit.call, f.admit.consumer, false],
      [f.admit.call, f.admit.consumer, true],
    ])
    expect(facts[0]?.account).toEqual(original)
    expect(facts[1]?.account?.usage).toMatchObject([
      { name: 'input', lexeme: '5' },
      { name: 'cache-read', lexeme: '995' },
    ])
  } finally {
    await f.provider.quiesce()
  }
})

/** The pages of the result of a settled call, read to their end; `between` runs once after the first. */
async function pagesOf(f: Fixture, operation: string, between = async (): Promise<void> => {}) {
  const { commands } = f.dependencies
  const settlement = settlementOf(unbox(await commands.loadControl(f.admit)).state)
  if (settlement === null) throw new Error('fixture: the call has not settled')
  const input = { ...f.admit, operation: op(operation), result: settlement.version }
  const started = unbox(await commands.acquireRead(input))
  if (started.kind !== 'started') throw new Error('fixture: the result does not read')
  const pages: ResultPage[] = []
  for (let state = started.value; ;) {
    if (state.kind !== 'reading') throw new Error(`fixture: the read ended as ${state.reason}`)
    const { page } = state
    pages.push(page)
    if (page.next === null) return pages
    if (pages.length === 1) await between()
    state = unbox(await commands.nextRead({ ...f.admit, read: started.read, after: page.next }))
  }
}

const THREE: TransportFact[] = ['one', 'two', 'three'].flatMap((id, at): TransportFact[] => {
  const [open, delta, seal] = answer(id).map(fact => ({ ...fact, index: String(at) }))
  return [open, delta, seal] as TransportFact[]
})

it('leaves the content of a result nobody took yet as it is, page for page, also for a read under way', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    f.setWire(wireFor('3600'))
    unbox(await f.provider.runtime.calls.admit({ ...f.admit, warmth: WISH }))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push([...THREE, answer('one')[3] as TransportFact])
    await eventually(() => f.results.has(f.admit.call))
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    const before = await pagesOf(f, 'read-before')
    expect(before.length).toBeGreaterThan(1)
    const during = await pagesOf(f, 'read-during', async () => {
      f.channel(f.admit.call).push(answer('kept'))
      unbox(await f.drive())
      expect((await dispatches(f)).map(record => record.keepAlive ?? false)).toEqual([false, true])
    })
    expect(during).toEqual(before)
    expect(await pagesOf(f, 'read-after')).toEqual(before)
  } finally {
    await f.provider.quiesce()
  }
})

it('looks at the wish an admission carried when the drive of that call ends: nothing else has to wake it', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'), WISH)
    expect(warmthScheduled(f)).toEqual(['2026-10-19T00:58:00.000Z'])
    expect((await dispatches(f)).length).toBe(1)
  } finally {
    await f.provider.quiesce()
  }
})

it('goes on from the records after a restart: a new process sends the keep-alive that came due', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'), WISH)
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    f.channel(f.admit.call).push(answer('kept'))
    // The process that held the wait is gone; the one after it has only the store.
    unbox(await f.restart(f.admit.call, instance('next')))
    const made = await dispatches(f)
    expect(made.map(record => record.keepAlive ?? false)).toEqual([false, true])
    // It was a keep-alive of the first request: one read of what that left, counted since it.
    expect(made[1]?.send).toBe('started')
  } finally {
    await f.provider.quiesce()
  }
})

const claimOf = async (f: Fixture) =>
  unbox(
    await f.dependencies.commands.claim({
      ...f.admit,
      operation: op(`claim-${f.admit.call}`),
      instance: instance(f.admit.call),
      continuity: proof(f.admit.call),
    }),
  )

async function warmDispatch(f: Fixture, operation: string) {
  return f.dependencies.commands.prepareDispatch({
    ...(await claimOf(f)),
    expected: unbox(await f.dependencies.commands.loadRecovery(f.admit)).state.revision,
    operation: op(operation),
    dispatch: unbox(decodeDispatchId('mdisp_warm')),
    supplier: f.admit.request.suppliers[0],
    policyDecision: null,
    keepAlive: true,
  })
}

it('refuses a keep-alive of a call still running, and of one nobody asked to keep', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    f.setWire(wireFor('3600'))
    unbox(await f.provider.runtime.calls.admit(f.admit))
    await f.start(f.admit.call)
    expect(await warmDispatch(f, 'warm-running')).toEqual({
      failure: { kind: 'invalid', field: 'call', reason: 'running-or-controlled' },
    })
    f.channel(f.admit.call).push(answer('first'))
    await eventually(() => f.results.has(f.admit.call))
    expect(await warmDispatch(f, 'warm-unasked')).toEqual({
      failure: { kind: 'invalid', field: 'call', reason: 'warmth-not-wanted' },
    })
  } finally {
    await f.provider.quiesce()
  }
})

it('ends a keep-alive by its own command once, and refuses a dispatch that is none or no keep-alive', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'), WISH)
    const execution = await claimOf(f)
    const revision = async () =>
      unbox(await f.dependencies.commands.loadRecovery(f.admit)).state.revision
    const warm = unbox(decodeDispatchId('mdisp_warm'))
    unbox(
      await f.dependencies.commands.prepareDispatch({
        ...execution,
        expected: await revision(),
        operation: op('warm-own'),
        dispatch: warm,
        supplier: f.admit.request.suppliers[0],
        policyDecision: null,
        keepAlive: true,
      }),
    )
    const first = (await dispatches(f))[0]?.dispatch
    if (first === undefined) throw new Error('fixture')
    const end = (operation: string, dispatch: typeof warm) =>
      f.dependencies.commands.endKeepAlive({ ...execution, operation: op(operation), dispatch })
    expect(await end('end-first', first)).toEqual({
      failure: { kind: 'invalid', field: 'dispatch', reason: 'not-keep-alive' },
    })
    expect(await end('end-none', unbox(decodeDispatchId('mdisp_none')))).toEqual({
      failure: { kind: 'invalid', field: 'dispatch', reason: 'not-found' },
    })
    const before = await revision()
    expect(await end('end-warm', warm)).toEqual({ ok: undefined })
    const ended = await revision()
    expect(ended).not.toBe(before)
    const lost = (await dispatches(f)).map(({ terminal }) =>
      terminal?.kind === 'failed' ? terminal.fault.diagnostic : (terminal?.kind ?? null),
    )
    expect(lost).toEqual(['completed', 'keep-alive-unended'])
    expect(await end('end-warm', warm)).toStrictEqual({ ok: undefined })
    expect(await end('end-again', warm)).toStrictEqual({ ok: undefined })
    expect(await revision()).toBe(ended)
    // One operation names one write: another dispatch, or another command, under it is a conflict.
    expect(await end('end-warm', first)).toMatchObject({
      failure: { kind: 'conflict', operation: op('end-warm') },
    })
    expect(
      await f.dependencies.commands.releaseWarmth({ ...f.admit, operation: op('end-again') }),
    ).toMatchObject({ failure: { kind: 'conflict', operation: op('end-again') } })
  } finally {
    await f.provider.quiesce()
  }
})

it('keeps no chain warm where the assembly declares no policy', async () => {
  const f = runtimeFixture()
  try {
    await settled(f, wireFor('180'))
    unbox(
      await f.dependencies.commands.keepWarm({
        ...f.admit,
        operation: op('warm'),
        until: '2026-10-19T02:00:00Z',
      }),
    )
    f.scheduled.length = 0
    unbox(await f.drive())
    expect(warmthScheduled(f)).toEqual([])
    expect((await dispatches(f)).length).toBe(1)
  } finally {
    await f.provider.quiesce()
  }
})

it('brings a keep-alive to its end when the wish is let go while its answer is being written', async () => {
  let race: (() => Promise<unknown>) | null = null
  const f = runtimeFixture({ keepAlive: POLICY }, commands => ({
    ...commands,
    preserve: async input => {
      const raced = input.facts.some(fact => fact.kind === 'ended') ? race : null
      race = raced === null ? race : null
      await raced?.()
      return commands.preserve(input)
    },
  }))
  try {
    await settled(f, wireFor('3600'), WISH)
    race = () => f.dependencies.commands.releaseWarmth({ ...f.admit, operation: op('let-go') })
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    f.channel(f.admit.call).push(answer('kept'))
    unbox(await f.drive())
    expect(race).toBe(null)
    const made = await dispatches(f)
    expect(made.map(record => [record.keepAlive ?? false, record.terminal?.kind ?? null])).toEqual([
      [false, 'completed'],
      [true, 'completed'],
    ])
    // Another execution taking the call ends the keep-alives left without an end, and none other.
    unbox(
      await f.dependencies.commands.claim({
        ...f.admit,
        operation: op('take-over'),
        instance: instance('next'),
        continuity: proof(f.admit.call),
      }),
    )
    expect(
      (await dispatches(f)).map(record => [
        record.keepAlive ?? false,
        record.terminal?.kind ?? null,
      ]),
    ).toEqual([
      [false, 'completed'],
      [true, 'completed'],
    ])
  } finally {
    await f.provider.quiesce()
  }
})

it('ends the keep-alive it could not send as lost, in the drive that made it', async () => {
  const f = runtimeFixture({ keepAlive: POLICY }, commands => ({
    ...commands,
    loadRequest: async input =>
      (await dispatchesOf(commands, input)).some(record => record.keepAlive === true)
        ? { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } }
        : commands.loadRequest(input),
  }))
  try {
    await settled(f, wireFor('3600'), WISH)
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    unbox(await f.drive())
    const made = await dispatches(f)
    expect(made.map(record => [record.keepAlive ?? false, record.terminal?.kind ?? null])).toEqual([
      [false, 'completed'],
      [true, 'failed'],
    ])
  } finally {
    await f.provider.quiesce()
  }
})

type Commands = Fixture['dependencies']['commands']
/** The rule an assembly's execution channel keeps: an instance claims a call again only with the operation it was bound with. */
const channelled = (commands: Commands): Commands => {
  const bound = new Map<string, string>()
  return {
    ...commands,
    claim: async input => {
      const first = bound.get(input.instance) ?? input.operation
      bound.set(input.instance, first)
      return first === input.operation
        ? commands.claim(input)
        : { failure: { kind: 'denied', action: 'execution-channel' } }
    },
  }
}

it('ends a keep-alive it gives up as lost in the drive that gave it up, where an execution cannot be claimed anew', async () => {
  const unavailable = { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } as const
  for (const at of ['loadRequest', 'recordSend'] as const) {
    const kept = new Set<string>()
    const f = runtimeFixture({ keepAlive: POLICY }, given => {
      const commands = channelled(given)
      return {
        ...commands,
        prepareDispatch: async input => {
          if (input.keepAlive === true) kept.add(input.dispatch)
          return commands.prepareDispatch(input)
        },
        loadRequest: async input =>
          at === 'loadRequest' && kept.size > 0
            ? { failure: unavailable }
            : commands.loadRequest(input),
        recordSend: async input =>
          at === 'recordSend' && kept.has(input.dispatch)
            ? { failure: unavailable }
            : commands.recordSend(input),
      }
    })
    try {
      await settled(f, wireFor('3600'), WISH)
      f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
      f.channel(f.admit.call).push(answer('kept'))
      unbox(await f.drive())
      const made = await dispatches(f)
      const lost = made.map(({ terminal }) =>
        terminal?.kind === 'failed' ? terminal.fault.diagnostic : null,
      )
      expect([at, lost]).toEqual([at, [null, 'keep-alive-unended']])
    } finally {
      await f.provider.quiesce()
    }
  }
})

it('stops the answer of a keep-alive whose send record went unconfirmed and gives back what it held, in the drive that sent it', async () => {
  const kept = new Set<string>()
  const f = runtimeFixture({ keepAlive: POLICY }, commands => ({
    ...commands,
    prepareDispatch: async input => {
      if (input.keepAlive === true) kept.add(input.dispatch)
      return commands.prepareDispatch(input)
    },
    recordSend: async input =>
      kept.has(input.dispatch)
        ? { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } }
        : commands.recordSend(input),
  }))
  try {
    await settled(f, wireFor('3600'), WISH)
    const stream = f.channel(f.admit.call)
    const before = { starts: stream.starts, returns: stream.returns, closes: stream.closes }
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    stream.push(answer('kept'))
    await f.drive()
    expect(kept.size).toBe(1)
    expect({
      starts: stream.starts - before.starts,
      returns: stream.returns - before.returns,
      closes: stream.closes - before.closes,
    }).toEqual({ starts: 1, returns: 1, closes: 1 })
  } finally {
    await f.provider.quiesce()
  }
})

it('lets a keep-alive go once its send record went unconfirmed, and closes its stream', async () => {
  const kept = new Set<string>()
  const f = runtimeFixture({ keepAlive: POLICY }, commands => ({
    ...commands,
    prepareDispatch: async input => {
      if (input.keepAlive === true) kept.add(input.dispatch)
      return commands.prepareDispatch(input)
    },
    recordSend: async input =>
      kept.has(input.dispatch)
        ? { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } }
        : commands.recordSend(input),
  }))
  try {
    await settled(f, wireFor('3600'), WISH)
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    const stream = f.channel(f.admit.call)
    const before = { starts: stream.starts, returns: stream.returns, closes: stream.closes }
    stream.push(answer('kept'))
    await f.drive()
    expect(kept.size).toBe(1)
    expect({
      starts: stream.starts - before.starts,
      returns: stream.returns - before.returns,
      closes: stream.closes - before.closes,
    }).toEqual({ starts: 1, returns: 1, closes: 1 })
    const two = callId('two')
    unbox(
      await f.provider.runtime.calls.admit({ ...f.admit, call: two, operation: op('admit-two') }),
    )
    await f.start(two)
    expect(f.channel(two).starts).toBe(1)
  } finally {
    await f.provider.quiesce()
  }
})

it('takes the wake of a call back when its wish is let go, and leaves it where the wish is aimed anew', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('3600'), { until: '2026-10-19T02:00:00Z' })
    const warmth = f.provider.runtime.warmth
    if (warmth === undefined) throw new Error('the runtime keeps no chain warm')
    const call = { principal: f.admit.principal, tenant: f.admit.tenant, call: f.admit.call }
    unbox(await warmth.keep({ ...call, until: '2026-10-19T03:00:00Z' }))
    expect(f.unscheduled).toEqual([])
    unbox(await warmth.release(call))
    expect(f.unscheduled).toEqual([f.admit.call])
  } finally {
    await f.provider.quiesce()
  }
})

it('sends none once the wish is withdrawn, and none for a call that was never asked for', async () => {
  const f = runtimeFixture({ keepAlive: POLICY })
  try {
    await settled(f, wireFor('180'))
    f.scheduled.length = 0
    unbox(await f.drive())
    expect([warmthScheduled(f).length, (await dispatches(f)).length]).toEqual([0, 1])
    unbox(
      await f.dependencies.commands.keepWarm({
        ...f.admit,
        operation: op('warm'),
        until: '2026-10-19T02:00:00Z',
      }),
    )
    unbox(await f.dependencies.commands.releaseWarmth({ ...f.admit, operation: op('let-go') }))
    unbox(await f.drive())
    expect((await dispatches(f)).length).toBe(1)
  } finally {
    await f.provider.quiesce()
  }
})
