import type { SettingDefinitions } from '@omne-harness/settings'
import { GovernanceDefinitionBundleSchema } from '@omne-harness/governance-contract'
import { projectPermissionSettings, type PermissionDefinition } from '@omne-harness/permissions'
import { canonicalDigest } from '@omne-harness/tool/digest'
import {
  commandGatesOf,
  reachGateOf,
  toolGatesOf,
  type Adoption,
  type ToolDefinition,
  type ToolGate,
  type ToolImplementationShape,
} from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  PERMISSION_INTERPRETATION,
  permissionInterpretationSchema,
} from '../rows/governance/permission-interpretation.ts'

export const TOOL_GOVERNANCE_OWNER = 'harness-server.tool-release'

/** The settings a release tool declares, by its name: its organization source is found by this alone. */
export const toolSettingsDefinitionOf = (name: string) =>
  ({ providerId: TOOL_GOVERNANCE_OWNER, definitionId: `tool.${name}.permissions` }) as const
export const toolPermissionReleaseSchema = z.strictObject({
  declaration: GovernanceDefinitionBundleSchema,
  interpretations: z.array(permissionInterpretationSchema),
})
export type ToolPermissionRelease = z.infer<typeof toolPermissionReleaseSchema>

export const releasedGateSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  default: z.enum(['deny', 'ask', 'auto']),
  ceiling: z.enum(['ask', 'deny']).optional(),
  targeted: z.literal(true).exactOptional(),
  known: z.array(z.string().min(1)).min(1).readonly().exactOptional(),
  refusedFor: z.literal('session').exactOptional(),
  outside: z.literal(true).exactOptional(),
  commands: z.array(z.string().min(1)),
})
export type ReleasedGate = z.infer<typeof releasedGateSchema>

export function toolEnforcementKey(gate: Pick<ToolGate, 'id'>): string {
  return `tool.${gate.id}`
}

export function releasedGatesOf(
  definition: Pick<ToolDefinition, 'kind'> & ToolImplementationShape,
  named: readonly string[],
): ReleasedGate[] {
  const commands = definition.kind === 'commands' ? definition.commands.map(c => c.name) : [null]
  const reach = definition.kind === 'function' ? reachGateOf(definition, null)?.gate : undefined
  return toolGatesOf(definition).flatMap(({ on: _layers, ...gate }) => {
    if (gate.id === reach?.id) return [{ ...gate, commands: [] }]
    const own = commands.filter(command =>
      commandGatesOf(definition, command, named).some(
        found => found.kind === 'gate' && found.gate.id === gate.id,
      ),
    )
    return own.length === 0
      ? []
      : [{ ...gate, commands: own.filter((name): name is string => name !== null) }]
  })
}

function gatePolicy(name: string, gate: ReleasedGate) {
  const { commands } = gate
  const covers =
    commands.length === 0
      ? '全部调用'
      : ` ${commands.join('、')} ${commands.length === 1 ? '这条命令' : '这几条命令'}`
  return gateRules({
    title: `${name}：${gate.title}`,
    description:
      gate.targeted === true && commands.length === 0
        ? `管 ${name} 起的程序能连哪里。`
        : `管 ${name} 的${covers}。`,
    default: gate.default,
    ...(gate.ceiling === undefined ? {} : { ceiling: gate.ceiling }),
    ...(gate.targeted === undefined ? {} : { targeted: gate.targeted }),
    ...(gate.known === undefined ? {} : { known: gate.known }),
  })
}

/** The three values of every gate, strictest first, as a person reads them now. */
export const GATE_VALUES = [
  { id: 'deny', title: '不允许', description: 'agent 不能用。', permitsOperation: false },
  { id: 'ask', title: '询问', description: '每次先问你。', permitsOperation: true },
  { id: 'auto', title: '自动', description: '直接用，不问你。', permitsOperation: true },
] as const
/** The values of a gate nobody is asked at: what it guards runs while no one waits for an answer, so a person allows it beforehand or not at all. */
export const STANDING_VALUES = [
  {
    id: 'deny',
    title: '不允许',
    description: '用不了这一样，别的功能照常。',
    permitsOperation: false,
  },
  { id: 'auto', title: '允许', description: '一直可以用，随时能收回。', permitsOperation: true },
] as const
const GATE_EFFECTS = { deny: 'deny', ask: 'need-decision', auto: 'allow' } as const

