import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FileMerge } from '@omne-harness/workspace-contract'

export async function scratch() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'workspace-copies-')))
  return { base, clear: () => rm(base, { recursive: true, force: true }) }
}

const bytes = (text: string) => new TextEncoder().encode(text)
export const versions = (base: string, left: string, right: string) => ({
  base: bytes(base),
  left: bytes(left),
  right: bytes(right),
})

export const mergedText = (merge: FileMerge) =>
  merge.kind === 'merged' ? new TextDecoder().decode(merge.content) : merge

export const span = (start: number, count: number) => ({ start, count })
