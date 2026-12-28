import {
  OPENING_INSTRUCTIONS_JOINT,
  type Failure,
  type Opening,
  type RequestPreparation,
  type VisibleHistoryEntry,
} from '@omne-harness/agent-contract'
import type { ModelLivePreparation } from '@omne-harness/model-contract/provider'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  decodeCandidateRef,
  fitOpening,
  decodePositionRef,
  type Access,
  type AssemblyCall,
  type AssemblyOperations,
  type ContextTarget,
  type DurableEvidence,
  type HistoryEvidence,
  type OpeningFit,
  type OpeningHandover,
  type OpeningMeasure,
  type ProjectedMessage,
  type ToolAdoption,
} from '@omne-harness/request-context-contract'
import type { ContextHolderParts } from '@omne-harness/request-context-cordis-contract'
import { placeOf, type ContextMaterials } from './materials.ts'
import { digest, tenantText } from './records.ts'
import type { StagedGroups } from './staging.ts'
import {
  failureOfAssembly,
  failureOfModel,
  failureOfRead,
  unavailable,
  type Answer,
  type ToolsSource,
} from './translate.ts'

type Input<P> = Parameters<RequestPreparation<P>['prepareOpening']>[0]

function firstSentenceOf(description: string): string {
  const line =
    description
      .split('\n')
      .map(part => part.trim())
      .find(Boolean) ?? ''
  const dot = /\.\s/.exec(line)
  return dot === null ? line : line.slice(0, dot.index + 1)
}

/** Projects a concise capability summary from the tools actually bound on this session. */
export function describeBoundTools(tools: readonly ToolAdoption[]): string {
  const resident = tools
    .filter(tool => tool.resident)
    .sort((a, b) =>
      a.availability.definition.name.localeCompare(b.availability.definition.name, 'en'),
    )
  if (resident.length === 0) return ''
  const lines = resident.map(tool => {
    const def = tool.availability.definition
    const cmds =
      'commands' in def && Array.isArray(def.commands) && def.commands.length > 0
        ? ` (${def.commands.map(cmd => cmd.name).join(', ')})`
        : ''
    return `- ${def.name}${cmds}: ${firstSentenceOf(def.description)}`
  })
  return `Backend worker tools bound on this session:\n${lines.join('\n')}`
}

export const NOTHING_TOLD: OpeningHandover = Object.freeze({
  folds: new Set<never>(),
  doing: null,
  earlier: () => '',
})

const visibleOf = (messages: readonly ProjectedMessage[]): readonly VisibleHistoryEntry[] =>
  messages.map(({ entry, seq, message, delivered }) => ({
    ref: entry,
    sequence: String(seq),
    message,
    represented: [],
    ...(delivered === undefined ? {} : { delivered }),
  }))

/** The count of a live model by Model itself; while Model cannot count, no opening is prepared. */
export function openingMeasureOf<P>(
  lives: () => Pick<ModelLivePreparation<P>, 'measure'> | undefined,
): OpeningPreparationParts<P>['measure'] {
  return (access, route) => async texts => {
    const live = lives()
    if (live === undefined) return fail(unavailable('live-preparation-absent', 'model'))
    const counted = await live.measure({ ...access, model: route, texts })
    return 'ok' in counted ? succeed(counted.ok) : fail(failureOfModel(counted.failure))
  }
}

/** An opening names no model of the session and declares no tool: those groups are not read. */
export const OPENING_ENDS: Pick<StagedGroups<unknown>, 'model' | 'tools'> = Object.freeze({
  model: { kind: 'unavailable', diagnostic: 'an opening goes to the live model it names' },
  tools: { kind: 'unavailable', diagnostic: 'an opening declares no tool' },
})

export type OpeningPreparationParts<P> = Readonly<{
  closed(): boolean
  parts: ContextHolderParts<P>
  materials: ContextMaterials
  tools?: ToolsSource<P>
  /** The count of the live model named, in its own tokens. */
  measure(access: Access<P>, route: string): OpeningMeasure<Failure>
  handover(history: readonly VisibleHistoryEntry[]): OpeningHandover
  groups(input: Input<P>, history: HistoryEvidence): Promise<Answer<StagedGroups<P>>>
  staged<T>(
    tenant: string,
    access: Access<P>,
    target: ContextTarget,
    call: AssemblyCall<P>,
    groups: StagedGroups<P>,
    run: (operations: AssemblyOperations<P>) => Promise<Answer<T>>,
  ): Promise<Answer<T>>
}>

