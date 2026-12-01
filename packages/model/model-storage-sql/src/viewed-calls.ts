import type { ModelCallId, ModelFailure } from '@omne-harness/model-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type {
  CommitRequestV2,
  CommitResultV2,
  DomainRef,
  JsonValue,
  SqlStorage,
} from '@omne-harness/sql-contract'
import { callKey, toldOf, type CallTold, type CallView } from './call-view.ts'
import { parseCallRead, type CallRead } from './documents.ts'
import { MODEL_PARTICIPANT } from './schema.ts'
import {
  CALL_HANDLER,
  readCall,
  readHandler,
  unavailable,
  type CallReadInput,
  type DomainOf,
} from './reads.ts'

export type ViewedCalls = Readonly<{
  read(domain: DomainOf, input: CallReadInput): Promise<Outcome<CallRead, ModelFailure>>
  commit(
    domain: DomainRef,
    tenant: string,
    call: ModelCallId,
    request: CommitRequestV2,
  ): Promise<CommitResultV2>
}>

function viewIn(result: Extract<CommitResultV2, { kind: 'committed' }>): string | undefined {
  const reply = result.responses.find(item => item.participant === MODEL_PARTICIPANT)?.reply
  if (reply?.kind !== 'participated') return undefined
  const view = (reply.response as Readonly<Record<string, JsonValue>> | null)?.['view']
  return typeof view === 'string' ? view : undefined
}

export function viewedCalls(storage: SqlStorage, view: CallView): ViewedCalls {
  return {
    async read(domain, input) {
      if (domain.kind === 'unregistered' || input.operation !== null)
        return readCall(storage, domain, input)
      const key = callKey(domain.domain.transactionDomain, input.tenant, input.call)
      let text = view.hit(key)
      if (text === undefined) {
        const begun = view.begin()
        const output = await readHandler(storage, domain.domain, CALL_HANDLER, {
          tenant: input.tenant,
          call: input.call,
          operation: null,
        })
        if ('failure' in output) return output
        text = JSON.stringify(output.ok)
        view.keep(key, text, begun)
      }
      const parsed = parseCallRead(JSON.parse(text) as JsonValue, input)
      return 'failure' in parsed
        ? fail(unavailable(`stored row ${parsed.failure.field}: ${parsed.failure.reason}`))
        : parsed
    },
    async commit(domain, tenant, call, request) {
      const key = callKey(domain.transactionDomain, tenant, call)
      view.sent(key)
      let told: CallTold = 'unknown'
      let carried: string | undefined
      try {
        const result = await storage.commit(request)
        told = toldOf(result)
        if (result.kind === 'committed') carried = viewIn(result)
        return result
      } finally {
        view.told(key, told, carried)
      }
    },
  }
}
