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
import { encodeFoldedState, gatherFold, writeFold } from './folded-encoder.ts'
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
  /** The most tokens the history may take after the compaction. What stands before it is not in the hands of a compaction. */
  ceiling: number
  byRef: ReadonlyMap<string, VisibleHistoryEntry>
  /** What comes after the covered prefix: it stays as it is. */
  after: readonly Message[]
}>

async function execute<P>(
  options: DefaultCompactionOptions<P>,
  request: CompactionRequest,
  generation: ReturnType<typeof compactionGeneration>,
  access: Access<P>,
  configuration: StateFoldedWzConfiguration,
): CompactionReply<CompactionExecution> {
  const { history, target } = request.input
  const windowTokens = Number(BigInt(target.profile.profile.definition.context.window.provided))
  const byRef = new Map(history.entries.map(entry => [entry.ref, entry] as const))
  const context: ExecutionContext<P> = {
    options,
    request,
    generation,
    access,
    configuration,
    windowTokens,
    ceiling: Math.floor((windowTokens * configuration.postCompactionMaxPercent) / 100),
    byRef,
    after: history.logOrder
      .slice(coverablePrefix(history).length)
      .flatMap(ref => byRef.get(ref)?.represented ?? []),
  }
  const standing = await measureHistory(context, context.after)
  if ('failure' in standing) return settledOr(standing)
  let available = context.ceiling - standing.ok
  let kept = 1
  for (let attempt = 0; attempt < 3 && available > 0; attempt += 1) {
    const planned = await planFoldedCompaction(
      request.input,
      async messages => {
        const measured = await measureHistory(context, messages)
        return 'failure' in measured ? measured : succeed(BigInt(measured.ok))
      },
      configuration,
      available * kept,
    )
    if ('failure' in planned) return settledOr(planned)
    if (planned.ok.kind !== 'planned') return succeed(terminal(planned.ok))
    const plan = planned.ok
    const prepared = prepareFold(context, plan)
    const progress = foldProgressOf(prepared.summarized, windowTokens)
    const reading = handoffAdvice(history, progress, windowTokens, configuration)
    if (reading !== null) return handoff(context, prepared, reading, progress)
    const folded = await foldWithin(context, prepared, progress, {
      limit: available + standing.ok,
      room: available - Number(plan.retainedTokens),
    })
    if (folded.kind === 'done') return folded.reply
    if (folded.kind === 'no-room') kept *= 0.5
    else available = Math.floor(available * 0.7)
  }
  return succeed(
    terminal({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'the compacted history exceeds the frozen target',
    }),
  )
}

/** The outcome a failure ends the task with, or the failure itself where the task stays open. */
function settledOr(failed: Readonly<{ failure: CompactionFailure }>): Reply {
  const settled = ended(failed.failure)
  return settled === null ? failed : succeed(settled)
}

/** The tokens of messages alone, as the model counts them: the system prompt and the tools are left out. */
async function measureHistory<P>(
  context: ExecutionContext<P>,
  messages: readonly Message[],
): CompactionReply<number> {
  if (messages.length === 0) return succeed(0)
  const checks = await measured(context, messages, false)
  return 'failure' in checks ? checks : succeed(Number(inputTokens(checks.ok)))
}

function measured<P>(context: ExecutionContext<P>, messages: readonly Message[], frame: boolean) {
  const { input } = context.request
  return measureDefaultInput(
    context.options.resources,
    context.access,
    input,
    assembledFor(input, messages, frame),
    'unfinished',
  )
}

/** Whether the whole request with these messages keeps the limits of the model and the goals it was frozen with. */
async function requestFits<P>(
  context: ExecutionContext<P>,
  messages: readonly Message[],
): CompactionReply<boolean> {
  const checks = await measured(context, messages, true)
  return 'failure' in checks ? checks : succeed(fits(context.request.input, checks.ok, true))
}

type Reply = Awaited<CompactionReply<CompactionExecution>>
type Attempt =
  | Readonly<{ kind: 'done'; reply: Reply }>
  /** The folded text does not fit beside what is kept: less of it is to be kept. */
  | Readonly<{ kind: 'no-room' }>
  /** The request is over a limit of the model: the history is to take less in all. */
  | Readonly<{ kind: 'over-limit' }>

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

/** Under this part of its limit a history that left material out is written once more, with more room. */
const FILLED = 0.9
const LEAST_ROOM = 120

type FoldRoom = Readonly<{
  /** The most tokens the whole history may take. */
  limit: number
  /** What of them is left for the folded text. */
  room: number
}>

/** Writes the fold into its room. The budget of the writer is an estimate, so what the model counts corrects it. */
async function foldWithin<P>(
  context: ExecutionContext<P>,
  { plan, summarized }: PreparedFold,
  progress: FoldMeta,
  { limit, room }: FoldRoom,
): Promise<Attempt> {
  const material = gatherFold({
    input: context.request.input,
    summarized,
    kind: 'compaction',
    genre: plan.genre,
    configuration: context.configuration,
    meta: progress,
  })
  const retained = plan.retained.flatMap(ref => context.byRef.get(ref)?.represented ?? [])
  let written: Readonly<{ message: CompactionMessage; messages: readonly Message[] }> | null = null
  let budget = room
  for (let attempt = 0; attempt < 3 && budget >= LEAST_ROOM; attempt += 1) {
    const { text, whole } = writeFold(material, Math.floor(budget))
    const message = foldedMessageOf(context, plan, text)
    if ('kind' in message) return message
    const messages = [...retained, message, ...context.after]
    const counted = await measureHistory(context, messages)
    if ('failure' in counted) return { kind: 'done', reply: settledOr(counted) }
    const taken = Math.max(1, counted.ok - (limit - room))
    const over = counted.ok > limit
    if (over && written !== null) break
    if (!over) {
      const enough = whole || written !== null || counted.ok >= limit * FILLED
      written = { message, messages }
      if (enough) break
    }
    budget *= (room / taken) * 0.96
  }
  if (written === null) return { kind: 'no-room' }
  const fit = await requestFits(context, written.messages)
  if ('failure' in fit) return { kind: 'done', reply: settledOr(fit) }
  return fit.ok
    ? {
        kind: 'done',
        reply: succeed(terminal({ kind: 'completed', message: written.message })),
      }
    : { kind: 'over-limit' }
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
    const counted = await measureHistory(context, [message.ok])
    if ('failure' in counted) return settledOr(counted)
    if (counted.ok <= context.ceiling) {
      const fit = await requestFits(context, [message.ok])
      if ('failure' in fit) return settledOr(fit)
      const baton: CompactionBaton = { text, archive, originChain: chain, diagnostic }
      if (fit.ok) return succeed(terminal({ kind: 'handoff-advised', baton, diagnostic }))
    }
    budget = Math.floor(budget * Math.min(0.7, (context.ceiling / counted.ok) * 0.95))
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
