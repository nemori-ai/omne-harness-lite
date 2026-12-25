import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import type { WorkerCode } from '@omne-harness/sql-contract'

export const WORKER_CODE_FILE = 'storage-worker.js'
export const WORKER_CODE_RECORD = 'storage-worker.json'

/** What the build wrote beside the file: its digest, and the digest of every file it was built from. */
export type WorkerCodeRecord = Readonly<{
  digest: string
  /** The digests of the modules built in. */
  modules: readonly string[]
  /** By path from the folder of the record. */
  inputs: Readonly<Record<string, string>>
}>

export type BuiltWorkerCode =
  | Readonly<{ kind: 'built'; workerCode: WorkerCode }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'stale'; file: string }>

const RUNS_FROM_SOURCE = import.meta.url.endsWith('.ts')
const DIST = new URL('../../', import.meta.url)

/** An input that is not there is of an installed release: its files were laid out elsewhere and do not change. */
function changedSince(built: number, file: URL, digest: string): boolean {
  const found = statSync(file, { throwIfNoEntry: false })
  if (found === undefined || found.mtimeMs <= built) return false
  return createHash('sha256').update(readFileSync(file)).digest('hex') !== digest
}

/** The storage threads' code this build made. In a checkout one package can be built again without this one:
 * then the file holds code that is no longer current, and it is not used. */
export function builtWorkerCode(dist: URL = DIST): BuiltWorkerCode {
  const file = new URL(WORKER_CODE_FILE, dist)
  const written = statSync(new URL(WORKER_CODE_RECORD, dist), { throwIfNoEntry: false })
  if (written === undefined) return { kind: 'absent' }
  const record = JSON.parse(
    readFileSync(new URL(WORKER_CODE_RECORD, dist), 'utf8'),
  ) as WorkerCodeRecord
  for (const [input, digest] of Object.entries(record.inputs))
    if (changedSince(written.mtimeMs, new URL(input, dist), digest))
      return { kind: 'stale', file: input }
  return { kind: 'built', workerCode: { moduleUrl: file.href, digest: record.digest } }
}

export function workerCodeOfThisBuild(): BuiltWorkerCode {
  return RUNS_FROM_SOURCE ? { kind: 'absent' } : builtWorkerCode()
}
