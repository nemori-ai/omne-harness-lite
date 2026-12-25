import { realpath } from 'node:fs/promises'
import {
  scopeRoots,
  withinScope,
  type FilesScope,
  type FileSystemFacility,
} from '@omne-harness/execution-environment-contract'
import { excludedOnHost } from '../excluded-paths.ts'
import { isByteCount, readRange } from '../file-range.ts'
import { reject, unknown, type CloseHandle } from '../host-paths.ts'
import type { KeptFiles } from './kept-files.ts'

type ReadKept = FileSystemFacility<unknown>['readKept']

async function mayRead(scope: FilesScope, path: string): Promise<boolean> {
  if ((await excludedOnHost(scope, 'read', path, { style: 'posix' })) !== 'free') return false
  const roots = scopeRoots(scope, 'read')
  if (roots === undefined) return true
  const real = await Promise.all(roots.map(root => realpath(root).catch(() => root)))
  return withinScope({ read: real }, 'read', path, 'posix')
}

export async function readKept(
  { requestId, binding, kept: ref, offsetBytes = 0, limitBytes }: Parameters<ReadKept>[0],
  within: Readonly<{ scope: FilesScope; kept: KeptFiles | undefined; close: CloseHandle }>,
): ReturnType<ReadKept> {
  if (binding.kind !== 'host_machine') return reject(requestId, 'unsupported')
  if (!isByteCount(offsetBytes) || !isByteCount(limitBytes))
    return reject(requestId, 'invalidInput')
  if (within.kept === undefined) return reject(requestId, 'unavailable')
  try {
    const found = await within.kept.open(ref)
    if (found === undefined) return reject(requestId, 'notFound')
    try {
      if (!(await mayRead(within.scope, found.facts.path)))
        return reject(requestId, 'notAuthorized')
      const { bytes, eof } = await readRange(found.content, offsetBytes, limitBytes)
      const nextOffsetBytes = offsetBytes + bytes.byteLength
      return { kind: 'done', requestId, value: { ...found.facts, bytes, nextOffsetBytes, eof } }
    } finally {
      await within.close(found.content)
    }
  } catch {
    return unknown(requestId)
  }
}
