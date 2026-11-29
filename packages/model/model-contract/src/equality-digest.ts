const PRIME_LOW = 0x1b3
const PRIME_HIGH_SHIFT = 8
const SECOND_ADDED = 0x9e

const carryOf = (low: number): number =>
  (Math.imul(low >>> 16, PRIME_LOW) + (Math.imul(low & 0xffff, PRIME_LOW) >>> 16)) >>> 16

const hex = (word: number): string => (word >>> 0).toString(16).padStart(8, '0')

/** A digest that only tells two texts apart: two FNV-1a 64-bit digests with different offsets, no secret in them. Each is held as two 32-bit words; the prime is 2^40 + 0x1b3. */
export function equalityDigest(text: string): string {
  let firstHigh = 0xcbf29ce4 | 0
  let firstLow = 0x84222325 | 0
  let secondHigh = 0x84222325 | 0
  let secondLow = 0xcbf29ce4 | 0
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    firstLow ^= unit
    firstHigh =
      (Math.imul(firstHigh, PRIME_LOW) + carryOf(firstLow) + (firstLow << PRIME_HIGH_SHIFT)) | 0
    firstLow = Math.imul(firstLow, PRIME_LOW)
    secondLow ^= unit + SECOND_ADDED
    secondHigh =
      (Math.imul(secondHigh, PRIME_LOW) + carryOf(secondLow) + (secondLow << PRIME_HIGH_SHIFT)) | 0
    secondLow = Math.imul(secondLow, PRIME_LOW)
  }
  return hex(firstHigh) + hex(firstLow) + hex(secondHigh) + hex(secondLow)
}
