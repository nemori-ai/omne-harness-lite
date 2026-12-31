import type { Embeddings, PackedVector } from './embedding-call.ts'

/** The numbers at unit length; null where they are no direction: one is not finite, or all are nothing. */
export function packVector(numbers: ArrayLike<number>): PackedVector | null {
  let squares = 0
  for (let at = 0; at < numbers.length; at += 1) squares += numbers[at]! ** 2
  const length = Math.sqrt(squares)
  if (!Number.isFinite(length) || length === 0) return null
  const bytes = new Uint8Array(numbers.length * 4)
  const view = new DataView(bytes.buffer)
  for (let at = 0; at < numbers.length; at += 1)
    view.setFloat32(at * 4, numbers[at]! / length, true)
  return base64(bytes)
}

const STRETCH = 8192
function base64(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += STRETCH)
    text += String.fromCharCode(...bytes.subarray(at, at + STRETCH))
  return btoa(text)
}

/** Floats of 32 bits, little-endian, as base64 holds them; null when it holds no such list. */
export function floatsOf(packed: string): Float32Array | null {
  let text: string
  try {
    text = atob(packed)
  } catch {
    return null
  }
  if (text.length % 4 !== 0) return null
  const view = new DataView(Uint8Array.from(text, char => char.charCodeAt(0)).buffer)
  return Float32Array.from({ length: text.length / 4 }, (_, at) => view.getFloat32(at * 4, true))
}

function closeness(left: Float32Array, right: Float32Array): number {
  let sum = 0
  for (let at = 0; at < left.length; at += 1) sum += left[at]! * right[at]!
  return sum
}

/** How close two items are, 1 the same; null when their vectors stand in different spaces and say nothing of each other. */
export function similarityOf(
  left: Extract<Embeddings, { form: 'single' }>,
  leftAt: number,
  right: Extract<Embeddings, { form: 'single' }>,
  rightAt: number,
): number | null {
  if (left.space.name !== right.space.name || left.space.dimensions !== right.space.dimensions)
    return null
  const [one, other] = [left.vectors[leftAt], right.vectors[rightAt]]
  if (one === undefined || other === undefined) return null
  const [ones, others] = [floatsOf(one), floatsOf(other)]
  return ones === null || others === null ? null : closeness(ones, others)
}
