import type { Context } from '@deepseek-ai/cordis'
import { canonicalDigest } from '@omne-harness/tool'
import type { Adoption, ToolActionGate } from '@omne-harness/tool-contract'

/** The action that made a call, as the Agent names it on its admission and on the call's consumer. */
export type AdmittedAction = Readonly<{ work: string; position: string }>

/** What a call passes on to: the definition of the target, and the gate its command was judged by. */
export type AdmittedTarget = Readonly<{ definition: Adoption; gate: ToolActionGate }>
/** `malformed`: nobody was asked, for this definition does not take the arguments. Another one may take them. */
export type CarriedTarget = AdmittedTarget & Readonly<{ malformed?: true }>

/** `same-definition`: the target is one version of a held tool. `same-gate`: it is an entry of a source, whose definition also changes for reasons that are not this command's. */
export type AdmittedMatch = 'same-definition' | 'same-gate'

/** `gate` null: only the very same definition will do. */
type Kept = Readonly<{ definition: string; gate: string | null }>

const LIMIT = 4096
const admitted = new WeakMap<Context, Map<string, Kept | null>>()
const keyOf = ({ work, position }: AdmittedAction) => `${work}\n${position}`

function gateDigest(definition: Adoption, action: ToolActionGate): string {
  const { owner, name } = definition
  if (action.kind === 'ungated') return canonicalDigest({ owner, name, gate: null })
  const { id, default: asked, ceiling = null, targeted = false, refusedFor = null } = action.gate
  return canonicalDigest({
    owner,
    name,
    gate: { id, default: asked, ceiling, targeted, refusedFor },
  })
}

const keptOf = ({ definition, gate, malformed }: CarriedTarget): Kept => ({
  definition: canonicalDigest(definition),
  gate: malformed === true ? null : gateDigest(definition, gate),
})

/** What a `Tools` call was admitted to carry, or null when it carried none. The last judging stands. */
export function rememberAdmittedTarget(
  ctx: Context,
  action: AdmittedAction,
  target: CarriedTarget | null,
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
  const kept = admitted.get(ctx.root)?.get(keyOf(action))
  if (kept === undefined || kept === null) return false
  const now = keptOf(target)
  return match === 'same-gate' && kept.gate !== null
    ? kept.gate === now.gate
    : kept.definition === now.definition
}
