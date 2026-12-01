import {
  admissionPassageOf,
  foldLoopRecord,
  type LoopAct,
  nestedPositionOf,
  type Action,
  type ActionToolCall,
  type ActionQualification,
  type ActionQualificationRequest,
  type AgentActionQualification,
  type AgentLoopJournal,
  type ConsumerRef,
  type ExecutionSnapshot,
  type Failure,
  type LoopNested,
  type LoopRecordRead,
  type LoopRecordView,
  type NestedActionTarget,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import type { AgentDependencies } from './construction.ts'
import { canonical } from './canonical.ts'
import { askedAction } from './engine/model-call.ts'
import { originalOf } from './engine/nested-steps.ts'
import { conclusionsOf, effectOf, rewrittenArguments } from './engine/passes.ts'
import { loopConsumer, loopToolCall } from './engine/requests.ts'
import { readBatchToolCalls } from './action-source.ts'
import { freshChain } from './admission-chain.ts'
import { nestedVerdict, parentWaits } from './nested.ts'
import { toolConsumer } from './tool-calls.ts'

type Dependencies<P> = AgentDependencies<P, ContentBlock>
export type AgentActionQualificationSources<P> = Readonly<{
  journal: Pick<Dependencies<P>['journal'], 'load'>
  entries: Pick<Dependencies<P>['entries'], 'receivedOf'>
  materials: Pick<Dependencies<P>['materials'], 'read'>
  toolRequests?: Pick<NonNullable<Dependencies<P>['toolRequests']>, 'describe'> | undefined
  loops?: Pick<AgentLoopJournal<P>, 'loadLoop'> | undefined
}>
const unavailable = (): Outcome<never, Failure> =>
  fail({
    kind: 'unavailable',
    owner: 'agentActionQualification',
    diagnostic: 'The original action source is unavailable.',
  })
const denied = (): Outcome<never, Failure> => fail({ kind: 'denied', action: 'qualify-action' })
const same = (left: unknown, right: unknown) => canonical(left) === canonical(right)

function pendingAt<P>(action: Action, input: ActionQualificationRequest<P>): boolean {
  if (action.judgment.kind !== 'pending' && action.judgment.kind !== 'waiting') return false
  return (
    action.judgment.passage === input.passage &&
    action.effectiveArguments === input.effectiveArguments &&
    action.call === null
  )
}

/** The request names this execution as it is attached and running now. */
const live = <P>(snapshot: ExecutionSnapshot, input: ActionQualificationRequest<P>): boolean =>
  snapshot.execution === input.execution &&
  same(snapshot.executionAttachment, input.advance) &&
  ['advancing', 'reconciling', 'waiting'].includes(snapshot.state.kind)

/** AG-32: only under a waiting call of this batch, with no conclusion; a committed chain fixes its arguments. */
function nestedAction<P>(
  snapshot: ExecutionSnapshot,
  input: ActionQualificationRequest<P>,
  parent: Action['id'],
): Action | undefined {
  const { batch, passages } = snapshot.checkpoint
  if (!live(snapshot, input) || batch === null || !parentWaits(batch, parent)) return undefined
  const passage = admissionPassageOf(input.action)
  if ('failure' in passage || passage.ok !== input.passage) return undefined
  if (input.original.callId !== input.action) return undefined
  const action: Action = {
    id: input.action,
    original: { callId: input.action },
    effectiveArguments: input.effectiveArguments,
    call: null,
    judgment: { kind: 'pending', passage: input.passage },
  }
  const chain = passages.find(item => item.id === input.passage) ?? null
  if (chain === null) return action
  const asked = same(chain.input, freshChain(action, input.passage).input)
  return asked && nestedVerdict(chain) === null ? action : undefined
}

function currentAction<P>(
  snapshot: ExecutionSnapshot,
  input: ActionQualificationRequest<P>,
): Action | undefined {
  if (!live(snapshot, input)) return undefined
  const [action, ...duplicates] =
    snapshot.checkpoint.batch?.actions.filter(action => action.id === input.action) ?? []
  if (action === undefined || duplicates.length !== 0) return undefined
  return pendingAt(action, input) ? action : undefined
}

async function qualifyTool<P>(
  source: AgentActionQualificationSources<P>['toolRequests'],
  input: ActionQualificationRequest<P>,
  consumer: ConsumerRef,
  original: ActionToolCall,
): Promise<Outcome<ToolDefinition, Failure>> {
  if (source === undefined) return unavailable()
  const described = await source.describe({ ...input, original, consumer })
  if ('failure' in described) return described
  if (described.ok.kind !== 'tool' || !same(described.ok.definition.adoption, input.definition))
    return denied()
  return succeed(described.ok.definition)
}

type Fixed<P> = Omit<ActionQualificationRequest<P>, 'principal' | 'tenant'>

const observed = <P>(input: ActionQualificationRequest<P>, fixed: Fixed<P>, read: LoopRecordRead) =>
  succeed({
    version: 1,
    request: { ...fixed, tenant: input.tenant },
    agentDefinition: structuredClone(read.definition),
    revision: read.revision,
    history: structuredClone(read.history),
  } satisfies ActionQualification)

async function qualifyNested<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  record: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  position: LoopNested,
): Promise<Outcome<ActionQualification, Failure>> {
  const { read, view } = record
  const parent = view.acts.find(act => act.action === position.parent)
  const asked = read.entries.find(
    entry =>
      entry.kind === 'nested-asked' &&
      entry.parent === position.parent &&
      entry.ordinal === position.ordinal,
  )
  const before = view.passes.find(
    pass =>
      pass.call === position.call &&
      pass.point === 'before_action' &&
      pass.action === position.action,
  )
  if (position.verdict !== null || !parent?.sent || parent.slot !== null || parent.held)
    return denied()
  if (asked?.kind !== 'nested-asked' || before?.outcome !== 'go') return denied()
  const target = asked.request as NestedActionTarget
  const original = originalOf(position.action, target)
  if (
    original === null ||
    !same(original, fixed.original) ||
    target.arguments !== fixed.effectiveArguments ||
    !same(target.definition, fixed.definition)
  )
    return denied()
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, original)
  return 'failure' in described ? described : observed(input, fixed, read)
}

