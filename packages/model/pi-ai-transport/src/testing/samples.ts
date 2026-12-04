import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export type ProductNameScan = Readonly<{
  tests: string
  tables: Readonly<Record<string, readonly Readonly<{ name: string }>[]>>
  evidence: readonly string[]
  lab?: Readonly<{ file: string; routes: readonly string[] }>
}>

export type ProductNameUse = Readonly<{ file: string; line: number; text: string }>

const SOURCE = /\.(?:[cm]?ts|[cm]?js)$/u

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')
}

function sourcesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory())
      return entry.name === 'fixtures' || entry.name === 'node_modules' ? [] : sourcesUnder(path)
    return entry.isFile() && SOURCE.test(entry.name) ? [path] : []
  })
}

// Test sources outside fixtures/ that pick a product record by name or by table position. Evidence
// files may name any record; the lab file only the upstreams its records were recorded on.
export function productNameUses(scan: ProductNameScan): readonly ProductNameUse[] {
  const names = new Set(
    Object.values(scan.tables).flatMap(records => records.map(record => record.name)),
  )
  // A name with a slash may follow one, as in a replay scope or a path; a bare name after a slash
  // is the end of another name.
  const named = [...names].flatMap(name =>
    [...new Set([name, encodeURIComponent(name)])].map(written => {
      const before = written.includes('/') || written !== name ? '\\w.%-' : '\\w./%-'
      return { name, pattern: new RegExp(`(?<![${before}])${escaped(written)}(?![\\w.-])`, 'u') }
    }),
  )
  const tables = Object.keys(scan.tables).map(escaped).join('|')
  if (tables === '') throw new RangeError('a scan names at least one record table')
  const position = new RegExp(
    `\\b(?:${tables})\\s*(?:\\[\\s*\\d+\\s*\\]|\\.at\\()|\\b(?:const|let|var)\\s*\\[[^\\]]+\\]\\s*=\\s*(?:${tables})\\b`,
    'u',
  )
  const evidence = new Set(scan.evidence)
  const labRoutes = new Set(scan.lab?.routes ?? [])
  return sourcesUnder(scan.tests).flatMap(path => {
    const file = relative(scan.tests, path).split(sep).join('/')
    if (evidence.has(file)) return []
    const lab = file === scan.lab?.file
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((text, index) => {
        const picked =
          position.test(text) ||
          named.some(({ name, pattern }) => pattern.test(text) && !(lab && labRoutes.has(name)))
        return picked ? [{ file, line: index + 1, text: text.trim() }] : []
      })
  })
}
