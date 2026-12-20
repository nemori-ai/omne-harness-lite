import type * as M from '@omne-harness/model-contract'
import type { StablePreparation } from './preparation.js'
import type { RepresentationResult } from './representation.js'
import type { AssemblyInput, Coverage, PrefixBreakReason, RepresentationChoice } from './values.js'
import { digest } from './internal.js'
// Why the beginning differs from the adopted request. The tool declarations come first on the wire, so a
// changed tool set is named before a changed prompt; a new epoch without a compaction is a withdrawal.
export function prefixReason(
  input: AssemblyInput<unknown>,
  prepared: Pick<StablePreparation, 'prompt' | 'declarations' | 'view'>,
  choices: readonly RepresentationChoice[],
): PrefixBreakReason {
  if (input.transition !== null) return 'compaction'
  if (input.alterations.some(a => a.touches === 'existing-layers')) return 'extension-altered'
  const previous = input.adopted?.coverage ?? null
  if (previous === null) return 'unchanged'
  const { route, model } = input.selection.recipient
  if (previous.model.recipient !== `${route}/${model}`) return 'model-changed'
  if (previous.tools.digest !== prepared.declarations.digest) return 'tool-set-changed'
  if (previous.prompt.digest !== prepared.prompt.digest) return 'system-prompt-changed'
  if (input.adopted?.inherited !== true && previous.history.epoch !== input.history.epoch) {
    const summary = prepared.view.compaction?.entry ?? null
    return summary !== null && summary !== previous.compactions.record
      ? 'compaction'
      : 'content-withdrawn'
  }
  const sent = new Set(
    previous.representations
      .filter(each => each.choice === 'original')
      .map(each => `${each.message}|${each.block}`),
  )
  const heard = choices.some(
    each => each.choice === 'heard-note' && sent.has(`${each.message}|${each.block}`),
  )
  return heard ? 'media-heard' : 'unchanged'
}

export function assemblyCoverage(
  input: AssemblyInput<unknown>,
  prepared: StablePreparation,
  represented: Extract<RepresentationResult, { kind: 'chosen' }>,
  whole: M.RequestBudget,
): Coverage {
  const base: Omit<Coverage, 'prefixBreak'> = {
    history: {
      epoch: input.history.epoch,
      upper: input.history.upper,
      prefixDigest: prepared.rows.at(-1)?.prefixDigest ?? null,
    },
    compactions: { record: prepared.view.compaction?.entry ?? null, derivation: null },
    inputs: { batch: input.inputs.batch, saved: input.inputs.saved },
    prompt: {
      sections: prepared.prompt.sections,
      digest: prepared.prompt.digest,
      generation: input.promptContributions?.generation ?? null,
    },
    model: {
      profile: input.selection.profile.adoption,
      revision: String(input.selection.profile.revision),
      recipient: `${input.selection.recipient.route}/${input.selection.recipient.model}`,
      parametersDigest: digest(input.selection.parameters),
      replay: input.selection.replay,
      sent: {
        route: input.selection.recipient.route,
        parameters: input.selection.parameters.map(parameter => parameter.applied),
        window: String(input.selection.profile.definition.context.window.provided),
      },
    },
    tools: {
      direct: prepared.declarations.direct.map(t => t.name),
      programmatic: prepared.declarations.programmatic.map(t => t.name),
      digest: prepared.declarations.digest,
    },
    conditions: input.conditions,
    alterations: input.alterations,
    representations: represented.choices,
    budget: {
      inputDigest: whole.inputDigest,
      kind: whole.kind,
      deferred: represented.deferred,
      unknownLimits: whole.checks
        .filter(c => c.constraint.upstream.kind === 'unknown')
        .map(c => c.metric),
    },
  }
  const coverage: Coverage = {
    ...base,
    prefixBreak: prefixReason(input, prepared, represented.choices),
  }
  return coverage
}
