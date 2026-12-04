import { fail, succeed } from '@omne-harness/operation-result'
import { createHash } from 'node:crypto'
import { accountCodec, organizationCodec, tenant, tenantEquals } from '@omne-harness/legal-identity'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  type Adoption,
  type ConsumerRef,
  type DurableEvidence,
  type ResultVersion,
  type LlmModelRequest,
  decodeProviderName,
} from '@omne-harness/model-contract'
import {
  type Publication,
  type TransportFact,
  type TransportTermination,
  type CredentialPort,
} from '@omne-harness/model-contract/provider'
import { createScriptedTransport } from '@omne-harness/model-contract/testing'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import { withoutProducts, type ModelConfiguration, type SendResources } from '@omne-harness/model'

function decoded<T>(reply: { ok: T } | { failure: unknown }): T {
  if ('failure' in reply)
    throw new Error(`Invalid acceptance input: ${JSON.stringify(reply.failure)}`)
  return reply.ok
}
export const operation = (name: string) => decoded(decodeModelOperationId(`mop_acceptance-${name}`))

export function createAcceptanceAssembly(script: {
  facts: readonly Exclude<TransportFact, { kind: 'ended' }>[]
  termination: TransportTermination
  paging?: { parts: number; targetBytes: number }
  credentials?: CredentialPort
  tenantCredential?: boolean
}) {
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok || !organization.ok) throw new Error('Invalid acceptance tenant')
  const scope = tenant(organization.value, account.value)
  const principal = Object.freeze({ subject: 'acceptance-caller' })
  const call = decoded(decodeModelCallId('mcall_acceptance'))
  const instance = decoded(decodeModelInstanceId('minst_acceptance'))
  const adoption: Adoption = {
    owner: 'acceptance',
    name: 'script',
    revision: '1',
    digest: '0'.repeat(64),
  }
  const provider = decoded(decodeProviderName('acceptance.invalid'))
  const request: LlmModelRequest = {
    kind: 'llm',
    profile: adoption,
    suppliers: [
      {
        adoption,
        provider,
        model: 'script',
        credential: script.tenantCredential ? { layer: 'tenant' } : { layer: 'official' },
      },
    ],
    declarations: [
      {
        produces: 'acceptance.invalid/script',
        accepts: ['acceptance.invalid/script'],
        foreignThinking: 'omit',
      },
    ],
    retryPolicy: adoption,
    representation: adoption,
    source: adoption,
    fallback: false,
    parameters: [],
    parameterAdoptions: [],
    system: [],
    messages: [],
    tools: [],
    toolChoice: 'none',
  }
  const evidence = (record: string) => ({
    owner: 'acceptance-host',
    record,
    revision: '1',
    digest: '1'.repeat(64),
  })
  const unavailable = () =>
    ({
      failure: { kind: 'unavailable', dependency: 'acceptance', diagnostic: 'not-supplied' },
    }) as const
  const consumer = {
    owner: 'acceptance-consumer',
    work: 'process-answer',
    position: 'answer',
    purpose: 'acceptance',
  }
  const completed = new Map<
    string,
    { result: ResultVersion; consumer: ConsumerRef; proof: DurableEvidence; outcome: string }
  >()
  const completedRecords = {
    finish(input: {
      result: ResultVersion
      consumer: ConsumerRef
      outcome: string
    }): DurableEvidence {
      const digest = createHash('sha256')
        .update(JSON.stringify({ call, ...input }))
        .digest('hex')
      const proof = { owner: consumer.owner, record: digest, revision: '1', digest }
      completed.set(proof.record, { ...structuredClone(input), proof })
      return { ...proof }
    },
  }
  const assembly = createTestModelDependencies({
    start: '2026-10-20T00:00:00.000Z',
    maxWaiters: 32,
    maxQueued: 8,
    sends: [],
    owners: [
      { consumerOwner: 'acceptance-consumer', work: { kind: 'exempt' }, evidence: adoption },
    ],
    limits: {
      scanPageCalls: 8,
      resultPageParts: script.paging?.parts ?? 8,
      resultPageTargetBytes: script.paging?.targetBytes ?? 1024,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
    authority: {
      authorize: ({ access, action }) =>
        access.principal === principal && tenantEquals(access.tenant, scope)
          ? { ok: { owner: 'acceptance-identity', subject: principal.subject, revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: input =>
        input.instance === instance && tenantEquals(input.tenant, scope)
          ? { ok: { owner: 'acceptance-host', subject: 'local-channel', revision: '1' } }
          : { failure: { kind: 'denied', action: 'execution-channel' } },
    },
    evidence: [
      {
        adoption,
        continuity: input =>
          input.source.owner === 'acceptance-host' && input.source.record === call
            ? { ok: input.source }
            : unavailable(),
        materialization: input => ({ ok: evidence(`${input.call}/${input.dispatch}`) }),
        receive: input => ({
          ok: {
            window: input.window,
            batchDigest: input.batchDigest,
            paused: true,
            noPrefetch: true,
          },
        }),
        lateFact: unavailable,
        retry: unavailable,
        handoff: input => {
          if (input.evidence.kind !== 'processed') return unavailable()
          const proof = input.evidence.completion
          const record = completed.get(proof.record)
          return record &&
            input.call === call &&
            tenantEquals(input.tenant, scope) &&
            record.result === input.result &&
            JSON.stringify(record.consumer) === JSON.stringify(input.consumer) &&
            JSON.stringify(record.proof) === JSON.stringify(proof) &&
            record.outcome.length > 0
            ? { ok: { ...record.proof } }
            : { failure: { kind: 'handoff-invalid', reason: 'acceptance-completion-record' } }
        },
      },
    ],
    sending: {
      maxRetainedAttempts: 8,
      credentials: script.credentials ?? {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve: () => succeed(new Map([['apiKey', 'synthetic-acceptance-only']])),
      },
      sources: [
        {
          profile: adoption,
          supplier: adoption,
          provider,
          model: 'script',
          official: true,
          current: () => ({ ok: { authorized: true } }),
        },
      ],
    },
  })
  const counts = { schedules: 0, windows: 0, preserves: 0, settlements: 0 }
  const commands = {
    ...assembly.dependencies.commands,
    openReceiveWindow(
      input: Parameters<typeof assembly.dependencies.commands.openReceiveWindow>[0],
    ) {
      counts.windows++
      return assembly.dependencies.commands.openReceiveWindow(input)
    },
    preserve(input: Parameters<typeof assembly.dependencies.commands.preserve>[0]) {
      counts.preserves++
      return assembly.dependencies.commands.preserve(input)
    },
    settle(input: Parameters<typeof assembly.dependencies.commands.settle>[0]) {
      counts.settlements++
      return assembly.dependencies.commands.settle(input)
    },
  }
  let resume!: () => void
  const gate = new Promise<void>(resolve => {
    resume = resolve
  })
  const transport = createScriptedTransport({
    receipt: { supplier: adoption, representation: adoption, payloadDigest: 'a'.repeat(64) },
    facts: script.facts,
    ending: { kind: 'terminated', termination: script.termination },
    rejection: null,
  })
  const resources: SendResources<typeof principal> = {
    async acquire() {
      let owned: import('@omne-harness/model-contract/provider').MaterializedTransport | undefined
      return {
        ok: {
          transport: {
            async prepare(request, supplier, dispatch) {
              const prepared = await transport.transport.prepare(request, supplier, dispatch)
              if ('failure' in prepared) return prepared
              return {
                ok: {
                  close: () => prepared.ok.close(),
                  async materialize(signal) {
                    const result = await prepared.ok.materialize(signal)
                    if ('ok' in result && 'start' in result.ok) owned = result.ok
                    return result
                  },
                },
              }
            },
          },
          openWithCredential() {
            throw new Error('this fixture has no live binding')
          },
          startWithCredential(materialized, _syntheticCredential, signal) {
            if (materialized !== owned) throw new Error('Foreign acceptance materialization')
            const facts = withoutProducts(materialized.start(signal))
            return {
              async *[Symbol.asyncIterator]() {
                await gate
                yield* facts
              },
            }
          },
          async release() {
            owned = undefined
          },
        },
      }
    },
  }
  const send = assembly.controls.send.createSender({ resources, commands })
  let published!: () => void
  const publicationReady = new Promise<void>(resolve => {
    published = resolve
  })
  let publication: Publication | undefined
  const instances = {
    ...assembly.dependencies.instances,
    schedule(input: Parameters<typeof assembly.dependencies.instances.schedule>[0]) {
      counts.schedules++
      return assembly.dependencies.instances.schedule(input)
    },
    async publish(...args: Parameters<typeof assembly.dependencies.instances.publish>) {
      const result = await assembly.dependencies.instances.publish(...args)
      if ('ok' in result) {
        publication = result.ok
        published()
      }
      return result
    },
  }
  return {
    access: { principal, tenant: scope },
    counts,
    call,
    request,
    consumer,
    completedRecords,
    driveInput: {
      principal,
      tenant: scope,
      call,
      instance,
      operation: operation('claim'),
      continuity: evidence(call),
    },
    dependencies: { ...assembly.dependencies, commands, send, instances },
    publicationReady,
    upstream: { resume, counts: transport.counts },
    async withdrawPublication() {
      assembly.controls.instances.take()
      if (publication) {
        const result = await instances.withdraw(publication)
        if ('failure' in result)
          throw new Error(`Withdraw failed: ${JSON.stringify(result.failure)}`)
      }
    },
  }
}
export const configuration: ModelConfiguration = {
  outputBatchBytes: 1024,
  outputBatchDelayMs: 0,
  observerBufferBytes: 4096,
  observerCheckIntervalMs: 25,
  jobFollowIntervalMs: 25,
  resultPageTargetBytes: 1024,
  readIdleMs: 1000,
}
