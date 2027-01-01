import type { Context } from '@deepseek-ai/cordis'
import { canonicalDigest } from '@omne-harness/tool'
import type { Adoption, ToolActionGate } from '@omne-harness/tool-contract'

/** The action that made a call, as the Agent names it on its admission and on the call's consumer. */
export type AdmittedAction = Readonly<{ work: string; position: string }>

/** What a call passes on to: the definition of the target, and the gate its command was judged by. */
export type AdmittedTarget = Readonly<{ definition: Adoption; gate: ToolActionGate }>

/** `same-definition`: the target is one version of a held tool. `same-gate`: it is an entry of a source, whose definition also changes for reasons that are not this command's. */
export type AdmittedMatch = 'same-definition' | 'same-gate'

type Kept = Readonly<Record<AdmittedMatch, string>>

const LIMIT = 4096
const admitted = new WeakMap<Context, Map<string, Kept | null>>()
const keyOf = ({ work, position }: AdmittedAction) => `${work}\n${position}`

function gateDigest(definition: Adoption, action: ToolActionGate): string {
  const { owner, name } = definition
  if (action.kind === 'ungated') return canonicalDigest({ owner, name, gate: null })
  const { id, default: asked, ceiling = null, targeted = false, refusedFor = null } = action.gate
  const { outside = false } = action.gate
  return canonicalDigest({
    owner,
    name,
    gate: { id, default: asked, ceiling, targeted, refusedFor, outside },
  })
}

const keptOf = ({ definition, gate }: AdmittedTarget): Kept => ({
  'same-definition': canonicalDigest(definition),
  'same-gate': gateDigest(definition, gate),
})

/** What a `Tools` call was admitted to carry, or null when it carried none. The last judging stands. */
export function rememberAdmittedTarget(
  ctx: Context,
  action: AdmittedAction,
  target: AdmittedTarget | null,
): void {
  const kept = admitted.get(ctx.root) ?? new Map<string, Kept | null>()
  admitted.set(ctx.root, kept)
  const key = keyOf(action)
  kept.delete(key)
  kept.set(key, target === null ? null : keptOf(target))
  const oldest = kept.size > LIMIT ? kept.keys().next().value : undefined
  if (oldest !== undefined) kept.delete(oldest)
}

/** Whether the call of this action was admitted to carry this target. Nothing kept is no. */
export function wasAdmittedTarget(
  ctx: Context,
  action: AdmittedAction,
  target: AdmittedTarget,
  match: AdmittedMatch,
): boolean {
  return admitted.get(ctx.root)?.get(keyOf(action))?.[match] === keptOf(target)[match]
}
