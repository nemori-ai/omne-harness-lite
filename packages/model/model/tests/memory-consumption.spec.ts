import { expect, it } from 'vitest'
import {
  decodeDispatchId,
  decodeResultVersion,
  type ModelBlock,
} from '@omne-harness/model-contract'
import { type TransportFact } from '@omne-harness/model-contract/provider'
import { judgePart } from '@omne-harness/message'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import { callId, fixture, instance, op, proof, unbox } from './memory-fixture.ts'

function blocks(): readonly ModelBlock[] {
  const text = judgePart({
    kind: 'text',
    id: 'text',
    visibility: { toHuman: true, toModel: true },
    text: 'x'.repeat(4096),
  })
  const tool = judgePart({
    kind: 'tool_call',
    id: 'tool',
    visibility: { toHuman: true, toModel: true },
    callId: 'tool-one',
    name: 'demo',
    arguments: { kind: 'string', value: 'x'.repeat(4096) },
  })
  if (
    'rejected' in text ||
    text.ok.kind !== 'text' ||
    'rejected' in tool ||
    tool.ok.kind !== 'tool_call'
  )
    throw new Error('fixture blocks')
  return [text.ok, tool.ok]
}
async function completed(firstText?: string, share?: number, pageParts = 1) {
  const f = fixture()
  Object.assign(f.options.limits, {
    resultPageParts: pageParts,
    ...(share !== undefined && { unacknowledgedResults: share }),
  })
  const memory = createMemoryModelCommands(f.options)
  const { commands } = memory
  unbox(await commands.admit(f.admit))
  const execution = unbox(
    await commands.claim({
      ...f.admit,
      operation: op('claim'),
      instance: instance(),
      continuity: proof(f.admit.call),
    }),
  )
  const dispatch = unbox(decodeDispatchId('mdisp_one'))
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: op(`write-${++serial}`),
    expected: unbox(await commands.loadRecovery(f.admit)).state.revision,
  })
  unbox(
    await commands.prepareDispatch({
      ...(await write()),
      dispatch,
      supplier: f.admit.request.suppliers[0],
      policyDecision: null,
    }),
  )
  unbox(await commands.openReceiveWindow({ ...(await write()), dispatch, window: 'window' }))
  const body = blocks().map(block =>
    block.kind === 'text' && firstText !== undefined ? { ...block, text: firstText } : block,
  )
  const facts: TransportFact[] = []
  for (const [i, block] of body.entries()) {
    facts.push({
      kind: 'block-open',
      index: String(i),
      mode: 'append',
      ...(block.kind === 'tool_call'
        ? { content: 'tool-arguments', tool: block.name }
        : { content: 'text' }),
    })
    facts.push({
      kind: 'block-delta',
      index: String(i),
      delta: block.kind === 'text' ? block.text : JSON.stringify('x'.repeat(4096)),
    })
    facts.push({ kind: 'block-seal', index: String(i), block })
  }
  facts.push({ kind: 'ended', termination: { kind: 'completed', reason: 'tool-suggestions' } })
  unbox(await commands.preserve({ ...(await write()), dispatch, window: 'window', facts }))
  const settlement = unbox(
    await commands.settle({
      ...(await write()),
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    }),
  )
  const readInput = { ...f.admit, operation: op('read'), result: settlement.version }
  const handoff = (kind: 'processed' | 'retained' = 'processed') => ({
    ...f.admit,
    operation: op('ack'),
    result: settlement.version,
    evidence:
      kind === 'processed'
        ? { kind, completion: proof(`${f.admit.call}/${settlement.version}`, 'consumer') }
        : { kind, custody: proof(`${f.admit.call}/${settlement.version}`, 'consumer') },
  })
  return { ...f, ...memory, execution, dispatch, write, settlement, body, readInput, handoff }
}
it('keeps whole 4KiB blocks, stable pages and old reads after ACK while denying new reads', async () => {
  const f = await completed()
  Object.assign(f.options.limits, { resultPageParts: 99, readIdleMs: 1 })
  const started = unbox(await f.commands.acquireRead(f.readInput))
  if (started.kind !== 'started' || started.value.kind !== 'reading')
    throw new Error('read fixture')
  expect(started.value.page.parts).toEqual([{ kind: 'sealed', block: f.body[0], trims: [] }])
  const next = started.value.page.next
  if (next === null) throw new Error('page fixture')
  const second = unbox(await f.commands.nextRead({ ...f.admit, read: started.read, after: next }))
  expect(second.kind === 'reading' && second.page.parts).toEqual([
    { kind: 'sealed', block: f.body[1], trims: [] },
  ])
  expect(await f.commands.nextRead({ ...f.admit, read: started.read, after: next })).toEqual({
    ok: second,
  })
  unbox(await f.commands.handoff(f.handoff()))
  expect(await f.commands.acquireRead(f.readInput)).toEqual({ ok: started })
  expect(
    unbox(await f.commands.acquireRead({ ...f.readInput, operation: op('new-read') })).kind,
  ).toBe('acknowledged')
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup') })),
  ).toMatchObject({ kind: 'acknowledged', cleanup: 'blocked', diagnostic: 'active-read' })
  expect(await f.commands.endRead({ ...f.admit, read: started.read })).toEqual({
    ok: { kind: 'ended', reason: 'closed' },
  })
  expect(await f.commands.endRead({ ...f.admit, read: started.read })).toEqual({
    ok: { kind: 'ended', reason: 'closed' },
  })
  const ended = unbox(await f.commands.acquireRead(f.readInput))
  expect(ended.kind === 'started' && ended.value).toEqual({ kind: 'ended', reason: 'closed' })
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup') })),
  ).toMatchObject({ cleanup: 'blocked' })
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-new') })),
  ).toMatchObject({ cleanup: 'released' })
  expect(unbox(await f.commands.handoff(f.handoff())).custody.cleanup).toBe('released')
  expect(await f.commands.loadRecovery(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
  expect(unbox(await f.commands.scanPending({ ...f.admit, after: null, limit: 2 })).calls).toEqual(
    [],
  )
})
it('keeps the material of a call whose caller wants its cache entry warm, and lets it go once the wish ends', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  const cleanup = async (name: string) =>
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op(name) }))
  const wish = { ...f.admit, operation: op('keep'), until: '2026-10-19T01:00:00.000Z' }
  expect(await f.commands.keepWarm(wish)).toEqual({ ok: undefined })
  expect(await cleanup('cleanup-wished')).toMatchObject({
    cleanup: 'blocked',
    diagnostic: 'warmth-wanted',
  })
  // The material is still there: a keep-alive sends the request of the call again.
  expect(unbox(await f.commands.loadRecovery(f.admit)).state.call).toBe(f.admit.call)
  // The wish stands up to its instant and ends after it.
  f.advance('2026-10-19T01:00:00.000Z')
  expect(await cleanup('cleanup-at')).toMatchObject({
    cleanup: 'blocked',
    diagnostic: 'warmth-wanted',
  })
  f.advance('2026-10-19T01:00:00.001Z')
  expect(await cleanup('cleanup-past')).toMatchObject({ cleanup: 'released' })
  expect(await f.commands.loadRecovery(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
})

