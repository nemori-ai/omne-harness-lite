import {
  compactionGeneration,
  coverablePrefix,
  type Access,
  type CompactionBaton,
  type CompactionFailure,
  type CompactionOutcome,
  type CompactionReply,
  type CompactionRequest,
  type VisibleHistoryEntry,
} from '@omne-harness/agent-contract'
import { tenantEquals } from '@omne-harness/legal-identity'
import {
  judgeCompaction,
  judgeMessage,
  type CompactionContext,
  type Message,
  type RecordEntryRef,
} from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
import type { ModelRequestPreparation } from '@omne-harness/model-contract/provider'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonical } from './evidence.ts'
import type { CompactionExecution, CompactionExecutor, CompactionStore } from './provider.ts'
import { refusalOutcome } from './default-failures.ts'
import { encodeFoldCheckpoint, readFoldCheckpoint } from './default-state.ts'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  isDefaultCompactionConfiguration,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import { assembledFor, fits, inputTokens, measureDefaultInput } from './default-measurement.ts'
import { foldEntriesOf, type FoldEntry } from './folded-entries.ts'
import { estimateTokens } from './folded-text.ts'
import { planFoldedCompaction, type FoldedPlan } from './folded-plan.ts'
import {
  advanceFoldProgress,
  readPriorFoldState,
  sensorReadingOf,
  type FoldMeta,
} from './folded-progress.ts'
import { encodeFoldedState } from './folded-encoder.ts'
import type { OnlineHandoffSensorReading } from './handoff-sensor.ts'

export type SummaryCompletionInput<P> = Omit<M.AckInput<P>, 'operation'> &
  Readonly<{ consumer: M.ConsumerRef; reference: M.ModelInvocationRef }>
export type DefaultCompactionExecutor<P> = CompactionExecutor &
  Readonly<{
    initialState: string
    verifyCompletion(input: SummaryCompletionInput<P>): M.Reply<M.DurableEvidence>
  }>
export type DefaultCompactionOptions<P> = Readonly<{
  configuration?: StateFoldedWzConfiguration
  store: CompactionStore
  resources: M.ModelPreparationResources<P>
  access(request: CompactionRequest): CompactionReply<Access<P>>
  model?: M.ModelRuntime<P>
  requests?: ModelRequestPreparation<P>
}>

type SummaryOutcome = Exclude<CompactionOutcome, { kind: 'cancelled' }>

const terminal = (outcome: SummaryOutcome): CompactionExecution => ({
  phase: 'terminal',
  outcome,
  physical: 'settled',
})

const ended = (failure: CompactionFailure) => {
  const outcome = refusalOutcome(failure)
  return outcome === null ? null : terminal(outcome)
}

export function createDefaultCompactionExecutor<P>(
  options: DefaultCompactionOptions<P>,
): DefaultCompactionExecutor<P> {
  const configuration = options.configuration ?? DEFAULT_COMPACTION_CONFIGURATION
  if (!isDefaultCompactionConfiguration(configuration))
    throw new TypeError('invalid default compaction configuration')
  return {
    initialState: encodeFoldCheckpoint(configuration),
    advance: request => runFolded(options, request, compactionGeneration(request.ref)),
    cancel: async () => succeed('settled'),
    verifyCompletion: async () =>
      fail<M.ModelFailure>({
        kind: 'handoff-invalid',
        reason: 'default compaction makes no model calls',
      }),
  }
}

async function runFolded<P>(
  options: DefaultCompactionOptions<P>,
  request: CompactionRequest,
  generation: ReturnType<typeof compactionGeneration>,
): CompactionReply<CompactionExecution> {
  const found = await options.store.read(request.ref)
  if ('failure' in found) return found
  if (found.ok === null) return fail({ kind: 'not-found' })
  const record = found.ok
  if (canonical(record.state.ref) !== canonical(request.ref))
    return fail({ kind: 'conflict', ref: request.ref })
  if (record.execution === null)
    return fail({
      kind: 'invalid',
      field: 'execution',
      reason: 'missing default compaction checkpoint',
    })
  const checkpoint = readFoldCheckpoint(record.execution)
  if ('failure' in checkpoint) return checkpoint
  if (record.cancellation !== null)
    return succeed(
      terminal({
        kind: 'failed',
        reason: 'execution-failed',
        diagnostic: 'cancelled before compaction execution',
      }),
    )
  const acquired = await options.access(request)
  if ('failure' in acquired) return acquired
  if (!tenantEquals(acquired.ok.tenant, request.ref.tenant))
    return fail({ kind: 'denied', action: 'compaction-tenant' })
  return execute(options, request, generation, acquired.ok, checkpoint.ok)
}

type ExecutionContext<P> = Readonly<{
  options: DefaultCompactionOptions<P>
  request: CompactionRequest
  generation: ReturnType<typeof compactionGeneration>
  access: Access<P>
  configuration: StateFoldedWzConfiguration
  windowTokens: number
  allowedTotal: number
  byRef: ReadonlyMap<string, VisibleHistoryEntry>
  measureRetained(messages: readonly Message[]): CompactionReply<bigint>
}>

