import { it, expect } from 'vitest'
import { decodeActionId, type PendingCall, type ProducedResult } from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { scene, ok, operation, operationId, evidence, instance } from './fixtures/common-journal.ts'
import { append, askedOf, callOf, issue, nextCall, read } from './fixtures/loop-writes.ts'
import { toolCall } from './fixtures/tool-call.ts'

function modelCall(tenant: Parameters<typeof sampleReceivedModelResult>[0]) {
  const entry = sampleReceivedModelResult(tenant, 'normalization')
  if (entry.delivery.producer !== 'model') throw new Error('model expected')
  const pending: PendingCall = {
    kind: 'model',
    purpose: 'extension',
    reference: entry.delivery.key.reference,
    action: ok(decodeActionId('model-action')),
    consumption: entry.consumption,
    position: entry.consumer,
    fixed: evidence('model-request'),
  }
  const result: ProducedResult = {
    producer: {
      kind: 'model',
      call: ok(resolveModelInvocationRef(pending.reference, tenant)).call,
    },
    version: '1',
    delivery: 'original-delivery',
    source: evidence('model-result'),
  }
  return { pending, result }
}
it('registers multiple producers with their original purposes and keeps event sequence independent of the later head', async () => {
  const s = await scene('multiple-producers'),
    tool = toolCall(s.access.tenant),
    model = modelCall(s.access.tenant),
    calls = [tool.pending, model.pending],
    waits = calls.map(pending => ({ kind: 'producer' as const, pending }))
  await issue(s, 'wait', calls, { events: [{ kind: 'waiting', waits }] })
  // Later appends move the head; the event keeps the sequence it was written at.
  let receipt = ok(
    await append(s, 'head-0', { append: [askedOf(nextCall(await read(s)), 'head-0')] }),
  )
  for (let i = 1; i < 3; i++)
    receipt = ok(
      await append(s, `head-${i}`, { append: [askedOf(nextCall(await read(s)), `head-${i}`)] }),
    )
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('waiting'),
    }),
  )
  const snapshot = ok(await s.backend.transactions.readWork(s.access))
  expect(snapshot.callRegistrations?.map(item => item.registration.purpose)).toEqual([
    'action',
    'extension',
  ])
  expect(snapshot.run.kind === 'active' && snapshot.run.execution).toMatchObject({
    revision: receipt.revision,
    readThrough: '1',
    evidence: receipt.evidence,
  })
  const rows = s.backend.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(
      row =>
        row.kind === 'call.bound' ||
        row.kind === 'extension.passage' ||
        row.kind === 'history.annotated',
    )
  expect(new Set(rows.map(row => row.revision)).size).toBe(1)
})
it('a producer event uses the original effect after a takeover and remains bound to its initiating attempt', async () => {
  const s = await scene('producer-first'),
    model = modelCall(s.access.tenant)
  await issue(s, 'original-effect', [model.pending])
  const before = ok(await s.backend.transactions.readWork(s.access))
  if (before.run.kind !== 'active') throw new Error('active expected')
  const old = before.run.advance!.attempt
  const claimed = ok(
    await s.backend.transactions.commit({
      access: s.access,
      command: {
        kind: 'claim',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: operationId('claim'),
          run: before.run.run,
          instance: { owner: 'agent', id: 'new' },
          continuity: evidence('continuity'),
          expected: before.run.revision,
        },
      },
      guards: [],
    }),
  )
  const attached = ok(
    await s.view.journal.attach({
      ...s.access,
      execution: s.execution,
      operation: operation('attach-new'),
      instance: instance('new'),
      grant: claimed.receipt.source,
      recovery: evidence('recovery'),
      takeover: evidence('takeover'),
    }),
  )
  // The new attempt answers the call the old attempt issued, with the result it produced.
  const { consumption } = model.pending
  const receipt = ok(
    await append(s, 'producer', {
      authority: attached.authority,
      append: [
        {
          kind: 'fed',
          call: await callOf(s, model.pending.action),
          answer: { kind: 'received', consumption },
        },
      ],
      events: [{ kind: 'producer', result: model.result, consumption }],
    }),
  )
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('producer'),
    }),
  )
  expect(
    ok(await s.backend.transactions.readWork(s.access)).consumptions[0]?.binding.initiatingAttempt,
  ).toBe(old)
  expect(receipt.revision).not.toBe('1')
})
it('an unassociated Tool intent retains its original identity when a later event supplies the actual invocation', async () => {
  const s = await scene('intent-association'),
    tool = toolCall(s.access.tenant),
    { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending,
    intent: PendingCall = { ...rest, association: 'intent' }
  const waits = (pending: PendingCall) => [{ kind: 'producer' as const, pending }]
  await issue(s, 'intent', [intent], { events: [{ kind: 'waiting', waits: waits(intent) }] })
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('intent'),
    }),
  )
  expect(ok(await s.backend.transactions.readWork(s.access)).consumptions).toEqual([])
  // Tool accepted the call: the same effect, now naming the invocation.
  ok(
    await append(s, 'associate', {
      append: [],
      effects: [{ pending: tool.pending, action: intent.action, authority: s.opened.authority }],
      events: [{ kind: 'waiting', waits: waits(tool.pending) }],
    }),
  )
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '2',
      operation: operationId('associate'),
    }),
  )
  const after = ok(await s.backend.transactions.readWork(s.access)),
    root = s.view.controls.root()
  expect(after.callRegistrations).toHaveLength(1)
  expect(after.consumptions[0]?.id).toBe(tool.pending.consumption)
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('intent'),
    }),
  )
  expect(s.view.controls.root()).toBe(root)
})