/** A refusal of access stays a failure; anything else that keeps an opening from being read makes it unavailable. */
function unread(failure: Failure) {
  if (failure.kind === 'denied') return fail(failure)
  const reason =
    failure.kind === 'unavailable'
      ? `${failure.owner}: ${failure.diagnostic}`
      : failure.kind === 'invalid'
        ? `${failure.field}: ${failure.reason}`
        : failure.kind
  return succeed<Opening>({ kind: 'unavailable', reason })
}

function ready(view: OpeningFit, record: DurableEvidence, projected: string): Opening {
  const { history, measurement, instructions, placeholders } = view.coverage
  const combined =
    projected === ''
      ? view.instructions
      : view.instructions === ''
        ? projected
        : `${view.instructions}${OPENING_INSTRUCTIONS_JOINT}${projected}`
  return {
    kind: 'ready',
    instructions: combined,
    history: view.history,
    shorter: view.shorter,
    coverage: {
      history: {
        epoch: history.epoch,
        read: history.read,
        dropped: history.dropped,
        delivered: history.delivered,
        tokens: history.tokens,
      },
      measurement,
      instructions,
      placeholders,
      record,
    },
  }
}

async function readProjectedTools<P>(
  tools: ToolsSource<P> | undefined,
  access: Access<P>,
  conditions: Input<P>['conditions'],
): Promise<Readonly<{ denied: true }> | Readonly<{ denied: false; text: string }>> {
  const bound = tools ? await tools({ access, conditions }) : null
  if (bound?.kind === 'denied') return { denied: true }
  return { denied: false, text: bound?.kind === 'value' ? describeBoundTools(bound.value) : '' }
}

export function createOpeningPreparation<P>(
  given: OpeningPreparationParts<P>,
): RequestPreparation<P>['prepareOpening'] {
  const denied = { kind: 'denied', action: 'prepare-opening' } as const
  return async input => {
    if (given.closed()) return fail(unavailable('agent-context-closed'))
    const access: Access<P> = { principal: input.principal, tenant: input.tenant }
    const tenant = tenantText(input.tenant)
    if (tenant === null) return fail(denied)
    const resolved = await given.parts.resolveHistory({ access, evidence: input.history })
    if (resolved.kind !== 'value')
      return unread(failureOfRead(resolved, 'history-holder', 'prepare-opening'))
    const target = resolved.value.target
    if (tenantText(target.tenant) !== tenant) return fail(denied)
    const candidate = decodeCandidateRef(input.action)
    const position = decodePositionRef(`position_${digest(input.position)}`)
    if ('failure' in candidate)
      return fail({ kind: 'invalid', field: 'action', reason: candidate.failure.reason })
    if ('failure' in position)
      return fail({ kind: 'invalid', field: 'position', reason: position.failure.reason })
    const groups = await given.groups(input, resolved.value)
    if ('failure' in groups) return unread(groups.failure)
    const projectedRead = await readProjectedTools(given.tools, access, input.conditions)
    if (projectedRead.denied) return fail(denied)
    const projected = projectedRead.text
    const own =
      projected === ''
        ? input.instructions
        : `${projected}${OPENING_INSTRUCTIONS_JOINT}${input.instructions}`
    const call = {
      access,
      candidate: candidate.ok,
      position: position.ok,
      purpose: 'main' as const,
    }
    const place = placeOf(tenant, target, input.advance)
    const request = {
      recipient: input.recipient,
      instructions: { own, joint: OPENING_INSTRUCTIONS_JOINT },
    }
    const view = await given.staged(tenant, access, target, call, groups.ok, async operations => {
      const read = await operations.open(call)
      return 'kind' in read ? { failure: failureOfAssembly(read) } : { ok: read }
    })
    if ('failure' in view) return unread(view.failure)
    const measure = given.measure(access, input.recipient.route)
    const fitted = await fitOpening(
      view.ok,
      request,
      measure,
      given.handover(visibleOf(view.ok.messages)),
    )
    if ('failure' in fitted) return unread(fitted.failure)
    const record = given.materials.mint('coverage', place, fitted.ok.coverage)
    return succeed(ready(fitted.ok, record, projected))
  }
}
