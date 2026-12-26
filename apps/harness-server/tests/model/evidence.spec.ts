import { AGENT_CONSUMER_OWNER, type AgentCustodyQuestion } from '@omne-harness/agent'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import {
  decodeModelCallId,
  decodeResultVersion,
  encodeModelInvocationRef,
  decodeModelOperationId,
} from '@omne-harness/model-contract'
import type { HandoffEvidenceInput } from '@omne-harness/model/commands'
import { expect, it } from 'vitest'
import { createModelEvidence } from '../../src/model/evidence.ts'
import { officialModelConsumers } from '../../src/official-declared.ts'
import type { ModelCommandsEvidence } from '@omne-harness/model/commands'
import { createDefaultRetryPolicy } from '@omne-harness/model'
import { DEFAULT_COMPACTION_CONSUMER } from '@omne-harness/context-compaction'
import { MODELS_CONSUMER, callCompletion } from '@omne-harness/model-tools'
import { BROWSER_DECISIONS_CONSUMER, rerankCompletion } from '@omne-harness/browser-decisions'
import {
  transcriptionCompletion,
  TRANSCRIPTION_CONSUMER,
} from '@omne-harness/media-engine-transcribe'

function must<T>(outcome: { ok: T } | { failure: unknown }): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(JSON.stringify(outcome.failure))
}

const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
if (!organization.ok || !account.ok) throw new Error('fixture identity')
const TENANT = tenant(organization.value, account.value)
const ADOPTION = {
  owner: 'o',
  name: 'agent-consumer-evidence',
  revision: '1',
  digest: '0'.repeat(64),
}
const call = must(decodeModelCallId('mcall_route'))

function ackOf(owner: string): HandoffEvidenceInput {
  const custody = { owner, record: 'saved', revision: '1', digest: '1'.repeat(64) }
  return {
    principal: 'p',
    tenant: TENANT,
    call,
    execution: null,
    consumer: { owner, work: 'work/step-1', position: 'I3', purpose: 'main' },
    result: must(decodeResultVersion('mrver_route')),
    evidence: { kind: 'retained', custody },
    reference: must(
      encodeModelInvocationRef({
        tenant: TENANT,
        call,
        admission: must(decodeModelOperationId('mop_a')),
      }),
    ),
  }
}

const ON_DISK = () => Promise.resolve(true)

function evidenceWith(
  asked: AgentCustodyQuestion<unknown>[],
  onDisk: (tenant: unknown) => Promise<boolean> = ON_DISK,
) {
  return createModelEvidence(ADOPTION, {
    onDisk,
    initial: () => undefined,
    reader: () => undefined,
    receive: () => undefined,
    custody: () => ({
      verify: input => {
        asked.push(input)
        return Promise.resolve(
          input.evidence.kind === 'retained'
            ? { ok: input.evidence.custody }
            : { failure: { kind: 'handoff-invalid', reason: 'kind' } },
        )
      },
    }),
  })
}

it('routes the default summary owner to its own durable completion proof', async () => {
  const evidence = createModelEvidence(ADOPTION, {
    initial: () => undefined,
    reader: () => undefined,
    receive: () => undefined,
    custody: () => undefined,
    onDisk: ON_DISK,
    compaction: () => ({
      verify: async given => {
        expect(given.consumer.owner).toBe(DEFAULT_COMPACTION_CONSUMER)
        return { failure: { kind: 'handoff-invalid', reason: 'unproven-result' } }
      },
    }),
  })
  const ack = ackOf(DEFAULT_COMPACTION_CONSUMER)
  expect(await evidence.handoff(ack)).toEqual({
    failure: { kind: 'handoff-invalid', reason: 'unproven-result' },
  })
})

it('routes the ACK of the Agent owner to the Agent custody evidence', async () => {
  const asked: AgentCustodyQuestion<unknown>[] = []
  const ack = ackOf(AGENT_CONSUMER_OWNER)
  expect(await evidenceWith(asked).handoff(ack)).toHaveProperty('ok')
  expect(asked).toHaveLength(1)
})

