import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { HelperReader, type HelperMessage } from '../src/wire.ts'

const read = (chunks: readonly Buffer[]) => {
  const heard: HelperMessage[] = []
  const reader = new HelperReader(message => void heard.push(message))
  for (const chunk of chunks) reader.push(chunk)
  return heard
}

describe('what the helper sends', () => {
  it('is read the same however the line cuts it, line ends and marks inside the bytes included', () => {
    const bytes = fc.oneof(
      fc.uint8Array({ maxLength: 40 }),
      fc.constant(new Uint8Array(Buffer.from('{"ask":9}\n\n'))),
    )
    const message = fc.record({ answer: fc.string({ unit: 'grapheme' }), bytes: fc.option(bytes) })
    fc.assert(
      fc.property(fc.array(message), fc.array(fc.nat()), (messages, cuts) => {
        const sent = Buffer.concat(
          messages.flatMap(({ answer, bytes: given }, ask) => [
            Buffer.from(
              `${JSON.stringify({ ask, answer, ...(given && { bytes: given.length }) })}\n`,
            ),
            Buffer.from(given ?? []),
          ]),
        )
        const at = [
          0,
          ...cuts.map(cut => cut % (sent.length + 1)).sort((a, b) => a - b),
          sent.length,
        ]
        const chunks = at.slice(1).map((end, i) => sent.subarray(at[i], end))
        expect(read(chunks)).toEqual(
          messages.map(({ answer, bytes: given }, ask) => ({
            ask,
            answer,
            ...(given && { bytes: given }),
          })),
        )
      }),
    )
  })

  it.each(['[', 'null\n', '{"answer":1}\n', 'plain\n'])('is refused when it is %j', text => {
    const push = () => read([Buffer.from(text), Buffer.from('\n')])
    expect(push).toThrow()
  })
})
