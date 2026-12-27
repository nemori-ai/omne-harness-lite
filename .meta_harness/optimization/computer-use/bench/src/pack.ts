import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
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
  /** Archives beside the sets: pictures taken by us, and the public tasks as they are run. */
  beside: z.record(z.string(), EntrySchema.omit({ lines: true })).default({}),
})

export const PinSchema = z.looseObject({
  repo: z.string(),
  path: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  scorer_version: z.string(),
})

const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const names = Object.keys(SETS) as SetName[]

export const unpack = (archive: string, into: string): void => {
  execFileSync('tar', ['-xzf', archive, '-C', into])
}

const PICTURES = 'pictures'
const BESIDE = [PICTURES, 'tasks'] as const
const besideOf = (directory: string): readonly string[] =>
  BESIDE.flatMap(kind =>
    existsSync(join(directory, kind))
      ? readdirSync(join(directory, kind))
          .filter(name => name.endsWith('.tar.gz'))
          .toSorted()
          .map(name => `${kind}/${name}`)
      : [],
  )

/** Pictures we took ourselves are kept with the data, one archive for a source: each has to be the one its entry names. */
function pictureDefects(directory: string, sets: Sets): readonly string[] {
  return besideOf(directory)
    .filter(path => path.startsWith(`${PICTURES}/`))
    .flatMap(path => {
      const source = path.slice(PICTURES.length + 1, -'.tar.gz'.length)
      const place = mkdtempSync(join(tmpdir(), 'bench-pictures-'))
      try {
        unpack(join(directory, path), place)
        return (sets.ground ?? [])
          .filter(row => row.source === source)
          .flatMap(({ id, image }) => {
            if (!existsSync(join(place, image.path))) return [`${id}: no picture ${image.path}`]
            const bytes = readFileSync(join(place, image.path))
            const isIt =
              digest(bytes) === image.sha256 &&
              bytes.length === image.bytes &&
              bytes.readUInt32BE(16) === image.width &&
              bytes.readUInt32BE(20) === image.height
            return isIt ? [] : [`${id}: ${image.path} is not the picture it names`]
          })
      } finally {
        rmSync(place, { recursive: true, force: true })
      }
    })
}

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
    beside: Object.fromEntries(
      besideOf(out).map(path => {
        const bytes = readFileSync(join(out, path))
        return [path, { sha256: digest(bytes), bytes: bytes.length }]
      }),
    ),
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}

function rowsIn(path: string, bytes: Uint8Array, lines: number): readonly [SetName, unknown[]] {
  const said = gunzipSync(bytes).toString('utf8').split('\n').filter(Boolean)
  if (said.length !== lines) throw new Error(`${path} has ${String(said.length)} lines`)
  const [, split = ''] = /\.([a-z]+)\.jsonl\.gz$/u.exec(path) ?? []
  const name = names.find(one => path === `${one}/${one}.${split}.jsonl.gz`)
  if (name === undefined) throw new Error(`${path} belongs to no set`)
  const rows = said.map(line => SETS[name].parse(JSON.parse(line)))
  if (rows.some(row => row.split !== split)) throw new Error(`${path} holds rows of another split`)
  return [name, rows]
}

/** Reads packed data back. A file that is missing, changed or still a storage pointer throws. */
export function loadPacked(directory: string): Sets {
  const manifest = ManifestSchema.parse(
    JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')),
  )
  if (manifest.scorer_version !== SCORER_VERSION)
    throw new Error(`the data was packed for ${manifest.scorer_version}, not ${SCORER_VERSION}`)
  const asPacked = (path: string, sha256: string): Uint8Array => {
    const bytes = readFileSync(join(directory, path))
    if (digest(bytes) !== sha256) throw new Error(`${path} is not the file in the manifest`)
    return bytes
  }
  const found: Partial<Record<SetName, unknown[]>> = {}
  for (const [path, { sha256, lines }] of Object.entries(manifest.files)) {
    const [name, rows] = rowsIn(path, asPacked(path, sha256), lines)
    found[name] = [...(found[name] ?? []), ...rows]
  }
  for (const [path, { sha256 }] of Object.entries(manifest.beside)) asPacked(path, sha256)
  const absent = names.filter(name => found[name] === undefined)
  if (absent.length > 0) throw new Error(`the data has no ${absent.join(', ')}`)
  const sets = found as Sets
  const defects = [...auditOf(sets), ...pictureDefects(directory, sets)]
  if (defects.length > 0) throw new Error(defects.join('\n'))
  return sets
}

/** The pinned data. The checkout must stand at the pinned commit; another version is never read in silence. */
export function pinnedAt(pinFile: string, checkout: string): string {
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
  return join(checkout, pin.path)
}

export const loadPinned = (pinFile: string, checkout: string): Sets =>
  loadPacked(pinnedAt(pinFile, checkout))
