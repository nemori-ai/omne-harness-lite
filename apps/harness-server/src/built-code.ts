import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'

/** What a build wrote beside code it made out of other files: the digest of every file of ours that went in. */
export type BuiltRecord = Readonly<{
  /** By path from the folder of the record. */
  inputs: Readonly<Record<string, string>>
}>

export type Built<R extends BuiltRecord> =
  | Readonly<{ kind: 'built'; record: R }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'stale'; file: string }>

function changedSince(built: number, file: URL, digest: string): boolean {
  const found = statSync(file, { throwIfNoEntry: false })
  if (found === undefined || found.mtimeMs <= built) return false
  return createHash('sha256').update(readFileSync(file)).digest('hex') !== digest
}

/** An installed release: the packages that stand beside the folder in a checkout are laid out elsewhere, and none of its
 * files changes. */
const isInstalled = (inputs: readonly string[], file: URL): boolean =>
  inputs
    .filter(input => input.startsWith('../'))
    .every(input => statSync(new URL(input, file), { throwIfNoEntry: false }) === undefined)

/** The code a build made. In a checkout one package can be built again without this one: then that code is no longer
 * current, and it is not used. */
export function builtCode<R extends BuiltRecord>(file: URL): Built<R> {
  const written = statSync(file, { throwIfNoEntry: false })
  if (written === undefined) return { kind: 'absent' }
  const record = JSON.parse(readFileSync(file, 'utf8')) as R
  if (isInstalled(Object.keys(record.inputs), file)) return { kind: 'built', record }
  for (const [input, digest] of Object.entries(record.inputs))
    if (changedSince(written.mtimeMs, new URL(input, file), digest))
      return { kind: 'stale', file: input }
  return { kind: 'built', record }
}
