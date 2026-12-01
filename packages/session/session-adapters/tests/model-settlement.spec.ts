import { it, expect } from 'vitest'
import {
  decodeActionId,
  decodeStepId,
  type PendingCall,
  type PendingHandoff,
  type ModelReplyAdmission,
} from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { deriveDriveOperation } from '@omne-harness/session-contract'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import { scene, ok, operation, operationId, evidence } from './fixtures/common-journal.ts'
import { append, askedOf, issue, nextCall, read } from './fixtures/loop-writes.ts'
import { resultsOf } from './fixtures/progression.ts'

const PROVIDER = { owner: 'test', name: 'message-handoff', revision: '1', digest: 'test:handoff' }

async function modelScene(name: string) {
  const s = await scene(name),
    entry = sampleReceivedModelResult(s.access.tenant, name)
  if (entry.delivery.producer !== 'model') throw new Error('model expected')
  const call = ok(resolveModelInvocationRef(entry.delivery.key.reference, s.access.tenant)).call,
    pending: Extract<PendingCall, { kind: 'model' }> = {
      kind: 'model',
      purpose: 'main',
      action: ok(decodeActionId('action')),
      reference: entry.delivery.key.reference,
      consumption: entry.consumption,
      position: entry.consumer,
      fixed: evidence('request'),
    },
    result = {
      producer: { kind: 'model' as const, call },
      version: 'original-result',
      delivery: 'delivery',
      source: evidence('settlement-source'),
    },
    waits = [{ kind: 'producer' as const, pending }]
  let receipt = await issue(s, 'pending', [pending], { events: [{ kind: 'waiting', waits }] })
  ok(
    await s.backend.controls.interpret({
      ...s.access,
      execution: s.execution,
      sequence: '1',
      operation: operationId('waiting'),
    }),
  )
  receipt = ok(
    await s.view.journal.recordResult({
      ...s.access,
      execution: s.execution,
      operation: operation('result'),
      consumption: pending.consumption,
      result,
      transfer: { kind: 'none' },
      release: { kind: 'pending' },
    }),
  )
  const admission: ModelReplyAdmission = {
    step: ok(decodeStepId('loop-take-0')),
    action: pending.action,
    call,
    resultVersion: result.version,
    decision: 'admitted',
    source: evidence('admission-source'),
  }
  // A reply admission is recorded with the outcome of the hand-off of the reply it judges, prepared first.
  async function admit(value: ModelReplyAdmission) {
    const before = await read(s)
    const candidate = assistantMessage('reply')
    const request: PendingHandoff = {
      kind: 'execution',
      reference: { kind: 'execution', execution: s.execution, operation: operation('reply-h') },
      predecessor: before.revision,
      position: { step: value.step, node: 'loop', slot: 'reply' },
      source: {
        kind: 'model-reply',
        step: value.step,
        action: value.action,
        call: value.call,
        result: {
          producer: { kind: 'model', call: value.call },
          version: value.resultVersion,
          delivery: null,
          source: evidence('reply-result'),
        },
      },
      candidate,
      originalAdvance: s.opened.authority,
      predecessorHandoff: null,
    }
    ok(await append(s, 'admission-prepare', { append: [], handoff: { kind: 'prepare', request } }))
    const record = evidence('admission-record')
    const admitted = value.decision === 'admitted'
    const decision = admitted
      ? { kind: 'prepared' as const, message: candidate, admission: value.source }
      : { kind: 'rejected' as const, reason: 'malformed', evidence: value.source }
    const outcome = {
      request,
      origin: null,
      provider: PROVIDER,
      qualification: record,
      record,
      decision,
    }
    return append(s, 'admission', {
      append: [askedOf(nextCall(await read(s)), 'admission')],
      handoff: { kind: 'resolve', outcome },
      replyAdmission: value,
      ...(admitted
        ? {
            events: [{ kind: 'message' as const, message: candidate, source: value.source }],
            caller: {
              kind: 'message' as const,
              message: candidate,
              source: record,
              admission: value.source,
            },
          }
        : {}),
    })
  }
  async function stop() {
    const control = operationId('stop'),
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
            intent: { kind: 'stop-call', producer: { kind: 'model', call: pending.reference } },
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
        command: { kind: 'interrupt-model', call, reason: evidence('stop') },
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
    return target
  }
  return { ...s, admission, admit, stop, call, receipt }
}
for (const decision of ['admitted', 'rejected'] as const)
  it(`uses an original ${decision} reply admission before the named stop, with separate admission and settlement evidence`, async () => {
    const s = await modelScene(`settlement-${decision}`)
    ok(await s.admit({ ...s.admission, decision }))
    await s.stop()
    const input = { ...s.access, execution: s.execution, operation: operationId('snapshot') }
    s.backend.controls.faultSession(input, 'after-publish')
    expect(await s.backend.controls.reconcile(input)).toMatchObject({
      failure: { kind: 'commit-unknown' },
    })
    const root = s.view.controls.root()
    ok(await s.backend.controls.reconcile(input))
    expect(s.view.controls.root()).toBe(root)
    expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]).toMatchObject({
      pending: [],
      state: 'reconciled',
    })
    expect(resultsOf(s)[0]?.release.kind).toBe('pending')
  })
for (const variant of [
  'none',
  'late',
  'missing-version',
  'missing-action',
  'wrong-step',
  'wrong-call',
  'incomplete-source',
] as const)
  it(`keeps direct stopping unresolved for ${variant} original admission evidence`, async () => {
    const s = await modelScene(`unproven-${variant}`)
    if (variant === 'late') await s.stop()
    if (variant !== 'none') {
      const result = await s.admit({
        ...s.admission,
        ...(variant === 'missing-version' ? { resultVersion: 'not-stored' } : {}),
        ...(variant === 'wrong-step' ? { step: ok(decodeStepId('other-step')) } : {}),
        ...(variant === 'wrong-call'
          ? {
              call: ok(
                resolveModelInvocationRef(
                  sampleReceivedModelResult(s.access.tenant, 'other').delivery.key.reference,
                  s.access.tenant,
                ),
              ).call,
            }
          : {}),
        ...(variant === 'missing-action' ? { action: ok(decodeActionId('not-original')) } : {}),
        ...(variant === 'incomplete-source'
          ? { source: { ...s.admission.source, digest: '' } }
          : {}),
      })
      if (variant === 'incomplete-source')
        expect(result).toMatchObject({ failure: { kind: 'invalid' } })
      else ok(result)
    }
    if (variant !== 'late') await s.stop()
    ok(
      await s.backend.controls.reconcile({
        ...s.access,
        execution: s.execution,
        operation: operationId('snapshot'),
      }),
    )
    expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]?.pending).toHaveLength(1)
  })
it('another same-call control cannot satisfy K producer confirmation', async () => {
  const s = await modelScene('wrong-original-K')
  await s.stop()
  const target = operation('independent-stop')
  ok(
    await s.view.journal.control({
      ...s.access,
      execution: s.execution,
      operation: target,
      command: { kind: 'interrupt-model', call: s.call, reason: evidence('independent') },
    }),
  )
  ok(
    await s.view.journal.recordControl({
      ...s.access,
      execution: s.execution,
      operation: operation('independent-confirmed'),
      target,
      stage: 'producer-confirmed',
      state: 'reached',
      source: evidence('confirmed'),
    }),
  )
  ok(
    await s.backend.controls.reconcile({
      ...s.access,
      execution: s.execution,
      operation: operationId('snapshot'),
    }),
  )
  expect(ok(await s.backend.transactions.readWork(s.access)).controls[0]?.pending).toHaveLength(1)
})
