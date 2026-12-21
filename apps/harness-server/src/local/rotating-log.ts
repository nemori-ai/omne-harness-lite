import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

/** Occupancy bound: a file grows to `fileBytes` then rotates, the one past `keep` is deleted; at most
 * `fileBytes * (keep + 1)` bytes plus one write, held by tests/local/rotating-log.spec.ts. */
export const LOG_FILE_BYTES = 16 * 1024 * 1024
export const LOG_KEEP = 3

export type RotatingLog = Readonly<{ write: (text: string) => void }>

const sizeOf = (file: string): number => {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

/** A write that cannot land is dropped: the server does not stop for its log. */
export function rotatingLog(
  file: string,
  bounds: Readonly<{ fileBytes: number; keep: number }> = {
    fileBytes: LOG_FILE_BYTES,
    keep: LOG_KEEP,
  },
): RotatingLog {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  let size = sizeOf(file)
  const rotate = () => {
    rmSync(`${file}.${String(bounds.keep)}`, { force: true })
    for (let at = bounds.keep - 1; at >= 1; at -= 1)
      try {
        renameSync(`${file}.${String(at)}`, `${file}.${String(at + 1)}`)
      } catch {
        // That generation is not there yet.
      }
    if (bounds.keep >= 1) renameSync(file, `${file}.1`)
    else rmSync(file, { force: true })
    size = 0
  }
  return {
    write(text) {
      const bytes = Buffer.byteLength(text)
      try {
        if (size > 0 && size + bytes > bounds.fileBytes) rotate()
        appendFileSync(file, text, { mode: 0o600 })
        size += bytes
      } catch {
        size = sizeOf(file)
      }
    },
  }
}
