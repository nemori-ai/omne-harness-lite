import { createHash } from 'node:crypto'
import type { Outcome } from '@omne-harness/operation-result'
import type { JsonValue } from '@omne-harness/json-text'

export type PackageManifestEntry = {
  readonly path: string
  readonly bytes: number
  readonly digest: string
}

export type PackageManifest = { readonly entries: readonly PackageManifestEntry[] }

export type PackageSourceFailure =
  | 'package-not-found'
  | 'entry-not-found'
  | 'material-unavailable'
  | 'unavailable'

/** One stretch of a file: `length` bytes from `offset`, cut at the end of the file. */
export type ByteRange = Readonly<{ offset: number; length: number }>

/** The most one part of a streamed file holds, as a media store writes a product (#2383). */
export const PACKAGE_PART_BYTES = 4 * 1024 * 1024

/** How a streamed read of a package file ends when it does not end well: the failure `open` would answer. */
export class PackageReadFailure extends Error {
  readonly failure: PackageSourceFailure
  constructor(failure: PackageSourceFailure) {
    super(`package read failed: ${failure}`)
    this.name = 'PackageReadFailure'
    this.failure = failure
  }
}

export interface PackageReader {
  manifest(): Promise<Outcome<PackageManifest, PackageSourceFailure>>
  open(path: string, expected: string): Promise<Outcome<Uint8Array, PackageSourceFailure>>
  /**
   * The bytes of one listed file in order, each part at most `PACKAGE_PART_BYTES`. Without a range the whole file is
   * read and its digest checked at the end; with one only that stretch is read and only the size of the file checked.
   * It ends with a thrown `PackageReadFailure`; a caller that stops early closes the file.
   */
  stream?(path: string, expected: string, range?: ByteRange): AsyncIterable<Uint8Array>
}

export type PackageRejection =
  | { readonly kind: 'not-configured' }
  | { readonly kind: 'unknown-category' }
  | { readonly kind: 'not-a-directory-category' }
  | { readonly kind: 'limit-exceeded'; readonly limit: 'files' | 'fileBytes' | 'totalBytes' }
  | { readonly kind: 'invalid-package'; readonly reason: string }
  | { readonly kind: 'source-failed'; readonly failure: PackageSourceFailure }
  | { readonly kind: 'record-rejected'; readonly reason: string }

export type PackageLayout = {
  readonly namespace: string
  readonly limits: {
    readonly files: number
    readonly fileBytes: number
    readonly totalBytes: number
  }
  /** Where a package writes its own name, as `<file>#<JSON Pointer>`; a form for a new one can fill the name from there. */
  readonly nameAt?: string
  readonly inspect: (pkg: PackageReader) => Promise<Outcome<JsonValue, PackageRejection>>
}

function sha256(update: (hash: ReturnType<typeof createHash>) => void): string {
  const hash = createHash('sha256')
  update(hash)
  return `sha256:${hash.digest('hex')}`
}

export function digestBytes(bytes: Uint8Array): string {
  return sha256(hash => hash.update(bytes))
}

/** `digestBytes` over bytes that arrive in parts, without holding them. */
export function createDigester(): Readonly<{
  update(part: Uint8Array): void
  digest(): string
}> {
  const hash = createHash('sha256')
  return {
    update: part => void hash.update(part),
    digest: () => `sha256:${hash.digest('hex')}`,
  }
}

/** The stretch of a file of `size` bytes that a range names: the whole file without one. */
export function rangeWithin(
  size: number,
  range: ByteRange | undefined,
): Readonly<{ start: number; end: number }> {
  if (range === undefined) return { start: 0, end: size }
  const start = Math.min(size, Math.max(0, Math.trunc(range.offset)))
  return { start, end: Math.min(size, start + Math.max(0, Math.trunc(range.length))) }
}

async function* partsOfOpened(
  reader: PackageReader,
  path: string,
  expected: string,
  range: ByteRange | undefined,
): AsyncGenerator<Uint8Array> {
  const opened = await reader.open(path, expected)
  if (!('ok' in opened)) throw new PackageReadFailure(opened.failure)
  const { start, end } = rangeWithin(opened.ok.byteLength, range)
  for (let at = start; at < end; at += PACKAGE_PART_BYTES)
    yield opened.ok.subarray(at, Math.min(end, at + PACKAGE_PART_BYTES))
}

/** The one way to read a package file as a stream: the reader's own when it has one, else one whole read cut into parts. */
export function streamOf(
  reader: PackageReader,
  path: string,
  expected: string,
  range?: ByteRange,
): AsyncIterable<Uint8Array> {
  return reader.stream === undefined
    ? partsOfOpened(reader, path, expected, range)
    : reader.stream(path, expected, range)
}

function byPath(left: { path: string }, right: { path: string }): number {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0
}

export function packageDigest(
  entries: readonly { readonly path: string; readonly digest: string }[],
): string {
  const sorted = [...entries].sort(byPath)
  return sha256(hash => {
    for (const entry of sorted) hash.update(`${entry.path}\0${entry.digest}\n`)
  })
}