async function execute<P>(
  options: DefaultCompactionOptions<P>,
  request: CompactionRequest,
  generation: ReturnType<typeof compactionGeneration>,
  access: Access<P>,
  configuration: StateFoldedWzConfiguration,
): CompactionReply<CompactionExecution> {
  const input = request.input
  const windowTokens = Number(
    BigInt(input.target.profile.profile.definition.context.window.provided),
  )
  const allowedTotal = Math.floor((windowTokens * configuration.postCompactionMaxPercent) / 100)
  const byRef = new Map(input.history.entries.map(entry => [entry.ref, entry] as const))
  const measureRetained = async (messages: readonly Message[]) => {
    if (messages.length === 0) return succeed(0n)
    const measured = await measureDefaultInput(
      options.resources,
      access,
      input,
      assembledFor(input, messages, false),
      'unfinished',
    )
    return 'failure' in measured ? measured : succeed(inputTokens(measured.ok))
  }
  const context: ExecutionContext<P> = {
    options,
    request,
    generation,
    access,
    configuration,
    windowTokens,
    allowedTotal,
    byRef,
    measureRetained,
  }
  let retainScale = 1
  let textScale = 1
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const planned = await planFoldedCompaction(input, measureRetained, configuration, retainScale)
    if ('failure' in planned) {
      const endedOutcome = ended(planned.failure)
      return endedOutcome === null ? planned : succeed(endedOutcome)
    }
    if (planned.ok.kind !== 'planned') return succeed(terminal(planned.ok))
    const plan = planned.ok
    const prepared = prepareFold(context, plan)
    const { summarized } = prepared
    const history = input.history
    const prior = readPriorFoldState(summarized)
    const previous: FoldMeta = prior.meta ?? { epoch: prior.blocks, inv: 0, mut: 0, dup: 0 }
    const progress = advanceFoldProgress(previous, summarized, windowTokens)
    const guard =
      history.canHandoff === true &&
      history.base.kind === 'previous' &&
      history.protected.length === 0 &&
      history.barriers.length === 0
    if (guard) {
      const reading = sensorReadingOf({ progress, windowTokens, configuration })
      if (reading.verdict === 'handoff-advised')
        return handoff(context, prepared, reading, progress)
    }
    const frameEstimate = estimateTokens(JSON.stringify(input.frame))
    const textBudget = Math.max(
      120,
      Math.floor((allowedTotal - Number(plan.retainedTokens) - frameEstimate - 200) * textScale),
    )
    const text = encodeFoldedState({
      input,
      summarized,
      kind: 'compaction',
      genre: plan.genre,
      configuration,
      budgetTokens: textBudget,
      meta: progress,
    })
    const judged = judgeMessage({
      id: input.outputMessageId,
      role: 'compaction',
      blocks: [
        {
          kind: 'text',
          id: 'folded-state',
          visibility: { toModel: true, toHuman: true },
          text,
        },
      ],
      covers: { from: history.origin, to: plan.coverTo },
      retained: plan.retained,
      derivation: generation,
    })
    if ('rejected' in judged || judged.ok.role !== 'compaction') {
      const reason = 'rejected' in judged ? judged.rejected : 'role'
      return succeed(
        terminal({
          kind: 'failed',
          reason: 'invalid-output',
          diagnostic: `folded compaction message rejected: ${reason}`,
        }),
      )
    }
    const message = judged.ok
    const contextWindow = compactionContextOf(input, plan.coverTo, byRef)
    const checked = judgeCompaction(message, contextWindow)
    if ('rejected' in checked)
      return succeed(
        terminal({
          kind: 'failed',
          reason: 'invalid-output',
          diagnostic: `judgeCompaction: ${checked.rejected}`,
        }),
      )
    const retainedMessages = plan.retained.flatMap(ref => byRef.get(ref)?.represented ?? [])
    const afterIndex = history.logOrder.indexOf(plan.coverTo) + 1
    const afterMessages = history.logOrder
      .slice(afterIndex)
      .flatMap(ref => byRef.get(ref)?.represented ?? [])
    const fit = await measureFinal(context, [...retainedMessages, message, ...afterMessages])
    if (!('kind' in fit)) return fit
    if (fit.kind === 'fits') return succeed(terminal({ kind: 'completed', message }))
    retainScale *= fit.scale
    textScale *= fit.scale
  }
  return succeed(
    terminal({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'compacted whole request exceeds the frozen target',
    }),
  )
}

type FinalFit = Readonly<{ kind: 'fits' }> | Readonly<{ kind: 'shrink'; scale: number }>