it('lets the material go as soon as the caller takes its wish back', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  unbox(
    await f.commands.keepWarm({
      ...f.admit,
      operation: op('keep'),
      until: '2026-10-19T01:00:00.000Z',
    }),
  )
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('one') })),
  ).toMatchObject({ cleanup: 'blocked', diagnostic: 'warmth-wanted' })
  expect(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') })).toEqual({
    ok: undefined,
  })
  // What was taken back is gone from the call, not merely passed over.
  const found = unbox(await f.commands.recall({ ...f.admit, admission: f.admit.operation }))
  expect(found.kind === 'found' && 'warmth' in found.state).toBe(false)
  expect(await f.commands.loadRecovery(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('two') })),
  ).toMatchObject({ cleanup: 'released' })
})

it('lets the material go in the write that takes the wish back, with no cleanup asked before or after', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  unbox(
    await f.commands.keepWarm({
      ...f.admit,
      operation: op('keep'),
      until: '2026-10-19T01:00:00.000Z',
    }),
  )
  expect(unbox(await f.commands.loadRecovery(f.admit)).state.custody).toMatchObject({
    cleanup: 'pending',
  })
  expect(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') })).toEqual({
    ok: undefined,
  })
  expect(await f.commands.loadRecovery(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
  expect(unbox(await f.commands.handoff(f.handoff())).custody).toMatchObject({
    cleanup: 'released',
    diagnostic: null,
  })
})

