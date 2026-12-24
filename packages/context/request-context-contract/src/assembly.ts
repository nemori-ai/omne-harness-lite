import type * as M from '@omne-harness/model-contract'
import type { AssemblyInput, AssemblyResult, FitVerdict, PreparedInputKey } from './values.js'
import type { HistoryRow } from './ports.js'
import type { OperationContext } from './operation-context.js'
import { validateInput } from './input-validation.js'
import { prepareStable, type ReuseBasis, type StablePreparation } from './preparation.js'
import { contentControlOf, type AssemblyReuse } from './reuse.js'
import { layersOf, assembledInput } from './assembly-layers.js'
import { representLayers } from './assembly-representation.js'
import { measureLayers } from './assembly-budget.js'
import { assemblyCoverage } from './assembly-coverage.js'
import { assemblyOutcome, entered } from './assembly-outcome.js'
import { dueBeforeRewrite, rewriteOf } from './compaction-verdict.js'
import { continuationFacts, lineageFor, messageTexts } from './model-input.js'
import { measureCandidate } from './measurement.js'
import { inputTokensOf, triggerOf } from './budget.js'
export async function assembleInputs<P>(
  input: AssemblyInput<P>,
  key: PreparedInputKey,
  rows: readonly HistoryRow[],
  context: OperationContext<P>,
  basis?: ReuseBasis & Readonly<{ reuse?: AssemblyReuse | undefined }>,
): Promise<AssemblyResult> {
  const invalid = validateInput(input)
  if (invalid !== null) return invalid
  const stable = prepareStable(input, key, rows, basis)
  if (stable.kind !== 'prepared') return stable
  const layers = layersOf(stable)
  basis?.reuse?.stage({
    target: input.target,
    key: stable.key,
    history: {
      evidence: input.history,
      token: key.tokens.history,
      rows: stable.rows,
      view: stable.view,
    },
    prompt: { token: key.tokens.prompt, context: input.assembleContext, rendered: stable.prompt },
    tools: { token: key.tokens.tools, declarations: stable.declarations },
    ...(stable.fixed.kept === null ? {} : { layersContinued: true as const }),
    contentControl: contentControlOf(input),
  })
  const represented = await representLayers(input, context, layers.history, stable.view)
  if (represented.kind !== 'chosen') return represented
  const assembled = assembledInput(input, stable, represented)
  const texts = messageTexts(assembled.messages)
  const facts = continuationFacts(
    input.history,
    input.selection,
    assembled,
    context.policies.representation.identity,
    texts,
  )
  const measured = await measureLayers(input, context, stable, represented, assembled, {
    adopted: input.adopted,
    facts,
    texts,
  })
  if (measured.kind !== 'measured') return measured
  const coverage = assemblyCoverage(input, stable, represented, measured.whole)
  return assemblyOutcome(
    input,
    {
      preparation: { key: stable.key, rows: stable.rows, view: stable.view },
      candidate: input.identity.candidate,
      layers,
      coverage,
      assembled,
      representations: represented.choices,
      modality: represented.modality,
      continuation: facts,
      fixed: {
        layers: {
          bindings:
            stable.fixed.basis.kind === 'continued'
              ? stable.fixed.basis.layers.bindings
              : input.tools.map(tool => tool.binding),
          prompt: stable.prompt,
          declarations: stable.declarations,
        },
        kept: stable.fixed.kept,
      },
    },
    measured.verdict,
    [
      {
        metric: 'input-tokens',
        relation: 'at-most',
        limit: String(
          triggerOf(input.selection.profile.definition.context, context.policies.compaction.config),
        ),
      },
    ],
    await beforeRewrite(input, context, { ...measured, assembled, stable }, coverage.prefixBreak),
  )
}

/** Whether this tenant has the request compacted because its upstream would write it anew whole; the tenant is asked last, where nothing before it settled the matter. */
async function beforeRewrite<P>(
  input: AssemblyInput<P>,
  context: OperationContext<P>,
  measured: Readonly<{
    whole: M.RequestBudget
    verdict: FitVerdict
    assembled: M.AssembledModelInput
    stable: StablePreparation
  }>,
  prefixBreak: string,
): Promise<boolean> {
  const { rewrite: lines } = context.policies
  const settled = measured.verdict.kind !== 'fits' && measured.verdict.kind !== 'limit-unknown'
  if (lines === undefined || settled || entered(input)) return false
  const rewrite = rewriteOf(prefixBreak, measured.whole.continued)
  if (rewrite === null) return false
  const window = BigInt(input.selection.profile.definition.context.window.provided)
  const line = await lines.lineOf(context.access.tenant).catch(() => null)
  if (line === null) return false
  // The history is a part of the request: only a request at the line can hold a history at it.
  if (!dueBeforeRewrite(rewrite, { tokens: inputTokensOf(measured.whole), window }, line))
    return false
  const tokens = await historyTokens(input, context, measured)
  return tokens !== null && dueBeforeRewrite(rewrite, { tokens, window }, line)
}

/** The history of the request alone, counted as a compaction counts what it leaves; null where it cannot be. */
async function historyTokens<P>(
  input: AssemblyInput<P>,
  context: OperationContext<P>,
  { assembled, stable }: Readonly<{ assembled: M.AssembledModelInput; stable: StablePreparation }>,
): Promise<bigint | null> {
  const lineage = lineageFor(context.access, stable.view.messages, assembled.messages, null)
  if ('kind' in lineage) return null
  const counted = await measureCandidate(
    { access: context.access, preparation: context.sources.preparation },
    input.selection,
    lineage,
    { ...assembled, system: [], tools: [], change: 'none', continues: null },
    'unfinished',
  )
  return counted.kind === 'complete' || counted.kind === 'deferred-media'
    ? inputTokensOf(counted)
    : null
}
