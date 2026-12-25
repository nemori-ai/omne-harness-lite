import {
  OPENING_INSTRUCTIONS_JOINT,
  type Failure,
  type InstructionSection,
  type Opening,
  type RequestPreparation,
} from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  decodeCandidateRef,
  decodePositionRef,
  type Access,
  type AssemblyCall,
  type AssemblyOperations,
  type ContextTarget,
  type DurableEvidence,
  type HistoryEvidence,
  type OpeningView,
  type ToolAdoption,
} from '@omne-harness/request-context-contract'
import type { ContextHolderParts } from '@omne-harness/request-context-cordis-contract'
import { placeOf, type ContextMaterials } from './materials.ts'
import { digest, tenantText } from './records.ts'
import type { StagedGroups } from './staging.ts'
import {
  failureOfAssembly,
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

const WORKER_MECHANICS: ReadonlySet<string> = new Set([
  'understanding the task',
  'understanding the code',
  'doing the work',
  'changing the code',
  'working with tools and skills',
  'evidence',
])

/** The text without its parts under a first-level heading that says how a worker works. A heading inside a fence is text. */
function withoutMechanics(text: string): string {
  let kept = true
  let fence: string | undefined
  const lines = text.split('\n')
  const left = lines.filter(line => {
    const mark = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
    if (fence !== undefined) {
      if (mark?.startsWith(fence) === true) fence = undefined
      return kept
    }
    fence = mark
    const heading = /^# +(.+?)[ #]*$/u.exec(line)?.[1]
    if (heading !== undefined) kept = !WORKER_MECHANICS.has(heading.toLowerCase())
    return kept
  })
  return left.length === lines.length ? text : left.join('\n').trimEnd()
}

export function openingDefinitionSections(
  sections: readonly InstructionSection[],
): readonly InstructionSection[] {
  return sections
    .map(({ id, text }) => ({ id, text: withoutMechanics(text) }))
    .filter(({ text }) => text !== '')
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

function ready(view: OpeningView, record: DurableEvidence, projected: string): Opening {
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
    history: view.history.map(({ role, text }) => ({ role, text })),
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
    const answer = await given.staged(tenant, access, target, call, groups.ok, async operations => {
      const view = await operations.open(call, request)
      if ('kind' in view) return { failure: failureOfAssembly(view) }
      return { ok: ready(view, given.materials.mint('coverage', place, view.coverage), projected) }
    })
    return 'ok' in answer ? succeed(answer.ok) : unread(answer.failure)
  }
}
