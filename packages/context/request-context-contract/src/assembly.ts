import type { AssemblyInput, AssemblyResult, PreparedInputKey } from './values.js'
import type { HistoryRow } from './ports.js'
import type { OperationContext } from './operation-context.js'
import { validateInput } from './input-validation.js'
import { prepareStable, type ReuseBasis } from './preparation.js'
import { contentControlOf, type AssemblyReuse } from './reuse.js'
import { layersOf, assembledInput } from './assembly-layers.js'
import { representLayers } from './assembly-representation.js'
import { measureLayers } from './assembly-budget.js'
import { assemblyCoverage } from './assembly-coverage.js'
import { assemblyOutcome } from './assembly-outcome.js'
import { continuationFacts, messageTexts } from './model-input.js'
import { fittingOutputLimit, withOutputLimit } from '@omne-harness/model-contract'
import { requestInputTokens, triggerOf } from './budget.js'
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
    contentControl: contentControlOf(input),
  })
  const represented = await representLayers(input, context, layers.history)
  if (represented.kind !== 'chosen') return represented
  const assembled = assembledInput(input, layers, represented.messages)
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
  // The meter measured the input; only the output limit the request carries follows from it.
  const limits = input.selection.profile.definition.context
  const fitted = withOutputLimit(
    assembled.parameters,
    fittingOutputLimit(limits, requestInputTokens(measured.whole)),
  )
  return assemblyOutcome(
    input,
    {
      preparation: { key: stable.key, rows: stable.rows, view: stable.view },
      candidate: input.identity.candidate,
      layers,
      coverage,
      assembled: fitted === assembled.parameters ? assembled : { ...assembled, parameters: fitted },
      representations: represented.choices,
      modality: represented.modality,
      continuation: facts,
    },
    measured.verdict,
    [
      {
        metric: 'input-tokens',
        relation: 'at-most',
        limit: String(triggerOf(limits, context.policies.compaction.config)),
      },
    ],
  )
}
