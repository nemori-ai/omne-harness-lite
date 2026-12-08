import type {
  Access,
  CompactionFailure,
  CompactionReply,
  CompactionRequest,
  DurableEvidence,
} from '@omne-harness/agent-contract'
import {
  judgeCompaction,
  judgeMessage,
  type CompactionContext,
  type Message,
} from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
import { replaySourceCall } from '@omne-harness/model-contract'
import type { ModelRequestPreparation } from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { planDefaultCompaction } from './default-plan.ts'
import { assembledFor, fits, inputTokens, measureDefaultInput } from './default-measurement.ts'
import { fromModel, refusalOutcome } from './default-failures.ts'
import {
  SUMMARY_CALLED_A_TOOL,
  type DefaultExecutionState,
  type SummaryOutcome,
} from './default-state.ts'
import { canonical } from './evidence.ts'
import type { DefaultCompactionConfiguration } from './default-configuration.ts'

export type DefaultPreparation<P> = Readonly<{
  resources: M.ModelPreparationResources<P>
  requests: ModelRequestPreparation<P>
}>
const instructionText =
  'Summarize the conversation so far for a later request. Keep the user goals, decisions, ' +
  'facts, file names and open questions. Do not invent anything that is not in the material.'

// A refusal ends the task with its cause; only a failure that may pass is answered as a failure.
function ended<T>(
  reply: Outcome<T | SummaryOutcome, CompactionFailure>,
): Outcome<T | SummaryOutcome, CompactionFailure> {
  if (!('failure' in reply)) return reply
  const outcome = refusalOutcome(reply.failure)
  return outcome === null ? reply : succeed(outcome)
}

export async function prepareDefaultSummary<P>(
  options: DefaultPreparation<P>,
  access: Access<P>,
  request: CompactionRequest,
  configuration: DefaultCompactionConfiguration,
): CompactionReply<DefaultExecutionState | SummaryOutcome> {
  return ended(await prepareSummary(options, access, request, configuration))
}

async function prepareSummary<P>(
  options: DefaultPreparation<P>,
  access: Access<P>,
  request: CompactionRequest,
  configuration: DefaultCompactionConfiguration,
): CompactionReply<DefaultExecutionState | SummaryOutcome> {
  const input = request.input
  const planned = await planDefaultCompaction(
    input,
    async refs => {
      const selected = new Set(refs)
      const messages = input.history.entries
        .filter(entry => selected.has(entry.ref))
        .flatMap(entry => entry.represented)
      const measured = await measureDefaultInput(
        options.resources,
        access,
        input,
        assembledFor(input, messages, false),
      )
      return 'failure' in measured ? measured : succeed(String(inputTokens(measured.ok)))
    },
    configuration,
  )
  if ('failure' in planned) return planned
  if (planned.ok.kind !== 'planned') return succeed(planned.ok)
  const instruction = judgeMessage({
    id: input.outputMessageId,
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: 'compaction-summary-instruction',
        visibility: { toHuman: true, toModel: true },
        text: instructionText,
      },
    ],
  })
  if ('rejected' in instruction || instruction.ok.role !== 'user')
    throw new TypeError('invalid summary instruction')
  // The instruction is the last message, in the user role: some models refuse a request that
  // ends with their own turn, and the material it summarizes stays as it was in the history.
  const material: M.AssembledModelInput = {
    ...assembledFor(input, [...planned.ok.messages, instruction.ok], false),
    toolChoice: 'none',
    source: request.provider,
  }
  const measured = await measureDefaultInput(options.resources, access, input, material)
  if ('failure' in measured) return measured
  if (!fits(input, measured.ok, false))
    return succeed({
      kind: 'failed',
      reason: 'execution-limit',
      diagnostic:
        'the fixed summary material exceeds the summary model input limit; recursive compaction is disabled',
    })
  const original = originalRequest(input, instruction.ok, request.provider)
  const whole = await measureDefaultInput(options.resources, access, input, original)
  if ('failure' in whole) return whole
  const prepare = (assembled: M.AssembledModelInput) =>
    options.requests.prepare({
      ...access,
      profile: input.target.profile.profile,
      required: {
        modalities: input.target.profile.profile.definition.input,
        source: input.history.source,
      },
      assembled,
    })
  const fixed = await prepare(material)
  if ('failure' in fixed) return fail(fromModel(fixed.failure, 'compaction-model-preparation'))
  const shapes = fits(input, whole.ok, false)
    ? await prepare(original).then(first =>
        'failure' in first ? first : { ok: { fixed: first.ok, fallback: fixed.ok } },
      )
    : { ok: { fixed: fixed.ok } }
  if ('failure' in shapes) return fail(fromModel(shapes.failure, 'compaction-model-preparation'))
  return succeed({
    version: 1,
    phase: 'running',
    configuration,
    ...shapes.ok,
    coverTo: planned.ok.coverTo,
    retained: planned.ok.retained,
    attempt: 1,
    processed: [],
  })
}

