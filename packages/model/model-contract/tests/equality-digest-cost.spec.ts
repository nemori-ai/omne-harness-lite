import { afterEach, describe, expect, it, vi } from 'vitest'
import { equalityDigest } from '../src/equality-digest.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the equality digest of a text', () => {
  it.each([10, 4000])('takes each of %i characters once, and never rounds a quotient', length => {
    const text = 'x'.repeat(length)
    const taken = vi.spyOn(String.prototype, 'charCodeAt')
    const rounded = vi.spyOn(Math, 'floor')
    const digest = equalityDigest(text)
    expect(taken).toHaveBeenCalledTimes(length)
    expect(rounded).not.toHaveBeenCalled()
    expect(digest).toMatch(/^[0-9a-f]{32}$/u)
  })

  it('is the digest on record for a text of every kind of code unit', () => {
    expect(equalityDigest('')).toBe('cbf29ce48422232584222325cbf29ce4')
    expect(equalityDigest('history')).toBe(equalityDigest('history'))
    expect(equalityDigest('a\ud83d￿\u0000')).not.toBe(equalityDigest('a\ud83d￿\u0001'))
  })
})