it('keeps the material of a call nobody took over yet when the wish is taken back', async () => {
  const f = await completed()
  unbox(
    await f.commands.keepWarm({
      ...f.admit,
      operation: op('keep'),
      until: '2026-10-19T01:00:00.000Z',
    }),
  )
  unbox(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') }))
  const { state } = unbox(await f.commands.loadRecovery(f.admit))
  expect(state.custody.kind).toBe('producer')
  expect('warmth' in state).toBe(false)
})

it('holds the material for a keep-alive that is prepared and not yet read, whenever the wish is let go', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  const until = '2026-10-19T01:00:00.000Z'
  unbox(await f.commands.keepWarm({ ...f.admit, operation: op('keep'), until }))
  const kept = unbox(decodeDispatchId('mdisp_kept'))
  const supplier = f.admit.request.suppliers[0]
  unbox(
    await f.commands.prepareDispatch({
      ...(await f.write()),
      dispatch: kept,
      supplier,
      policyDecision: null,
      keepAlive: true,
    }),
  )
  // No window is open yet: the request is on its way out. Its answer is still to be written here.
  unbox(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') }))
  expect(unbox(await f.commands.loadRecovery(f.admit)).state.custody).toMatchObject({
    cleanup: 'blocked',
    diagnostic: 'unresolved-write-or-receive',
  })
  unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch: kept, window: 'w' }))
  const ended: TransportFact = {
    kind: 'ended',
    termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
  }
  unbox(
    await f.commands.preserve({
      ...(await f.write()),
      dispatch: kept,
      window: 'w',
      facts: [ended],
    }),
  )
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-after') })),
  ).toMatchObject({ cleanup: 'released' })
})

it('ends a keep-alive the execution before left unended as lost, and lets the material go after it', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  const until = '2026-10-19T01:00:00.000Z'
  unbox(await f.commands.keepWarm({ ...f.admit, operation: op('keep'), until }))
  const kept = unbox(decodeDispatchId('mdisp_kept'))
  const supplier = f.admit.request.suppliers[0]
  unbox(
    await f.commands.prepareDispatch({
      ...(await f.write()),
      dispatch: kept,
      supplier,
      policyDecision: null,
      keepAlive: true,
    }),
  )
  unbox(await f.commands.openReceiveWindow({ ...(await f.write()), dispatch: kept, window: 'w' }))
  const unended = unbox(await f.commands.dispatches(f.admit))
  expect(unended.map(record => record.terminal?.kind ?? null)).toEqual(['completed', null])
  // The wish is let go while that keep-alive is open: its window still holds the material.
  unbox(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') }))
  expect(unbox(await f.commands.loadRecovery(f.admit)).state.custody).toMatchObject({
    cleanup: 'blocked',
    diagnostic: 'unresolved-write-or-receive',
  })
  const next = unbox(
    await f.commands.claim({
      ...f.admit,
      operation: op('claim-next'),
      instance: instance('next'),
      continuity: proof(f.admit.call),
    }),
  )
  expect(unbox(await f.commands.dispatches(f.admit))[1]?.terminal).toEqual({
    kind: 'failed',
    fault: { cause: 'stream-lost', diagnostic: 'keep-alive-unended', upstreamStatus: null },
  })
  expect(
    unbox(await f.commands.advanceCleanup({ ...next, operation: op('cleanup-next') })),
  ).toMatchObject({ cleanup: 'released' })
})

