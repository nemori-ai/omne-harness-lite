import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { classify } from '../rows/authorization/principals.ts'

export const MODEL_HOST_COMPONENT = 'modelHostAuthority'
export const MODEL_WORK_OWNER = 'model'
/** The work the Model host does at start: reading the calls a tenant left, never one call. */
export const MODEL_SCAN_OWNER = 'model-start-scan'
export const COMPACTION_COMPONENT = 'contextCompaction'
export const COMPACTION_WORK_OWNER = 'context-compaction'
/** The converter engines that ask Model for the words of a recording no session asked for: a person makes it ready before it is sent. */
export const TRANSCRIPTION_COMPONENT = 'transcriptionPrincipals'
export const TRANSCRIPTION_WORK_OWNER = 'media-transcription'
/** The words of a search in other languages: a person searches, in no session. */
export const SEARCH_REWORDING_COMPONENT = 'searchRewordingPrincipals'
export const SEARCH_REWORDING_WORK_OWNER = 'history-search-rewording'

export type PrincipalClass = 'login' | 'work' | 'host' | 'scan'

function isOwnedWork(
  value: unknown,
  component: string,
  owner: string,
): value is ActingForTenantPrincipal {
  if (typeof value !== 'object' || value === null) return false
  if (Reflect.get(value, 'kind') !== 'acting-for-tenant') return false
  const actor: unknown = Reflect.get(value, 'actor')
  const work: unknown = Reflect.get(value, 'work')
  return (
    typeof actor === 'object' &&
    actor !== null &&
    Reflect.get(actor, 'component') === component &&
    typeof work === 'object' &&
    work !== null &&
    Reflect.get(work, 'owner') === owner &&
    typeof Reflect.get(work, 'work') === 'string'
  )
}

export function classOf(
  principal: unknown,
): Readonly<{ kind: PrincipalClass; principal: ActingForTenantPrincipal }> | null {
  const who = classify(principal)
  if (who?.column === 'login') return { kind: 'login', principal: who.principal }
  if (who?.column === 'work') return { kind: 'work', principal: who.principal }
  if (
    isOwnedWork(principal, COMPACTION_COMPONENT, COMPACTION_WORK_OWNER) ||
    isOwnedWork(principal, TRANSCRIPTION_COMPONENT, TRANSCRIPTION_WORK_OWNER) ||
    isOwnedWork(principal, SEARCH_REWORDING_COMPONENT, SEARCH_REWORDING_WORK_OWNER)
  )
    return { kind: 'work', principal }
  if (isOwnedWork(principal, MODEL_HOST_COMPONENT, MODEL_WORK_OWNER))
    return { kind: 'host', principal }
  if (isOwnedWork(principal, MODEL_HOST_COMPONENT, MODEL_SCAN_OWNER))
    return { kind: 'scan', principal }
  return null
}
