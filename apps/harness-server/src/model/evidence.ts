import type { Context } from '@deepseek-ai/cordis'
import {
  AGENT_CONSUMER_OWNER,
  createAgentCustodyEvidence,
  type AgentCustodyEvidence,
} from '@omne-harness/agent'
import type { AgentReceivedRecords, ModelReceptionTargets } from '@omne-harness/agent-contract'
import {
  agentModelReceptionTargetsKey,
  agentReceivedRecordsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Adoption, ModelFailure } from '@omne-harness/model-contract'
import type {
  ModelMaterializationEvidenceReader,
  ModelReceiveEvidenceReader,
} from '@omne-harness/model-host-local'
import { verifyRetryDecision } from '@omne-harness/model'
import { COST_LOOKUP_OWNER } from '@omne-harness/model-host-local'
import type { ModelCommandsEvidence, ModelInitialExecution } from '@omne-harness/model/commands'
import { fail, succeed } from '@omne-harness/operation-result'
import { DEFAULT_COMPACTION_CONSUMER } from '@omne-harness/context-compaction'
import {
  MODELS_ASKER_CONSUMER,
  MODELS_CONSUMER,
  verifyAskerHandoff,
  verifyModelsHandoff,
} from '@omne-harness/model-tools'
import { BROWSER_DECISIONS_CONSUMER, verifyRerankHandoff } from '@omne-harness/browser-decisions'
import {
  TRANSCRIPTION_CONSUMER,
  verifyTranscriptionHandoff,
} from '@omne-harness/media-engine-transcribe'
import { officialModelConsumers } from '../official-declared.ts'
import type { CompactionModelEvidence } from './compaction-evidence.ts'

export type EvidenceSources = Readonly<{
  initial(): ModelInitialExecution<unknown> | undefined
  reader(): ModelMaterializationEvidenceReader | undefined
  receive(): ModelReceiveEvidenceReader | undefined
  custody(): AgentCustodyEvidence<unknown> | undefined
  compaction?(): Pick<CompactionModelEvidence, 'verify'> | undefined
  /** Whether what the tenant's domains answered so far is on disk: the gate a proof passes before the call's domain records a handoff on it. */
  onDisk(tenant: TenantId): Promise<boolean>
}>

export function agentCustodyOf(ctx: Context): AgentCustodyEvidence<unknown> | undefined {
  const records = ctx.get(agentReceivedRecordsKey) as AgentReceivedRecords<unknown> | undefined
  if (records === undefined) return undefined
  const targets = ctx.get(agentModelReceptionTargetsKey) as
    | ModelReceptionTargets<unknown>
    | undefined
  return createAgentCustodyEvidence(records, {
    resolve: input =>
      targets?.resolve(input) ??
      Promise.resolve({
        failure: { kind: 'unavailable', owner: 'agent', diagnostic: 'reception targets absent' },
      }),
  })
}

const unavailable = (dependency: string, diagnostic: string) =>
  fail<ModelFailure>({ kind: 'unavailable', dependency, diagnostic })

export function createModelEvidence(
  adoption: Adoption,
  sources: EvidenceSources,
): ModelCommandsEvidence {
  const proven: ModelCommandsEvidence['handoff'] = given => {
    if (given.consumer.owner === DEFAULT_COMPACTION_CONSUMER)
      return (
        sources.compaction?.()?.verify(given) ??
        unavailable('compaction-evidence', 'provider-not-attached')
      )
    const official = officialModelConsumers().find(({ owner }) => owner === given.consumer.owner)
    if (official !== undefined)
      return official.verify(given).then(proof =>
        proof === null
          ? fail<ModelFailure>({
              kind: 'handoff-invalid',
              reason: `not the proof of this call of ${official.owner}`,
            })
          : succeed(proof),
      )
    if (given.consumer.owner === BROWSER_DECISIONS_CONSUMER) {
      const proof = verifyRerankHandoff(given)
      return proof === null
        ? fail<ModelFailure>({
            kind: 'handoff-invalid',
            reason: 'not the proof of this rerank call',
          })
        : succeed(proof)
    }
    if (given.consumer.owner === TRANSCRIPTION_CONSUMER) {
      const proof = verifyTranscriptionHandoff(given)
      return proof === null
        ? fail<ModelFailure>({
            kind: 'handoff-invalid',
            reason: 'not the proof of this transcription call',
          })
        : succeed(proof)
    }
    if (given.consumer.owner === MODELS_ASKER_CONSUMER) {
      const proof = verifyAskerHandoff(given)
      return proof === null
        ? fail<ModelFailure>({
            kind: 'handoff-invalid',
            reason: 'not the proof of this asked call',
          })
        : succeed(proof)
    }
    if (given.consumer.owner === MODELS_CONSUMER) {
      const proof = verifyModelsHandoff(given)
      return proof === null
        ? fail<ModelFailure>({
            kind: 'handoff-invalid',
            reason: 'not the proof of this Models call',
          })
        : succeed(proof)
    }
    if (given.consumer.owner !== AGENT_CONSUMER_OWNER)
      return unavailable('consumer-evidence', 'owner-not-wired')
    return (
      sources.custody()?.verify({
        principal: given.principal,
        tenant: given.tenant,
        call: given.call,
        consumer: given.consumer,
        reference: given.reference,
        result: given.result,
        evidence: given.evidence,
      }) ?? unavailable('consumer-evidence', 'received-records-absent')
    )
  }
  const adapter: ModelCommandsEvidence = {
    adoption,
    continuity: given =>
      sources.initial()?.continuity(given) ??
      unavailable('model-initial-execution', 'records-not-attached'),
    materialization: given =>
      sources.reader()?.prove(given) ??
      unavailable('model-materialization', 'reader-not-installed'),
    receive: given =>
      sources.receive()?.prove(given) ??
      unavailable('model-receive-evidence', 'receive-window-unproven'),
    lateFact: given =>
      given.source.owner === COST_LOOKUP_OWNER &&
      given.upstreamRequest !== null &&
      given.source.record === given.upstreamRequest
        ? { ok: given.source }
        : unavailable('model-late-fact-evidence', 'no-supplier-record-source'),
    retry: given => verifyRetryDecision(given),
    // The proof rests on what its consumer committed in another domain, and a domain that keeps a
    // write set answers before the disk does: the handoff recorded here must not outlive it.
    handoff: async given => {
      const proof = await proven(given)
      if ('failure' in proof || (await sources.onDisk(given.tenant))) return proof
      return unavailable('consumer-evidence', 'consumer-record-not-on-disk')
    },
  }
  return Object.freeze(adapter)
}
