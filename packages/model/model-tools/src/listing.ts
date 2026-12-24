import {
  chatNeedOf,
  type ModelFailure,
  type ModelNeed,
  type ProfileResolution,
} from '@omne-harness/model-contract'
import type { ModelChoices } from '@omne-harness/model-contract/provider'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { ModelsCallSource } from './port.ts'
import type { SEARCHABLE_KINDS } from './protocol.ts'

export type Kind = (typeof SEARCHABLE_KINDS)[number]
export type Resolved = Extract<ProfileResolution, { kind: 'resolved' }>

export const NOT_CONNECTED: CallFailure = {
  kind: 'closed',
  why: 'the models of this tenant are not connected to this call',
  instead: 'go on without them, or tell the person',
}
const AWAY: CallFailure = {
  kind: 'busy',
  why: 'the model list cannot be read at this moment',
  again: 'later',
}
export const UNREAD: CallFailure = {
  kind: 'fault',
  what: 'the model list could not be read',
  effect: 'none',
}

export function unlisted({ kind }: Pick<ModelFailure, 'kind'>): CallFailure {
  if (kind === 'denied')
    return { kind: 'denied', why: 'you may not read the model list of this tenant', change: null }
  return kind === 'unavailable' ? AWAY : UNREAD
}

export function needOf(source: ModelsCallSource, kind: Kind): ModelNeed {
  return kind === 'llm'
    ? chatNeedOf(source.requirement)
    : { kind, source: source.requirement.source }
}

export async function listed(
  source: ModelsCallSource,
  kind: Kind,
): Promise<Outcome<ModelChoices, CallFailure>> {
  const profiles = source.profiles()
  if (profiles === undefined) return fail(AWAY)
  try {
    const { principal, tenant } = source
    const required = needOf(source, kind)
    const read = await profiles.list({ principal, tenant, selected: null, required })
    return 'ok' in read ? read : fail(unlisted(read.failure))
  } catch {
    return fail(UNREAD)
  }
}

export async function resolved(
  source: ModelsCallSource,
  kind: Kind,
  route: string,
): Promise<Outcome<ProfileResolution, CallFailure>> {
  const profiles = source.profiles()
  if (profiles === undefined) return fail(AWAY)
  try {
    const { principal, tenant } = source
    const required = needOf(source, kind)
    const read = await profiles.resolve({ principal, tenant, route, required })
    return 'ok' in read ? read : fail(unlisted(read.failure))
  } catch {
    return fail(UNREAD)
  }
}

export const resolvedOf = ({ choices }: ModelChoices): readonly Resolved[] =>
  choices.filter((choice): choice is Resolved => choice.kind === 'resolved')
