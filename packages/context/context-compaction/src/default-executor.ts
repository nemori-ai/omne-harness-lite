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
  type CompactionMessage,
  type Message,
  type RecordEntryRef,
} from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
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
  const loaded = await checkpointOf(options, request)
  if ('failure' in loaded) return loaded
  const { record, configuration } = loaded.ok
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
  return execute(options, request, generation, acquired.ok, configuration)
}

async function recordOf<P>(options: DefaultCompactionOptions<P>, request: CompactionRequest) {
  const found = await options.store.read(request.ref)
  if ('failure' in found) return found
  if (found.ok === null) return fail({ kind: 'not-found' as const })
  if (canonical(found.ok.state.ref) !== canonical(request.ref))
    return fail({ kind: 'conflict' as const, ref: request.ref })
  return succeed(found.ok)
}

async function checkpointOf<P>(options: DefaultCompactionOptions<P>, request: CompactionRequest) {
  const read = await recordOf(options, request)
  if ('failure' in read) return read
  const record = read.ok
  if (record.execution === null)
    return fail({
      kind: 'invalid' as const,
      field: 'execution',
      reason: 'missing default compaction checkpoint',
    })
  const checkpoint = readFoldCheckpoint(record.execution)
  return 'failure' in checkpoint ? checkpoint : succeed({ record, configuration: checkpoint.ok })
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
    const progress = foldProgressOf(prepared.summarized, windowTokens)
    const reading = handoffAdvice(input.history, progress, windowTokens, configuration)
    if (reading !== null) return handoff(context, prepared, reading, progress)
    const attempted = await compactOnce(context, plan, prepared.summarized, progress, textScale)
    if (attempted.kind === 'done') return attempted.reply
    retainScale *= attempted.scale
    textScale *= attempted.scale
  }
  return succeed(
    terminal({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'compacted whole request exceeds the frozen target',
    }),
  )
}

type Reply = Awaited<CompactionReply<CompactionExecution>>
type Attempt =
  | Readonly<{ kind: 'done'; reply: Reply }>
  | Readonly<{ kind: 'shrink'; scale: number }>

function foldProgressOf(summarized: readonly FoldEntry[], windowTokens: number): FoldMeta {
  const prior = readPriorFoldState(summarized)
  const previous: FoldMeta = prior.meta ?? { epoch: prior.blocks, inv: 0, mut: 0, dup: 0 }
  return advanceFoldProgress(previous, summarized, windowTokens)
}

/** The sensor reading that advises a handoff, or null; only a compacted history free to hand off is read. */
export function handoffAdvice(
  history: CompactionRequest['input']['history'],
  progress: FoldMeta,
  windowTokens: number,
  configuration: StateFoldedWzConfiguration,
): OnlineHandoffSensorReading | null {
  if (history.canHandoff !== true || history.base.kind !== 'previous') return null
  if (history.protected.length > 0 || history.barriers.length > 0) return null
  const reading = sensorReadingOf({ progress, windowTokens, configuration })
  return reading.verdict === 'handoff-advised' ? reading : null
}

const invalidReply = (diagnostic: string): Reply =>
  succeed(terminal({ kind: 'failed', reason: 'invalid-output', diagnostic }))
const invalidOutput = (diagnostic: string): Attempt => ({
  kind: 'done',
  reply: invalidReply(diagnostic),
})

function foldedMessageOf<P>(
  context: ExecutionContext<P>,
  plan: FoldedPlan,
  text: string,
): CompactionMessage | Attempt {
  const input = context.request.input
  const judged = judgeMessage({
    id: input.outputMessageId,
    role: 'compaction',
    blocks: [
      { kind: 'text', id: 'folded-state', visibility: { toModel: true, toHuman: true }, text },
    ],
    covers: { from: input.history.origin, to: plan.coverTo },
    retained: plan.retained,
    derivation: context.generation,
  })
  if ('rejected' in judged)
    return invalidOutput(`folded compaction message rejected: ${judged.rejected}`)
  const message = judged.ok
  if (message.role !== 'compaction')
    return invalidOutput('folded compaction message rejected: role')
  const checked = judgeCompaction(message, compactionContextOf(input, plan.coverTo, context.byRef))
  return 'rejected' in checked ? invalidOutput(`judgeCompaction: ${checked.rejected}`) : message
}

