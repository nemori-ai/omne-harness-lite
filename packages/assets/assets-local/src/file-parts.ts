import { open, type FileHandle } from 'node:fs/promises'
import {
  PACKAGE_PART_BYTES,
  PackageReadFailure,
  createDigester,
  rangeWithin,
  type ByteRange,
} from '@omne-harness/assets'

const unavailable = () => new PackageReadFailure('material-unavailable')

/**
 * The bytes of one file on disk as a package reader streams them: parts of at most `PACKAGE_PART_BYTES`, each made
 * fresh. A file of another size ends at once; without a range the digest of the whole is checked at the end.
 * Whatever ends the stream, the file is closed.
 */
export async function* fileParts(
  file: string,
  listed: Readonly<{ bytes: number; digest: string }>,
  range?: ByteRange,
): AsyncGenerator<Uint8Array> {
  let handle: FileHandle
  try {
    handle = await open(file, 'r')
  } catch {
    throw unavailable()
  }
  try {
    if ((await handle.stat()).size !== listed.bytes) throw unavailable()
    const { start, end } = rangeWithin(listed.bytes, range)
    const digester = range === undefined ? createDigester() : undefined
    for (let at = start; at < end;) {
      const part = new Uint8Array(Math.min(PACKAGE_PART_BYTES, end - at))
      const { bytesRead } = await handle.read(part, 0, part.byteLength, at)
      if (bytesRead === 0) throw unavailable()
      const read = part.subarray(0, bytesRead)
      digester?.update(read)
      at += bytesRead
      yield read
    }
    if (digester !== undefined && digester.digest() !== listed.digest) throw unavailable()
  } finally {
    await handle.close()
  }
}

/** The digest of a whole file, read in parts. */
export async function fileDigest(file: string): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const digester = createDigester()
    const part = new Uint8Array(PACKAGE_PART_BYTES)
    for (let at = 0; ;) {
      const { bytesRead } = await handle.read(part, 0, part.byteLength, at)
      if (bytesRead === 0) return digester.digest()
      digester.update(part.subarray(0, bytesRead))
      at += bytesRead
    }
  } finally {
    await handle.close()
  }
}
