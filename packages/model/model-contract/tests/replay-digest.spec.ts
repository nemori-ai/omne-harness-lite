import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { judgeMessage, type Message, type MessageId } from '@omne-harness/message'
import { projectReplay } from '@omne-harness/model-contract/provider'

const seen = { toHuman: true, toModel: true }

function userOf(at: number, text: string): Message {
  const judged = judgeMessage({
    id: `msg_${String(at).padStart(22, '0')}` as MessageId,
    role: 'user',
    blocks: [{ kind: 'text', id: `u-${String(at)}`, visibility: seen, text }],
  })
  if (!('ok' in judged)) throw new Error(`fixture message: ${JSON.stringify(judged)}`)
  return judged.ok
}

const prefixOf = (messages: readonly Message[], system: unknown, tools: unknown): string =>
  projectReplay({
    messages,
    declaration: { produces: 'A', accepts: ['A'], foreignThinking: 'omit' },
    formats: new Set(['f1']),
    off: false,
    unaccepted: new Set(),
    system,
    tools,
    binding: 'prefix',
  }).prefix

// The digest as it was first written, with big integers: what every prefix on record was made with.
function canonicalAsRecorded(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalAsRecorded).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalAsRecorded(member)}`)
      .join(',')}}`
  return value === undefined ? 'null' : JSON.stringify(value)
}

function digestAsRecorded(value: unknown): string {
  const text = canonicalAsRecorded(value)
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  let a = 0xcbf29ce484222325n
  let b = 0x84222325cbf29ce4n
  for (let index = 0; index < text.length; index += 1) {
    const code = BigInt(text.charCodeAt(index))
    a = ((a ^ code) * prime) & mask
    b = ((b ^ (code + 0x9en)) * prime) & mask
  }
  return a.toString(16).padStart(16, '0') + b.toString(16).padStart(16, '0')
}

function prefixAsRecorded(messages: readonly Message[], system: unknown, tools: unknown): string {
  let history = digestAsRecorded(['history'])
  for (const message of messages) history = digestAsRecorded([history, message])
  return `h:${history}.s:${digestAsRecorded(system)}.t:${digestAsRecorded(tools)}.p:${digestAsRecorded(['projection'])}`
}

const codeUnits = fc
  .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 40 })
  .map(units => String.fromCharCode(...units))
const anyText = fc.oneof(
  codeUnits,
  fc.string({ maxLength: 40 }),
  fc.constantFrom('', '😀', '\ud83d', '\udfff\u0000'),
)
const anyValue = fc.letrec<{ value: unknown }>(tie => ({
  value: fc.oneof(
    { depthSize: 'small' },
    anyText,
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.boolean(),
    fc.constant(null),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(anyText, tie('value'), { maxKeys: 4 }),
  ),
})).value

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the digests of the replay prefix', () => {
  it('are, bit for bit, the ones the prefixes on record were made with', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 60 }), { maxLength: 6 }),
        anyValue,
        anyValue,
        (texts, system, tools) => {
          const messages = texts.map((text, at) => userOf(at, text))
          expect(prefixOf(messages, system, tools)).toBe(prefixAsRecorded(messages, system, tools))
        },
      ),
      { numRuns: 500 },
    )
  })

  it('agree with the record on text of every code unit, the high ones and the lone halves of a pair too', () => {
    const every = Array.from({ length: 0x10000 }, (_, unit) => String.fromCharCode(unit))
    for (let from = 0; from < every.length; from += 0x400) {
      const system = every.slice(from, from + 0x400).join('')
      expect(prefixOf([], system, [system])).toBe(prefixAsRecorded([], system, [system]))
    }
  })

  it('are made without a big integer, however long the text', () => {
    const messages = Array.from({ length: 8 }, (_, at) => userOf(at, 'x'.repeat(2000)))
    const made = vi.spyOn(globalThis, 'BigInt')
    prefixOf(messages, 'system', [])
    expect(made).not.toHaveBeenCalled()
  })
})