it('answers the proof of a handoff only once the gate of its tenant passed, and asks the gate after the proof', async () => {
  const order: string[] = []
  const asked: AgentCustodyQuestion<unknown>[] = []
  const ack = ackOf(AGENT_CONSUMER_OWNER)
  const gate = (passes: boolean) => (given: unknown) => {
    order.push(`gate after ${String(asked.length)} proofs`)
    expect(given).toEqual(TENANT)
    return Promise.resolve(passes)
  }
  expect(await evidenceWith(asked, gate(true)).handoff(ack)).toEqual({
    ok: (ack.evidence as { custody: unknown }).custody,
  })
  expect(await evidenceWith(asked, gate(false)).handoff(ack)).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'consumer-evidence',
      diagnostic: 'consumer-record-not-on-disk',
    },
  })
  expect(order).toEqual(['gate after 1 proofs', 'gate after 2 proofs'])
})

it('does not ask the gate for a proof that failed', async () => {
  const gated: unknown[] = []
  const gate = (given: unknown) => {
    gated.push(given)
    return Promise.resolve(true)
  }
  expect(await evidenceWith([], gate).handoff(ackOf('@omne-harness/tool'))).toHaveProperty(
    'failure',
  )
  expect(gated).toEqual([])
})

it('accepts the ACK of a Models call only with the proof its receiver gives, and never asks the Agent adapter', async () => {
  const asked: AgentCustodyQuestion<unknown>[] = []
  const ack = ackOf(MODELS_CONSUMER)
  const proof = callCompletion(ack.call, ack.result)
  const retained = { ...ack, evidence: { kind: 'retained', custody: proof } } as const
  expect(await evidenceWith(asked).handoff(retained)).toEqual({ ok: proof })
  expect(await evidenceWith(asked).handoff(ack)).toEqual({
    failure: { kind: 'handoff-invalid', reason: 'not the proof of this Models call' },
  })
  expect(asked).toEqual([])
})

it.each([
  ['rerank', BROWSER_DECISIONS_CONSUMER, rerankCompletion],
  ['transcription', TRANSCRIPTION_CONSUMER, transcriptionCompletion],
])(
  'accepts the ACK of a %s only with the proof of that call, and never asks the Agent adapter',
  async (what, consumer, completionOf) => {
    const asked: AgentCustodyQuestion<unknown>[] = []
    const ack = ackOf(consumer)
    const proof = completionOf(ack.call, ack.result)
    const processed = { ...ack, evidence: { kind: 'processed', completion: proof } } as const
    expect(await evidenceWith(asked).handoff(processed)).toEqual({ ok: proof })
    expect(await evidenceWith(asked).handoff(ack)).toEqual({
      failure: { kind: 'handoff-invalid', reason: `not the proof of this ${what} call` },
    })
    expect(asked).toEqual([])
  },
)

it('leaves the ACK of a consumer an official Plugin declares to that declaration: what is not its proof is refused, and the Agent adapter is never asked', async () => {
  for (const { owner } of officialModelConsumers()) {
    const asked: AgentCustodyQuestion<unknown>[] = []
    expect(await evidenceWith(asked).handoff(ackOf(owner))).toEqual({
      failure: { kind: 'handoff-invalid', reason: `not the proof of this call of ${owner}` },
    })
    expect(asked).toEqual([])
  }
})

it('answers unavailable for the ACK of another owner and does not ask the Agent adapter', async () => {
  const asked: AgentCustodyQuestion<unknown>[] = []
  expect(await evidenceWith(asked).handoff(ackOf('@omne-harness/tool'))).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'consumer-evidence',
      diagnostic: 'owner-not-wired',
    },
  })
  expect(asked).toEqual([])
})

type ReceiveInput = Parameters<ModelCommandsEvidence['receive']>[0]
type RetryInput = Parameters<ModelCommandsEvidence['retry']>[0]

