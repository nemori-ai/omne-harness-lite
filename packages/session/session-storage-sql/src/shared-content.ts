import { commandTextBytes, textChunks } from '@omne-harness/sql-contract'
import { blobDigest, canonicalText } from './codec.ts'

export type ContentBlob = Readonly<{ digest: string; media: string; payload: string }>
/** One row of the shared block table: a content as it is stored, whole or as an envelope of segments. */
export type StoredContent = ContentBlob & Readonly<{ size: number }>
export const SHARED_MEDIA = 'application/vnd.omne.shared-json'
export const CHUNK_MEDIA = 'text/plain'
const FORMAT = 'segments/1'
const INLINE_BYTES = 4096
const MAX_DEPTH = 3

type Reference = Readonly<{ digest: string; size: number }>
type Segment = Readonly<{ text: string }> | Reference
type Piece = string | Readonly<{ child: string }>

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const compaction = (value: unknown): boolean =>
  record(value) && value['role'] === 'compaction' && Array.isArray(value['blocks'])

/** The canonical text of a value as pieces: raw text, and the nodes other contents share, each whole. */
function piecesOf(root: unknown): Piece[] {
  const pieces: Piece[] = []
  const text = (raw: string): void => {
    const last = pieces.length - 1
    if (typeof pieces[last] === 'string') pieces[last] += raw
    else pieces.push(raw)
  }
  const write = (value: unknown, top: boolean): void => {
    if (!top && compaction(value)) pieces.push({ child: canonicalText(value) })
    else if (Array.isArray(value)) {
      text('[')
      for (const [index, item] of value.entries()) {
        if (index > 0) text(',')
        write(item, false)
      }
      text(']')
    } else if (record(value)) {
      text('{')
      for (const [index, key] of Object.keys(value).sort().entries()) {
        text(`${index > 0 ? ',' : ''}${JSON.stringify(key)}:`)
        write(value[key], false)
      }
      text('}')
    } else text(JSON.stringify(value))
  }
  write(root, true)
  return pieces
}

function sharedPieces(payload: string): Piece[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return [payload]
  }
  const pieces = piecesOf(parsed)
  const joined = pieces.map(piece => (typeof piece === 'string' ? piece : piece.child)).join('')
  return joined === payload ? pieces : [payload]
}

function put(
  rows: Map<string, StoredContent>,
  payload: string,
  media: string,
  budget: number,
): Reference {
  const reference = { digest: blobDigest(payload), size: Buffer.byteLength(payload) }
  if (rows.has(reference.digest)) return reference
  const pieces = media === CHUNK_MEDIA ? [payload] : sharedPieces(payload)
  if (pieces.length === 1 && pieces[0] === payload && commandTextBytes(payload) <= budget) {
    rows.set(reference.digest, { ...reference, media, payload })
    return reference
  }
  const inline = Math.min(budget, INLINE_BYTES)
  const segments: Segment[] = []
  for (const piece of pieces)
    if (typeof piece !== 'string') segments.push(put(rows, piece.child, 'application/json', budget))
    else if (commandTextBytes(piece) <= inline) segments.push({ text: piece })
    else
      for (const chunk of textChunks(piece, budget))
        segments.push(put(rows, chunk, CHUNK_MEDIA, budget))
  rows.set(reference.digest, {
    ...reference,
    media: SHARED_MEDIA,
    payload: canonicalText({ format: FORMAT, media, segments }),
  })
  return reference
}

/**
 * The rows that store one content, its children before it and the content itself last. A content
 * within the budget that holds no shared node is one row; any other is an envelope of segments,
 * each a short text or the digest of a child: a shared node, or a chunk within the budget.
 */
export function splitContent(
  payload: string,
  media: string,
  budget: number,
): readonly StoredContent[] {
  if (media === SHARED_MEDIA) throw new TypeError('shared content is a private storage encoding')
  const rows = new Map<string, StoredContent>()
  put(rows, payload, media, budget)
  return [...rows.values()]
}

function segmentsOf(payload: string): Readonly<{ media: string; segments: readonly Segment[] }> {
  const saved: unknown = JSON.parse(payload)
  if (
    !record(saved) ||
    saved['format'] !== FORMAT ||
    typeof saved['media'] !== 'string' ||
    saved['media'] === SHARED_MEDIA ||
    !Array.isArray(saved['segments'])
  )
    throw new TypeError('invalid shared content')
  const segments = saved['segments'].map((segment: unknown): Segment => {
    if (record(segment) && typeof segment['text'] === 'string') return { text: segment['text'] }
    if (
      record(segment) &&
      typeof segment['digest'] === 'string' &&
      typeof segment['size'] === 'number'
    )
      return { digest: segment['digest'], size: segment['size'] }
    throw new TypeError('invalid shared content segment')
  })
  return { media: saved['media'], segments }
}

/** The digests an envelope row names; none for a row stored whole. */
export function childrenOf(row: ContentBlob): readonly Reference[] {
  if (row.media !== SHARED_MEDIA) return []
  return segmentsOf(row.payload).segments.filter(segment => 'digest' in segment)
}

/** The content a row stores, its children read and joined in order; throws when it differs from its digest or size. */
export function expandContent(
  row: StoredContent,
  read: (digest: string) => ContentBlob,
  depth = 0,
): Readonly<{ payload: string; media: string }> {
  const restored =
    row.media !== SHARED_MEDIA
      ? { payload: row.payload, media: row.media }
      : joined(row, read, depth)
  if (
    blobDigest(restored.payload) !== row.digest ||
    Buffer.byteLength(restored.payload) !== row.size
  )
    throw new TypeError('the shared content differs from its digest or size')
  return restored
}

function joined(
  row: StoredContent,
  read: (digest: string) => ContentBlob,
  depth: number,
): Readonly<{ payload: string; media: string }> {
  if (depth >= MAX_DEPTH) throw new TypeError('invalid shared content: nested too deep')
  const { media, segments } = segmentsOf(row.payload)
  const payload = segments
    .map(segment =>
      'text' in segment
        ? segment.text
        : expandContent({ ...read(segment.digest), ...segment }, read, depth + 1).payload,
    )
    .join('')
  return { payload, media }
}
