import { it, expect } from 'vitest'
import { deriveDriveOperation } from '@omne-harness/session-contract'
import { scene, ok, operation, operationId, evidence } from './fixtures/common-journal.ts'
import {
  append,
  askedOf,
  handOver,
  issue,
  issueWrite,
  nextCall,
  read,
  sentAction,
} from './fixtures/loop-writes.ts'
import { keptToolCall } from './fixtures/tool-call.ts'

it('reconciles a call the record handed to the background through a later snapshot, the hand-over kept after later appends', async () => {
  const s = await scene('background')
  const { backend, view, access, execution } = s,
    tool = await keptToolCall({ view, access, execution })
  let receipt = await issue(s, 'tool-wait', [tool.pending], {
    events: [{ kind: 'waiting', waits: [{ kind: 'producer', pending: tool.pending }] }],
  })
  ok(
    await backend.controls.interpret({
      ...access,
      execution,
      sequence: '1',
      operation: operationId('interpret-wait'),
    }),
  )
  const control = operationId('background'),
    producer = { kind: 'tool' as const, call: tool.pending.reference }
  ok(
    await backend.transactions.commit({
      access,
      command: {
        kind: 'control',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: control,
          intent: { kind: 'background-tool', producer },
        },
      },
      guards: [],
    }),
  )
  const target = operation(deriveDriveOperation({ kind: 'control', execution, control }))
  receipt = ok(
    await view.journal.control({
      ...access,
      execution,
      operation: target,
      command: { kind: 'background-tool', call: tool.call, reason: evidence('request-background') },
    }),
  )
  for (const stage of ['intent-established', 'producer-confirmed'] as const)
    receipt = ok(
      await view.journal.recordControl({
        ...access,
        execution,
        operation: operation(stage),
        target,
        stage,
        state: 'reached',
        source: evidence(stage),
      }),
    )
  ok(
    await backend.controls.interpret({
      ...access,
      execution,
      sequence: '4',
      operation: operationId('interpret-confirmed'),
    }),
  )
  expect(ok(await backend.transactions.readWork(access)).controls[0]?.pending).toEqual([producer])
  receipt = ok(await handOver(s, 'slot', tool.pending))
  receipt = ok(await append(s, 'later', { append: [askedOf(nextCall(await read(s)), 'later')] }))
  const before = ok(await backend.transactions.readWork(access)),
    after = ok(
      await backend.controls.reconcile({
        ...access,
        execution,
        operation: operationId('snapshot-background'),
      }),
    )
  expect(after).not.toBeNull()
  const state = ok(await backend.transactions.readWork(access))
  expect(state.controls[0]).toMatchObject({ state: 'reconciled', pending: [] })
  if (before.run.kind !== 'active' || state.run.kind !== 'active') throw new Error('wrong Run')
  expect(state.run.execution.readThrough).toBe(before.run.execution.readThrough)
  expect(state.run.execution.revision).toBe(receipt.revision)
  expect(
    ok(await view.loopJournal.loadLoop({ ...access, execution })).controls[0]?.stages[
      'duty-released'
    ],
  ).toBeUndefined()
})
it('reads a control event with the settlements of its own revision: a hand-over committed after it does not reconcile it, the snapshot does', async () => {
  const s = await scene('background-after-event')
  const { backend, view, access, execution } = s,
    tool = await keptToolCall({ view, access, execution })
  await issue(s, 'tool-wait', [tool.pending], {
    events: [{ kind: 'waiting', waits: [{ kind: 'producer', pending: tool.pending }] }],
  })
  const interpret = (sequence: string) =>
    backend.controls.interpret({
      ...access,
      execution,
      sequence,
      operation: operationId(`interpret-${sequence}`),
    })
  ok(await interpret('1'))
  const control = operationId('background'),
    producer = { kind: 'tool' as const, call: tool.pending.reference }
  ok(
    await backend.transactions.commit({
      access,
      command: {
        kind: 'control',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: control,
          intent: { kind: 'background-tool', producer },
        },
      },
      guards: [],
    }),
  )
  const target = operation(deriveDriveOperation({ kind: 'control', execution, control }))
  ok(
    await view.journal.control({
      ...access,
      execution,
      operation: target,
      command: { kind: 'background-tool', call: tool.call, reason: evidence('request-background') },
    }),
  )
  for (const stage of ['intent-established', 'producer-confirmed'] as const)
    ok(
      await view.journal.recordControl({
        ...access,
        execution,
        operation: operation(stage),
        target,
        stage,
        state: 'reached',
        source: evidence(stage),
      }),
    )
  ok(await handOver(s, 'slot', tool.pending))
  ok(await interpret('4'))
  const read = async () => ok(await backend.transactions.readWork(access)).controls[0]
  expect(await read()).toMatchObject({ state: 'propagating', pending: [producer] })
  ok(
    await backend.controls.reconcile({
      ...access,
      execution,
      operation: operationId('snapshot-background'),
    }),
  )
  expect(await read()).toMatchObject({ state: 'reconciled', pending: [] })
})
it('a background hand-over may predate K, but cannot replace its original propagated intent', async () => {
  const s = await scene('background-before-K'),
    tool = await keptToolCall(s),
    waits = [{ kind: 'producer' as const, pending: tool.pending }]
  // The call goes out and is handed to the background in the same append, before any control.
  const call = nextCall(await read(s))
  const issued = await issueWrite(s, 'slot-first', [tool.pending], {
    events: [{ kind: 'waiting', waits }],
  })
  let receipt = ok(
    await s.view.loopJournal.appendLoop({
      ...issued,
      append: [
        ...issued.append,
        { kind: 'custody', call, action: null, why: 'background' },
        { kind: 'fed', call, answer: { kind: 'inline', value: 'backgrounded' } },
      ],
    }),
  )
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('waiting'),
    }),
  )
  const control = operationId('background'),
    target = operation(deriveDriveOperation({ kind: 'control', execution: s.execution, control }))
  ok(
    await s.backend.transactions.commit({
      access: s.access,
      command: {
        kind: 'control',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: control,
          intent: {
            kind: 'background-tool',
            producer: { kind: 'tool', call: tool.pending.reference },
          },
        },
      },
      guards: [],
    }),
  )
  ok(
    await s.backend.controls.reconcile({
      ...s.access,
      execution: s.execution,
      operation: operationId('before-intent'),
    }),
  )
  expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]?.pending).toHaveLength(1)
  receipt = ok(
    await s.view.journal.control({
      ...s.access,
      execution: s.execution,
      operation: target,
      command: { kind: 'background-tool', call: tool.call, reason: evidence('background') },
    }),
  )
  receipt = ok(
    await s.view.journal.recordControl({
      ...s.access,
      execution: s.execution,
      operation: operation('intent'),
      target,
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    }),
  )
  const snapshot = { ...s.access, execution: s.execution, operation: operationId('snapshot') }
  s.backend.controls.faultSession(snapshot, 'after-publish')
  expect(await s.backend.controls.reconcile(snapshot)).toMatchObject({
    failure: { kind: 'commit-unknown' },
  })
  const root = s.view.controls.root()
  ok(await s.backend.controls.reconcile(snapshot))
  expect(s.view.controls.root()).toBe(root)
  expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]?.state).toBe('reconciled')
  expect(receipt.revision).not.toBe('1')
})
it('refuses a hand-over of a call the record never issued, and writes nothing', async () => {
  const s = await scene('background-negative')
  const root = s.view.controls.root()
  const call = nextCall(await read(s))
  const handed = { kind: 'custody', call, action: null, why: 'background' } as const
  expect(await append(s, 'bad-slot', { append: [handed] })).toMatchObject({
    failure: { kind: 'invalid', field: 'append' },
  })
  expect(s.view.controls.root()).toBe(root)
})

