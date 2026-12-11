import type { SelectedModel } from '@omne-harness/agent-contract'
import type * as M from '@omne-harness/model-contract'
import { chatNeedOf } from '@omne-harness/model-contract'
import type { ModelProfiles } from '@omne-harness/model-contract/provider'
import type {
  Access,
  AssemblyResult,
  DurableEvidence,
} from '@omne-harness/request-context-contract'
import { canonical } from './records.ts'

type Need = Extract<AssemblyResult, { kind: 'needs-compaction' }>

/** Resolves a route to its profile as the tenant has it now; null where no answer is to be had. */
export type ModelLookup<P> = (
  input: Access<P> & Readonly<{ route: string; required: M.ModelNeed<'llm'> }>,
) => Promise<M.ProfileResolution<'llm'> | null>

/** The lookup over the profiles of a deployment, taken anew at each call: no service, or a failure of it, is no answer. */
export const profilesLookup =
  <P>(profiles: () => Pick<ModelProfiles<P>, 'resolve'> | undefined): ModelLookup<P> =>
  async asked => {
    const found = await profiles()?.resolve(asked)
    return found !== undefined && 'ok' in found ? found.ok : null
  }

export type FollowedModel = Readonly<{
  resolution: SelectedModel['resolution']
  parameters: readonly M.Parameter[]
  call: M.ModelCallId
}>

/** The model of the call before, where its route still resolves to the profile its record names and may be selected. */
export async function followedModel<P>(
  lookup: ModelLookup<P> | undefined,
  access: Access<P>,
  need: Need,
  source: DurableEvidence,
): Promise<FollowedModel | null> {
  const previous = need.previousModel
  if (previous === undefined || lookup === undefined) return null
  const { modality } = need.candidate
  const required = modality === null ? { kind: 'llm' as const, source } : chatNeedOf(modality)
  const found = await lookup({ ...access, route: previous.route, required }).catch(() => null)
  if (found === null || found.kind !== 'resolved' || !found.selectable) return null
  if (canonical(found.profile.adoption) !== canonical(previous.profile)) return null
  return {
    resolution: { ...found, selectable: true },
    parameters: previous.parameters,
    call: previous.call,
  }
}

/** A compaction called for only by the change of the model is not worth it on the model the change goes to. */
export const carriesOn = (need: Need, followed: FollowedModel | null): boolean =>
  followed === null &&
  need.candidate.coverage.prefixBreak === 'model-changed' &&
  need.calledFor === 'before-prefix-change'

/** Without the model before, the summary request is the candidate's own: the layers of the call before are not its frame. */
export function framedFor(need: Need, followed: FollowedModel | null): Need {
  if (followed !== null || need.candidate.coverage.prefixBreak !== 'model-changed') return need
  const { continued: _continued, ...own } = need
  return own
}
