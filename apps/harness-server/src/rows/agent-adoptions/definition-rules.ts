import type { Context } from '@deepseek-ai/cordis'
import {
  letThroughItemOf,
  namedExtensionsOf,
  type AgentDefinition,
  type LetThroughRequest,
} from '@omne-harness/agent-contract'
import type { AgentPortraitFacts, HeldReference } from '@omne-harness/agent-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import type { UnusableExtension } from '@omne-harness/loop-extension-contract'
import type { PermissionDefinition } from '@omne-harness/permissions'
import { tenantPermissionDeclarations } from '../../entry/permission-declarations.ts'
import { definitionSwitchIn, type SwitchStanding } from './definition-switches.ts'
import { namedChecksPortsOf, standingOf } from './named-checks.ts'

type Rules = NonNullable<AgentPortraitFacts['rules']>
type Gate = Readonly<{ capabilityId: string; enforcementKey: string }>

const AWAY: Readonly<Record<UnusableExtension, string>> = {
  'not-held': '你没有这件检查',
  disabled: '它被禁用了',
  'no-version': '它没有一版在用',
  'loop-point': '它挂在推进方式的点上，不能当检查',
  'plugin-program': '插件带来的脚本不在你的电脑上跑',
  'no-builtin': '带它来的插件没有在跑',
  'plugin-not-let': '带它来的插件还没得到看会话内容的许可',
  'program-closed': '它要在这台电脑上跑脚本，你还没打开',
  'program-unsettled': '它要在这台电脑上跑脚本，旧值还没接上，先按没打开算',
}

function shown(standing: SwitchStanding) {
  if (standing === 'unavailable') return undefined
  return standing === 'unsettled' ? { idle: '旧值还没接上，照样先问你' } : standing
}

/** The gates there are now, by the two names a definition writes. */
export function gatesOf(ctx: Context, tenant: TenantId) {
  const declared = tenantPermissionDeclarations(ctx, tenant).flatMap(({ asset, governance }) =>
    governance.interpretations.map(({ definition }) => ({ asset, definition })),
  )
  return ({ capabilityId, enforcementKey }: Gate) => {
    const found = declared.find(
      ({ definition }) =>
        definition.capabilityId === capabilityId && definition.enforcementKey === enforcementKey,
    )
    return {
      definition: found?.definition,
      said: found?.definition.title ?? `${capabilityId} 的 ${enforcementKey}`,
    }
  }
}

/** Why a request would come to nothing whatever a person opens; undefined where it can count. */
export function idleBecause(
  { capabilityId, enforcementKey, target }: LetThroughRequest,
  gate: PermissionDefinition | undefined,
  { permissionBounds }: Pick<AgentDefinition, 'permissionBounds'>,
): string | undefined {
  if (gate === undefined) return '现在没有这道关口'
  if (gate.targeted === true && target === undefined) return '要写明对哪一个目标'
  if (gate.targeted !== true && target !== undefined) return '这道关口不分目标'
  const widest = gate.comparison?.strictOrder.at(-1)
  const asking = gate.values.find(({ id }) => id === widest)
  if (asking === undefined || widest === 'ask' || !asking.permitsOperation) return '这道关口总要问'
  const own = permissionBounds?.find(
    bound => bound.capabilityId === capabilityId && bound.enforcementKey === enforcementKey,
  )
  return own === undefined || own.allowedSet.includes(asking.id)
    ? undefined
    : '它自己立的「最多做到」更严'
}

/** What a definition lays down for the sessions that run by it, as it stands now; undefined where it lays down nothing. */
export async function definitionRulesOf(
  ctx: Context,
  tenant: TenantId,
  definition: AgentDefinition,
  held: (reference: AgentDefinition['references'][number]) => HeldReference,
): Promise<Rules | undefined> {
  const { name, references, permissionBounds = [], letThrough = [] } = definition
  const named = namedExtensionsOf(definition)
  if (permissionBounds.length + letThrough.length + named.length === 0) return undefined
  const gateOf = gatesOf(ctx, tenant)
  const switchOf = definitionSwitchIn(ctx)
  const ports = namedChecksPortsOf(ctx)
  const access = { principal: undefined as unknown, tenant }
  return {
    bounds: permissionBounds.map(bound => {
      const gate = gateOf(bound)
      const titled = (id: string) =>
        gate.definition?.values.find(value => value.id === id)?.title ?? id
      return { gate: gate.said, allowed: bound.allowedSet.map(titled) }
    }),
    checks: await Promise.all(
      named.map(async reference => {
        const naming = { name, references, carried: false }
        const standing = await standingOf(ports, access, naming, reference.capability.name)
        const away = standing.kind === 'unusable' ? AWAY[standing.why] : null
        return {
          reference: held(reference),
          away: standing.kind === 'unavailable' ? undefined : away,
        }
      }),
    ),
    asks: await Promise.all(
      letThrough.map(async request => {
        const gate = gateOf(request)
        const idle = idleBecause(request, gate.definition, definition)
        const standing =
          idle === undefined
            ? shown(await switchOf(tenant, name, letThroughItemOf(request)))
            : ({ idle } as const)
        return {
          gate: gate.said,
          ...(request.target === undefined ? {} : { target: request.target }),
          standing,
        }
      }),
    ),
  }
}
