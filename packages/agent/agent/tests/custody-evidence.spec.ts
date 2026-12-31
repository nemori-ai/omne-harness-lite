import { describe, expect, it } from 'vitest'
import {
  createAgentCustodyEvidence,
  createAgentModelReceiver,
  createModelReceiverState,
  type AgentCustodyQuestion,
  type ModelReceiverDependencies,
} from '@omne-harness/agent'
import { decodeResultVersion, type DurableEvidence } from '@omne-harness/model-contract'
import type { AgentReceivedRecords } from '@omne-harness/agent-contract'
import { ok, tenantB } from './journal-support.ts'
import { alice } from './loop-support.ts'
import { settledModelResult } from './model-call-support.ts'

async function setup() {
  const { assembly, waiting, delivery } = await settledModelResult()
  if (delivery.kind !== 'result') throw new Error('frozen result required')
  const provider = assembly.controls.journal.provider
  const dependencies: ModelReceiverDependencies<string> = {
    provider,
    access: assembly.controls.access.port,
    targets: assembly.controls.journal.targets,
    models: assembly.dependencies.models.calls,
    capacity: () => ({ records: 10, bytes: 1000000, attachments: 10, inFlight: 2 }),
  }
  const receiver = ok(createAgentModelReceiver(dependencies, createModelReceiverState<string>()))
  const push = async (): Promise<DurableEvidence> =>
    ok(await receiver.push({ access: alice, delivery, signal: new AbortController().signal }))
      .evidence
  const question = (custody: DurableEvidence): AgentCustodyQuestion<string> => ({
    principal: alice.principal,
    tenant: alice.tenant,
    call: waiting.call,
    consumer: delivery.consumer,
    reference: delivery.key.reference,
    result: delivery.key.result,
    evidence: { kind: 'retained', custody },
  })
  const { resolve } = dependencies.targets
  const { journal } = assembly.controls
  return {
    records: provider.received as AgentReceivedRecords<string>,
    receiver,
    delivery,
    journal,
    push,
    question,
    resolve,
  }
}

