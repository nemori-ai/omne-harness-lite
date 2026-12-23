import type * as M from '@omne-harness/model-contract'
import type { AssemblyInput, AssemblyResult, FitVerdict, PreparedInputKey } from './values.js'
import type { HistoryRow } from './ports.js'
import type { OperationContext } from './operation-context.js'
import { validateInput } from './input-validation.js'
import { prepareStable, type ReuseBasis } from './preparation.js'
import { contentControlOf, type AssemblyReuse } from './reuse.js'
import { layersOf, assembledInput } from './assembly-layers.js'
import { representLayers } from './assembly-representation.js'
import { measureLayers } from './assembly-budget.js'
import { assemblyCoverage } from './assembly-coverage.js'
import { assemblyOutcome, entered } from './assembly-outcome.js'
import { dueBeforeRewrite, rewriteOf } from './compaction-verdict.js'
import { continuationFacts, messageTexts } from './model-input.js'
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
    await beforeRewrite(input, context, measured, coverage.prefixBreak),
  )
}

/** Whether this tenant has the request compacted because its upstream would write it anew whole; the tenant is asked last, where nothing before it settled the matter. */
async function beforeRewrite<P>(
  input: AssemblyInput<P>,
  context: OperationContext<P>,
  measured: Readonly<{ whole: M.RequestBudget; verdict: FitVerdict }>,
  prefixBreak: string,
): Promise<boolean> {
  const { rewrite: lines } = context.policies
  const settled = measured.verdict.kind !== 'fits' && measured.verdict.kind !== 'limit-unknown'
  if (lines === undefined || settled || entered(input)) return false
  const rewrite = rewriteOf(prefixBreak, measured.whole.continued)
  if (rewrite === null) return false
  const window = BigInt(input.selection.profile.definition.context.window.provided)
  const size = { tokens: inputTokensOf(measured.whole), window }
  const line = await lines.lineOf(context.access.tenant).catch(() => null)
  return line !== null && dueBeforeRewrite(rewrite, size, line)
}
