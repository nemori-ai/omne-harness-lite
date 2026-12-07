import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checkLoopExpression, evaluateLoopExpression } from '@omne-harness/agent-contract'
import { estimateLiveTokens } from '@omne-harness/model-contract'

const chunked = (text: string, limit: number) =>
  evaluateLoopExpression('chunks(text, limit)', { text, limit })

/** Whether the pieces, in order, are the text once the white space at each cut and at both ends is taken away. */
function joinsBack(text: string, pieces: readonly string[]): boolean {
  let rest = text
  for (const piece of pieces) {
    rest = rest.trimStart()
    if (!rest.startsWith(piece)) return false
    rest = rest.slice(piece.length)
  }
  return rest.trim() === ''
}

describe('chunks(text, limit) in loop expressions', () => {
  it('keeps a short text whole, cuts after a sentence, cuts a sentence over the limit where it must, and answers none for none', () => {
    expect(chunked('Your table is booked.', 500)).toEqual({ ok: ['Your table is booked.'] })
    expect(chunked('Hello there. How are you? Fine.', 4)).toEqual({
      ok: ['Hello there.', 'How are you?', 'Fine.'],
    })
    expect(chunked('one line\nanother line', 4)).toEqual({ ok: ['one line', 'another line'] })
    expect(chunked('abcdefghijklmnopqrstuvwxyz', 3)).toEqual({
      ok: ['abcdefghi', 'jklmnopqr', 'stuvwxyz'],
    })
    expect(chunked('', 4)).toEqual({ ok: [] })
    expect(chunked('  \n ', 4)).toEqual({ ok: [] })
  })

  it('is known to the environment that checks expressions as well', () => {
    expect(checkLoopExpression('chunks(text, limit)', ['text', 'limit'])).toBeNull()
    expect(checkLoopExpression('chunks(text)', ['text'])).not.toBeNull()
  })

  it('fails the expression on a limit that is not a whole number of tokens', () => {
    expect(chunked('a', 0)).toMatchObject({ failure: expect.any(String) })
  })

  it('gives pieces that join back to the text without the white space at the cuts, each within the limit', () => {
    const sentence = fc
      .tuple(
        fc.string({ unit: fc.constantFrom('a', 'b', ' ', 'é', '字', 'x'), maxLength: 40 }),
        fc.constantFrom('.', '!', '?', '。', '\n', ''),
        fc.constantFrom(' ', '  ', '\n', ''),
      )
      .map(parts => parts.join(''))
    const seen = new Set<string>()
    fc.assert(
      fc.property(
        fc.array(sentence, { maxLength: 8 }),
        fc.integer({ min: 2, max: 30 }),
        (parts, limit) => {
          const text = parts.join('')
          seen.add(`${limit}:${text}`)
          const answer = chunked(text, limit)
          if (!('ok' in answer) || !Array.isArray(answer.ok)) return false
          const pieces = answer.ok as string[]
          return (
            joinsBack(text, pieces) &&
            pieces.every(piece => piece !== '' && piece.trim() === piece) &&
            pieces.every(piece => estimateLiveTokens(piece) <= limit)
          )
        },
      ),
      { numRuns: 300 },
    )
    console.log(`chunks property: ${seen.size} distinct inputs`)
    expect(seen.size).toBeGreaterThan(200)
  })
})
