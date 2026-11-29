import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { MessageId } from '@omne-harness/message'
import { messagesWitness, witnessed } from '@omne-harness/model-contract/provider'

const id = fc
  .string({ minLength: 22, maxLength: 22, unit: fc.constantFrom(...'0123456789abcdefABCDEF_-') })
  .map(text => `msg_${text}` as MessageId)
const ids = fc.uniqueArray(id, { maxLength: 40 })

describe('the witness of the messages a request carried', () => {
  it('tells of them in any later request that begins with them, and gives them back', () => {
    fc.assert(
      fc.property(ids, ids, (first, more) => {
        const witness = messagesWitness(first)
        expect(witnessed(witness, [...first, ...more])).toEqual(first)
      }),
      { numRuns: 300 },
    )
  })

  it('tells of nothing once one of them is another message, is missing, or has moved', () => {
    fc.assert(
      fc.property(
        ids.filter(list => list.length >= 2),
        id,
        fc.nat(),
        (first, other, pick) => {
          fc.pre(!first.includes(other))
          const at = pick % first.length
          const witness = messagesWitness(first)
          const replaced = first.map((item, index) => (index === at ? other : item))
          const dropped = first.filter((_, index) => index !== at)
          const next = (at + 1) % first.length
          const moved = first.map((item, index) =>
            index === at ? first[next]! : index === next ? first[at]! : item,
          )
          expect(witnessed(witness, [...replaced, other])).toBeNull()
          expect(witnessed(witness, [...dropped, other])).toBeNull()
          expect(witnessed(witness, dropped)).toBeNull()
          expect(witnessed(witness, moved)).toBeNull()
        },
      ),
      { numRuns: 300 },
    )
  })

  it('is as large for a thousand messages as for none', () => {
    const many = Array.from(
      { length: 1000 },
      (_, index) => `msg_${String(index).padStart(22, '0')}` as MessageId,
    )
    const sizes = [[], many.slice(0, 10), many].map(
      list => JSON.stringify({ ...messagesWitness(list), count: 0 }).length,
    )
    expect(new Set(sizes).size).toBe(1)
    expect(messagesWitness(many).count).toBe(1000)
    expect(witnessed(messagesWitness([]), many)).toEqual([])
  })

  it('tells of nothing when what was kept is not a witness: a list of identities kept before there was one', () => {
    const kept = ['msg_a', 'msg_b'] as unknown as Parameters<typeof witnessed>[0]
    expect(witnessed(kept, ['msg_a', 'msg_b'] as unknown as MessageId[])).toBeNull()
    expect(witnessed({ count: -1, digest: '' }, [])).toBeNull()
    expect(witnessed({ count: 1.5, digest: '' }, ['msg_a'] as unknown as MessageId[])).toBeNull()
  })

  it('tells of nothing when its count is not that of the messages its digest is of', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(name => `msg_${name.repeat(22)}` as MessageId)
    if (a === undefined || b === undefined || c === undefined) throw new Error('three identities')
    const digestOf = (list: readonly MessageId[]): string => messagesWitness(list).digest
    expect(witnessed({ count: 3, digest: digestOf([a, b]) }, [a, b])).toBeNull()
    expect(witnessed({ count: -1, digest: digestOf([a, b]) }, [a, b, c])).toBeNull()
    expect(witnessed({ count: 1.5, digest: digestOf([a]) }, [a, b])).toBeNull()
  })
})
