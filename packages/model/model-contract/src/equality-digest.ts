const WORD = 0x1_0000_0000
const PRIME_LOW = 0x1b3
const PRIME_HIGH_SHIFT = 8

// One FNV-1a 64-bit pass, the state held as two 32-bit words: the prime is 2^40 + 0x1b3.
function fnv1a(text: string, highWord: number, lowWord: number, added: number): string {
  let high = highWord
  let low = lowWord
  for (let index = 0; index < text.length; index += 1) {
    low = (low ^ (text.charCodeAt(index) + added)) >>> 0
    const product = low * PRIME_LOW
    high = (high * PRIME_LOW + Math.floor(product / WORD) + ((low << PRIME_HIGH_SHIFT) >>> 0)) >>> 0
    low = product >>> 0
  }
  return high.toString(16).padStart(8, '0') + low.toString(16).padStart(8, '0')
}

/** A digest that only tells two texts apart: two FNV-1a 64-bit passes with different offsets, no secret in them. */
export function equalityDigest(text: string): string {
  return fnv1a(text, 0xcbf29ce4, 0x84222325, 0) + fnv1a(text, 0x84222325, 0xcbf29ce4, 0x9e)
}
