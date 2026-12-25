import type { WorkerCode } from '@omne-harness/sql-contract'
import { builtCode, type BuiltRecord } from '../../built-code.ts'

export const WORKER_CODE_FILE = 'storage-worker.js'
export const WORKER_CODE_RECORD = 'storage-worker.json'

export type WorkerCodeRecord = BuiltRecord &
  Readonly<{
    digest: string
    /** The digests of the modules built in. */
    modules: readonly string[]
  }>

export type BuiltWorkerCode =
  | Readonly<{ kind: 'built'; workerCode: WorkerCode }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'stale'; file: string }>

const RUNS_FROM_SOURCE = import.meta.url.endsWith('.ts')
const DIST = new URL('../../', import.meta.url)

/** The storage threads' code this build made. */
export function builtWorkerCode(dist: URL = DIST): BuiltWorkerCode {
  const built = builtCode<WorkerCodeRecord>(new URL(WORKER_CODE_RECORD, dist))
  return built.kind === 'built'
    ? {
        kind: 'built',
        workerCode: {
          moduleUrl: new URL(WORKER_CODE_FILE, dist).href,
          digest: built.record.digest,
        },
      }
    : built
}

export function workerCodeOfThisBuild(): BuiltWorkerCode {
  return RUNS_FROM_SOURCE ? { kind: 'absent' } : builtWorkerCode()
}
