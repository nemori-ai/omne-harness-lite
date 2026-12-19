import { AGENT_CONSUMER_OWNER } from '@omne-harness/agent'
import {
  canonicalText,
  effectiveArgumentsOf,
  sessionGrantOf,
  type SessionGrant,
} from '@omne-harness/authorization'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import type { AuthorizationConsumer, OnceAuthorization } from '@omne-harness/session-contract'
import type { Adoption } from '@omne-harness/tool-contract'
import type { CurrentPermissionRead, ToolPermissionAction } from './current-tool-permission.ts'

export function agentActionConsumer(
  position: Pick<
    Extract<ToolPermissionAction['origin'], { kind: 'agent-action' }>,
    'execution' | 'action'
  >,
): AuthorizationConsumer {
  return { owner: AGENT_CONSUMER_OWNER, work: position.execution, position: position.action }
}

export const onceTarget = (definition: Adoption): string => canonicalText(definition)

const sameConsumer = (a: AuthorizationConsumer, b: AuthorizationConsumer | null): boolean =>
  b !== null && a.owner === b.owner && a.work === b.work && a.position === b.position

export function onceAuthorizationFor(
  input: ToolPermissionAction,
  { authorizations = null, consumer = null }: CurrentPermissionRead,
): OnceAuthorization | null {
  const found = authorizations?.once ?? null
  return found !== null &&
    sameConsumer(found.consumer, consumer) &&
    found.target === onceTarget(input.definition) &&
    found.argumentsDigest === effectiveArgumentsOf(input.effectiveArguments).digest
    ? found
    : null
}

export function sessionGrantFor(
  request: PermissionBasisRequest,
  { authorizations = null }: CurrentPermissionRead,
  revision: string,
): SessionGrant | null {
  const grants = (authorizations?.session ?? []).flatMap(found =>
    found.capabilityId === request.capabilityId && found.enforcementKey === request.enforcementKey
      ? [
          {
            basis: found.basis,
            source: found.source,
            ...(found.target === undefined ? {} : { target: found.target }),
          },
        ]
      : [],
  )
  return sessionGrantOf(grants, {
    ...(request.target === undefined ? {} : { target: request.target }),
    revision,
  })
}
