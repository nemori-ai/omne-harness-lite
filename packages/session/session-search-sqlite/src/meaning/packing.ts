// Two bits a number: its sign, and whether it is among the larger half. A byte holds four.

const PER_BYTE = 4
const LEVELS = [-2, -1, 1, 2] as const

export const packedBytes = (dimensions: number): number => Math.ceil(dimensions / PER_BYTE)

export function packed(vector: Float32Array): Uint8Array {
  const sizes = vector.map(Math.abs).sort()
  const { length } = sizes
  const middle = (sizes[(length - 1) >> 1]! + sizes[length >> 1]!) / 2
  const bytes = new Uint8Array(packedBytes(length))
  for (const [at, value] of vector.entries()) {
    const large = Math.abs(value) > middle
    const level = value < 0 ? (large ? 0 : 1) : large ? 3 : 2
    bytes[at >> 2]! |= level << ((at & 3) * 2)
  }
  return bytes
}

/** How near a text comes to packed ones: what each byte adds is worked out once, then only looked up. */
export function nearnessTo(vector: Float32Array) {
  const bytes = packedBytes(vector.length)
  const adds = new Float32Array(bytes * 256)
  const squares = new Float32Array(256)
  for (let byte = 0; byte < 256; byte += 1)
    for (let slot = 0; slot < PER_BYTE; slot += 1) {
      const level = LEVELS[(byte >> (slot * 2)) & 3]!
      squares[byte]! += level * level
      for (let at = 0; at < bytes; at += 1)
        adds[at * 256 + byte]! += level * (vector[at * PER_BYTE + slot] ?? 0)
    }
  return (pack: Uint8Array, from: number): number => {
    let sum = 0
    let square = 0
    for (let at = 0; at < bytes; at += 1) {
      const byte = pack[from + at]!
      sum += adds[at * 256 + byte]!
      square += squares[byte]!
    }
    return sum / Math.sqrt(square)
  }
}
