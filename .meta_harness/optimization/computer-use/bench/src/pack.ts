import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { z } from 'zod'
import { auditOf, type Sets } from './audit.ts'
import { SETS, SPLITS, type SetName } from './items.ts'

export const SCORER_VERSION = 'computer-use-v1'

const EntrySchema = z.strictObject({
  sha256: z.string(),
  bytes: z.int().nonnegative(),
  lines: z.int().nonnegative(),
})
export const ManifestSchema = z.strictObject({
  topic: z.literal('computer-use'),
  version: z.string(),
  scorer_version: z.string(),
  files: z.record(z.string(), EntrySchema),
})

export const PinSchema = z.looseObject({
  repo: z.string(),
  path: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  scorer_version: z.string(),
})

const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const names = Object.keys(SETS) as SetName[]

/** The authored sets, one JSON array per file, checked against their shapes and against each other. */
export function readAuthored(directory: string): Sets {
  const stray = readdirSync(directory).filter(file => !names.some(name => file === `${name}.json`))
  if (stray.length > 0) throw new Error(`these name no set: ${stray.join(', ')}`)
  const sets = Object.fromEntries(
    names.map(name => {
      const parsed = z
        .array(SETS[name])
        .safeParse(JSON.parse(readFileSync(join(directory, `${name}.json`), 'utf8')))
      if (!parsed.success) throw new Error(`${name}: ${z.prettifyError(parsed.error)}`)
      return [name, parsed.data]
    }),
  ) as Sets
  const defects = auditOf(sets)
  if (defects.length > 0) throw new Error(defects.join('\n'))
  return sets
}

/** Writes one compressed file per set and split, and the list of their checksums. */
export function pack(
  authored: string,
  out: string,
  version: string,
): z.infer<typeof ManifestSchema> {
  const files: Record<string, z.infer<typeof EntrySchema>> = {}
  for (const [name, rows] of Object.entries(readAuthored(authored)))
    for (const split of SPLITS) {
      const own = rows.filter(row => row.split === split)
      if (own.length === 0) continue
      const path = `${name}/${name}.${split}.jsonl.gz`
      const bytes = gzipSync(own.map(row => `${JSON.stringify(row)}\n`).join(''), { level: 9 })
      mkdirSync(dirname(join(out, path)), { recursive: true })
      writeFileSync(join(out, path), bytes)
      files[path] = { sha256: digest(bytes), bytes: bytes.length, lines: own.length }
    }
  const manifest = {
    topic: 'computer-use' as const,
    version,
    scorer_version: SCORER_VERSION,
    files,
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}

/** Reads packed data back. A file that is missing, changed or still a storage pointer throws. */
export function loadPacked(directory: string): Sets {
  const manifest = ManifestSchema.parse(
    JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')),
  )
  if (manifest.scorer_version !== SCORER_VERSION)
    throw new Error(`the data was packed for ${manifest.scorer_version}, not ${SCORER_VERSION}`)
  const sets: Partial<Record<SetName, unknown[]>> = {}
  for (const [path, entry] of Object.entries(manifest.files)) {
    const bytes = readFileSync(join(directory, path))
    if (digest(bytes) !== entry.sha256) throw new Error(`${path} is not the file in the manifest`)
    const lines = gunzipSync(bytes).toString('utf8').split('\n').filter(Boolean)
    if (lines.length !== entry.lines) throw new Error(`${path} has ${String(lines.length)} lines`)
    const [, named, , split] = /^([a-z-]+)\/([a-z-]+)\.([a-z]+)\.jsonl\.gz$/u.exec(path) ?? []
    const name = names.find(one => path === `${one}/${one}.${split ?? ''}.jsonl.gz`)
    if (name === undefined || named !== name) throw new Error(`${path} belongs to no set`)
    const rows = lines.map(line => SETS[name].parse(JSON.parse(line)))
    if (rows.some(row => row.split !== split))
      throw new Error(`${path} holds rows of another split`)
    sets[name] = [...(sets[name] ?? []), ...rows]
  }
  const absent = names.filter(name => sets[name] === undefined)
  if (absent.length > 0) throw new Error(`the data has no ${absent.join(', ')}`)
  const defects = auditOf(sets as Sets)
  if (defects.length > 0) throw new Error(defects.join('\n'))
  return sets as Sets
}

/** The pinned data. The checkout must stand at the pinned commit; another version is never read in silence. */
export function loadPinned(pinFile: string, checkout: string): Sets {
  const pin = PinSchema.parse(JSON.parse(readFileSync(pinFile, 'utf8')))
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
  const head = git('rev-parse', 'HEAD')
  if (head !== pin.commit)
    throw new Error(`the data checkout is at ${head}, the pin says ${pin.commit}`)
  const changed = git('status', '--porcelain', '--', pin.path)
  if (changed !== '') throw new Error(`the data differs from its commit:\n${changed}`)
  if (pin.scorer_version !== SCORER_VERSION)
    throw new Error(`the pin names ${pin.scorer_version}, this bench is ${SCORER_VERSION}`)
  return loadPacked(join(checkout, pin.path))
}
