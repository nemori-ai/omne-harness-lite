import type { BodyContract, SyncBodyContract } from '@omne-harness/assets'
import type { AssetPublicationRef } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import { GovernanceIdSchema } from '@omne-harness/governance-contract'
import { projectPermissionSettings, type PermissionDefinition } from '@omne-harness/permissions'
import {
  SettingsIdSchema,
  defineSettings,
  settingsIdentity,
  type SettingDefinitions,
} from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool/digest'
import { z } from 'zod'
import { PERMISSION_INTERPRETATION } from '../rows/governance/permission-interpretation.ts'
import {
  gateRules,
  toolPermissionReleaseSchema,
  type ToolPermissionRelease,
} from './tool-permission-release.ts'

export const categoryGateTemplateSchema = z.strictObject({
  category: SettingsIdSchema,
  ownerId: GovernanceIdSchema,
  gates: z
    .array(
      z.strictObject({
        id: SettingsIdSchema,
        title: z.string().min(1),
        /** What picking a value decides, said to a person; `{name}` stands for the name of the capability. */
        description: z.string().min(1),
        default: z.enum(['deny', 'ask', 'auto']),
        ceiling: z.literal('ask').exactOptional(),
        readingDefault: z.literal('auto').exactOptional(),
        standing: z.literal(true).exactOptional(),
      }),
    )
    .min(1),
  declared: z.strictObject({ default: z.enum(['deny', 'ask', 'auto']) }).optional(),
})
export const categoryGateTemplatesSchema = z
  .array(categoryGateTemplateSchema)
  .max(16)
  .refine(
    templates =>
      new Set(templates.map(template => template.category)).size === templates.length &&
      new Set(templates.map(template => template.ownerId)).size === templates.length,
    'one template for each category and owner',
  )
export type CategoryGateTemplate = z.infer<typeof categoryGateTemplateSchema>
export type CategoryGate = CategoryGateTemplate['gates'][number]
export type MoreGates = (
  body: Parameters<NonNullable<BodyContract['settings']>>[0],
) => readonly CategoryGate[] | Promise<readonly CategoryGate[]>

const UNPUBLISHED = { kind: 'asset' as const, assetId: 'unpublished', releaseRef: 'unpublished' }
const equal = (left: unknown, right: unknown) => canonicalText(left) === canonicalText(right)

export function categoryCapabilityId(category: string, name: string): string {
  return `${category}.${name}`
}

/** What a template means: which gates, with which defaults, owned by whom. Titles are how it is presented. */
export function categoryGateIdentity({ category, ownerId, gates }: CategoryGateTemplate) {
  return { category, ownerId, gates: gates.map(gate => ({ id: gate.id, default: gate.default })) }
}

/** How a gate of a capability is presented; read from the template each time, never from a stored copy. */
export function categoryGatePresentation(
  name: string,
  gate: CategoryGate,
): Readonly<{ title: string; description: string }> {
  return {
    title: gate.title,
    description: gate.description.replaceAll('{name}', name),
  }
}

export function categoryEnforcementKey(category: string, gate: Pick<CategoryGate, 'id'>): string {
  return `${category}.${gate.id}`
}

function gatePermission(
  template: CategoryGateTemplate,
  name: string,
  gate: CategoryGate,
  version: string,
  reference: PermissionDefinition['reference'],
): PermissionDefinition & { effects: { value: string; effect: string }[] } {
  const {
    effects,
    interpretationRef: _interpretation,
    ...rules
  } = gateRules({
    ...categoryGatePresentation(name, gate),
    default: gate.default,
    ...(gate.ceiling === undefined ? {} : { ceiling: gate.ceiling }),
    ...(gate.standing === undefined ? {} : { standing: gate.standing }),
  })
  const group = `${categoryCapabilityId(template.category, name)}.permissions`
  return {
    ...rules,
    effects,
    reference,
    capabilityId: categoryCapabilityId(template.category, name),
    enforcementKey: categoryEnforcementKey(template.category, gate),
    settings: {
      providerId: template.ownerId,
      definitionId: categoryCapabilityId(template.category, name),
      version,
      itemId: gate.id,
      groupId: group,
      groupTitle: '权限',
      groupDescription: `${name} 的调用权限。`,
    },
  }
}

function projected(permission: PermissionDefinition): SettingDefinitions {
  const projection = projectPermissionSettings(permission)
  if (projection.kind !== 'projected') throw new Error('Category gate permission is invalid')
  return projection.definition
}

