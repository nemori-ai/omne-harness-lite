import type { Failure, ModelSelection } from '@omne-harness/agent-contract'
import {
  askedParameters,
  chatNeedOf,
  type ModalityRequirement,
  type ModelFailure,
  type ProfileResolution,
  type ProfileResolveInput,
} from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  SessionAccess,
  SessionFailure,
  SessionId,
  SessionModelSelection,
} from '@omne-harness/session-contract'

export type SelectInput = Parameters<ModelSelection<unknown>['select']>[0]
type Selected = Extract<
  Awaited<ReturnType<ModelSelection<unknown>['select']>>,
  { ok: unknown }
>['ok']
type ProfilesFailure = ModelFailure

export type SelectionBindings = Readonly<{
  sessionOf(input: SelectInput): Promise<Outcome<SessionId, Failure>>
  requirementOf(input: SelectInput): ModalityRequirement
}>

export type SelectionPorts = Readonly<{
  readSelection(
    access: SessionAccess<unknown>,
  ): Promise<Outcome<SessionModelSelection, SessionFailure>> | undefined
  resolveProfile(
    input: ProfileResolveInput<unknown, 'llm'>,
  ): Promise<Outcome<ProfileResolution<'llm'>, ModelFailure>> | undefined
  bindings: SelectionBindings
}>

const unavailable = (owner: string, diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner,
  diagnostic,
})

function fromSession(failure: SessionFailure): Failure {
  switch (failure.kind) {
    case 'not-ready':
      return { kind: 'not-ready' }
    case 'denied':
      return { kind: 'denied', action: failure.action }
    case 'invalid':
      return { kind: 'invalid', field: failure.field, reason: failure.reason }
    default:
      return unavailable('session', `the saved model selection cannot be read (${failure.kind})`)
  }
}

function fromProfiles(failure: ProfilesFailure): Failure {
  switch (failure.kind) {
    case 'denied':
      return { kind: 'denied', action: failure.action }
    case 'invalid':
      return { kind: 'invalid', field: failure.field, reason: failure.reason }
    default:
      return unavailable('modelProfiles', `the profile cannot be read (${failure.kind})`)
  }
}

type Unusable =
  | Exclude<Extract<ProfileResolution, { kind: 'absent' }>['reason'], 'excluded'>
  | Extract<ProfileResolution, { kind: 'resolved' }>['reasons'][number]

// A model that cannot be used as it stands does not come back on its own: the Run ends, not waits.
const unusable = (reason: Unusable): Failure => ({
  kind: 'invalid',
  field: 'model',
  reason,
  disclosed: `model ${reason}`,
})

export async function selectModel(
  ports: SelectionPorts,
  input: SelectInput,
): Promise<Outcome<Selected, Failure>> {
  if (input.alterations.length > 0) return fail({ kind: 'unsupported' })

  const session = await ports.bindings.sessionOf(input)
  if ('failure' in session) return session

  const reading = ports.readSelection({
    principal: input.principal,
    tenant: input.tenant,
    session: session.ok,
  })
  if (reading === undefined)
    return fail(unavailable('session', 'the session service is not available'))
  const saved = await reading
  if ('failure' in saved) return fail(fromSession(saved.failure))
  const { asked = {} } = input
  const route = asked.model ?? saved.ok.selection.name

  const resolving = ports.resolveProfile({
    principal: input.principal,
    tenant: input.tenant,
    route,
    required: chatNeedOf(ports.bindings.requirementOf(input)),
  })
  if (resolving === undefined)
    return fail(unavailable('modelProfiles', 'the model profiles service is not available'))
  const resolved = await resolving
  if ('failure' in resolved) return fail(fromProfiles(resolved.failure))

  const resolution = resolved.ok
  if (resolution.kind === 'absent')
    return fail(unusable(resolution.reason === 'excluded' ? 'not-enabled' : resolution.reason))
  if (resolution.profile.identity.route !== route)
    return fail(
      unavailable('modelProfiles', `the answer for route "${route}" is for another route`),
    )
  const [reason] = resolution.reasons
  if (reason !== undefined) return fail(unusable(reason))

  const { definition } = resolution.profile
  // The effort the session chose is for the model it chose; a model a node names takes its own, or the tenant's default.
  const reasoningEffort =
    asked.reasoningEffort ??
    (asked.model === undefined ? saved.ok.selection.reasoningEffort : undefined)
  const chosen = askedParameters(
    { ...asked, model: route, reasoningEffort },
    { profile: resolution.profile, preferred: resolution.defaultReasoningEffort },
  )
  if ('failure' in chosen) {
    const { code, text } = chosen.failure
    return code === 'no-such-effort'
      ? fail({ kind: 'invalid', field: 'reasoningEffort', reason: 'unsupported-effort' })
      : fail({ kind: 'invalid', field: 'output', reason: text })
  }
  return succeed({
    recipient: { route, profile: resolution.profile.adoption },
    resolution: { ...resolution, selectable: true },
    parameters: [
      ...definition.parameters.filter(({ kind }) => !chosen.ok.some(set => set.kind === kind)),
      ...chosen.ok,
    ],
    tools: input.scope,
    evidence: saved.ok.source,
  })
}