it('holds the material no longer for a keep-alive whose sending stayed unknown, once it is ended as lost', async () => {
  const f = await completed()
  unbox(await f.commands.handoff(f.handoff()))
  const until = '2026-10-19T01:00:00.000Z'
  unbox(await f.commands.keepWarm({ ...f.admit, operation: op('keep'), until }))
  const kept = unbox(decodeDispatchId('mdisp_kept'))
  const supplier = f.admit.request.suppliers[0]
  unbox(
    await f.commands.prepareDispatch({
      ...(await f.write()),
      dispatch: kept,
      supplier,
      policyDecision: null,
      keepAlive: true,
    }),
  )
  unbox(await f.commands.recordSend({ ...(await f.write()), dispatch: kept, state: 'unknown' }))
  unbox(await f.commands.releaseWarmth({ ...f.admit, operation: op('cool') }))
  expect(unbox(await f.commands.loadRecovery(f.admit)).state.custody).toMatchObject({
    cleanup: 'blocked',
    diagnostic: 'unresolved-write-or-receive',
  })
  const next = unbox(
    await f.commands.claim({
      ...f.admit,
      operation: op('claim-next'),
      instance: instance('next'),
      continuity: proof(f.admit.call),
    }),
  )
  expect(unbox(await f.commands.dispatches(f.admit))[1]).toMatchObject({
    send: 'unknown',
    terminal: { kind: 'failed' },
  })
  expect(
    unbox(await f.commands.advanceCleanup({ ...next, operation: op('cleanup-next') })),
  ).toMatchObject({ cleanup: 'released' })
})

/** A call whose only dispatch went out with its sending unknown, left by an execution that died there. */
async function sentUnknown() {
  const f = fixture()
  const { commands } = createMemoryModelCommands(f.options)
  unbox(await commands.admit(f.admit))
  const claim = (name: string) =>
    commands.claim({
      ...f.admit,
      operation: op(`claim-${name}`),
      instance: instance(name),
      continuity: proof(f.admit.call),
    })
  const first = unbox(await claim('first'))
  let serial = 0
  const write = async (execution: typeof first) => ({
    ...execution,
    operation: op(`write-${++serial}`),
    expected: unbox(await commands.loadRecovery(f.admit)).state.revision,
  })
  const dispatch = unbox(decodeDispatchId('mdisp_unknown'))
  const supplier = f.admit.request.suppliers[0]
  unbox(
    await commands.prepareDispatch({
      ...(await write(first)),
      dispatch,
      supplier,
      policyDecision: null,
    }),
  )
  unbox(
    await commands.recordMaterialization({
      ...(await write(first)),
      dispatch,
      receipt: {
        supplier: supplier.adoption,
        representation: f.admit.request.representation,
        payloadDigest: 'a'.repeat(64),
      },
      window: 'w-1',
    }),
  )
  unbox(await commands.recordSend({ ...(await write(first)), dispatch, state: 'unknown' }))
  return { f, commands, claim, write }
}

