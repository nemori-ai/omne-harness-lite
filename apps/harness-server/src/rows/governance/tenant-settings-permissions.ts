import { canonicalText } from '@omne-harness/authorization'
import type { GovernanceScope } from '@omne-harness/governance-contract'
import { organizationCodec, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  evaluatePermission,
  judgePermissionAssignment,
  PermissionRuleSchema,
  readPermissionSettingsSource,
  withoutPick,
  withPick,
  type PermissionDefinition,
  type PermissionEvaluation,
  type PermissionRule,
  type PermissionScope,
  type PermissionSource,
} from '@omne-harness/permissions'
import type {
  PermissionItemView,
  SettingDefinitions,
  SettingsTargetView,
  TenantSettingsPermissions,
} from '@omne-harness/settings'
import { readSettingsSource } from '@omne-harness/settings-local'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { canonicalDigest } from '@omne-harness/tool'
import {
  categoryEnforcementKey,
  categoryGatePresentation,
  type CategoryGateTemplate,
} from '../../entry/category-gates.ts'
import {
  declarationOfTarget,
  governedDeclarations,
  type PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { GATE_VALUES, STANDING_VALUES } from '../../entry/tool-permission-release.ts'
import { organizationPermissionSource } from './organization-permission-source.ts'
import { organizationSettingsSource } from './organization-settings.ts'
import { mappedDefinition } from './session-permission-settings.ts'
import { settingsDefinitionRef } from './tool-settings-rebase.ts'

export const TOOL_PERMISSION_APPLIES_AT = '对之后的每一次工具调用生效，已经启动的不受影响'

type Mapped = Readonly<{
  entry: PermissionDeclaration
  permission: PermissionDefinition
  settings: SettingDefinitions
}>

// Between a publication and its adoption the declaration at hand may be of the same version worded otherwise: it is of the version before.
function interpreting(
  view: SettingsTargetView,
  entry: PermissionDeclaration,
  permission: PermissionDefinition,
): Mapped | undefined {
  const settings = mappedDefinition({ declaration: entry.governance.declaration, permission })
  return settings !== undefined &&
    settingsDefinitionRef(settings).digest === view.definitionRef.digest
    ? { entry, permission, settings }
    : undefined
}

export type TenantSettingsPermissionOptions = Readonly<{
  scope: Pick<GovernanceScope, 'deploymentId' | 'logicalServiceId'>
  storage: Pick<SqlStorage, 'read'>
  release(): ToolRelease | undefined
  declared?(tenantRef: string): readonly PermissionDeclaration[]
  /** The gate templates the assembly names: a gated capability's row is worded by its template. */
  categoryGates?: readonly CategoryGateTemplate[]
}>

function ownRule(view: SettingsTargetView, itemId: string): PermissionRule | null {
  const sources = view.sources.filter(source => source.scope.kind === 'tenant')
  if (sources.length !== 1) return null
  const assignment = view.state.sources
    .find(source => source.id === sources[0]!.sourceId)
    ?.values.find(value => value.itemId === itemId)
  if (assignment?.value.kind !== 'value') return null
  const rule = PermissionRuleSchema.safeParse(assignment.value.value)
  return rule.success ? rule.data : null
}

/** How a permission row is worded: a gated capability's by its category's template and the gate values, read now; any
 * other by its permission. */
function presented(
  templates: readonly CategoryGateTemplate[],
  { entry, permission }: Mapped,
): Pick<PermissionItemView, 'title' | 'purpose' | 'choices'> {
  const { category, name } = entry.asset
  const template = templates.find(
    found => found.category === category && found.ownerId === permission.settings?.providerId,
  )
  const gate = template?.gates.find(
    found => categoryEnforcementKey(category, found) === permission.enforcementKey,
  )
  if (template === undefined || gate === undefined)
    return {
      title: permission.title,
      purpose: permission.description,
      choices: choicesOf(permission),
    }
  const { title, description } = categoryGatePresentation(name, gate)
  const values = GATE_VALUES.filter(value => permission.values.some(found => found.id === value.id))
  return { title, purpose: description, choices: choicesOf({ values }) }
}

const permits = (value: string): boolean =>
  [...GATE_VALUES, ...STANDING_VALUES].some(each => each.id === value && each.permitsOperation)

/** A permission row no declaration interprets now, or whose target is not settled: worded by the definition the held version declares, with what the
 * tenant picked and nothing in force. No layer outside is read for it. */
function undeclaredView(view: SettingsTargetView, itemId: string): PermissionItemView | undefined {
  const item = view.definition.items.find(found => found.id === itemId)
  if (item === undefined) return undefined
  const { title, description, enumLabels = [] } = item.presentation
  const choices = enumLabels.flatMap(({ value, ...worded }) =>
    typeof value === 'string'
      ? {
          value,
          label: worded.title,
          description: worded.description,
          permitsOperation: permits(value),
        }
      : [],
  )
  const rule = PermissionRuleSchema.safeParse(
    item.default.kind === 'value' ? item.default.value : undefined,
  )
  const own = ownRule(view, itemId)
  return {
    title,
    purpose: description,
    appliesAt: TOOL_PERMISSION_APPLIES_AT,
    choices,
    default: rule.data?.pick ?? choices[0]?.value ?? STANDING_VALUES[0].id,
    own: own?.pick ?? null,
    targets: own?.targets ?? [],
    effective: { kind: 'undeclared' },
    bound: null,
    editable: { kind: 'no', reason: 'not-a-source' },
  }
}

function choicesOf(
  definition: Pick<PermissionDefinition, 'values'>,
): PermissionItemView['choices'] {
  return definition.values.map(value => ({
    value: value.id,
    label: value.title,
    description: value.description,
    permitsOperation: value.permitsOperation,
  }))
}

export function createTenantSettingsPermissions(
  options: TenantSettingsPermissionOptions,
): TenantSettingsPermissions {
  function mapped(view: SettingsTargetView, itemId: string): Mapped | undefined {
    const entry = declarationOfTarget(
      governedDeclarations(options.release(), options.declared?.(view.target.scopeRef) ?? []),
      view.target,
    )
    if (entry === undefined) return undefined
    const permissions = entry.governance.declaration.permissions.filter(
      permission =>
        permission.settings !== null &&
        permission.settings.itemId === itemId &&
        permission.settings.providerId === view.definitionRef.providerId &&
        permission.settings.definitionId === view.definitionRef.definitionId &&
        permission.settings.version === view.definitionRef.version,
    )
    return permissions.length === 1 ? interpreting(view, entry, permissions[0]!) : undefined
  }

  function scopeOf(tenant: TenantId, view: SettingsTargetView): PermissionScope | undefined {
    const tenantRef = tenantCodec.encode(tenant)
    const organization = organizationCodec.encode(tenant.organization)
    if (!tenantRef.ok || !organization.ok || tenantRef.value !== view.target.scopeRef)
      return undefined
    return {
      tenantId: tenantRef.value,
      targetId: canonicalText(view.target),
      organizationId: organization.value,
      sessionId: null,
      deploymentId: options.scope.deploymentId,
      logicalServiceId: options.scope.logicalServiceId,
    }
  }

  function tenantSource(
    view: SettingsTargetView,
    definition: PermissionDefinition,
    scope: PermissionScope,
  ): PermissionSource {
    const descriptors = view.sources.filter(
      source => source.scope.kind === 'tenant' && source.scope.subjectRef === scope.tenantId,
    )
    const descriptor = descriptors.length === 1 ? descriptors[0]! : undefined
    const source =
      descriptor === undefined
        ? undefined
        : view.state.sources.find(value => value.id === descriptor.sourceId)
    if (descriptor === undefined || source === undefined)
      return { kind: 'unavailable', sourceRef: 'settings.tenant' }
    const result = readPermissionSettingsSource({
      definition,
      scope,
      layer: 'tenant',
      sourceRef: canonicalDigest({ target: view.target, descriptor }),
      revision: canonicalDigest({
        definition: view.definitionRef,
        state: view.state.revision,
        descriptor,
      }),
      observation: { kind: 'available', definition: view.definition, descriptor, source },
    })
    return result.kind === 'invalid-input'
      ? { kind: 'unavailable', sourceRef: 'settings.tenant' }
      : result
  }

  async function material(
    tenant: TenantId,
    view: SettingsTargetView,
    found: Mapped,
  ): Promise<PermissionEvaluation | undefined> {
    const scope = scopeOf(tenant, view)
    if (scope === undefined || scope.organizationId === null) return undefined
    let organization: PermissionSource
    try {
      organization = organizationPermissionSource(
        await readSettingsSource(
          options.storage,
          organizationSettingsSource({
            organizationId: scope.organizationId,
            definition: found.settings,
          }),
        ),
        found.permission,
        scope,
      )
    } catch {
      organization = { kind: 'unavailable', sourceRef: 'settings.organization' }
    }
    return {
      scope,
      definition: found.permission.reference,
      capabilityId: found.permission.capabilityId,
      enforcementKey: found.permission.enforcementKey,
      declaration: { kind: 'available', definition: found.permission },
      sources: {
        organization,
        tenant: tenantSource(view, found.permission, scope),
        session: { kind: 'absent', revision: 'management-view' },
      },
      requiredConstraintIds: [],
      constraints: [],
      adoptionRevision: 'management-view',
      targetRevision: canonicalDigest({
        definition: view.definitionRef,
        state: view.state.revision,
      }),
    }
  }

  function layerOf(
    evaluation: PermissionEvaluation,
    value: string,
    selection: 'pick' | 'nearest' | 'let-through',
  ): 'default' | 'organization' | 'tenant' {
    const rules = {
      default: found(evaluation)?.defaultRule,
      organization: ruleOf(evaluation.sources.organization),
      tenant: ruleOf(evaluation.sources.tenant),
    }
    const order = ['tenant', 'organization', 'default'] as const
    if (selection === 'pick') return order.find(layer => rules[layer]?.pick === value) ?? 'default'
    return order.find(layer => rules[layer]?.allowedSet != null) ?? 'default'
  }

  return {
    declared: ({ view, itemId }) => mapped(view, itemId) !== undefined,

    async view({ tenant, view, itemId }) {
      const found = mapped(view, itemId)
      if (found === undefined) return undeclaredView(view, itemId) ?? 'unavailable'
      const evaluation = await material(tenant, view, found)
      if (evaluation === undefined) return 'unavailable'
      const result = evaluatePermission(evaluation)
      if (result.kind === 'unavailable' || result.kind === 'invalid-input') return 'unavailable'
      const definition = found.permission
      const locked = [definition.defaultRule, ...rulesOf(evaluation)].some(
        rule => rule.allowedSet !== null,
      )
      const bound = locked ? result.allowedSet : null
      const organization = ruleOf(evaluation.sources.organization)
      const prohibitedAbove =
        organization?.pick !== null &&
        organization?.pick !== undefined &&
        definition.values.some(value => value.id === organization.pick && !value.permitsOperation)
      const effective: PermissionItemView['effective'] =
        result.kind === 'effective'
          ? {
              kind: 'value',
              value: result.value,
              source: layerOf(evaluation, result.value, result.selection),
            }
          : result.reason === 'empty-bound'
            ? { kind: 'empty-bound' }
            : { kind: 'prohibited', by: prohibitedAbove ? 'organization' : 'tenant' }
      return {
        ...presented(options.categoryGates ?? [], found),
        appliesAt: TOOL_PERMISSION_APPLIES_AT,
        default: definition.defaultRule.pick ?? definition.values[0]!.id,
        own: ownRule(view, itemId)?.pick ?? null,
        targets: ownRule(view, itemId)?.targets ?? [],
        effective,
        bound: bound === null || bound === undefined ? null : [...bound],
        editable: prohibitedAbove ? { kind: 'no', reason: 'prohibited-above' } : { kind: 'yes' },
      }
    },

    unsettled: ({ view, itemId }) => undeclaredView(view, itemId),

    compose({ view, itemId, pick, target }) {
      const found = mapped(view, itemId)
      if (found === undefined || !found.permission.values.some(value => value.id === pick))
        return { kind: 'invalid' }
      if (target !== undefined && found.permission.targeted !== true) return { kind: 'invalid' }
      const value = withPick(ownRule(view, itemId), pick, target)
      return value === undefined ? { kind: 'invalid' } : { kind: 'value', value }
    },

    cleared({ view, itemId, target }) {
      if (target !== undefined && mapped(view, itemId)?.permission.targeted !== true)
        return { kind: 'invalid' }
      const left = withoutPick(ownRule(view, itemId), target)
      return left === null ? { kind: 'clear' } : { kind: 'value', value: left }
    },

    async judge({ tenant, view, itemId, pick }) {
      const found = mapped(view, itemId)
      const evaluation = found === undefined ? undefined : await material(tenant, view, found)
      if (evaluation === undefined) return 'unavailable'
      const judged = judgePermissionAssignment({
        layer: 'tenant',
        rule: { pick, allowedSet: null },
        current: evaluation,
      })
      return judged.kind === 'valid'
        ? 'within'
        : judged.kind === 'denied'
          ? 'out-of-bound'
          : 'unavailable'
    },
  }
}

function found(evaluation: PermissionEvaluation) {
  return evaluation.declaration.kind === 'available' ? evaluation.declaration.definition : undefined
}
function ruleOf(source: PermissionSource): PermissionRule | undefined {
  return source.kind === 'available' ? source.rule : undefined
}
function rulesOf(evaluation: PermissionEvaluation): PermissionRule[] {
  return [evaluation.sources.organization, evaluation.sources.tenant, evaluation.sources.session]
    .map(ruleOf)
    .filter(rule => rule !== undefined)
}
