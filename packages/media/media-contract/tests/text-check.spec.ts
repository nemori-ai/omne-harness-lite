import { describe, expect, it } from 'vitest'
import { contentCheck, matchesMediaType } from '@omne-harness/media-contract'

/** A small deterministic generator: the same seed gives the same cases on every run. */
function random(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return state / 2 ** 32
  }
  return {
    below: (n: number) => Math.floor(next() * n),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  }
}
type Random = ReturnType<typeof random>

const SPACE = [' ', '\n', '\t', '\r', '']
const STRINGS = ['', 'a', 'é', '雪', '\\"', '\\u00e9', '\\n', 'x\\/y', '😀', ' ']
const NUMBERS = ['0', '-0', '12', '-3.25', '1e9', '2E-3', '0.5e+2', '7']

function value(r: Random, depth: number): string {
  const s = () => r.pick(SPACE)
  const kind = depth > 3 ? r.below(4) : r.below(6)
  if (kind === 0) return `"${r.pick(STRINGS)}"`
  if (kind === 1) return r.pick(NUMBERS)
  if (kind === 2) return r.pick(['true', 'false', 'null'])
  if (kind === 3) return `"${r.pick(STRINGS)}${r.pick(STRINGS)}"`
  const items = Array.from({ length: r.below(4) }, () => `${s()}${value(r, depth + 1)}${s()}`)
  if (kind === 4) return `[${items.join(',')}${items.length === 0 ? s() : ''}]`
  const keyed = items.map(item => `${s()}"${r.pick(STRINGS)}"${s()}:${item}`)
  return `{${keyed.join(',')}${keyed.length === 0 ? s() : ''}}`
}

/** Valid texts, and texts one edit away from valid: a byte dropped, changed or put in, or a cut. */
function sample(r: Random): Uint8Array {
  const text = new TextEncoder().encode(`${r.pick(SPACE)}${value(r, 0)}${r.pick(SPACE)}`)
  const edit = r.below(6)
  if (edit < 2 || text.length === 0) return text
  const at = r.below(text.length)
  const bytes = [...text]
  const noise = r.pick([
    0x2c, 0x7d, 0x5d, 0x22, 0x5c, 0x30, 0x2e, 0x65, 0x00, 0xff, 0x80, 0x20, 0x40, 0x67,
  ])
  if (edit === 2) bytes.splice(at, 1)
  if (edit === 3) bytes[at] = noise
  if (edit === 4) bytes.splice(at, 0, noise)
  if (edit === 5) bytes.length = at
  return new Uint8Array(bytes)
}

function streamed(mediaType: string, bytes: Uint8Array, r: Random): boolean {
  const check = contentCheck(mediaType)!
  let fine = true
  for (let at = 0; at < bytes.length;) {
    const size = 1 + r.below(7)
    fine = check.take(bytes.subarray(at, at + size)) && fine
    at += size
  }
  return check.end() && fine
}

describe('a text checked as it arrives answers as the whole would', () => {
  it('JSON: the same answer as decoding and parsing the whole, wherever the parts are cut', () => {
    const r = random(2383)
    let valid = 0
    for (let n = 0; n < 4000; n += 1) {
      const bytes = sample(r)
      const whole = matchesMediaType('application/json', bytes, null)
      if (whole) valid += 1
      expect(streamed('application/json', bytes, r), new TextDecoder().decode(bytes)).toBe(whole)
    }
    expect(valid).toBeGreaterThan(1000)
    expect(valid).toBeLessThan(3800)
  })

  it('plain text: the same answer as strict UTF-8 decoding of the whole', () => {
    const r = random(17)
    for (let n = 0; n < 2000; n += 1) {
      const bytes = sample(r)
      expect(streamed('text/plain', bytes, r)).toBe(matchesMediaType('text/plain', bytes, null))
    }
  })

  it('a byte order mark before JSON is dropped as decoding drops it', () => {
    const r = random(5)
    const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"a":1}')])
    expect(matchesMediaType('application/json', marked, null)).toBe(true)
    expect(streamed('application/json', marked, r)).toBe(true)
    expect(streamed('application/json', new Uint8Array([0xef, 0xbb, 0xbf]), r)).toBe(false)
  })

  it('answers no check for a type that is not text', () => {
    expect(contentCheck('video/mp4')).toBeNull()
    expect(contentCheck('application/octet-stream')).toBeNull()
  })
})