it('lets the material of a call whose sending stayed unknown go once the next execution ended it as lost', async () => {
  const { f, commands, claim, write } = await sentUnknown()
  const next = unbox(await claim('next'))
  // What the driver of the next process settles a call with whose transport is gone (SPEC: runtime-lost).
  const termination = {
    kind: 'failed',
    fault: {
      cause: 'runtime-lost',
      diagnostic: 'transport-gone-with-its-process',
      upstreamStatus: null,
    },
  } as const
  const settlement = unbox(await commands.settle({ ...(await write(next)), termination }))
  expect(unbox(await commands.dispatches(f.admit))).toMatchObject([
    { send: 'unknown', terminal: termination },
  ])
  unbox(
    await commands.handoff({
      ...f.admit,
      operation: op('ack'),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: proof(`${f.admit.call}/${settlement.version}`, 'consumer'),
      },
    }),
  )
  unbox(await commands.releaseWarmth({ ...f.admit, operation: op('cool') }))
  expect(unbox(await commands.advanceCleanup({ ...next, operation: op('cleanup') }))).toMatchObject(
    { kind: 'acknowledged', cleanup: 'released', diagnostic: null },
  )
  expect(await commands.loadRequest(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
})

it('still holds the material of a call whose unknown sending never ended, though its result is acknowledged', async () => {
  const { f, commands, claim, write } = await sentUnknown()
  const first = unbox(await claim('first'))
  // An execution that cannot write any more settles without ending the dispatch it sent.
  const termination = {
    kind: 'failed',
    fault: { cause: 'persistence', diagnostic: 'write-refused', upstreamStatus: null },
  } as const
  const settlement = unbox(await commands.settle({ ...(await write(first)), termination }))
  expect(unbox(await commands.dispatches(f.admit))).toMatchObject([
    { send: 'unknown', terminal: null },
  ])
  unbox(
    await commands.handoff({
      ...f.admit,
      operation: op('ack'),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: proof(`${f.admit.call}/${settlement.version}`, 'consumer'),
      },
    }),
  )
  expect(
    unbox(await commands.advanceCleanup({ ...first, operation: op('cleanup') })),
  ).toMatchObject({ cleanup: 'blocked', diagnostic: 'unresolved-write-or-receive' })
})

it('leaves the dispatch of a call still running alone when another execution takes the call', async () => {
  const f = fixture()
  const { commands } = createMemoryModelCommands(f.options)
  unbox(await commands.admit(f.admit))
  const claim = (name: string) =>
    commands.claim({
      ...f.admit,
      operation: op(name),
      instance: instance(name),
      continuity: proof(f.admit.call),
    })
  const first = unbox(await claim('one'))
  unbox(
    await commands.prepareDispatch({
      ...first,
      operation: op('prepare'),
      expected: unbox(await commands.loadRecovery(f.admit)).state.revision,
      dispatch: unbox(decodeDispatchId('mdisp_one')),
      supplier: f.admit.request.suppliers[0],
      policyDecision: null,
    }),
  )
  unbox(await claim('two'))
  expect(unbox(await commands.dispatches(f.admit)).map(record => record.terminal)).toEqual([null])
})

it('refuses a wish for a call that is not there, and takes a wish back that was never made', async () => {
  const f = await completed()
  const other = { ...f.admit, call: callId('other') }
  expect(
    await f.commands.keepWarm({
      ...other,
      operation: op('keep'),
      until: '2026-10-19T01:00:00.000Z',
    }),
  ).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'not-found' },
  })
  expect(await f.commands.keepWarm({ ...f.admit, operation: op('bad'), until: 'soon' })).toEqual({
    failure: { kind: 'invalid', field: 'until', reason: 'instant' },
  })
  expect(await f.commands.releaseWarmth({ ...f.admit, operation: op('none') })).toEqual({
    ok: undefined,
  })
})

