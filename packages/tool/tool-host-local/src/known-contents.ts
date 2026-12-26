import { createHash, type Hash } from 'node:crypto'
import type { FileContentDigest, FileStamp } from '@omne-harness/tool-contract'
import type { Opened } from './file-touches.ts'

export const COMPARED_BYTES = 4 * 1024 * 1024

/** What a file held when this call read it to its end; `bytes` only while it is small enough to compare. */
export type KnownContent = Readonly<{
  digest: FileContentDigest
  version: string
  bytes: Uint8Array | null
}>

type Reading = {
  readonly version: string
  readonly hash: Hash
  next: number
  held: Uint8Array[] | null
  bytes: number
}

/** What was read of a file last. It counts as read only once it is shown. */
export type Look = Readonly<{
  opened: Opened
  found: Readonly<{ atMs: number; version: string; stamp: FileStamp | null }>
}>

export function createKnownContents() {
  const readings = new Map<string, Reading>()
  const known = new Map<string, KnownContent>()
  const looks = new Map<string, Look>()
  return {
    known,
    page(
      path: string,
      offset: number,
      page: Readonly<{ version: string; bytes: Uint8Array; eof: boolean }>,
    ): void {
      const current = readings.get(path)
      const isNext = current?.version === page.version && current.next === offset
      if (offset !== 0 && !isNext) return
      const reading: Reading =
        offset === 0 || current === undefined
          ? { version: page.version, hash: createHash('sha256'), next: 0, held: [], bytes: 0 }
          : current
      reading.hash.update(page.bytes)
      reading.next += page.bytes.byteLength
      reading.bytes += page.bytes.byteLength
      if (reading.bytes > COMPARED_BYTES) reading.held = null
      else reading.held?.push(page.bytes)
      if (!page.eof) {
        readings.set(path, reading)
        return
      }
      readings.delete(path)
      known.set(path, {
        digest: `sha256:${reading.hash.digest('hex')}`,
        version: page.version,
        bytes: reading.held === null ? null : Buffer.concat(reading.held),
      })
    },

    at(path: string, version: string): KnownContent | undefined {
      const content = known.get(path)
      return content?.version === version ? content : undefined
    },
    looked: (path: string, opened: Opened, found: Look['found']) =>
      void looks.set(path, { opened, found }),
    lookAt: (path: string) => looks.get(path),
  }
}
