import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import { pluginProtocol, wantedOf, type PluginProtocol } from '@omne-harness/plugin-protocol'
import { actingFor, tenantText } from './acting.ts'
import { createWantedObservation } from './observe-wanted.ts'
import type {
  Asker,
  KeptData,
  OperatorRows,
  OperatorRowStanding,
  PluginReports,
  PluginSource,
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

type DeclaredRow = NonNullable<SourcePlugin['manifest']['operator']>['rows'][number]

/** One declared row as the package holds it: its files, and the digest of its own manifest as the pin. */
function inPackage(plugin: SourcePlugin, row: DeclaredRow) {
  const prefix = `${row.directory}/`
  const files = plugin.files.filter(file => file.path.startsWith(prefix))
  const pin = files.find(file => file.path === `${prefix}manifest.json`)?.digest ?? ''
  return { files, pin, bytes: files.reduce((sum, file) => sum + file.bytes, 0) }
}

const NOT_HERE: OperatorRowStanding = { state: 'absent', running: null, detail: null }

export function createPluginContribution(
  input: PluginContributionInput,
): AccessContribution<PluginProtocol> {
  const { principals, source, reports, data, operatorRows } = input
  const viewOf = (plugin: SourcePlugin, row: DeclaredRow, standing: OperatorRowStanding) => {
    const held = inPackage(plugin, row)
    return {
      id: row.id,
      title: row.title,
      requires: [...row.requires],
      pin: held.pin,
      files: held.files.length,
      bytes: held.bytes,
      ...standing,
    }
  }
  /** The plugin a person names, as this tenant is offered it, and the row of it they name. */
  const rowOf = async (
    call: Readonly<{ principal: LoginIdentity }>,
    body: Readonly<{ tenant: TenantId; name: string; row?: string }>,
  ) => {
    const tenant = tenantText(body.tenant)
    const principal = await actingFor(principals, call.principal, tenant)
    if ('outcome' in principal) return { answer: principal }
    const list = await listed({ principal, tenant })
    if (list.kind !== 'read') return { answer: UNAVAILABLE }
    const plugin = list.offered.find(each => each.manifest.name === body.name)
    const row = plugin?.manifest.operator?.rows.find(each => each.id === body.row)
    return { asker: { principal, tenant }, plugin, row }
  }
  const readWhole = async (asker: Asker, plugin: SourcePlugin, path: string, size: number) => {
    const parts: Uint8Array[] = []
    let offset = 0
    for (;;) {
      const at = {
        name: plugin.manifest.name,
        version: plugin.version,
        path,
        offset,
        limit: PART_BYTES,
      }
      const read = await source.read(asker, at)
      if (read.kind !== 'read') return undefined
      parts.push(read.part)
      if (read.next === null) break
      offset = read.next
    }
    const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of parts) {
      whole.set(part, at)
      at += part.length
    }
    return whole.length === size ? whole : undefined
  }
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
      async 'describe-operator-rows'(call, body): Promise<Answer<'describe-operator-rows'>> {
        const found = await rowOf(call, body)
        if ('answer' in found) return found.answer
        if (found.plugin === undefined) return { outcome: 'not-found', body: {} }
        const { plugin } = found
        try {
          const rows = await Promise.all(
            (plugin.manifest.operator?.rows ?? []).map(async row =>
              viewOf(
                plugin,
                row,
                operatorRows === undefined
                  ? NOT_HERE
                  : await operatorRows.standing(row.id, inPackage(plugin, row).pin),
              ),
            ),
          )
          return {
            outcome: 'succeeded',
            body: { here: operatorRows?.here() ?? 'operator', rows },
          }
        } catch {
          return UNAVAILABLE
        }
      },
      async 'add-operator-row'(call, body): Promise<Answer<'add-operator-row'>> {
        const found = await rowOf(call, body)
        if ('answer' in found) return found.answer
        const { plugin, row, asker } = found
        if (plugin === undefined || row === undefined) return { outcome: 'not-found', body: {} }
        if (operatorRows === undefined || operatorRows.here() !== 'consent')
          return { outcome: 'unsupported', body: {} }
        const held = inPackage(plugin, row)
        if (held.pin === '')
          return {
            outcome: 'not-committed',
            body: {
              reason: 'no-manifest',
              detail: `${row.directory}/manifest.json is not in the package`,
            },
          }
        const files: { path: string; bytes: Uint8Array }[] = []
        for (const file of held.files) {
          const bytes = await readWhole(asker, plugin, file.path, file.bytes).catch(() => undefined)
          if (bytes === undefined) return UNAVAILABLE
          files.push({ path: file.path.slice(row.directory.length + 1), bytes })
        }
        const done = await operatorRows
          .add({ id: row.id, pin: held.pin, requires: row.requires, files })
          .catch(() => ({ kind: 'unknown' as const }))
        if (done.kind === 'done')
          return { outcome: 'succeeded', body: { row: viewOf(plugin, row, done.standing) } }
        if (done.kind === 'refused')
          return { outcome: 'not-committed', body: { reason: done.reason, detail: done.detail } }
        return done.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
      },
      async 'remove-operator-row'(call, body): Promise<Answer<'remove-operator-row'>> {
        const found = await rowOf(call, body)
        if ('answer' in found) return found.answer
        const { plugin, row } = found
        if (plugin === undefined || row === undefined) return { outcome: 'not-found', body: {} }
        if (operatorRows === undefined || operatorRows.here() !== 'consent')
          return { outcome: 'unsupported', body: {} }
        const done = await operatorRows
          .remove(row.id, inPackage(plugin, row).pin)
          .catch(() => ({ kind: 'unknown' as const }))
        if (done.kind === 'done')
          return { outcome: 'succeeded', body: { row: viewOf(plugin, row, done.standing) } }
        if (done.kind === 'refused')
          return { outcome: 'not-committed', body: { reason: done.reason, detail: done.detail } }
        return done.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
      },
    },
    observations: { 'observe-wanted': createWantedObservation({ principals, source, reports }) },
  }
}