export function gatedSettings(
  template: CategoryGateTemplate,
  name: string,
  own: SettingDefinitions | null,
): SettingDefinitions {
  const gates = template.gates.map(gate => {
    const { effects: _effects, ...permission } = gatePermission(
      template,
      name,
      gate,
      'unversioned',
      { origin: UNPUBLISHED, itemId: gate.id, revision: 'unversioned' },
    )
    return projected(permission)
  })
  const [first] = gates
  if (first === undefined) throw new Error('Category gate template has no gate')
  const body = {
    providerId: template.ownerId,
    definitionId: categoryCapabilityId(template.category, name),
    groups: [...(own?.groups ?? []), ...first.groups],
    items: [...(own?.items ?? []), ...gates.flatMap(gate => gate.items)],
  }
  const definition = defineSettings({
    ...body,
    version: canonicalDigest({
      own: own === null ? null : settingsIdentity(own),
      body: settingsIdentity(body),
    }).slice(7),
  })
  if (definition.kind !== 'defined') throw new Error('Category gate settings are invalid')
  return definition.definition
}

function gatesWith(own: readonly CategoryGate[], more: readonly CategoryGate[]): CategoryGate[] {
  const again = own.map(gate => more.find(given => given.id === gate.id) ?? gate)
  return [...again, ...more.filter(given => !own.some(gate => gate.id === given.id))]
}

export function gatedCategoryContract(
  contract: SyncBodyContract,
  template: CategoryGateTemplate,
): SyncBodyContract
export function gatedCategoryContract(
  contract: BodyContract,
  template: CategoryGateTemplate,
  more?: MoreGates,
): BodyContract
export function gatedCategoryContract(
  contract: BodyContract,
  template: CategoryGateTemplate,
  more?: MoreGates,
): BodyContract {
  if (contract.category !== template.category)
    throw new Error('Category gate template names another category')
  return {
    ...contract,
    settings(body, context) {
      const name = context?.capabilityName
      if (name === undefined) throw new Error('Category gate settings need the capability name')
      const given = contract.settings?.(body, context) ?? null
      if (more === undefined)
        return given instanceof Promise
          ? given.then(settings => gatedSettings(template, name, settings))
          : gatedSettings(template, name, given)
      return Promise.all([given, more(body)]).then(([settings, gates]) =>
        gatedSettings({ ...template, gates: gatesWith(template.gates, gates) }, name, settings),
      )
    },
  }
}

/** Whether a further gate of a template carries, for a member, a gate another named category has: `<category>-<key>-<gate>` with that gate's default. */
function carriedGate(
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  carrier: string,
  gate: Pick<CategoryGate, 'id' | 'default'>,
): boolean {
  return [...templates.values()].some(
    template =>
      template.category !== carrier &&
      template.gates.some(named => {
        const [front, back] = [`${template.category}-`, `-${named.id}`]
        const key = gate.id.slice(front.length, gate.id.length - back.length)
        return (
          gate.id.startsWith(front) &&
          gate.id.endsWith(back) &&
          gate.id.length > front.length + back.length &&
          !key.startsWith('-') &&
          gate.default === named.default
        )
      }),
  )
}

/** Whether a template found with a capability means what the assembly names: its own gates, then gates carried or declared. */
export function templateNamed(
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  found: CategoryGateTemplate,
): boolean {
  const named = templates.get(found.category)
  if (named === undefined) return false
  const own = {
    ...found,
    gates: found.gates.slice(0, named.gates.length).map((gate, at) => {
      const { default: asNamed, readingDefault } = named.gates[at]!
      return gate.default === readingDefault ? { ...gate, default: asNamed } : gate
    }),
  }
  const declared = (gate: CategoryGate) =>
    named.declared !== undefined &&
    gate.default === (gate.standing === true ? 'deny' : named.declared.default)
  return (
    canonicalText(categoryGateIdentity(named)) === canonicalText(categoryGateIdentity(own)) &&
    found.gates
      .slice(named.gates.length)
      .every(gate => carriedGate(templates, found.category, gate) || declared(gate))
  )
}

export function gateOfItem(id: string, title: string, item: StoredItem): CategoryGate | undefined {
  const pick = item.default.kind === 'value' ? pickOf(item.default.value) : undefined
  const reach = reachOf(item)
  return item.category !== 'governance' || pick === undefined || reach === undefined
    ? undefined
    : { id, title, description: item.presentation.description, default: pick, ...reach }
}

const picksSchema = z.object({
  properties: z.object({
    pick: z.object({ anyOf: z.tuple([z.unknown(), z.object({ enum: z.array(z.string()) })]) }),
  }),
})

