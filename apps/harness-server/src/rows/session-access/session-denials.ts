import type { Context } from '@deepseek-ai/cordis'
import { withoutPick, type PermissionDefinition } from '@omne-harness/permissions'
import type { SessionDenial, SessionDenials } from '@omne-harness/session-access'
import type { SessionPermissionAssignment, WorkSnapshot } from '@omne-harness/session-contract'
import {
  tenantPermissionDeclarations,
  type PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import { SESSION_PERMISSION_OWN_LOGIN_POLICY } from '../authorization/session-permission-write.ts'

function definitionOf(
  declarations: readonly PermissionDeclaration[],
  { capabilityId, enforcementKey }: SessionPermissionAssignment,
): PermissionDefinition | undefined {
  return declarations
    .flatMap(({ governance }) => governance.declaration.permissions)
    .find(item => item.capabilityId === capabilityId && item.enforcementKey === enforcementKey)
}

/** What a session prohibits, by gate and by target. A gate nothing declares any more is listed by its key, so it can still be taken back. */
export function sessionDenialsIn(
  declarations: readonly PermissionDeclaration[],
  { permissions }: Pick<WorkSnapshot, 'permissions'>,
): readonly SessionDenial[] {
  return permissions.assignments.flatMap(assignment => {
    const { capabilityId, enforcementKey, rule } = assignment
    const definition = definitionOf(declarations, assignment)
    const isDenied = (pick: string) =>
      definition?.values.some(value => value.id === pick && !value.permitsOperation) ?? true
    const denialOf = (target?: string): SessionDenial => {
      const left = withoutPick(rule, target)
      const of = target === undefined ? {} : { target }
      return {
        capabilityId,
        enforcementKey,
        title: definition?.title ?? `${capabilityId} ${enforcementKey}`,
        ...of,
        liftedBy: {
          kind: 'permission-assignment',
          capabilityId,
          enforcementKey,
          definition:
            left === null
              ? assignment.definition
              : (definition?.reference ?? assignment.definition),
          rule: left,
          expectedRevision: permissions.revision,
          authorization: SESSION_PERMISSION_OWN_LOGIN_POLICY,
        },
      }
    }
    return [
      ...(rule.pick !== null && isDenied(rule.pick) ? [denialOf()] : []),
      ...(rule.targets ?? [])
        .filter(({ pick }) => isDenied(pick))
        .map(entry => denialOf(entry.target)),
    ]
  })
}

export function sessionDenials(ctx: Context): SessionDenials {
  return {
    read: (tenant, work) => sessionDenialsIn(tenantPermissionDeclarations(ctx, tenant), work),
  }
}