/** A gate under a ceiling has only the values no wider than it; without one, all three. */
function valuesUnder(ceiling: ReleasedGate['ceiling']) {
  const widest =
    ceiling === undefined
      ? GATE_VALUES.length
      : 1 + GATE_VALUES.findIndex(value => value.id === ceiling)
  return GATE_VALUES.slice(0, widest)
}

export function gateRules(
  gate: Pick<ReleasedGate, 'title' | 'default' | 'ceiling' | 'targeted' | 'known'> & {
    description: string
    standing?: true
  },
) {
  const values = gate.standing === true ? STANDING_VALUES : valuesUnder(gate.ceiling)
  const ids = values.map(value => value.id)
  return {
    title: gate.title,
    description: gate.description,
    approvalEffect: '在选定授权范围内允许调用；仍须满足身份、持有、当前规则和执行环境要求。',
    supportedScopes: [
      { kind: 'one-time-call', description: '仅允许原调用及其原参数。' },
      { kind: 'session', description: '允许原逻辑会话中的适用调用。' },
      { kind: 'tenant', description: '允许本租户中的适用调用，仍受组织上界限制。' },
    ],
    assignmentLayers: ['organization', 'tenant', 'session'],
    values: values.map(value => ({ ...value })),
    comparison: {
      strictOrder: ids,
      distances: ids.map((_, row) => ids.map((_, column) => Math.abs(row - column))),
    },
    defaultRule: {
      pick: gate.default,
      allowedSet: null,
      ...(gate.known && { targets: gate.known.map(target => ({ target, pick: 'auto' })) }),
    },
    ...(gate.targeted === undefined ? {} : { targeted: gate.targeted }),
    effects: ids.map(value => ({ value, effect: GATE_EFFECTS[value] })),
    interpretationRef: PERMISSION_INTERPRETATION,
  } satisfies Pick<
    PermissionDefinition,
    | 'title'
    | 'description'
    | 'approvalEffect'
    | 'supportedScopes'
    | 'assignmentLayers'
    | 'values'
    | 'comparison'
    | 'defaultRule'
    | 'targeted'
  > & {
    effects: z.infer<typeof permissionInterpretationSchema>['effects']
    interpretationRef: string
  }
}

/** A tool a tenant holds: its gates are declared, and no settings item configures them. */
export type HeldControlledTool = Readonly<{
  name: string
  adoption: Adoption
  definition: string
  gates: readonly ReleasedGate[]
}>

/** The gates of a held tool as permissions: the declared default, the rule of the session, nothing stored for a tenant. */
export function heldToolPermission(input: HeldControlledTool): ToolPermissionRelease {
  const version = canonicalDigest(input).slice(7)
  const origin = {
    kind: 'asset' as const,
    assetId: `harness.held-tool.${input.name}`,
    releaseRef: `harness.held-tool.${input.name}/${version}`,
  }
  const gates = input.gates.map(gate => {
    const { effects, interpretationRef, ...rules } = gatePolicy(input.name, gate)
    const permission: PermissionDefinition = {
      ...rules,
      supportedScopes: rules.supportedScopes.filter(scope => scope.kind !== 'tenant'),
      assignmentLayers: ['session'],
      reference: { origin, itemId: gate.id, revision: version },
      capabilityId: `held-tool.${input.name}`,
      enforcementKey: toolEnforcementKey(gate),
      settings: null,
    }
    const binding = {
      capabilityId: permission.capabilityId,
      enforcementKey: permission.enforcementKey,
      implementationRef: `held-tool/${version}`,
      action: 'invoke',
      interpretationRef,
    }
    return { permission, binding, effects }
  })
  const reference = {
    ownerId: TOOL_GOVERNANCE_OWNER,
    definitionId: `held-tool.${input.name}`,
    version,
  }
  const body = {
    reference,
    origin,
    settings: [],
    permissions: gates.map(gate => gate.permission),
    enforcementBindings: gates.map(gate => gate.binding),
  }
  return toolPermissionReleaseSchema.parse({
    declaration: { ...body, reference: { ...reference, digest: canonicalDigest(body).slice(7) } },
    interpretations: gates.map(({ binding, permission, effects }) => ({
      binding,
      definition: permission,
      effects,
    })),
  })
}