// A result pushed again after its execution settled is answered with a settled receipt: the record it was saved in is gone.
describe('the Agent custody evidence of a settled receipt (#2400)', () => {
  const settlement: DurableEvidence = {
    owner: 'session-log',
    record: 'tenant/session/entry/9',
    revision: '9',
    digest: 'sha256:end',
  }
  async function settled() {
    const { assembly, waiting, delivery } = await settledModelResult()
    if (delivery.kind !== 'result') throw new Error('frozen result required')
    const provider = assembly.controls.journal.provider
    const asked: unknown[] = []
    const resolve: ModelReceiverDependencies<string>['targets']['resolve'] = async input => {
      asked.push({
        consumer: input.consumer,
        reference: input.reference,
        execution: input.execution,
      })
      return { ok: { kind: 'settled', evidence: settlement } }
    }
    const receiver = ok(
      createAgentModelReceiver(
        {
          provider,
          access: assembly.controls.access.port,
          targets: { ...assembly.controls.journal.targets, resolve },
          models: assembly.dependencies.models.calls,
          capacity: () => ({ records: 10, bytes: 1000000, attachments: 10, inFlight: 2 }),
        },
        createModelReceiverState<string>(),
      ),
    )
    const receipt = ok(
      await receiver.push({ access: alice, delivery, signal: new AbortController().signal }),
    ).evidence
    const question = (custody: DurableEvidence): AgentCustodyQuestion<string> => ({
      principal: alice.principal,
      tenant: alice.tenant,
      call: waiting.call,
      consumer: delivery.consumer,
      reference: delivery.key.reference,
      result: delivery.key.result,
      evidence: { kind: 'retained', custody },
    })
    const records = provider.received as AgentReceivedRecords<string>
    return { records, receipt, question, resolve, asked, delivery }
  }

  it('confirms the receipt when the execution is settled now, by asking and making the receipt anew', async () => {
    const s = await settled()
    s.asked.length = 0
    const adapter = createAgentCustodyEvidence(s.records, { resolve: s.resolve })
    expect(await adapter.verify(s.question(s.receipt))).toEqual({ ok: s.receipt })
    expect(s.asked).toEqual([
      {
        consumer: s.delivery.consumer,
        reference: s.delivery.key.reference,
        execution: expect.any(String),
      },
    ])
  })

  it('refuses a settled receipt of an execution that has not settled, and one that stands on another settlement', async () => {
    const s = await settled()
    const live = createAgentCustodyEvidence(s.records, {
      resolve: async () => ({ failure: { kind: 'denied', action: 'resolve' } }),
    })
    expect(await live.verify(s.question(s.receipt))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
    const other = createAgentCustodyEvidence(s.records, {
      resolve: async () => ({
        ok: { kind: 'settled', evidence: { ...settlement, revision: '10' } },
      }),
    })
    expect(await other.verify(s.question(s.receipt))).toEqual({
      failure: { kind: 'handoff-invalid', reason: 'settled-receipt-differs' },
    })
    const forged = { ...s.receipt, digest: '0'.repeat(64) }
    const adapter = createAgentCustodyEvidence(s.records, { resolve: s.resolve })
    expect(await adapter.verify(s.question(forged))).toEqual({
      failure: { kind: 'handoff-invalid', reason: 'settled-receipt-differs' },
    })
  })

  it('answers unavailable when the settlement cannot be read, and never takes the settled receipt of another owner', async () => {
    const s = await settled()
    const absent = createAgentCustodyEvidence(s.records)
    expect(await absent.verify(s.question(s.receipt))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
    const throwing = createAgentCustodyEvidence(s.records, {
      resolve: async () => {
        throw new Error('fixture: targets threw')
      },
    })
    expect(await throwing.verify(s.question(s.receipt))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
    const adapter = createAgentCustodyEvidence(s.records, { resolve: s.resolve })
    expect(await adapter.verify(s.question({ ...s.receipt, owner: 'session-log' }))).toEqual({
      failure: { kind: 'handoff-invalid', reason: 'not-the-agent-consumer' },
    })
  })
})

// The settlement deletes the received records, so an ACK that comes after it finds the record of a true receipt gone (#2529).
describe('the Agent custody evidence of a record that went with its settlement', () => {
  const gone: AgentReceivedRecords<string> = {
    query: async () => ({ failure: { kind: 'terminal' } }),
  }
  const settlement = {
    owner: 'session-log',
    record: 'entry/9',
    revision: '9',
    digest: 'sha256:end',
  }
  type Resolve = ModelReceiverDependencies<string>['targets']['resolve']
  const verdict = async (resolve?: Resolve) => {
    const s = await setup()
    const saved = await s.push()
    const adapter = createAgentCustodyEvidence(gone, resolve && { resolve })
    return { saved, answer: await adapter.verify(s.question(saved)) }
  }

  it('confirms the receipt once the settlement of the execution is read', async () => {
    const { saved, answer } = await verdict(async () => ({
      ok: { kind: 'settled', evidence: settlement },
    }))
    expect(answer).toEqual({ ok: saved })
  })

  it('answers unavailable while the settlement cannot be read, or is not there yet', async () => {
    const s = await setup()
    const saved = await s.push()
    const answers: (Resolve | undefined)[] = [
      undefined,
      async () => ({ failure: { kind: 'denied', action: 'resolve' } }),
      async () => {
        throw new Error('fixture: targets threw')
      },
      s.resolve,
    ]
    for (const resolve of answers) {
      const adapter = createAgentCustodyEvidence(gone, resolve && { resolve })
      expect(await adapter.verify(s.question(saved))).toMatchObject({
        failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
      })
    }
  })
})

describe('the Agent custody evidence of a Model ACK', () => {
  it('confirms the evidence of the record the receiver committed for the delivery', async () => {
    const s = await setup()
    const saved = await s.push()
    const adapter = createAgentCustodyEvidence(s.records)
    expect(await adapter.verify(s.question(saved))).toEqual({ ok: saved })
  })

  it('confirms a delivery saved under another operation, the first being excluded, or forgotten since', async () => {
    const s = await setup()
    s.journal.failNext('received', { kind: 'commit-unknown', outcome: 'dropped' })
    const { signal } = new AbortController()
    expect(await s.receiver.push({ access: alice, delivery: s.delivery, signal })).toEqual({
      failure: { kind: 'outcome-unknown' },
    })
    const saved = await s.push()
    expect(await createAgentCustodyEvidence(s.records).verify(s.question(saved))).toEqual({
      ok: saved,
    })
    const forgetful: AgentReceivedRecords<string> = {
      query: async input => {
        const read = await s.records.query(input)
        return 'ok' in read && read.ok.kind === 'excluded' ? { ok: { kind: 'unknown' } } : read
      },
    }
    expect(await createAgentCustodyEvidence(forgetful).verify(s.question(saved))).toEqual({
      ok: saved,
    })
  })

  it('answers unavailable before the receiver committed the record', async () => {
    const s = await setup()
    const adapter = createAgentCustodyEvidence(s.records)
    const guessed = { owner: '@omne-harness/agent', record: 'x', revision: '1', digest: '0' }
    expect(await adapter.verify(s.question(guessed))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
  })

  it('refuses evidence that differs from the committed record as handoff-invalid', async () => {
    const s = await setup()
    const saved = await s.push()
    const adapter = createAgentCustodyEvidence(s.records)
    const base = s.question(saved)
    const variants: AgentCustodyQuestion<string>[] = [
      { ...base, evidence: { kind: 'retained', custody: { ...saved, digest: 'f'.repeat(64) } } },
      { ...base, consumer: { ...base.consumer, purpose: 'another' } },
      { ...base, evidence: { kind: 'processed', completion: saved } },
    ]
    for (const variant of variants)
      expect(await adapter.verify(variant)).toMatchObject({
        failure: { kind: 'handoff-invalid' },
      })
  })

  it('answers unavailable while no record is committed for the delivery the ACK names', async () => {
    const s = await setup()
    const saved = await s.push()
    const adapter = createAgentCustodyEvidence(s.records)
    expect(
      await adapter.verify({
        ...s.question(saved),
        result: ok(decodeResultVersion('mrver_another')),
      }),
    ).toMatchObject({ failure: { kind: 'unavailable', dependency: 'consumer-evidence' } })
  })

  it('confirms nothing for another tenant that presents the saved evidence', async () => {
    const s = await setup()
    const saved = await s.push()
    const adapter = createAgentCustodyEvidence(s.records)
    expect(await adapter.verify({ ...s.question(saved), tenant: tenantB })).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
  })

  it('answers unavailable, never a confirmation, when the record cannot be read', async () => {
    const s = await setup()
    const saved = await s.push()
    const failing = createAgentCustodyEvidence<string>({
      query: () =>
        Promise.resolve({
          failure: { kind: 'unavailable', owner: 'journal', diagnostic: 'offline' },
        }),
    })
    expect(await failing.verify(s.question(saved))).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'received-record-unavailable' },
    })
    const throwing = createAgentCustodyEvidence<string>({
      query: () => Promise.reject(new Error('broken')),
    })
    expect(await throwing.verify(s.question(saved))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'consumer-evidence' },
    })
  })
})