it('asks the installed receive record for the proof, and answers unavailable while none is installed', async () => {
  const asked: ReceiveInput[] = []
  const proof = { ok: { window: 'w', batchDigest: 'd', paused: true, noPrefetch: true } } as const
  const reader: { current: { prove(input: ReceiveInput): typeof proof } | undefined } = {
    current: undefined,
  }
  const evidence = createModelEvidence(ADOPTION, {
    initial: () => undefined,
    reader: () => undefined,
    receive: () => reader.current as never,
    custody: () => undefined,
    onDisk: ON_DISK,
  })
  const input = { window: 'w' } as unknown as ReceiveInput

  expect(await evidence.receive(input)).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'model-receive-evidence',
      diagnostic: 'receive-window-unproven',
    },
  })
  reader.current = {
    prove: given => {
      asked.push(given)
      return proof
    },
  }
  expect(await evidence.receive(input)).toBe(proof)
  expect(asked).toEqual([input])
})

it('accepts the retry decision of the default policy, and refuses the same source for another decision', async () => {
  const evidence = evidenceWith([])
  const position = {
    operation: must(decodeModelOperationId('mop_position')),
    dispatch: 'mdisp_one',
    policy: ADOPTION,
    consumer: { owner: 'policy', work: call, position: 'mdisp_one', purpose: 'model-retry' },
  } as unknown as RetryInput['position']
  const supplier = { adoption: ADOPTION } as RetryInput['request']['suppliers'][number]
  const request = {
    retryPolicy: ADOPTION,
    fallback: false,
    suppliers: [supplier],
  } as unknown as RetryInput['request']
  const policy = createDefaultRetryPolicy<unknown>({
    adoption: ADOPTION,
    policy: { maxAttempts: 2, maxElapsedMs: 1000, delaysMs: [0], jitter: 0 },
    replayResend: { max: 1 },
    sizeResend: { max: 3 },
    clock: { now: () => '2026-11-17T00:00:00.000Z' },
    random: () => 0,
  })
  const answer = await policy.decide({
    position,
    request,
    dispatches: [{}],
    failure: { cause: 'upstream-unavailable', upstreamStatus: '503', diagnostic: 'http-503' },
  } as unknown as Parameters<typeof policy.decide>[0])
  if (!('ok' in answer) || answer.ok.kind !== 'decided') throw new Error(JSON.stringify(answer))
  const { decision, source } = answer.ok
  expect(decision.kind).toBe('retry')

  const given = { position, decision, source, request } as RetryInput
  expect(await evidence.retry(given)).toEqual({ ok: source })
  expect(
    await evidence.retry({
      ...given,
      decision: { kind: 'stop', fault: { cause: 'runtime-lost' } },
    } as RetryInput),
  ).toEqual({ failure: { kind: 'invalid', field: 'source', reason: 'untrusted' } })
})

it('accepts a looked-up cost only when its source names the request id the dispatch keeps (C13)', () => {
  const evidence = evidenceWith([])
  type LateInput = Parameters<ModelCommandsEvidence['lateFact']>[0]
  const source = {
    owner: 'model-cost-lookup',
    record: 'gen-1',
    revision: '1',
    digest: '1'.repeat(64),
  }
  const late = (over: Partial<LateInput>) =>
    evidence.lateFact({
      tenant: TENANT,
      call,
      dispatch: 'mdisp_one',
      upstreamRequest: 'gen-1',
      source,
      fact: { kind: 'cost-miss', event: 'miss-1', final: false },
      ...over,
    } as LateInput)
  expect(late({})).toEqual({ ok: source })
  for (const refused of [
    late({ upstreamRequest: 'gen-2' }),
    late({ upstreamRequest: null }),
    late({ source: { ...source, owner: 'supplier' } }),
  ])
    expect(refused).toMatchObject({ failure: { kind: 'unavailable' } })
})
