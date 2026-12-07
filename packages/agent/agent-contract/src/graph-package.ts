import {
  readBodyText,
  type JsonValue,
  type PackageManifestEntry,
  type PackageReader,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  entryText,
  frontmatterFields,
  said,
  splitFrontmatter,
  type Fields,
  type Read,
} from './frontmatter.ts'

export const GRAPH_BODY_LIMITS = Object.freeze({
  maxBytes: 512 * 1024,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 65_536,
  maxNumberLength: 32,
})

/** The two files a definition with a graph is: the file with the frontmatter, the file of the graph, and what the definition is called. */
export type GraphPackageFiles = Readonly<{
  doc: string
  graph: string
  what: string
  fields: readonly string[]
}>

export type GraphPackage = Readonly<{ fields: Fields; description: string; graph: JsonValue }>

function filesOf(
  entries: readonly PackageManifestEntry[],
  files: GraphPackageFiles,
): Read<readonly [PackageManifestEntry, PackageManifestEntry]> {
  const declared = entries.find(each => each.path === files.doc)
  const graph = entries.find(each => each.path === files.graph)
  if (declared === undefined) return said(`the directory has no ${files.doc} at its root`)
  if (graph === undefined) return said(`the directory has no ${files.graph} at its root`)
  const other = entries.find(each => each !== declared && each !== graph)
  return other === undefined
    ? succeed([declared, graph])
    : said(`${files.what} is ${files.doc} and ${files.graph}; the directory also has ${other.path}`)
}

export async function readGraphPackage(
  pkg: PackageReader,
  files: GraphPackageFiles,
): Promise<Read<GraphPackage>> {
  const manifest = await pkg.manifest()
  if (!('ok' in manifest)) return fail({ kind: 'source-failed', failure: manifest.failure })
  const found = filesOf(manifest.ok.entries, files)
  if (!('ok' in found)) return found
  const [declared, drawn] = found.ok
  const text = await entryText(pkg, declared)
  if (!('ok' in text)) return text
  const written = await entryText(pkg, drawn)
  if (!('ok' in written)) return written
  const graph = readBodyText(written.ok, GRAPH_BODY_LIMITS)
  if (graph.kind !== 'ok') return said(`${files.graph} is not JSON`)
  const parts = splitFrontmatter(text.ok)
  if (parts === undefined)
    return said(
      `${files.doc} has no frontmatter: it starts with a line of three dashes, then the fields, then a line of three dashes`,
    )
  const fields = frontmatterFields(files.doc, parts.yaml, files.fields)
  if (!('ok' in fields)) return fields
  const drawing = JSON.parse(writeJsonText(graph.value)) as JsonValue
  return succeed({ fields: fields.ok, description: parts.rest.trim(), graph: drawing })
}