function reachOf(item: StoredItem): Pick<CategoryGate, 'ceiling' | 'standing'> | undefined {
  const read = picksSchema.safeParse(item.valueSchema)
  const takes = read.success ? read.data.properties.pick.anyOf[1].enum : []
  if (takes.includes('auto')) return takes.includes('ask') ? {} : { standing: true }
  return takes.includes('ask') ? { ceiling: 'ask' } : undefined
}

type StoredItem = SettingDefinitions['items'][number]

/** A gate's permission worded as the stored copy was, so the declaration matches what was stored at publication. */
function asStored<P extends PermissionDefinition>(permission: P, item: StoredItem | undefined): P {
  if (item === undefined) return permission
  const { presentation } = item
  const label = (id: string) => presentation.enumLabels?.find(found => found.value === id)
  return {
    ...permission,
    title: presentation.title,
    description: presentation.description,
    approvalEffect: presentation.impact,
    values: permission.values.map(value => {
      const stored = label(value.id)
      return stored === undefined
        ? value
        : { ...value, title: stored.title, description: stored.description }
    }),
  }
}

export function categoryGateRelease(input: {
  template: CategoryGateTemplate
  publication: AssetPublicationRef
  settings: SettingDefinitions
}): ToolPermissionRelease | undefined {
  const { template, publication, settings } = input
  const { category, name } = publication
  if (
    category !== template.category ||
    settings.providerId !== template.ownerId ||
    settings.definitionId !== categoryCapabilityId(category, name)
  )
    return undefined
  const version = canonicalDigest({ template, publication, settings }).slice(7)
  const origin = {
    kind: 'asset' as const,
    assetId: publication.assetRef,
    releaseRef: `${publication.assetRef}/${publication.version}`,
  }
  const implementationRef = `${category}/${canonicalDigest(publication).slice(7)}`
  const gates = template.gates.map(gate => {
    const { effects, ...made } = gatePermission(template, name, gate, settings.version, {
      origin,
      itemId: gate.id,
      revision: version,
    })
    const permission = asStored(
      made,
      settings.items.find(item => item.id === gate.id),
    )
    const binding = {
      capabilityId: permission.capabilityId,
      enforcementKey: permission.enforcementKey,
      implementationRef,
      action: 'invoke',
      interpretationRef: PERMISSION_INTERPRETATION,
    }
    return { permission, binding, effects }
  })
  try {
    for (const gate of gates) {
      const expected = projected(gate.permission)
      if (
        !expected.items.every(item => settings.items.some(found => equal(found, item))) ||
        !expected.groups.every(group => settings.groups.some(found => equal(found, group)))
      )
        return undefined
    }
  } catch {
    return undefined
  }
  const reference = {
    ownerId: template.ownerId,
    definitionId: categoryCapabilityId(category, name),
    version,
  }
  const body = {
    reference,
    origin,
    settings: [settings],
    permissions: gates.map(gate => gate.permission),
    enforcementBindings: gates.map(gate => gate.binding),
  }
  const release = toolPermissionReleaseSchema.safeParse({
    declaration: { ...body, reference: { ...reference, digest: canonicalDigest(body).slice(7) } },
    interpretations: gates.map(({ binding, permission, effects }) => ({
      binding,
      definition: permission,
      effects,
    })),
  })
  return release.success ? release.data : undefined
}

const pickOf = (value: unknown): CategoryGate['default'] | undefined => {
  const pick: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'pick') : undefined
  return pick === 'deny' || pick === 'ask' || pick === 'auto' ? pick : undefined
}

export function storedCategoryGateTemplate(
  publication: AssetPublicationRef,
  settings: SettingDefinitions,
): CategoryGateTemplate | undefined {
  const gates: CategoryGate[] = []
  for (const item of settings.items) {
    if (item.category !== 'governance') continue
    const gate = gateOfItem(item.id, item.presentation.title, item)
    if (gate === undefined) return undefined
    gates.push(gate)
  }
  const template = categoryGateTemplateSchema.safeParse({
    category: publication.category,
    ownerId: settings.providerId,
    gates,
  })
  return template.success ? template.data : undefined
}

export function storedCategoryGateRelease(
  publication: AssetPublicationRef,
  settings: SettingDefinitions,
): Readonly<{ template: CategoryGateTemplate; release: ToolPermissionRelease }> | undefined {
  const template = storedCategoryGateTemplate(publication, settings)
  if (template === undefined) return undefined
  const release = categoryGateRelease({ template, publication, settings })
  return release === undefined ? undefined : { template, release }
}
