import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { SERVER_RUNTIME, targetOf } from '@omne-harness/plugin-host-local'
import { judgeMember, reasonText, type Member, type Target } from '@omne-harness/plugin-protocol'
import {
  attachExtensionSight,
  createRevisions,
  type Admission,
  type ClientTree,
  type ExtensionSight,
  type PointRules,
} from '@omne-harness/plugin-tools'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { pluginReportsKey, type PluginReportsService } from '../plugin-access/reports-service.ts'
import { serverPointOf } from '../plugin-server/index.ts'
import { pluginServerKey, type PluginServerService } from '../plugin-server/service.ts'
import { protocolKeys, protocolOf } from './protocol-sight.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

export type ExtensionSightPorts = Readonly<{
  /** The registry of the server tree now, or nothing when the tree is not there. */
  registry(): Registry | undefined
  /** What the connected clients of a tenant told, or nothing when that cannot be read now. */
  reportsOf(tenant: string): Promise<readonly ClientTree[] | undefined>
  onChanged(listener: (registry: Registry) => void): () => void
  /** What names this process in a revision. */
  process: string
  admission?: (tenant: string) => NonNullable<ExtensionSight['admission']>
  membersOf?: (tenant: string, fiber: string) => readonly Member[] | undefined
  categoriesOf?: (tenant: string) => ReturnType<NonNullable<ExtensionSight['categories']>>
}>

const titleFrom =
  (
    membersOf: NonNullable<ExtensionSightPorts['membersOf']>,
    tenant: string,
  ): NonNullable<ExtensionSight['memberTitle']> =>
  (fiber, point, key, id) =>
    membersOf(tenant, fiber)?.find(
      member => member.point === point && member.key === key && (member.id ?? '') === id,
    )?.title

export type ExtensionSights = Readonly<{
  of(tenant: string): ExtensionSight
  revision(): string
  close(): void
}>

/** The trees as each tenant may see them. The revisions are of the registry of this process, the same for every tenant. */
export function createExtensionSights(ports: ExtensionSightPorts): ExtensionSights {
  const revisions = createRevisions({ process: ports.process })
  const first = ports.registry()
  if (first !== undefined) revisions.record(first)
  const stop = ports.onChanged(registry => revisions.record(registry))
  return {
    of: tenant => {
      const scope = scopeOfLayer('tenant', tenant)
      return {
        scope,
        server: () => ports.registry() ?? 'unavailable',
        clients: async () => (await ports.reportsOf(tenant)) ?? 'unavailable',
        revisions,
        ...(ports.admission !== undefined && { admission: ports.admission(tenant) }),
        protocol: (name, major) => protocolOf(ports.registry(), name, major, scope),
        protocols: () => protocolKeys(ports.registry(), scope),
        serverRuntime: () => SERVER_RUNTIME,
        ...(ports.membersOf !== undefined && {
          memberTitle: titleFrom(ports.membersOf, tenant),
        }),
        ...(ports.categoriesOf !== undefined && {
          categories: () => ports.categoriesOf!(tenant),
        }),
      }
    },
    revision: () => revisions.current(),
    close: stop,
  }
}

const PROBES: Readonly<Record<'data' | 'directory' | 'code', Omit<Member, 'point'>>> = {
  data: { key: 'k', data: {} },
  directory: { key: 'k', directory: 'd' },
  code: { key: 'k', module: 'm.js', export: 'm' },
} as unknown as Readonly<Record<'data' | 'directory' | 'code', Omit<Member, 'point'>>>

const judgedRules = (rules: PointRules) => ({
  binding: rules.binding,
  item: {
    kind: rules.item.kind,
    fields: Object.fromEntries(rules.item.fields.map(field => [field.name, field.kind])),
  },
  ...(rules.scopes !== undefined && { scopes: rules.scopes }),
})

function admissionOf(ctx: Context): NonNullable<ExtensionSightPorts['admission']> {
  return tenant =>
    (side, name, rules, form): Admission => {
      const point = side === 'server' ? serverPointOf(ctx, name, tenant) : undefined
      if (side === 'server' && point === undefined)
        return { open: false, reason: `${name} is not a point now` }
      const target: Target =
        point?.kind === 'category'
          ? targetOf(point)
          : { kind: 'point', rules: point?.rules ?? (judgedRules(rules) as never), form }
      const way =
        target.kind === 'category'
          ? target.takes === 'none'
            ? 'directory'
            : target.takes
          : rules.item.kind === 'data'
            ? 'data'
            : 'code'
      const judged = judgeMember(target, { point: name, ...PROBES[way] } as Member)
      if (judged.kind === 'not' && judged.reason.kind !== 'misfit')
        return { open: false, reason: reasonText(judged.reason) }
      return point?.kind === 'category'
        ? { open: true, way, category: point.category }
        : { open: true, way }
    }
}

const sights = new WeakMap<Context, ExtensionSights>()

/** One set of sights for the row, made at the first call: the registry is followed from then on. */
function sightsOf(ctx: Context): ExtensionSights {
  const known = sights.get(ctx)
  if (known !== undefined) return known
  const tree = (): DynamisService | undefined => ctx.get(dynamisKey) as DynamisService | undefined
  const made = createExtensionSights({
    registry: () => tree()?.registry(),
    reportsOf: async tenant => {
      const reports = ctx.get(pluginReportsKey) as PluginReportsService | undefined
      const held = await reports?.heldReportsOf(tenant)
      return held === 'unavailable' ? undefined : held
    },
    onChanged: listener => ctx.on('dynamis-cordis/changed', listener),
    process: randomBytes(2).toString('hex'),
    admission: admissionOf(ctx),
    membersOf: (tenant, fiber) =>
      (ctx.get(pluginServerKey) as PluginServerService | undefined)?.members(tenant, fiber),
    categoriesOf: tenant =>
      (ctx.get(assetCategoriesKey)?.view.list(tenant) ?? []).map(each => ({
        category: each.category,
        creation: each.creation,
        title: each.display.title,
        summary: each.display.summary,
        ...(each.display.when !== undefined && { when: each.display.when }),
      })),
  })
  sights.set(ctx, made)
  ctx.effect(() => () => made.close(), 'tool-bindings.extension-points.close')
  return made
}

export const extensionRevisionOf = (ctx: Context): string => sightsOf(ctx).revision()

/** OmneExtensionPoints sees the trees as the tenant the call acts for; the model gives no tenant. */
export function bindReleaseExtensionPoints(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(parent.tenant)
  if (!tenant.ok) return scope
  return attachExtensionSight(scope, sightsOf(ctx).of(tenant.value))
}