it('rejects reuse of the original cleanup operation with a new execution generation', async () => {
  const f = await completed()
  const started = unbox(await f.commands.acquireRead(f.readInput))
  if (started.kind !== 'started' || started.value.kind !== 'reading')
    throw new Error('read fixture')
  unbox(await f.commands.handoff(f.handoff()))
  expect(f.execution.generation).toBe('1')
  const cleanup = { ...f.execution, operation: op('cleanup-original') }
  expect(unbox(await f.commands.advanceCleanup(cleanup))).toMatchObject({
    kind: 'acknowledged',
    cleanup: 'blocked',
    diagnostic: 'active-read',
  })
  const beforeClaim = unbox(await f.commands.loadRecovery(f.admit))
  const successor = unbox(
    await f.commands.claim({
      ...f.admit,
      operation: op('claim-successor'),
      instance: f.execution.instance,
      continuity: proof(f.admit.call),
    }),
  )
  expect(successor.generation).toBe('2')
  expect(successor.instance).toBe(f.execution.instance)
  const beforeConflict = unbox(await f.commands.loadRecovery(f.admit))
  expect(beforeConflict.state).toMatchObject({
    phase: 'settled',
    settlement: f.settlement,
    custody: beforeClaim.state.custody,
  })
  expect(beforeConflict.state.revision).not.toBe(beforeClaim.state.revision)
  expect(await f.commands.advanceCleanup({ ...cleanup, generation: successor.generation })).toEqual(
    {
      failure: {
        kind: 'conflict',
        operation: cleanup.operation,
        revision: beforeConflict.state.revision,
      },
    },
  )
  expect(await f.commands.loadRecovery(f.admit)).toEqual({ ok: beforeConflict })
  expect(await f.commands.acquireRead(f.readInput)).toEqual({ ok: started })
})
for (const kind of ['processed', 'retained'] as const)
  for (const defect of ['result-version', 'consumer-owner'] as const)
    it(`rejects ${kind} ACK with wrong ${defect} without changing producer custody`, async () => {
      const f = await completed()
      const before = unbox(await f.commands.loadRecovery(f.admit))
      expect(before.state.custody).toEqual({ kind: 'producer' })
      const result =
        defect === 'result-version'
          ? unbox(
              decodeResultVersion(
                `${f.settlement.version.slice(0, -1)}${f.settlement.version.endsWith('0') ? '1' : '0'}`,
              ),
            )
          : f.settlement.version
      const source = proof(
        `${f.admit.call}/${result}`,
        defect === 'consumer-owner' ? 'other-owner' : f.admit.consumer.owner,
      )
      expect(
        await f.commands.handoff({
          ...f.handoff(kind),
          operation: op(`ack-invalid-${kind}-${defect}`),
          result,
          evidence: kind === 'processed' ? { kind, completion: source } : { kind, custody: source },
        }),
      ).toEqual({ failure: { kind: 'handoff-invalid', reason: defect } })
      expect(await f.commands.loadRecovery(f.admit)).toEqual({ ok: before })
      const valid = { ...f.handoff(kind), operation: op(`ack-valid-${kind}-${defect}`) }
      expect(unbox(await f.commands.handoff(valid))).toMatchObject({
        call: f.admit.call,
        result: f.settlement.version,
        custody: {
          kind: 'acknowledged',
          operation: valid.operation,
          receipt: proof(`${f.admit.call}/${f.settlement.version}`, f.admit.consumer.owner),
          cleanup: 'pending',
          diagnostic: null,
        },
      })
    })
