// One cost question per due dispatch of a settled call per wake: a found cost becomes the next late
// revision of its account; a miss is counted, and the miss at the last entry of the schedule gives up.
import { createHash } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  costLookupOf,
  type DispatchRecord,
  type DurableEvidence,
  type ModelCallId,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type {
  CostLookupAnswer,
  LateDispatchFact,
  ModelCommands,
  ModelSendBoundary,
} from '@omne-harness/model-contract/provider'
import type { RuntimeEvent } from './runtime.ts'

type Access = Readonly<{ principal: unknown; tenant: TenantId }>
type Lookup = NonNullable<ModelSendBoundary<unknown>['lookupCost']>

export const COST_LOOKUP_OWNER = 'model-cost-lookup'

export type CostLookupsInput = Readonly<{
  commands: Pick<ModelCommands<unknown>, 'dispatches'>
  lookup?: Lookup | undefined
  limits: Readonly<{ costLookupAfterMs: readonly number[] }>
  clock: Readonly<{ now(): string }>
  report(event: RuntimeEvent): void
  operation(): ModelOperationId
}>

/** The source a looked-up fact brings: the upstream's id of the request, which the evidence checks. */
export function lookupSource(request: string): DurableEvidence {
  const digest = createHash('sha256').update(request).digest('hex')
  return { owner: COST_LOOKUP_OWNER, record: request, revision: '1', digest }
}

/** The k-th lookup is due at the end of the dispatch plus the k-th time of the schedule. */
function untilDue(
  record: DispatchRecord,
  misses: number,
  schedule: readonly number[],
  now: number,
) {
  const ended = Date.parse(record.instants?.ended ?? '')
  const offset = schedule[misses]
  return offset !== undefined && Number.isFinite(ended) ? Math.max(0, ended + offset - now) : 0
}

function factOf(
  record: DispatchRecord,
  answer: Exclude<CostLookupAnswer, { kind: 'unavailable' }>,
  schedule: readonly number[],
): LateDispatchFact {
  if (answer.kind === 'found') {
    const revision = record.account === null ? '1' : String(BigInt(record.account.revision) + 1n)
    return {
      kind: 'account',
      event: 'cost-lookup',
      value: {
        usage: [],
        cost: answer.cost,
        trimmed: { state: 'unknown', unit: 'token' },
        place: answer.place,
        duration: { state: 'unknown' },
        revision,
      },
    }
  }
  const misses = (record.lookup?.misses ?? 0) + 1
  const final = answer.kind === 'unsupported' || misses >= schedule.length
  return { kind: 'cost-miss', event: `miss-${misses}`, final }
}

type Round = Readonly<{
  call: ModelCallId
  access: Access
  lookup: Lookup
  recordLateFact: ModelCommands<unknown>['recordLateFact']
  stopping: AbortSignal
}>

export function createCostLookups(input: CostLookupsInput) {
  const schedule = input.limits.costLookupAfterMs
  const now = () => Date.parse(input.clock.now())
  async function ask(
    round: Round,
    record: DispatchRecord,
    request: string,
  ): Promise<number | null> {
    const { call, access } = round
    const answer = await round.lookup(
      { ...access, call, dispatch: record.dispatch },
      round.stopping,
    )
    if (answer.kind === 'unavailable') {
      input.report({ kind: 'cost-lookup-pending', reason: `unavailable ${answer.diagnostic}` })
      return 0
    }
    const fact = factOf(record, answer, schedule)
    const recorded = await round.recordLateFact({
      ...access,
      call,
      dispatch: record.dispatch,
      operation: input.operation(),
      source: lookupSource(request),
      fact,
    })
    if ('failure' in recorded) {
      input.report({ kind: 'cost-lookup-pending', reason: `unrecorded ${recorded.failure.kind}` })
      return 0
    }
    if (fact.kind !== 'cost-miss' || fact.final) return null
    return untilDue(record, (record.lookup?.misses ?? 0) + 1, schedule, now())
  }
  /** Asks for each due dispatch; the soonest wait until the next lookup, or null when none is owed. */
  async function step(
    call: ModelCallId,
    access: Access,
    recordLateFact: ModelCommands<unknown>['recordLateFact'],
    stopping: AbortSignal,
  ): Promise<number | null> {
    const lookup = input.lookup
    if (lookup === undefined) return null
    const records = await input.commands.dispatches({ ...access, call })
    if ('failure' in records) return 0
    const round: Round = { call, access, lookup, recordLateFact, stopping }
    let wait: number | null = null
    const owe = (ms: number | null) => {
      if (ms !== null) wait = wait === null ? ms : Math.min(wait, ms)
    }
    for (const record of records.ok) {
      if (costLookupOf(record) !== 'pending' || record.request === undefined) continue
      if (stopping.aborted) return 0
      const left = untilDue(record, record.lookup?.misses ?? 0, schedule, now())
      owe(left > 0 ? left : await ask(round, record, record.request))
    }
    return wait
  }
  return { step }
}
