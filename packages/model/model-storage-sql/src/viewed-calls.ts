import type { ModelCallId, ModelFailure, ModelOperationId } from '@omne-harness/model-contract'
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
import { readCall, readCallView, unavailable, type CallReadInput, type DomainOf } from './reads.ts'

export type ViewedCalls = Readonly<{
  read(domain: DomainOf, input: CallReadInput): Promise<Outcome<CallRead, ModelFailure>>
  kept(domain: DomainRef, input: CallReadInput): Outcome<CallRead, ModelFailure> | undefined
  readFor(
    domain: DomainOf,
    scope: Readonly<{ tenant: string; call: ModelCallId; operation?: ModelOperationId }>,
    assume: boolean,
  ): Promise<Readonly<{ read: Outcome<CallRead, ModelFailure>; assumed: boolean }>>
  commit(
    domain: DomainRef,
    tenant: string,
    call: ModelCallId,
    request: CommitRequestV2,
  ): Promise<CommitResultV2>
}>

const viewIn = (result: Extract<CommitResultV2, { kind: 'committed' }>): string | undefined =>
  result.responses.find(item => item.participant === MODEL_PARTICIPANT)?.reply.carried

function parsedOf(text: string, input: CallReadInput): Outcome<CallRead, ModelFailure> {
  const parsed = parseCallRead(JSON.parse(text) as JsonValue, input)
  return 'failure' in parsed
    ? fail(unavailable(`stored row ${parsed.failure.field}: ${parsed.failure.reason}`))
    : parsed
}

const BOUND_OPERATIONS = 4096

const isRecord = (value: JsonValue | undefined): value is { readonly [key: string]: JsonValue } =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The binding row a committed write inserted: a binding is never changed or removed once written.
function boundRow(request: CommitRequestV2): JsonValue | undefined {
  const facts = request.commands.find(item => item.participant === MODEL_PARTICIPANT)?.facts
  return facts?.['intent'] === 'write' && isRecord(facts['binding']) ? facts['binding'] : undefined
}

const boundRows = new WeakMap<object, Map<string, JsonValue>>()

export function viewedCalls(storage: SqlStorage, view: CallView): ViewedCalls {
  const bound = boundRows.get(storage.database) ?? new Map<string, JsonValue>()
  boundRows.set(storage.database, bound)
  const operationKey = (domain: DomainRef, tenant: string, operation: string): string =>
    JSON.stringify([domain.transactionDomain, tenant, operation])
  const keyOf = (domain: DomainRef, tenant: string, row: JsonValue): string | null =>
    isRecord(row) && typeof row['operation'] === 'string'
      ? operationKey(domain, tenant, row['operation'])
      : null
  const remember = (key: string, row: JsonValue): void => {
    bound.delete(key)
    bound.set(key, row)
    for (const oldest of bound.keys()) {
      if (bound.size <= BOUND_OPERATIONS) break
      bound.delete(oldest)
    }
  }
  const inFlight = new Map<string, Promise<Outcome<string, ModelFailure>>>()
  const viewed: ViewedCalls = {
    async read(domain, input) {
      if (domain.kind === 'unregistered' || input.operation !== null)
        return readCall(storage, domain, input)
      const key = callKey(domain.domain.transactionDomain, input.tenant, input.call)
      let text = view.hit(key)
      if (text === undefined) {
        let pending = inFlight.get(key)
        if (pending === undefined) {
          const begun = view.begin()
          pending = readCallView(storage, domain.domain, input)
            .then((output): Outcome<string, ModelFailure> => {
              if ('failure' in output) return output
              const serialized = JSON.stringify(output.ok)
              view.keep(key, serialized, begun)
              return { ok: serialized }
            })
            .finally(() => {
              inFlight.delete(key)
            })
          inFlight.set(key, pending)
        }
        const resolved = await pending
        if ('failure' in resolved) return resolved
        text = resolved.ok
      }
      return parsedOf(text, input)
    },
    kept(domain, input) {
      const text = view.hit(callKey(domain.transactionDomain, input.tenant, input.call))
      if (text === undefined) return undefined
      const row =
        input.operation === null
          ? undefined
          : bound.get(operationKey(domain, input.tenant, input.operation))
      const read = { ...(JSON.parse(text) as Record<string, JsonValue>), operation: row ?? null }
      return parsedOf(
        JSON.stringify(read),
        row === undefined ? { ...input, operation: null } : input,
      )
    },
    // A write's first round takes the call the view holds and a binding this process did not
    // write as absent (`assumed`): the participant judges it in the commit, else a stored read does.
    async readFor(domain, scope, assume) {
      const input = { ...scope, operation: scope.operation ?? null }
      const kept =
        assume && domain.kind === 'ready' && input.operation !== null
          ? viewed.kept(domain.domain, input)
          : undefined
      if (kept === undefined) return { read: await viewed.read(domain, input), assumed: false }
      const known = 'ok' in kept && kept.ok.binding !== null
      return { read: kept, assumed: !known }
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
        const row = boundRow(request)
        const written = row === undefined ? null : keyOf(domain, tenant, row)
        if (row !== undefined && written !== null && result.kind === 'committed')
          remember(written, row)
        else if (written !== null) bound.delete(written)
        return result
      } finally {
        view.told(key, told, carried)
      }
    },
  }
  return viewed
}
