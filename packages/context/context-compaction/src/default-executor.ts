import {
  coverablePrefix,
  type Access,
  type CompactionBaton,
  type CompactionFailure,
  type CompactionInput,
  type CompactionOutcome,
  type CompactionReply,
  type CompactionRequest,
  type DurableEvidence,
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
  retainPercentOf,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import { assembledFor, fits, inputTokens, measureDefaultInput } from './default-measurement.ts'
import { foldEntriesOf, foldEntryOf, isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { entryTerms } from './folded-map.ts'
import { inStretches, stretches } from './stretches.ts'
import { messagesOf, planFoldedCompaction, type FoldedPlan } from './folded-plan.ts'
import { quoteLatest } from './folded-recent.ts'
import {
  advanceFoldProgress,
  readPriorFoldState,
  sensorReadingOf,
  type FoldMeta,
} from './folded-progress.ts'
import { gatherFold, writeFold } from './folded-encoder.ts'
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
    advance: (request, input, generation) => runFolded(options, request, input, generation),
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
  input: CompactionInput,
  generation: DurableEvidence,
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
  return execute({ options, input, generation, access: acquired.ok, configuration })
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

type Execution<P> = Readonly<{
  options: DefaultCompactionOptions<P>
  input: CompactionInput
  generation: DurableEvidence
  access: Access<P>
  configuration: StateFoldedWzConfiguration
}>

type ExecutionContext<P> = Execution<P> &
  Readonly<{
    windowTokens: number
    /** The most tokens the history may take after the compaction. What stands before it is not in the hands of a compaction. */
    ceiling: number
    byRef: ReadonlyMap<string, VisibleHistoryEntry>
    after: readonly Message[]
  }>

async function execute<P>(execution: Execution<P>): CompactionReply<CompactionExecution> {
  const { input, configuration } = execution
  const { history, target } = input
  const windowTokens = Number(BigInt(target.profile.profile.definition.context.window.provided))
  const byRef = new Map(history.entries.map(entry => [entry.ref, entry] as const))
  const context: ExecutionContext<P> = {
    ...execution,
    windowTokens,
    ceiling: Math.floor((windowTokens * configuration.postCompactionMaxPercent) / 100),
    byRef,
    after: history.logOrder
      .slice(coverablePrefix(history).length)
      .flatMap(ref => byRef.get(ref)?.represented ?? []),
  }
  await readThrough(input)
  const standing = await measureHistory(context, context.after)
  if ('failure' in standing) return settledOr(standing)
  let available = context.ceiling - standing.ok
  let kept = 1
  let failed = 'the compacted history'
  for (let attempt = 0; attempt < 3 && available > 0; attempt += 1) {
    const planned = await planFoldedCompaction(
      input,
      async messages => {
        const measured = await measureHistory(context, messages)
        return 'failure' in measured ? measured : succeed(BigInt(measured.ok))
      },
      configuration,
      { available, kept },
    )
    if ('failure' in planned) return settledOr(planned)
    if (planned.ok.kind !== 'planned') return succeed(terminal(planned.ok))
    const plan = planned.ok
    const summarized = coveredEntries(context, plan.retained)
    const progress = foldProgressOf(summarized, windowTokens)
    const reading = handoffAdvice(history, plan.genre, progress, windowTokens, configuration)
    const limit = available + standing.ok
    const folded =
      reading === null
        ? await foldWithin(context, { plan, summarized }, progress, {
            limit,
            room: available - Number(plan.retainedTokens),
          })
        : await handoffWithin(
            context,
            plan,
            { reading, epoch: progress.epoch },
            {
              limit,
              available: available * kept,
            },
          )
    if (folded.kind === 'done') return folded.reply
    if (folded.kind === 'no-room') kept *= 0.5
    else available = Math.floor(available * (reading === null ? 0.7 : 0.5))
    failed = reading === null ? 'the compacted history' : 'the continuity handoff baton'
  }
  return succeed(
    terminal({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: `${failed} exceeds the frozen target`,
    }),
  )
}

async function readThrough({ history }: CompactionInput): Promise<void> {
  const pause = stretches()
  const position = new Map(history.logOrder.map((ref, index) => [ref, index] as const))
  for (const entry of history.entries) {
    const folded = foldEntryOf(entry, position.get(entry.ref) ?? 0)
    if (!isPriorFolded(folded)) entryTerms(folded)
    await pause()
  }
}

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
  const { input } = context
  return measureDefaultInput(
    context.options.resources,
    context.access,
    input,
    assembledFor(input, messages, frame),
    'unfinished',
  )
}

async function requestFits<P>(
  context: ExecutionContext<P>,
  messages: readonly Message[],
): CompactionReply<boolean> {
  const checks = await measured(context, messages, true)
  return 'failure' in checks ? checks : succeed(fits(context.input, checks.ok, true))
}

type Reply = Awaited<CompactionReply<CompactionExecution>>
type Done = Readonly<{ kind: 'done'; reply: Reply }>
type Attempt = Done | Readonly<{ kind: 'no-room' }> | Readonly<{ kind: 'over-limit' }>

function foldProgressOf(summarized: readonly FoldEntry[], windowTokens: number): FoldMeta {
  const prior = readPriorFoldState(summarized)
  const previous: FoldMeta = prior.meta ?? { epoch: prior.blocks, inv: 0, mut: 0, dup: 0 }
  return advanceFoldProgress(previous, summarized, windowTokens)
}

/** The sensor reading that advises a handoff, or null; only a compacted history free to hand off is read. */
export function handoffAdvice(
  history: CompactionInput['history'],
  genre: FoldedPlan['genre'],
  progress: FoldMeta,
  windowTokens: number,
  configuration: StateFoldedWzConfiguration,
): OnlineHandoffSensorReading | null {
  if (history.canHandoff !== true || history.base.kind !== 'previous') return null
  if (history.protected.length > 0 || history.barriers.length > 0) return null
  const reading = sensorReadingOf({ genre, progress, windowTokens, configuration })
  return reading.verdict === 'handoff-advised' ? reading : null
}

const invalidReply = (diagnostic: string): Reply =>
  succeed(terminal({ kind: 'failed', reason: 'invalid-output', diagnostic }))
const invalidOutput = (diagnostic: string): Done => ({
  kind: 'done',
  reply: invalidReply(diagnostic),
})

function foldedMessageOf<P>(
  context: ExecutionContext<P>,
  plan: FoldedPlan,
  text: string,
): CompactionMessage | Done {
  const input = context.input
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

/** A text that left material out and takes less than this part of its room is written once more, with more of it. */
const FILLED = 0.85
const LEAST_ROOM = 120

type FoldRoom = Readonly<{
  limit: number
  room: number
}>

/** A text taken into what it is handed over as, with the messages that stand in the history for it. */
type Written<T> = Readonly<{ value: T; messages: readonly Message[] }>

async function foldWithin<P>(
  context: ExecutionContext<P>,
  { plan, summarized }: Readonly<{ plan: FoldedPlan; summarized: readonly FoldEntry[] }>,
  progress: FoldMeta,
  { limit, room }: FoldRoom,
): Promise<Attempt> {
  const material = await inStretches(
    gatherFold({
      input: context.input,
      summarized,
      kind: 'compaction',
      genre: plan.genre,
      configuration: context.configuration,
      meta: progress,
    }),
  )
  const retained = messagesOf(plan.retained, context.input)
  const written = await writtenWithin(context, material, { limit, room }, text => {
    const message = foldedMessageOf(context, plan, text)
    if ('kind' in message) return message
    return { value: message, messages: [...retained, message, ...context.after] }
  })
  if (written === null) return { kind: 'no-room' }
  if ('kind' in written) return written
  const fit = await requestFits(context, written.messages)
  if ('failure' in fit) return { kind: 'done', reply: settledOr(fit) }
  return fit.ok
    ? {
        kind: 'done',
        reply: succeed(terminal({ kind: 'completed', message: written.value })),
      }
    : { kind: 'over-limit' }
}

/** Writes a text into its room. The budget of the writer is an estimate, so what the model counts corrects it. */
async function writtenWithin<P, T>(
  context: ExecutionContext<P>,
  material: Parameters<typeof writeFold>[0],
  { limit, room }: FoldRoom,
  takenInto: (text: string) => Written<T> | Done,
): Promise<Written<T> | Done | null> {
  let written: Written<T> | null = null
  let budget = room
  for (let attempt = 0; attempt < 3 && budget >= LEAST_ROOM; attempt += 1) {
    const { text, whole } = writeFold(material, Math.floor(budget))
    const next = takenInto(text)
    if ('kind' in next) return next
    const counted = await measureHistory(context, next.messages)
    if ('failure' in counted) return { kind: 'done', reply: settledOr(counted) }
    const taken = Math.max(1, counted.ok - (limit - room))
    if (counted.ok <= limit) {
      const enough = whole || written !== null || taken >= room * FILLED
      written = next
      if (enough) break
    }
    budget *= (room / taken) * 0.96
  }
  return written
}

function coveredEntries<P>(
  context: ExecutionContext<P>,
  retained: readonly RecordEntryRef[] = [],
): readonly FoldEntry[] {
  const { history } = context.input
  const covered = new Set(coverablePrefix(history))
  for (const ref of retained) covered.delete(ref)
  const visible = history.logOrder
    .filter(ref => covered.has(ref))
    .map(ref => context.byRef.get(ref))
    .filter((entry): entry is VisibleHistoryEntry => entry !== undefined)
  return foldEntriesOf(visible, history.logOrder)
}

function compactionContextOf(
  input: CompactionInput,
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

function batonMessage(input: CompactionInput, text: string) {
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

/** A successor counts its own compactions: what a person asked for goes on in the ledger of the baton, not in the counters. */
const FRESH_META: FoldMeta = { epoch: 0, inv: 0, mut: 0, dup: 0 }

const ancestorOf = (archive: string | null): readonly string[] =>
  archive === null ? [] : [archive]

/** The messages of the history that are no fold, oldest first. */
function messagesAtWork<P>({ input, byRef }: ExecutionContext<P>): Message[] {
  const { logOrder } = input.history
  return logOrder.flatMap((ref, index) => {
    const entry = byRef.get(ref)
    if (entry === undefined || isPriorFolded(foldEntryOf(entry, index))) return []
    // A reminder of how things stand is told anew in the session that takes over.
    if (entry.message.role === 'system_reminder' && entry.delivered !== true) return []
    return entry.represented
  })
}

/** The latest messages in the tokens they may take, as the model counts them. */
async function latestWithin<P>(
  context: ExecutionContext<P>,
  most: number,
): Promise<Readonly<{ latest: string; tokens: number }> | Done> {
  const messages = messagesAtWork(context)
  let budget = most
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const latest = quoteLatest(messages, Math.floor(budget))
    const alone = batonMessage(context.input, latest)
    if ('rejected' in alone) break
    const counted = await measureHistory(context, [alone.ok])
    if ('failure' in counted) return { kind: 'done', reply: settledOr(counted) }
    if (counted.ok <= most) return { latest, tokens: counted.ok }
    budget *= (most / counted.ok) * 0.9
  }
  return { latest: '', tokens: 0 }
}

/** The baton of a session that is left as it is: what its reader has to know, then the latest messages as they were. */
async function handoffWithin<P>(
  context: ExecutionContext<P>,
  plan: FoldedPlan,
  { reading, epoch }: Readonly<{ reading: OnlineHandoffSensorReading; epoch: number }>,
  { limit, available }: Readonly<{ limit: number; available: number }>,
): Promise<Attempt> {
  const { input, configuration } = context
  const retained = retainPercentOf(configuration, plan.genre)
  const most = configuration.postCompactionMaxPercent
  const archive = input.history.archive ?? null
  const originChain = [...(input.history.originChain ?? []), ...ancestorOf(archive)]
  const diagnostic = `${reading.dominantReason}(D=${reading.estimatedDistortion.toFixed(3)},k=${epoch})`
  const material = await inStretches(
    gatherFold({
      input,
      summarized: coveredEntries(context),
      kind: 'baton',
      genre: plan.genre,
      configuration,
      meta: FRESH_META,
      diagnostic,
    }),
  )
  const taken = await latestWithin(context, (available * retained) / most)
  if ('kind' in taken) return taken
  const { latest } = taken
  const room = { limit, room: limit - taken.tokens }
  const written = await writtenWithin(context, material, room, folded => {
    const text = latest === '' ? folded : `${folded}\n\n${latest}`
    const message = batonMessage(input, text)
    return 'rejected' in message
      ? invalidOutput(`baton message rejected: ${message.rejected}`)
      : { value: text, messages: [message.ok] }
  })
  if (written === null) return { kind: 'no-room' }
  if ('kind' in written) return written
  const fit = await requestFits(context, written.messages)
  if ('failure' in fit) return { kind: 'done', reply: settledOr(fit) }
  if (!fit.ok) return { kind: 'over-limit' }
  const baton: CompactionBaton = { text: written.value, archive, originChain, diagnostic }
  const outcome = terminal({ kind: 'handoff-advised', baton, diagnostic })
  return { kind: 'done', reply: succeed(outcome) }
}
