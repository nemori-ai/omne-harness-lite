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
import { previousModelOf } from './previous-model.js'
import { CHANGES_WHOLE, type ContinuedEntry } from './compaction-verdict.js'
import { continuationFacts, messageTexts } from './model-input.js'
import { triggerOf } from './budget.js'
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
  const represented = await representLayers(input, context, layers.history, stable.view.seen)
  if (represented.kind !== 'chosen') return represented
  const assembled = assembledInput(input, stable, represented.messages)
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
    await withEntry(input, context, coverage.prefixBreak),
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
    reloadLine(context.policies.compaction.config.reloadPercent),
  )
}

async function withEntry<P>(
  input: AssemblyInput<P>,
  context: OperationContext<P>,
  reason: string,
): Promise<AssemblyInput<P>> {
  const entry = input.continuedEntry ?? (await continuedEntryOf(input, context, reason))
  return entry === undefined ? input : { ...input, continuedEntry: entry }
}

/** What Model knows of the entry the continued call left, asked only where the beginning changes whole; unreadable is no entry. */
async function continuedEntryOf<P>(
  input: AssemblyInput<P>,
  context: OperationContext<P>,
  reason: string,
): Promise<ContinuedEntry | undefined> {
  if (!CHANGES_WHOLE.includes(reason) || input.adopted === null) return undefined
  const asked = { ...context.access, call: input.adopted.call.call }
  const read = await context.sources.preparation.continued(asked).catch(() => null)
  if (read === null || 'failure' in read || read.ok === null) return undefined
  // The window is that of the call it continues: this model's own, or the one its record tells where the model changed.
  const own = String(input.selection.profile.definition.context.window.provided)
  const before = reason === 'model-changed' ? (previousModelOf(input)?.window ?? null) : own
  const window = read.ok.window ?? before
  return { alive: read.ok.alive, inputTokens: read.ok.inputTokens, window }
}

const reloadLine = (percent: string | null): number | null =>
  percent === null ? null : Number(percent)
