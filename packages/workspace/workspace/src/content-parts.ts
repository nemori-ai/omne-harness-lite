import { createHash } from 'node:crypto'
import {
  WRITE_BOUNDS,
  type ContentPart,
  type ContentRole,
  type ContentVersion,
  type GivenContent,
  type PartsWanted,
} from '@omne-harness/workspace-contract'

export const versionOf = (bytes: Uint8Array): ContentVersion =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

type Held = Readonly<{ version: ContentVersion; bytes: Uint8Array }>
type Sent = {
  readonly parts: Map<ContentRole, Map<number, Held>>
  bytes: number
  letGo: () => void
}

export type Given =
  | Readonly<{ kind: 'content'; bytes: Uint8Array }>
  | Readonly<{ kind: 'refused'; reason: 'bad-request' | 'wrong-digest' | 'too-large' }>
  | PartsWanted

export type ContentParts = Readonly<{
  put(
    key: string,
    part: ContentPart,
  ): 'held' | 'other-bytes' | 'busy' | 'wrong-digest' | 'bad-request'
  /** The whole content, from its parts when it was sent in parts. They stay until dropped. */
  read(key: string, of: ContentRole, content: GivenContent): Given
  drop(key: string): void
  close(): void
}>

export type PartsOptions = Readonly<{
  /** How many bytes of parts are held at once, for however many contents. */
  heldBytes: number
  /** How long the parts of a content are held after the last of them came. */
  keepMs: number
  after: (ms: number, run: () => void) => () => void
}>

const isPartIndex = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value < WRITE_BOUNDS.parts

function joined(of: ContentRole, parts: ReadonlyMap<number, Held>, count: number): Given {
  const missing: number[] = []
  const bytes: Uint8Array[] = []
  let length = 0
  for (let index = 0; index < count; index++) {
    const part = parts.get(index)
    if (part === undefined) missing.push(index)
    else {
      bytes.push(part.bytes)
      length += part.bytes.byteLength
    }
  }
  if (missing.length > 0) return { kind: 'parts-missing', of, missing }
  if (length > WRITE_BOUNDS.contentBytes) return { kind: 'refused', reason: 'too-large' }
  return { kind: 'content', bytes: Buffer.concat(bytes) }
}

export function createContentParts({ heldBytes, keepMs, after }: PartsOptions): ContentParts {
  const sent = new Map<string, Sent>()
  let held = 0

  function drop(key: string): void {
    const gone = sent.get(key)
    if (gone === undefined) return
    gone.letGo()
    sent.delete(key)
    held -= gone.bytes
  }

  return {
    put(key, { of, index, version, bytes }) {
      const size = bytes.byteLength
      if (!isPartIndex(index) || size === 0 || size > WRITE_BOUNDS.partBytes) return 'bad-request'
      if (versionOf(bytes) !== version) return 'wrong-digest'
      const there = sent.get(key)
      const known = there?.parts.get(of)?.get(index)
      if (known !== undefined && known.version !== version) return 'other-bytes'
      if (known === undefined && held + size > heldBytes) return 'busy'
      const own = there ?? { parts: new Map(), bytes: 0, letGo: () => undefined }
      sent.set(key, own)
      if (known === undefined) {
        const parts = own.parts.get(of) ?? new Map<number, Held>()
        own.parts.set(of, parts.set(index, { version, bytes }))
        own.bytes += size
        held += size
      }
      own.letGo()
      own.letGo = after(keepMs, () => drop(key))
      return 'held'
    },

    read(key, of, content) {
      if (content.kind === 'whole')
        return content.bytes.byteLength > WRITE_BOUNDS.contentBytes
          ? { kind: 'refused', reason: 'too-large' }
          : { kind: 'content', bytes: content.bytes }
      const { count, version } = content
      if (!isPartIndex(count - 1)) return { kind: 'refused', reason: 'bad-request' }
      const parts = sent.get(key)?.parts.get(of)
      if (parts === undefined) return { kind: 'parts-unseen', of }
      const whole = joined(of, parts, count)
      if (whole.kind !== 'content' || versionOf(whole.bytes) === version) return whole
      return { kind: 'refused', reason: 'wrong-digest' }
    },

    drop,
    close() {
      for (const key of sent.keys()) drop(key)
    },
  }
}