// A loop execution keeps no checkpoint: the action is one of a batch its record asked and judged no verdict for yet, a
// tool the decider called for itself, or a program's action at a position under a parent still out, not answered yet.
async function qualifyLoop<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
): Promise<Outcome<ActionQualification, Failure>> {
  if (sources.loops === undefined) return unavailable()
  const read = await sources.loops.loadLoop(input)
  if ('failure' in read) return read
  const folded = foldLoopRecord(read.ok.entries)
  if (!('ok' in folded)) return unavailable()
  const passage = admissionPassageOf(input.action)
  const live =
    folded.ok.state.kind === 'open' &&
    same(read.ok.executionAttachment, input.advance) &&
    'ok' in passage &&
    passage.ok === input.passage
  const nested = folded.ok.nested.find(item => item.action === input.action)
  if (live && nested !== undefined)
    return qualifyNested(sources, input, fixed, { read: read.ok, view: folded.ok }, nested)
  const act = folded.ok.acts.find(item => item.action === input.action)
  const asked =
    act === undefined
      ? folded.ok.calls.find(
          call =>
            call.kind === 'asked' &&
            call.target.kind === 'tool' &&
            call.target.action === input.action,
        )
      : folded.ok.calls[act.call - 1]
  if (!live || asked?.kind !== 'asked' || (act !== undefined && act.verdict !== null))
    return denied()
  const { target } = asked
  const index = folded.ok.acts.filter(item => item.call === asked.call).indexOf(act as LoopAct)
  const proposed =
    target.kind === 'act' ? await askedAction(sources, input, asked.request, index) : succeed(null)
  if ('failure' in proposed) return proposed
  const call =
    proposed.ok ?? (target.kind === 'tool' ? loopToolCall(asked.call, target, asked.request) : null)
  if (call === null || !same(call.original, fixed.original)) return denied()
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, call.original)
  if ('failure' in described) return described
  // The arguments admission judges are the ones the before-call pass left: recomputed from its recorded conclusions.
  const serves = act?.action ?? null
  const before = folded.ok.passes.find(
    pass => pass.call === asked.call && pass.point === 'before_action' && pass.action === serves,
  )
  if (before?.outcome !== 'go') return denied()
  const subject = {
    action: input.action,
    original: call.original,
    effectiveArguments: call.effectiveArguments,
    definition: described.ok,
    batch: target.kind === 'act' ? target.actions : [input.action],
  }
  const effect = effectOf(subject, conclusionsOf(read.ok.entries, before))
  if ((rewrittenArguments(effect) ?? call.effectiveArguments) !== fixed.effectiveArguments)
    return denied()
  return observed(input, fixed, read.ok)
}

const keepsNoCheckpoint = (failure: Failure): boolean =>
  failure.kind === 'invalid' && 'field' in failure && failure.field === 'execution'

export function createAgentActionQualification<P>(
  sources: AgentActionQualificationSources<P>,
): AgentActionQualification<P> {
  return {
    async qualify(raw) {
      try {
        const {
          principal,
          tenant,
          execution,
          action,
          passage,
          advance,
          original,
          effectiveArguments,
          definition,
        } = raw
        const fixed = structuredClone({
          execution,
          action,
          passage,
          advance,
          original,
          effectiveArguments,
          definition,
        })
        const input = { ...fixed, principal, tenant }
        const loaded = await sources.journal.load(input)
        if ('failure' in loaded)
          return keepsNoCheckpoint(loaded.failure)
            ? await qualifyLoop(sources, input, fixed)
            : loaded
        const place = nestedPositionOf(action)
        const current =
          place === null
            ? currentAction(loaded.ok, input)
            : nestedAction(loaded.ok, input, place.parent)
        const batch = loaded.ok.checkpoint.batch
        if (current === undefined || batch === null) return denied()
        // A nested call is not in the reply of the model: its request is what the program asked.
        const restored =
          place === null
            ? await readBatchToolCalls(sources, input, execution, loaded.ok.checkpoint.step, batch)
            : succeed(new Map([[fixed.original.callId, fixed.original]]))
        if ('failure' in restored) return restored
        const call = restored.ok.get(current.original.callId)
        if (call === undefined || !same(call, fixed.original)) return denied()
        const consumer = toolConsumer(execution, current)
        const described = await qualifyTool(sources.toolRequests, input, consumer, call)
        if ('failure' in described) return described
        const observation: ActionQualification = {
          version: 1,
          request: { ...fixed, tenant },
          agentDefinition: structuredClone(loaded.ok.checkpoint.definition),
          revision: loaded.ok.revision,
          history: structuredClone(loaded.ok.history),
        }
        return succeed(observation)
      } catch {
        return unavailable()
      }
    },
  }
}
