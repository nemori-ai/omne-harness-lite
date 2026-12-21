import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { PluginProtocol } from '@omne-harness/plugin-protocol'
import { actingFor, tenantText } from './acting.ts'
import type {
  Asker,
  OperatorRows,
  OperatorRowStanding,
  PluginSource,
  SourcePlugin,
  TargetTenantPrincipals,
} from './ports.ts'

type Answer<K extends keyof PluginProtocol['operations']> = AnswerOf<
  PluginProtocol['operations'][K]
>

const PART_BYTES = 720_000
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })

type DeclaredRow = NonNullable<SourcePlugin['manifest']['operator']>['rows'][number]

/** One declared row as the package holds it: its files, and the digest of its own manifest as the pin. */
function inPackage(plugin: SourcePlugin, row: DeclaredRow) {
  const prefix = `${row.directory}/`
  const files = plugin.files.filter(file => file.path.startsWith(prefix))
  const pin = files.find(file => file.path === `${prefix}manifest.json`)?.digest ?? ''
  return { files, pin, bytes: files.reduce((sum, file) => sum + file.bytes, 0) }
}

const NOT_HERE: OperatorRowStanding = { state: 'absent', running: null, detail: null }

type Listed = (
  asker: Asker,
) => Promise<
  Readonly<{ kind: 'read'; offered: readonly SourcePlugin[] }> | Readonly<{ kind: 'unavailable' }>
>

/** The three operations of the operator rows a plugin brings (packages/plugin/SPEC.md 受信部分). */
export function operatorRowOperations(
  input: Readonly<{
    principals: TargetTenantPrincipals
    source: PluginSource
    operatorRows: OperatorRows | undefined
    listed: Listed
  }>,
): Pick<
  AccessContribution<PluginProtocol>['operations'],
  'describe-operator-rows' | 'add-operator-row' | 'remove-operator-row'
> {
  const { principals, source, operatorRows, listed } = input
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
  return {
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
  }
}