/** The request of the main loop as it last went out, with the instruction after it: it reads what that request cached. */
function originalRequest(
  input: CompactionRequest['input'],
  instruction: Message,
  provider: M.Adoption,
): M.AssembledModelInput {
  const byRef = new Map(input.history.entries.map(entry => [entry.ref, entry]))
  const entries = input.history.logOrder.flatMap(ref => byRef.get(ref) ?? [])
  const last = entries.findLast(
    entry => (entry.sourceCall ?? replaySourceCall(entry.message)) !== null,
  )
  const continues = last === undefined ? null : (last.sourceCall ?? replaySourceCall(last.message))
  return {
    ...assembledFor(input, [...entries.flatMap(entry => entry.represented), instruction], true),
    source: provider,
    followUp: 'none',
    change: 'none',
    continues,
  }
}

export async function processDefaultSummary<P>(
  resources: M.ModelPreparationResources<P>,
  access: Access<P>,
  request: CompactionRequest,
  generation: DurableEvidence,
  state: DefaultExecutionState,
  settlement: M.Settlement,
  parts: readonly M.ResultPart[],
): CompactionReply<SummaryOutcome> {
  if (settlement.termination.kind !== 'completed')
    return succeed({
      kind: 'failed',
      reason: 'execution-failed',
      diagnostic: canonical(settlement.termination),
    })
  if (settlement.termination.reason === 'tool-suggestions')
    return succeed({
      kind: 'failed',
      reason: 'invalid-output',
      diagnostic:
        state.fallback === undefined
          ? 'the no-tools summary call returned tool suggestions'
          : SUMMARY_CALLED_A_TOOL,
    })
  const input = request.input
  const blocks = parts.flatMap(part =>
    part.kind === 'sealed' && part.block.kind === 'text' && part.block.visibility.toModel
      ? [part.block]
      : [],
  )
  const candidate = judgeMessage({
    role: 'compaction',
    id: input.outputMessageId,
    blocks,
    covers: { from: input.history.origin, to: state.coverTo },
    retained: state.retained,
    derivation: generation,
  })
  if ('rejected' in candidate || candidate.ok.role !== 'compaction')
    return succeed({
      kind: 'failed',
      reason: 'invalid-output',
      diagnostic: 'the summary call did not produce a legal model-visible text summary',
    })
  const byRef = new Map(input.history.entries.map(entry => [entry.ref, entry]))
  const ordered = input.history.logOrder.map(ref => ({
    ref,
    message: byRef.get(ref)?.message ?? null,
  }))
  const end = input.history.logOrder.indexOf(state.coverTo) + 1
  const context: CompactionContext = {
    origin: input.history.origin,
    base: input.history.base,
    covered: ordered.slice(0, end),
    after: ordered.slice(end),
    open: [...input.history.protected, ...input.history.barriers],
  }
  const judged = judgeCompaction(candidate.ok, context)
  if ('rejected' in judged)
    return succeed({ kind: 'failed', reason: 'invalid-output', diagnostic: judged.rejected })
  const retained = state.retained.flatMap(ref => byRef.get(ref)?.represented ?? [])
  const after = new Set(context.after.map(entry => entry.ref))
  const messages = [
    ...retained,
    candidate.ok,
    ...input.history.entries
      .filter(entry => after.has(entry.ref))
      .flatMap(entry => entry.represented),
  ]
  const measured = await measureDefaultInput(
    resources,
    access,
    input,
    assembledFor(input, messages, true),
  )
  if ('failure' in measured) return ended<never>(measured)
  return fits(input, measured.ok, true)
    ? succeed({ kind: 'completed', message: candidate.ok })
    : succeed({
        kind: 'cannot-fit',
        reason: 'after-compaction',
        diagnostic: 'compacted whole request exceeds the frozen target',
      })
}