it('does not extend the idle deadline when replaying an already returned page', async () => {
  const f = await completed()
  const started = unbox(await f.commands.acquireRead(f.readInput))
  if (
    started.kind !== 'started' ||
    started.value.kind !== 'reading' ||
    started.value.page.next === null
  )
    throw new Error('read fixture')
  const next = { ...f.admit, read: started.read, after: started.value.page.next }
  f.advance('2026-10-19T00:00:00.200Z')
  const second = unbox(await f.commands.nextRead(next))
  if (second.kind !== 'reading') throw new Error('page fixture')
  expect(second.page.parts).toEqual([{ kind: 'sealed', block: f.body[1], trims: [] }])
  f.advance('2026-10-19T00:00:00.900Z')
  expect(await f.commands.nextRead(next)).toEqual({ ok: second })
  unbox(await f.commands.handoff(f.handoff()))
  f.advance('2026-10-19T00:00:01.199Z')
  expect(
    unbox(
      await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-before-idle') }),
    ),
  ).toMatchObject({ kind: 'acknowledged', cleanup: 'blocked', diagnostic: 'active-read' })
  f.advance('2026-10-19T00:00:01.200Z')
  expect(await f.commands.nextRead(next)).toEqual({
    ok: { kind: 'ended', reason: 'stalled' },
  })
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-after-idle') })),
  ).toMatchObject({ kind: 'acknowledged', cleanup: 'released', diagnostic: null })
  expect(await f.commands.nextRead(next)).toEqual({
    ok: { kind: 'ended', reason: 'stalled' },
  })
  expect(unbox(await f.commands.acquireRead(f.readInput))).toMatchObject({
    kind: 'acknowledged',
    custody: { cleanup: 'released' },
  })
})
for (const kind of ['processed', 'retained'] as const)
  it(`requires current valid ${kind} evidence and retains ACK across cleanup failure`, async () => {
    const f = await completed()
    const input = f.handoff(kind)
    f.setEvidenceAvailable(false)
    expect(await f.commands.handoff(input)).toMatchObject({ failure: { kind: 'unavailable' } })
    f.setEvidenceAvailable(true)
    expect(
      await f.commands.handoff({
        ...input,
        evidence: { kind: 'processed', completion: proof('forged', 'other-owner') },
      }),
    ).toMatchObject({ failure: { kind: 'handoff-invalid' } })
    const ack = unbox(await f.commands.handoff(input))
    f.control.setCleanupFailure({ ...f.execution, diagnostic: 'release-failed' })
    expect(
      unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-fail') })),
    ).toMatchObject({ cleanup: 'blocked', diagnostic: 'release-failed' })
    f.control.setCleanupFailure({ ...f.execution, diagnostic: null })
    expect(
      unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('cleanup-ok') })),
    ).toMatchObject({ cleanup: 'released', receipt: ack.custody.receipt })
    f.denied.add('handoff')
    expect(await f.commands.handoff(input)).toMatchObject({ failure: { kind: 'denied' } })
  })
it('ends actual output resources on current denial or the fixed idle deadline', async () => {
  const f = await completed()
  const start = unbox(await f.commands.acquireRead(f.readInput))
  if (start.kind !== 'started') throw new Error('read')
  f.denied.add('content')
  expect(await f.commands.nextRead({ ...f.admit, read: start.read, after: '1' })).toMatchObject({
    failure: { kind: 'denied' },
  })
  f.denied.delete('content')
  expect(unbox(await f.commands.acquireRead(f.readInput))).toMatchObject({
    kind: 'started',
    value: { kind: 'ended', reason: 'denied' },
  })
  const other = unbox(await f.commands.acquireRead({ ...f.readInput, operation: op('other-read') }))
  if (other.kind !== 'started') throw new Error('read')
  f.advance('2026-10-19T00:00:01.000Z')
  expect(await f.commands.nextRead({ ...f.admit, read: other.read, after: '1' })).toEqual({
    ok: { kind: 'ended', reason: 'stalled' },
  })
})
it('unknown writes block release, reveal does not repeat effects, and cleanup uses a fresh operation', async () => {
  const f = await completed()
  const controlInput = { ...f.admit, operation: op('unknown-control') }
  f.control.injectUnknown({ ...controlInput, method: 'control', effect: 'not-applied' })
  expect(await f.commands.control({ ...controlInput, intent: 'cancel' })).toMatchObject({
    failure: { kind: 'commit-unknown' },
  })
  unbox(await f.commands.handoff(f.handoff()))
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('blocked') })),
  ).toMatchObject({ cleanup: 'blocked' })
  f.control.reveal({ ...controlInput, result: 'rolled-back' })
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('release') })),
  ).toMatchObject({ cleanup: 'released' })
})
it('uses one fixed-result body for a tiny first page and a 4KiB next page', async () => {
  const f = await completed('tiny')
  const started = unbox(await f.commands.acquireRead(f.readInput))
  if (
    started.kind !== 'started' ||
    started.value.kind !== 'reading' ||
    started.value.page.next === null
  )
    throw new Error('fixture read')
  expect(started.value.page.parts).toEqual([{ kind: 'sealed', block: f.body[0], trims: [] }])
  const next = { ...f.admit, read: started.read, after: started.value.page.next }
  const page = unbox(await f.commands.nextRead(next))
  expect(page.kind === 'reading' && page.page.parts).toEqual([
    { kind: 'sealed', block: f.body[1], trims: [] },
  ])
  expect(await f.commands.nextRead(next)).toEqual({ ok: page })
  expect(unbox(await f.commands.acquireRead(f.readInput))).toEqual(started)
})
it('gives the place of a call back after ACK and real resource completion, and holds nothing for a failed admission', async () => {
  const f = await completed(undefined, 1)
  const other = {
    ...f.admit,
    call: unbox((await import('@omne-harness/model-contract')).decodeModelCallId('mcall_other')),
    operation: op('other-admission'),
  }
  expect(await f.commands.admit(other)).toMatchObject({
    failure: { kind: 'unavailable', dependency: 'model-capacity' },
  })
  expect(unbox(await f.commands.query(other))).toEqual({ kind: 'not-committed' })
  unbox(await f.commands.handoff(f.handoff()))
  expect(
    unbox(await f.commands.advanceCleanup({ ...f.execution, operation: op('release-place') })),
  ).toMatchObject({ cleanup: 'released' })
  expect(await f.commands.loadRequest(f.admit)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
  })
  expect(unbox(await f.commands.admit(other)).recovered).toBe(false)
})

