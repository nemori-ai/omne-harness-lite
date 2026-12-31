import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import { pluginProtocol, wantedOf, type PluginProtocol } from '@omne-harness/plugin-protocol'
import { actingFor, tenantText } from './acting.ts'
import { createWantedObservation } from './observe-wanted.ts'
import { operatorRowOperations } from './operator-row-operations.ts'
import { stockOperations } from './stock-operations.ts'
import type {
  Asker,
  KeptData,
  OperatorRows,
  PluginReports,
  PluginSource,
  PluginStock,
  PointQuestions,
  SourcePlugin,
  TargetTenantPrincipals,
} from './ports.ts'

export type PluginContributionInput = Readonly<{
  principals: TargetTenantPrincipals
  source: PluginSource
  reports: PluginReports
  data: KeptData
  /** Absent: this deployment takes no operator row from a plugin, and says so. */
  operatorRows?: OperatorRows
  stock?: PluginStock
  questions?: PointQuestions
}>

type Answer<K extends keyof PluginProtocol['operations']> = AnswerOf<
  PluginProtocol['operations'][K]
>

/** The most one read gives back; a larger limit reads one part of this size. A part travels as text, and this many bytes fit the text one answer may carry. */
const PART_BYTES = 720_000

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const GONE = Object.freeze({ kind: 'unavailable' as const })
const LOST = Object.freeze({ kind: 'unknown' as const })
const notFound = (reason: 'plugin' | 'file') => ({
  outcome: 'not-found' as const,
  body: { reason },
})

/** What the source offers that some side is to load: a name offered twice is not among it. */
function loadable(offered: readonly SourcePlugin[]): readonly SourcePlugin[] {
  const names = new Set(
    (['client', 'server'] as const).flatMap(side => wantedOf(offered, side).map(w => w.name)),
  )
  return offered.filter(each => names.has(each.manifest.name))
}

export function createPluginContribution(
  input: PluginContributionInput,
): AccessContribution<PluginProtocol> {
  const { principals, source, reports, data, operatorRows, stock, questions } = input
  const listed = (asker: Asker) =>
    source.list(asker).catch(() => ({ kind: 'unavailable' as const }))

  return {
    protocol: pluginProtocol,
    operations: {
      async 'list-wanted'(call, body): Promise<Answer<'list-wanted'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const list = await listed({ principal, tenant })
        if (list.kind !== 'read') return UNAVAILABLE
        const byName = new Map(list.offered.map(each => [each.manifest.name, each]))
        const plugins = wantedOf(list.offered, body.side).map(({ name, version }) => {
          const { manifestText, files } = byName.get(name)!
          return {
            name,
            version,
            manifest: manifestText,
            files: files.map(({ path, digest, bytes }) => ({ path, digest, bytes })),
          }
        })
        return { outcome: 'succeeded', body: { plugins } }
      },
      async 'read-file'(call, body): Promise<Answer<'read-file'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const asker = { principal, tenant }
        const list = await listed(asker)
        if (list.kind !== 'read') return UNAVAILABLE
        const { name, version, path, offset, limit } = body
        const plugin = loadable(list.offered).find(
          each => each.manifest.name === name && each.version === version,
        )
        if (plugin === undefined) return notFound('plugin')
        if (!plugin.files.some(file => file.path === path)) return notFound('file')
        if (limit === 0) return { outcome: 'limited', body: {} }
        const at = { name, version, path, offset, limit: Math.min(limit, PART_BYTES) }
        const read = await source.read(asker, at).catch(() => ({ kind: 'unavailable' as const }))
        if (read.kind === 'absent') return notFound(read.what)
        if (read.kind !== 'read') return UNAVAILABLE
        return {
          outcome: 'succeeded',
          body: { part: read.part, next: read.next, bytes: read.bytes },
        }
      },
      async 'report-loaded'(call, body): Promise<Answer<'report-loaded'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const { plugins, points, parts, handed, entries, runtime, ports, form } = body
        try {
          const told = {
            plugins,
            points,
            parts,
            ...(handed !== undefined && { handed }),
            ...(entries !== undefined && { entries }),
            ...(runtime !== undefined && { runtime }),
            ...(ports !== undefined && { ports }),
            ...(form !== undefined && { form }),
          }
          const kept = reports.record(tenant, body.client, told)
          return kept === 'kept' ? { outcome: 'succeeded', body: {} } : UNAVAILABLE
        } catch {
          return UNKNOWN
        }
      },
      async 'list-reports'(call, body): Promise<Answer<'list-reports'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        try {
          return { outcome: 'succeeded', body: { clients: [...reports.reportsOf(tenant)] } }
        } catch {
          return UNAVAILABLE
        }
      },
      async 'describe-data'(call, body): Promise<Answer<'describe-data'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const kept = await data.describe({ principal, tenant }, body.name).catch(() => GONE)
        return kept.kind === 'done' ? { outcome: 'succeeded', body: kept.value } : UNAVAILABLE
      },
      async 'clear-data'(call, body): Promise<Answer<'clear-data'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const done = await data.clear({ principal, tenant }, body.name).catch(() => LOST)
        if (done.kind === 'done') return { outcome: 'succeeded', body: done.value }
        return done.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
      },
      async 'ask-points'(call, body): Promise<Answer<'ask-points'>> {
        const tenant = tenantText(body.tenant)
        const principal = await actingFor(principals, call.principal, tenant)
        if ('outcome' in principal) return principal
        const { command, params } = body
        const told = await questions
          ?.ask({ principal, tenant }, { command, params })
          .catch(() => GONE)
        if (told === undefined || told.kind === 'unavailable') return UNAVAILABLE
        return {
          outcome: told.kind === 'said' ? 'succeeded' : 'invalid',
          body: { text: told.text },
        }
      },
      ...stockOperations({ principals, stock }),
      ...operatorRowOperations({ principals, source, operatorRows, listed }),
    },
    observations: { 'observe-wanted': createWantedObservation({ principals, source, reports }) },
  }
}
