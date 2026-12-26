import { list, type Registry, type Scope } from '@omne-harness/dynamis'
import { readManifest, type PluginManifest } from '@omne-harness/plugin-protocol'

export const EXEMPLARS = 'plugin.exemplars'

export type RawExemplar = Readonly<{
  title?: unknown
  summary?: unknown
  files?: unknown
}>

export type ParsedExemplar = Readonly<{
  name: string
  title: string
  summary: string
  files: Readonly<Record<string, string>>
  manifest: PluginManifest
  points: ReadonlySet<string>
  ports: ReadonlySet<string>
}>

function cleanTextFiles(given: unknown): Readonly<Record<string, string>> | undefined {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return undefined
  const entries = Object.entries(given as Readonly<Record<string, unknown>>)
  if (!entries.every(([, text]) => typeof text === 'string')) return undefined
  return Object.fromEntries(entries as [string, string][])
}

function footprintOf(manifest: PluginManifest): Pick<ParsedExemplar, 'points' | 'ports'> {
  const members = [...(manifest.server?.members ?? []), ...(manifest.client?.members ?? [])]
  const needs = [...(manifest.server?.needs ?? []), ...(manifest.client?.needs ?? [])]
  return {
    points: new Set(members.map(each => each.point)),
    ports: new Set(needs),
  }
}

function parseOne(name: string, raw: RawExemplar): ParsedExemplar | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { title, summary, files } = raw
  if (typeof title !== 'string' || typeof summary !== 'string') return undefined
  const clean = cleanTextFiles(files)
  const manifestText = clean?.['plugin.json']
  if (clean === undefined || manifestText === undefined) return undefined
  const parsed = readManifest(manifestText)
  if (parsed.kind !== 'read') return undefined
  return {
    name,
    title,
    summary,
    files: clean,
    manifest: parsed.manifest,
    ...footprintOf(parsed.manifest),
  }
}

export function exemplarsOn(
  registry: Registry | 'unavailable',
  scope: Scope,
): readonly ParsedExemplar[] {
  if (registry === 'unavailable') return []
  const listing = list<RawExemplar>(registry, EXEMPLARS, null, scope)
  if (listing.kind !== 'read') return []
  return listing.items
    .flatMap(({ entry }) => {
      const parsed = parseOne(entry.key, entry.item)
      return parsed === undefined ? [] : [parsed]
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

export function exemplarsUsingPoint(exemplars: readonly ParsedExemplar[], point: string): string[] {
  if (point === 'plugin.ports') {
    const withPorts = exemplars.filter(each => each.ports.size > 0)
    return withPorts.length === 0
      ? []
      : [
          'exemplars using lent ports (with OmneExtensions among your tools: export category=plugin name=<name> dir=<dir>):',
          ...withPorts.map(
            each => `  ${each.name} (${[...each.ports].sort().join(', ')}) — ${each.summary}`,
          ),
        ]
  }
  const matched = exemplars.filter(each => each.points.has(point))
  return matched.length === 0
    ? []
    : [
        'exemplars using this point (with OmneExtensions among your tools: export category=plugin name=<name> dir=<dir>):',
        ...matched.map(each => `  ${each.name} — ${each.summary}`),
      ]
}

export function exemplarsUsingPort(
  exemplars: readonly ParsedExemplar[],
  portKey: string,
): string[] {
  const matched = exemplars.filter(each => each.ports.has(portKey))
  return matched.length === 0
    ? []
    : [
        `exemplars using port ${portKey} (with OmneExtensions among your tools: export category=plugin name=<name> dir=<dir>):`,
        ...matched.map(each => `  ${each.name} — ${each.summary}`),
      ]
}

export function exemplarShown(one: ParsedExemplar): string[] {
  return [
    `${one.name}   plugin exemplar   ${one.title}`,
    one.summary,
    `files (${String(Object.keys(one.files).length)}): ${Object.keys(one.files).sort().join(', ')}`,
    ...(one.points.size === 0 ? [] : [`points: ${[...one.points].sort().join(', ')}`]),
    ...(one.ports.size === 0 ? [] : [`needs: ${[...one.ports].sort().join(', ')}`]),
    `to copy into your workspace, with OmneExtensions among your tools: export with category "plugin", name "${one.name}", dir "${one.name}"`,
  ]
}