it('reconciles a background control on an action of a batch once the record fills its slot with the background', async () => {
  const s = await scene('background-act'),
    tool = await keptToolCall(s)
  const call = await sentAction(s, tool)
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('interpret-wait'),
    }),
  )
  const control = operationId('background'),
    producer = { kind: 'tool' as const, call: tool.pending.reference },
    target = operation(deriveDriveOperation({ kind: 'control', execution: s.execution, control }))
  ok(
    await s.backend.transactions.commit({
      access: s.access,
      command: {
        kind: 'control',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: control,
          intent: { kind: 'background-tool', producer },
        },
      },
      guards: [],
    }),
  )
  ok(
    await s.view.journal.control({
      ...s.access,
      execution: s.execution,
      operation: target,
      command: { kind: 'background-tool', call: tool.call, reason: evidence('background') },
    }),
  )
  ok(
    await s.view.journal.recordControl({
      ...s.access,
      execution: s.execution,
      operation: operation('intent'),
      target,
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    }),
  )
  const snapshot = { ...s.access, execution: s.execution }
  ok(await s.backend.controls.reconcile({ ...snapshot, operation: operationId('before-slot') }))
  expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]?.state).toBe('propagating')
  ok(
    await append(s, 'slot', {
      append: [{ kind: 'slot', call, action: tool.pending.action, slot: { kind: 'background' } }],
    }),
  )
  ok(await s.backend.controls.reconcile({ ...snapshot, operation: operationId('after-slot') }))
  expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]).toMatchObject({
    state: 'reconciled',
    pending: [],
  })
})