type ControlledTool = {
  name: string
  adoption: Adoption
  module: { package: string; export: string; executor: Adoption; artifacts: string }
  definition: string
  gates: readonly ReleasedGate[]
  ordinarySettings?: Pick<SettingDefinitions, 'groups' | 'items'>
}

export function toolPermissionRelease(input: ControlledTool): ToolPermissionRelease {
  const unversioned = releaseAtVersion(input, 'unversioned', 'unversioned')
  const settingsVersion = canonicalDigest(unversioned.declaration.settings).slice(7)
  const draft = releaseAtVersion(input, 'unversioned', settingsVersion)
  return releaseAtVersion(input, canonicalDigest({ tool: input, draft }).slice(7), settingsVersion)
}

function releaseAtVersion(
  input: ControlledTool,
  version: string,
  settingsVersion: string,
): ToolPermissionRelease {
  const origin = {
    kind: 'asset' as const,
    assetId: `harness.tool.${input.name}`,
    releaseRef: `harness.tool.${input.name}/${version}`,
  }
  const implementationRef = `tool/${canonicalDigest(input).slice(7)}`
  const gates = input.gates.map(gate => {
    const { effects, interpretationRef, ...rules } = gatePolicy(input.name, gate)
    const permission: PermissionDefinition = {
      ...rules,
      reference: { origin, itemId: gate.id, revision: version },
      capabilityId: `tool.${input.name}`,
      enforcementKey: toolEnforcementKey(gate),
      settings: {
        ...toolSettingsDefinitionOf(input.name),
        version: settingsVersion,
        itemId: gate.id,
        groupId: `tool.${input.name}`,
        groupTitle: `${input.name} 工具`,
        groupDescription: `${input.name} 调用的权限规则。`,
      },
    }
    const projection = projectPermissionSettings(permission)
    if (projection.kind !== 'projected') throw new Error('Tool permission release is invalid')
    const binding = {
      capabilityId: permission.capabilityId,
      enforcementKey: permission.enforcementKey,
      implementationRef,
      action: 'invoke',
      interpretationRef,
    }
    return { permission, settings: projection.definition, binding, effects }
  })
  const [first] = gates
  const base =
    first?.settings ??
    (input.ordinarySettings === undefined
      ? undefined
      : {
          ...toolSettingsDefinitionOf(input.name),
          version: settingsVersion,
          groups: [],
          items: [],
        })
  const settings =
    base === undefined
      ? []
      : [
          {
            ...base,
            version: settingsVersion,
            groups: [...(first?.settings.groups ?? []), ...(input.ordinarySettings?.groups ?? [])],
            items: [
              ...gates.flatMap(gate => gate.settings.items),
              ...(input.ordinarySettings?.items ?? []),
            ],
          },
        ]
  const reference = { ownerId: TOOL_GOVERNANCE_OWNER, definitionId: `tool.${input.name}`, version }
  const body = {
    reference,
    origin,
    settings,
    permissions: gates.map(gate => gate.permission),
    enforcementBindings: gates.map(gate => gate.binding),
  }
  return toolPermissionReleaseSchema.parse({
    declaration: { ...body, reference: { ...reference, digest: canonicalDigest(body).slice(7) } },
    interpretations: gates.map(({ binding, permission, effects }) => ({
      binding,
      definition: permission,
      effects,
    })),
  })
}