async function measureFinal<P>(
  context: ExecutionContext<P>,
  messages: readonly Message[],
): Promise<FinalFit | Awaited<CompactionReply<CompactionExecution>>> {
  const input = context.request.input
  const measured = await measureDefaultInput(
    context.options.resources,
    context.access,
    input,
    assembledFor(input, messages, true),
    'unfinished',
  )
  if ('failure' in measured) {
    const endedOutcome = ended(measured.failure)
    return endedOutcome === null ? measured : succeed(endedOutcome)
  }
  const tokens = inputTokens(measured.ok)
  if (fits(input, measured.ok, true) && tokens <= BigInt(context.allowedTotal))
    return { kind: 'fits' }
  const ratio = context.allowedTotal / Math.max(1, Number(tokens))
  return { kind: 'shrink', scale: Math.min(0.95, ratio * 0.95) }
}

type PreparedFold = Readonly<{
  kind: 'compact'
  plan: FoldedPlan
  summarized: readonly FoldEntry[]
}>

function prepareFold<P>(context: ExecutionContext<P>, plan: FoldedPlan): PreparedFold {
  const history = context.request.input.history
  const covered = new Set(coverablePrefix(history))
  const retained = new Set(plan.retained)
  const summarizedVisible = history.logOrder
    .filter(ref => covered.has(ref) && !retained.has(ref))
    .map(ref => context.byRef.get(ref))
    .filter((entry): entry is VisibleHistoryEntry => entry !== undefined)
  const summarized = foldEntriesOf(summarizedVisible, history.logOrder)
  return { kind: 'compact', plan, summarized }
}

function compactionContextOf(
  input: CompactionRequest['input'],
  coverTo: RecordEntryRef,
  byRef: ReadonlyMap<string, VisibleHistoryEntry>,
): CompactionContext {
  const history = input.history
  const end = history.logOrder.indexOf(coverTo) + 1
  const ordered = history.logOrder.map(ref => ({
    ref,
    message: byRef.get(ref)?.message ?? null,
  }))
  return {
    origin: history.origin,
    base: history.base,
    covered: ordered.slice(0, end),
    after: ordered.slice(end),
    open: [...history.protected, ...history.barriers],
  }
}

function batonMessage(input: CompactionRequest['input'], text: string) {
  return judgeMessage({
    id: input.outputMessageId,
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: 'continuity-baton',
        visibility: { toModel: true, toHuman: true },
        text,
      },
    ],
  })
}

async function handoff<P>(
  context: ExecutionContext<P>,
  prepared: PreparedFold | { kind: 'handoff' },
  reading?: OnlineHandoffSensorReading,
  progress?: FoldMeta,
): Promise<Awaited<CompactionReply<CompactionExecution>>> {
  const input = context.request.input
  const history = input.history
  const archive = history.archive ?? null
  const chain = [...(history.originChain ?? []), ...(archive === null ? [] : [archive])]
  const diagnostic =
    reading === undefined || progress === undefined
      ? 'degradation-sensor'
      : `${reading.dominantReason}(D=${reading.estimatedDistortion.toFixed(3)},k=${progress.epoch})`
  const covered = new Set(coverablePrefix(history))
  const visible = history.logOrder
    .filter(ref => covered.has(ref))
    .map(ref => context.byRef.get(ref))
    .filter((entry): entry is VisibleHistoryEntry => entry !== undefined)
  const batonEntries = foldEntriesOf(visible, history.logOrder)
  const plan = prepared.kind === 'compact' ? prepared.plan : null
  const genre = plan?.genre ?? 'trajectory'
  let budget = Math.min(68000, Math.floor(context.windowTokens * 0.082))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const provisional: FoldMeta = { epoch: 0, inv: 0, mut: 0, dup: 0 }
    const draft = encodeFoldedState({
      input,
      summarized: batonEntries,
      kind: 'baton',
      genre,
      configuration: context.configuration,
      budgetTokens: budget,
      meta: provisional,
      diagnostic,
    })
    const batonTokens = estimateTokens(draft)
    const meta: FoldMeta = {
      epoch: 0,
      inv: Math.min(9000, Math.floor(batonTokens * 0.35)),
      mut: Math.min(6000, Math.floor(batonTokens * 0.25)),
      dup: 0,
    }
    const text = encodeFoldedState({
      input,
      summarized: batonEntries,
      kind: 'baton',
      genre,
      configuration: context.configuration,
      budgetTokens: budget,
      meta,
      diagnostic,
    })
    const baton: CompactionBaton = { text, archive, originChain: chain, diagnostic }
    const message = batonMessage(input, text)
    if ('rejected' in message)
      return succeed(
        terminal({
          kind: 'failed',
          reason: 'invalid-output',
          diagnostic: `baton message rejected: ${message.rejected}`,
        }),
      )
    const fit = await measureFinal(context, [message.ok])
    if (!('kind' in fit)) return fit
    if (fit.kind === 'fits')
      return succeed(terminal({ kind: 'handoff-advised', baton, diagnostic }))
    budget = Math.floor(budget * fit.scale)
    if (budget < 80) break
  }
  return succeed(
    terminal({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'the continuity handoff baton exceeds the frozen target',
    }),
  )
}
