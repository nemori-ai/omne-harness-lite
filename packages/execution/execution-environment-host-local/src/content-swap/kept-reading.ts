import { realpath } from 'node:fs/promises'
import {
  scopeRoots,
  segmentsBelow,
  withinScope,
  type FilesScope,
  type FileSystemFacility,
} from '@omne-harness/execution-environment-contract'
import { excludedOnHost } from '../excluded-paths.ts'
import { isByteCount, readRange } from '../file-range.ts'
import { reject, unknown, type CloseHandle } from '../host-paths.ts'
import type { KeptFiles } from './kept-files.ts'

type Files = FileSystemFacility<unknown>
type ReadKept = Files['readKept']
type ListKept = Files['listKept']
type Within = Readonly<{ scope: FilesScope; kept: KeptFiles | undefined }>

async function mayRead(scope: FilesScope, path: string): Promise<boolean> {
  if ((await excludedOnHost(scope, 'read', path, { style: 'posix' })) !== 'free') return false
  const roots = scopeRoots(scope, 'read')
  if (roots === undefined) return true
  const real = await Promise.all(roots.map(root => realpath(root).catch(() => root)))
  return withinScope({ read: real }, 'read', path, 'posix')
}

export async function listKept(
  { requestId, binding, path, sinceMs }: Parameters<ListKept>[0],
  { scope, kept }: Within,
): ReturnType<ListKept> {
  if (binding.kind !== 'host_machine') return reject(requestId, 'unsupported')
  if (kept === undefined) return reject(requestId, 'unavailable')
  if (!isByteCount(sinceMs)) return reject(requestId, 'invalidInput')
  try {
    const real = await realpath(path).catch(() => path)
    if (!(await mayRead(scope, real))) return reject(requestId, 'notAuthorized')
    const found: Awaited<ReturnType<KeptFiles['since']>>[number][] = []
    for (const each of await kept.since(sinceMs))
      if (
        segmentsBelow(real, each.path, 'posix') !== undefined &&
        (await mayRead(scope, each.path))
      )
        found.push(each)
    return { kind: 'done', requestId, value: { kept: found } }
  } catch {
    return unknown(requestId)
  }
}

export async function readKept(
  { requestId, binding, kept: ref, offsetBytes = 0, limitBytes }: Parameters<ReadKept>[0],
  within: Within & Readonly<{ close: CloseHandle }>,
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