/** One try at the folded compaction: it is done when it fits or cannot be made, and asks to shrink otherwise. */
async function compactOnce<P>(
  context: ExecutionContext<P>,
  plan: FoldedPlan,
  summarized: readonly FoldEntry[],
  progress: FoldMeta,
  textScale: number,
): Promise<Attempt> {
  const { input } = context.request
  const frameEstimate = estimateTokens(JSON.stringify(input.frame))
  const room = context.allowedTotal - Number(plan.retainedTokens) - frameEstimate - 200
  const text = encodeFoldedState({
    input,
    summarized,
    kind: 'compaction',
    genre: plan.genre,
    configuration: context.configuration,
    budgetTokens: Math.max(120, Math.floor(room * textScale)),
    meta: progress,
  })
  const message = foldedMessageOf(context, plan, text)
  if ('kind' in message) return message
  const represented = (ref: RecordEntryRef) => context.byRef.get(ref)?.represented ?? []
  const after = input.history.logOrder.slice(input.history.logOrder.indexOf(plan.coverTo) + 1)
  const messages = [...plan.retained.flatMap(represented), message, ...after.flatMap(represented)]
  const fit = await measureFinal(context, messages)
  if (!('kind' in fit)) return { kind: 'done', reply: fit }
  if (fit.kind === 'fits')
    return { kind: 'done', reply: succeed(terminal({ kind: 'completed', message })) }
  return { kind: 'shrink', scale: fit.scale }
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

export function handoffDiagnosticOf(
  reading?: OnlineHandoffSensorReading,
  progress?: FoldMeta,
): string {
  if (reading === undefined || progress === undefined) return 'degradation-sensor'
  return `${reading.dominantReason}(D=${reading.estimatedDistortion.toFixed(3)},k=${progress.epoch})`
}

const batonMetaOf = (batonTokens: number): FoldMeta => ({
  epoch: 0,
  inv: Math.min(9000, Math.floor(batonTokens * 0.35)),
  mut: Math.min(6000, Math.floor(batonTokens * 0.25)),
  dup: 0,
})

function batonEntriesOf<P>(context: ExecutionContext<P>): readonly FoldEntry[] {
  const { history } = context.request.input
  const covered = new Set(coverablePrefix(history))
  const visible = history.logOrder
    .filter(ref => covered.has(ref))
    .map(ref => context.byRef.get(ref))
    .filter((entry): entry is VisibleHistoryEntry => entry !== undefined)
  return foldEntriesOf(visible, history.logOrder)
}

/** The baton text within a budget: drafted once to learn its size, then encoded with the meta of that size. */
function batonTextOf<P>(
  context: ExecutionContext<P>,
  entries: readonly FoldEntry[],
  genre: FoldedPlan['genre'],
  budget: number,
  diagnostic: string,
): string {
  const encode = (meta: FoldMeta) =>
    encodeFoldedState({
      input: context.request.input,
      summarized: entries,
      kind: 'baton',
      genre,
      configuration: context.configuration,
      budgetTokens: budget,
      meta,
      diagnostic,
    })
  return encode(batonMetaOf(estimateTokens(encode({ epoch: 0, inv: 0, mut: 0, dup: 0 }))))
}

const ancestorOf = (archive: string | null): readonly string[] =>
  archive === null ? [] : [archive]
const genreOf = (prepared: PreparedFold | { kind: 'handoff' }): FoldedPlan['genre'] =>
  prepared.kind === 'compact' ? prepared.plan.genre : 'trajectory'

async function handoff<P>(
  context: ExecutionContext<P>,
  prepared: PreparedFold | { kind: 'handoff' },
  reading?: OnlineHandoffSensorReading,
  progress?: FoldMeta,
): Promise<Reply> {
  const input = context.request.input
  const archive = input.history.archive ?? null
  const chain = [...(input.history.originChain ?? []), ...ancestorOf(archive)]
  const diagnostic = handoffDiagnosticOf(reading, progress)
  const entries = batonEntriesOf(context)
  const genre = genreOf(prepared)
  let budget = Math.min(68000, Math.floor(context.windowTokens * 0.082))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const text = batonTextOf(context, entries, genre, budget, diagnostic)
    const message = batonMessage(input, text)
    if ('rejected' in message) return invalidReply(`baton message rejected: ${message.rejected}`)
    const fit = await measureFinal(context, [message.ok])
    if (!('kind' in fit)) return fit
    const baton: CompactionBaton = { text, archive, originChain: chain, diagnostic }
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
