import { z } from 'zod'
import { canonicalText } from '@omne-harness/authorization'
import { tenantCodec, organizationCodec } from '@omne-harness/legal-identity'
import { SettingsTargetSchema } from '@omne-harness/settings'
import { SettingsSourceReferenceSchema } from '@omne-harness/settings-local/preparation'
import type { GovernanceDefinitionBundle, GovernanceScope } from '@omne-harness/governance-contract'
import { projectPermissionSettings, type PermissionDefinition } from '@omne-harness/permissions'
import {
  declarationTarget,
  type PermissionDeclaration,
} from '../../entry/permission-declarations.ts'

export const sessionPermissionMappedSourceSchema = z.strictObject({
  kind: z.literal('mapped'),
  target: SettingsTargetSchema,
  source: SettingsSourceReferenceSchema,
})
export type SessionPermissionMappedSource = z.infer<typeof sessionPermissionMappedSourceSchema>
export type SessionPermissionSettingsInput = Readonly<{
  scope: GovernanceScope
  declaration: GovernanceDefinitionBundle
  permission: PermissionDefinition
}>
export type SessionPermissionSettingsResolver = (
  input: SessionPermissionSettingsInput,
) => Promise<SessionPermissionMappedSource | undefined>
export function mappedDefinition(
  input: Pick<SessionPermissionSettingsInput, 'declaration' | 'permission'>,
) {
  const projected = projectPermissionSettings(input.permission)
  if (projected.kind !== 'projected') return undefined
  const expected = projected.definition
  const candidates = input.declaration.settings.filter(
    value =>
      value.providerId === expected.providerId &&
      value.definitionId === expected.definitionId &&
      value.version === expected.version,
  )
  if (candidates.length !== 1) return undefined
  const definition = candidates[0]!
  const complete =
    expected.items.every(
      item =>
        canonicalText(definition.items.find(value => value.id === item.id)) === canonicalText(item),
    ) &&
    expected.groups.every(
      group =>
        canonicalText(definition.groups.find(value => value.id === group.id)) ===
        canonicalText(group),
    )
  return complete ? definition : undefined
}

/** The settings of the holding that makes this declaration, by the rule the judging of a call reads them by. */
function declaredTarget(
  declarations: readonly PermissionDeclaration[],
  declaration: GovernanceDefinitionBundle,
  tenantRef: string,
) {
  const text = canonicalText(declaration)
  const targets = new Map(
    declarations
      .filter(
        entry =>
          (entry.tenantRef === null || entry.tenantRef === tenantRef) &&
          canonicalText(entry.governance.declaration) === text,
      )
      .map(entry => declarationTarget(entry, tenantRef))
      .map(target => [canonicalText(target), target] as const),
  )
  const [target] = targets.values()
  return targets.size === 1 ? target : undefined
}

export function createSessionPermissionSettingsResolver(options: {
  declarations(): readonly PermissionDeclaration[]
  organizationSource(input: {
    organizationId: string
    definition: GovernanceDefinitionBundle['settings'][number]
    target: SessionPermissionMappedSource['target']
  }): Promise<z.infer<typeof SettingsSourceReferenceSchema> | undefined>
}): SessionPermissionSettingsResolver {
  return async raw => {
    const input = structuredClone(raw)
    const { tenantRef } = input.scope
    const definition = mappedDefinition(input)
    const tenant = tenantCodec.parse(tenantRef)
    if (definition === undefined || !tenant.ok) return undefined
    const organization = organizationCodec.encode(tenant.value.organization)
    if (!organization.ok) return undefined
    try {
      const target = declaredTarget(options.declarations(), input.declaration, tenantRef)
      if (target === undefined) return undefined
      const source = await options.organizationSource({
        organizationId: organization.value,
        definition,
        target,
      })
      if (source === undefined) return undefined
      return sessionPermissionMappedSourceSchema.parse({ kind: 'mapped', target, source })
    } catch {
      return undefined
    }
  }
}
