import type { Answered, ReadPart } from './file-reads.ts'

export const PART_BYTES = 512 * 1024

export type WholeRead =
  | Readonly<{ kind: 'read'; bytes: Uint8Array }>
  | Readonly<{ kind: 'other-version'; part: ReadPart }>
  | Exclude<Answered<never>, { kind: 'read' }>

/** Reads a range of one version part by part, and stops at the first part of another. */
export async function readParts(
  { from, to, version }: Readonly<{ from: number; to: number; version: string }>,
  read: (from: number, limit: number) => Promise<Answered<ReadPart>>,
): Promise<WholeRead> {
  const parts: Uint8Array[] = []
  for (let at = from; at < to;) {
    const answer = await read(at, Math.min(PART_BYTES, to - at))
    if (answer.kind !== 'read') return answer
    const { value } = answer
    if (value.version !== version || value.part.byteLength === 0)
      return { kind: 'other-version', part: value }
    parts.push(value.part)
    at += value.part.byteLength
  }
  return { kind: 'read', bytes: joined(parts) }
}

export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const [only] = parts
  if (parts.length === 1 && only !== undefined) return only
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.byteLength
  }
  return whole
}