it('groups whole 4KiB text and tool calls by the byte target even when ten parts may fit', async () => {
  const f = await completed(undefined, undefined, 10)
  const read = unbox(await f.commands.acquireRead(f.readInput))
  if (read.kind !== 'started' || read.value.kind !== 'reading') throw new Error('read fixture')
  const second = unbox(await f.commands.nextRead({ ...f.admit, read: read.read, after: '1' }))
  if (second.kind !== 'reading') throw new Error('next fixture')
  expect([read.value.page.parts, second.page.parts]).toEqual(
    f.body.map(block => [{ kind: 'sealed', block, trims: [] }]),
  )
  for (const page of [read.value.page, second.page]) {
    expect(Buffer.byteLength(JSON.stringify(page.parts))).toBeGreaterThan(1024)
  }
})

it('keeps authorization, explicit end and idle expiry ahead of malformed page cursors', async () => {
  const f = await completed()
  const started = unbox(await f.commands.acquireRead(f.readInput))
  if (started.kind !== 'started') throw new Error('read')
  const input = { ...f.admit, read: started.read, after: 'not-a-page' }
  expect(await f.commands.nextRead(input)).toEqual({
    failure: { kind: 'invalid', field: 'after', reason: 'page' },
  })
  f.advance('2026-10-19T00:00:01.000Z')
  expect(await f.commands.endRead(input)).toEqual({ ok: { kind: 'ended', reason: 'closed' } })
  expect(await f.commands.nextRead(input)).toEqual({ ok: { kind: 'ended', reason: 'closed' } })
  f.denied.add('content')
  expect(await f.commands.nextRead(input)).toEqual({
    failure: { kind: 'denied', action: 'content' },
  })
  f.denied.delete('content')
  expect(await f.commands.nextRead(input)).toEqual({ ok: { kind: 'ended', reason: 'denied' } })
  const other = unbox(
    await f.commands.acquireRead({ ...f.readInput, operation: op('idle-priority') }),
  )
  if (other.kind !== 'started') throw new Error('read')
  f.advance('2026-10-19T00:00:02.000Z')
  expect(await f.commands.nextRead({ ...input, read: other.read })).toEqual({
    ok: { kind: 'ended', reason: 'stalled' },
  })
})
