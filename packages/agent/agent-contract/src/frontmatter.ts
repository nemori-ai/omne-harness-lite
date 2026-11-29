import { parseDocument } from 'yaml'
import {
  digestBytes,
  type PackageManifestEntry,
  type PackageReader,
  type PackageRejection,
} from '@omne-harness/assets'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

export type Read<Value> = Outcome<Value, PackageRejection>
export type Fields = Readonly<Record<string, unknown>>

export const said = (reason: string): Read<never> => fail({ kind: 'invalid-package', reason })

const YAML_OPTIONS = {
  version: '1.2',
  schema: 'core',
  uniqueKeys: true,
  merge: false,
  strict: true,
  prettyErrors: false,
} as const
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** The text of one file of the package, read against the digest its manifest gives. */
export async function entryText(
  pkg: PackageReader,
  entry: PackageManifestEntry,
): Promise<Read<string>> {
  const opened = await pkg.open(entry.path, entry.digest)
  if (!('ok' in opened)) return fail({ kind: 'source-failed', failure: opened.failure })
  if (digestBytes(opened.ok) !== entry.digest)
    return fail({ kind: 'source-failed', failure: 'material-unavailable' })
  try {
    return succeed(utf8.decode(opened.ok))
  } catch {
    return said(`${entry.path} is not UTF-8`)
  }
}

/** The frontmatter between two lines of three dashes, and the text after it. */
export function splitFrontmatter(
  text: string,
): Readonly<{ yaml: string; rest: string }> | undefined {
  const lines = text.split('\n')
  const dashes = (line: string | undefined) => line?.replace(/\r$/u, '') === '---'
  if (!dashes(lines[0])) return undefined
  const closing = lines.findIndex((line, index) => index > 0 && dashes(line))
  if (closing < 0) return undefined
  return { yaml: lines.slice(1, closing).join('\n'), rest: lines.slice(closing + 1).join('\n') }
}

export function frontmatterFields(
  file: string,
  yaml: string,
  known: readonly string[],
): Read<Fields> {
  const document = parseDocument(yaml, YAML_OPTIONS)
  if (document.errors.length > 0 || document.warnings.length > 0)
    return said(`${file}: the frontmatter is not valid YAML`)
  let value: unknown
  try {
    value = document.toJS({ maxAliasCount: 0 })
  } catch {
    return said(`${file}: the frontmatter is not valid YAML`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return said(`${file}: the frontmatter is not a mapping of fields`)
  const unread = Object.keys(value).find(key => !known.includes(key))
  return unread === undefined
    ? succeed(value as Fields)
    : said(
        `${file}: the frontmatter has the field "${unread}", which is not read; the fields are ${known.join(', ')}`,
      )
}
