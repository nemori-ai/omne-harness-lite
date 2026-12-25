import { createHash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import type { ExpectedContent, FileContent } from '@omne-harness/execution-environment-contract'
import type { FileStats } from '../host-paths.ts'
import { stepped } from './turn-work.ts'

const BLOCK_BYTES = 256 * 1024
const WRITTEN_BYTES = 4 * 1024 * 1024
const READINGS = 5

const stampOf = (stat: FileStats) => [stat.size, stat.mtimeNs, stat.ctimeNs].join(':')

export async function writeWhole(file: FileHandle, bytes: Uint8Array, at = 0): Promise<void> {
  for (let written = 0; written < bytes.byteLength;) {
    const length = Math.min(WRITTEN_BYTES, bytes.byteLength - written)
    const { bytesWritten } = await file.write(bytes, written, length, at + written)
    stepped()
    if (bytesWritten <= 0) throw new Error('a write made no progress')
    written += bytesWritten
  }
}

export const digestOf = (bytes: Uint8Array): FileContent['digest'] =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

async function pass(file: FileHandle, to?: FileHandle): Promise<FileContent['digest']> {
  const hash = createHash('sha256')
  const block = Buffer.allocUnsafe(BLOCK_BYTES)
  for (let position = 0; ;) {
    const { bytesRead } = await file.read(block, 0, block.length, position)
    stepped()
    if (bytesRead === 0) return `sha256:${hash.digest('hex')}`
    const part = block.subarray(0, bytesRead)
    hash.update(part)
    if (to !== undefined) await writeWhole(to, part, position)
    position += bytesRead
  }
}

/** Reads a file that others may write to, over again when it changed meanwhile, into `to` when there is one. */
export async function contentOf(
  file: FileHandle,
  to?: FileHandle,
): Promise<FileContent & Readonly<{ stat: FileStats }>> {
  for (let reading = 1; ; reading++) {
    const before = await file.stat({ bigint: true })
    const digest = await pass(file, to)
    const stat = await file.stat({ bigint: true })
    if (stampOf(before) === stampOf(stat) || reading === READINGS)
      return { digest, executable: isExecutable(stat), stat }
    await to?.truncate(0)
  }
}

export const isExecutable = (stat: FileStats) => (stat.mode & 0o100n) !== 0n

export const meets = (content: FileContent, expected: ExpectedContent) =>
  content.digest === expected.digest &&
  (expected.executable === undefined || content.executable === expected.executable)
