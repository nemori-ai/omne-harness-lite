import type {
  CallAccess,
  DispatchRecord,
  Lookup,
  ModelDiagnosticCursor,
  ModelDiagnostics,
  ModelDiagnosticsPage,
  ModelDispatchFact,
  ModelDispatchFacts,
  ModelDispatchFactsPage,
  ModelFailure,
  ModelReferenceAccess,
  Reply,
} from '@omne-harness/model-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  collectOnSlots,
  findOnSlots,
  pagesOnSlots,
  type Outcome,
  type OutcomeRules,
  type SlotAccess,
  type SlotReadOp,
  type SlotReads,
} from '../locality/index.ts'

export const MODEL_SLOT_READS_TOPIC = 'model.slot-reads'

export const MODEL_SLOT_RULES: OutcomeRules<ModelFailure> = {
  absent: failure =>
    failure.kind === 'invalid' && failure.field === 'call' && failure.reason === 'not-found',
  passing: failure => failure.kind === 'unavailable' || failure.kind === 'commit-unknown',
  lost: diagnostic => ({ kind: 'unavailable', dependency: 'model-slot-reads', diagnostic }),
}

/** The Model records of this process's own slot, read under the asker's qualification. */
export type ModelLocalReads = Readonly<{
  inspect(input: ModelReferenceAccess<unknown>): Reply<Lookup>
  dispatches(input: CallAccess<unknown>): Reply<readonly DispatchRecord[]>
  facts: Required<ModelDispatchFacts<unknown>>
  diagnostics: ModelDiagnostics<unknown>
}>

type Reads = () => SlotReads<string> | undefined

const CURSOR = 'xs1d.'

/** A cursor of attempt diagnostics names the slot whose records it pages. */
function sealed(slot: string | undefined, cursor: ModelDiagnosticCursor | null) {
  if (slot === undefined || cursor === null) return cursor
  const body = Buffer.from(JSON.stringify([slot, cursor])).toString('base64url')
  return `${CURSOR}${body}` as ModelDiagnosticCursor
}

function opened(cursor: string): Readonly<{ slot: string; inner: string }> | undefined {
  if (!cursor.startsWith(CURSOR)) return undefined
  try {
    const raw: unknown = JSON.parse(
      Buffer.from(cursor.slice(CURSOR.length), 'base64url').toString(),
    )
    if (!Array.isArray(raw) || raw.length !== 2) return undefined
    const [slot, inner] = raw as unknown[]
    return typeof slot === 'string' && typeof inner === 'string' ? { slot, inner } : undefined
  } catch {
    return undefined
  }
}

const badCursor: ModelFailure = { kind: 'invalid', field: 'after', reason: 'cursor' }

/** The reads a worker answers for its own slot; another worker's ask arrives here. */
export function modelSlotOps(
  local: ModelLocalReads,
  self: () => string | undefined,
): Readonly<Record<string, SlotReadOp>> {
  return {
    inspect: input => local.inspect(input as ModelReferenceAccess<unknown>),
    dispatches: input => local.dispatches(input as CallAccess<unknown>),
    facts: input => local.facts.list(input as never),
    factsOfCall: input => local.facts.ofCall(input as never),
    attempts: async input => {
      const given = input['after']
      let after: string | null = null
      if (typeof given === 'string') {
        const named = opened(given)
        if (self() !== undefined && (named === undefined || named.slot !== self()))
          return { failure: badCursor }
        after = named?.inner ?? given
      }
      const page = await local.diagnostics.list({
        ...(input as Parameters<ModelDiagnostics<unknown>['list']>[0]),
        after: after as ModelDiagnosticCursor | null,
      })
      return 'ok' in page ? { ok: { ...page.ok, next: sealed(self(), page.ok.next) } } : page
    },
  }
}

const tenantText = (input: SlotAccess): string => {
  const encoded = tenantCodec.encode(input.tenant)
  return encoded.ok ? encoded.value : ''
}

/** The dispatch records of one call, in whichever slot keeps them. */
export function dispatchesOnSlots(
  reads: SlotReads<string> | undefined,
  input: CallAccess<unknown>,
  local: (input: CallAccess<unknown>) => Reply<readonly DispatchRecord[]>,
): Reply<readonly DispatchRecord[]> {
  return findOnSlots(
    { reads, op: 'dispatches', rules: MODEL_SLOT_RULES },
    input as SlotAccess,
    access => local(access as CallAccess<unknown>),
  )
}

/** The call a reference names, in whichever slot accepted it: not accepted only when no slot did. */
export function inspectOnSlots(
  reads: SlotReads<string> | undefined,
  input: ModelReferenceAccess<unknown>,
  local: (input: ModelReferenceAccess<unknown>) => Reply<Lookup>,
): Reply<Lookup> {
  return findOnSlots(
    { reads, op: 'inspect', rules: MODEL_SLOT_RULES },
    input as unknown as SlotAccess,
    access => local(access as unknown as ModelReferenceAccess<unknown>),
    lookup => lookup.kind === 'not-accepted',
  )
}

/** The dispatch facts and attempt diagnostics of a tenant, read from every slot that keeps some. */
export function modelSlotReads(
  reads: Reads,
  local: ModelLocalReads,
): Readonly<{
  facts: Required<ModelDispatchFacts<unknown>>
  diagnostics: ModelDiagnostics<unknown>
}> {
  const read = (op: string) => ({ reads: reads(), op, rules: MODEL_SLOT_RULES })
  const ops = modelSlotOps(local, () => reads()?.self())
  return {
    facts: {
      list: input =>
        pagesOnSlots<ModelDispatchFact, ModelFailure>(
          read('facts'),
          input as never,
          access => local.facts.list(access as never),
          {
            fingerprint: JSON.stringify([
              tenantText(input as SlotAccess),
              input.range,
              input.consumer,
              input.order,
            ]),
            at: fact => Date.parse(fact.instants.prepared ?? ''),
            badCursor,
          },
        ) as Reply<ModelDispatchFactsPage>,
      ofCall: input =>
        collectOnSlots<ModelDispatchFact, ModelFailure>(
          read('factsOfCall'),
          input as SlotAccess,
          access => local.facts.ofCall(access as never),
        ),
    },
    diagnostics: {
      list: async input => {
        const attempts = (access: SlotAccess) =>
          ops['attempts']!(access) as Promise<Outcome<ModelDiagnosticsPage, ModelFailure>>
        const named = input.after === null ? undefined : opened(input.after)
        const one = read('attempts')
        if (named === undefined || one.reads === undefined || named.slot === one.reads.self())
          return findOnSlots(one, input as SlotAccess, attempts, page => page.entries.length === 0)
        const asked = await one.reads.ask(named.slot, 'attempts', input as SlotAccess)
        if (asked.kind !== 'answered') return { failure: MODEL_SLOT_RULES.lost(named.slot) }
        return asked.answer as Outcome<ModelDiagnosticsPage, ModelFailure>
      },
    },
  }
}
