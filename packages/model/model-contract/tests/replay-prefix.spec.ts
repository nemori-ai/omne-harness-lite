import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { judgeMessage, type Message, type MessageId } from '@omne-harness/message'
import {
  judgeModelMessage,
  projectReplay,
  type ReplayProjectionInput,
} from '@omne-harness/model-contract/provider'
import { must } from './scripted-support.ts'

const seen = { toHuman: true, toModel: true }
const hidden = { toHuman: false, toModel: true }
const SECRET = 'PAYLOAD-THAT-MUST-NOT-LEAK'
const id = (letter: string) => `msg_${letter.repeat(22)}` as MessageId

function built(value: unknown): Message {
  const judged = judgeMessage(value)
  if (!('ok' in judged)) throw new Error(`fixture message: ${JSON.stringify(judged)}`)
  return judged.ok
}
const user = (letter: string, text = 'question') =>
  built({
    id: id(letter),
    role: 'user',
    blocks: [{ kind: 'text', id: `u-${letter}`, visibility: seen, text }],
  })
function reply(letter: string, prefix?: string): Message {
  return built({
    id: id(letter),
    role: 'assistant',
    blocks: [
      { kind: 'thinking', id: `k-${letter}`, visibility: seen, text: 'thought' },
      {
        kind: 'reasoning_state',
        id: `s-${letter}`,
        visibility: hidden,
        payload: { kind: 'string', value: SECRET },
        pairs: [`k-${letter}`],
      },
      { kind: 'text', id: `t-${letter}`, visibility: seen, text: 'answer' },
    ],
    replay: { scope: 'A', format: 'f1', at: [1], ...(prefix === undefined ? {} : { prefix }) },
  })
}

const SYSTEM = [{ kind: 'text', text: 'You are the coding agent.' }]
const TOOLS = [{ name: 'Shell', schema: { type: 'object' } }]
function project(messages: readonly Message[], overrides: Partial<ReplayProjectionInput> = {}) {
  return projectReplay({
    messages,
    declaration: { produces: 'A', accepts: ['A'], foreignThinking: 'omit' },
    formats: new Set(['f1']),
    off: false,
    unaccepted: new Set(),
    system: SYSTEM,
    tools: TOOLS,
    binding: 'prefix',
    ...overrides,
  })
}

// The reply as it comes back: marked with the prefix of the request that produced it.
function produced(
  history: readonly Message[],
  letter: string,
  overrides: Partial<ReplayProjectionInput> = {},
) {
  return reply(letter, project(history, overrides).prefix)
}

describe('T1 rules 6 to 9: a receiver that binds the prefix', () => {
  it('rule 6: a receiver that does not bind the prefix carries a message without a prefix', () => {
    const result = project([user('a'), reply('b')], { binding: 'none' })
    expect(result.treatments[0]).toMatchObject({ continuable: true, carry: [1] })
    expect(result.diagnostics).toEqual([])
  })

  it('rule 7: a binding receiver omits a message that recorded no prefix, and says why', () => {
    const result = project([user('a'), reply('b')])
    expect(result.treatments[0]).toMatchObject({ continuable: false, omit: [1] })
    expect(result.diagnostics).toEqual([
      { message: id('b'), scope: 'A', format: 'f1', omittedParts: 1, reason: 'no-prefix' },
    ])
  })

  it('rule 9: the same prefix carries the reasoning state back', () => {
    const history = [user('a')]
    const result = project([...history, produced(history, 'b'), user('c')])
    expect(result.treatments[0]).toMatchObject({ continuable: true, carry: [1] })
    expect(result.diagnostics).toEqual([])
  })

  it('rule 8: a changed history, system prompt, tool set or projection omits it and names which', () => {
    const history = [user('a')]
    const marked = produced(history, 'b')
    const changed = (
      messages: readonly Message[],
      overrides: Partial<ReplayProjectionInput> = {},
    ) => project(messages, overrides).diagnostics.map(item => item.reason)
    expect(changed([user('a', 'edited'), marked])).toEqual(['prefix-history'])
    expect(
      changed([...history, marked], { system: [{ kind: 'text', text: 'Another prompt.' }] }),
    ).toEqual(['prefix-system'])
    expect(changed([...history, marked], { tools: [] })).toEqual(['prefix-tools'])
    const earlier = [user('a')]
    const first = produced(earlier, 'b')
    const second = produced([...earlier, first, user('c')], 'd')
    expect(
      changed([...earlier, first, user('c'), second], { unaccepted: new Set([id('b')]) }),
    ).toEqual(['unaccepted', 'prefix-projection'])
  })

  it('rule 1: replay off carries nothing and says nothing; rules 3 to 5 say why', () => {
    const history = [user('a')]
    const marked = produced(history, 'b')
    const off = project([...history, marked], { off: true })
    expect(off.treatments[0]).toMatchObject({ continuable: false })
    expect(off.diagnostics).toEqual([])
    const reasons = (overrides: Partial<ReplayProjectionInput>) =>
      project([...history, marked], overrides).diagnostics.map(item => item.reason)
    expect(
      reasons({ declaration: { produces: 'B', accepts: ['B'], foreignThinking: 'omit' } }),
    ).toEqual(['scope'])
    expect(reasons({ formats: new Set(['f2']) })).toEqual(['format'])
    expect(reasons({ unaccepted: new Set([id('b')]) })).toEqual(['unaccepted'])
  })

  it('names the prefix of the whole request, and never the payload in a diagnostic or a prefix', () => {
    const history = [user('a')]
    const result = project([...history, reply('b')])
    expect(result.prefix).toMatch(
      /^h:[0-9a-f]{32}\.s:[0-9a-f]{32}\.t:[0-9a-f]{32}\.p:[0-9a-f]{32}$/,
    )
    expect(JSON.stringify(result.diagnostics)).not.toContain(SECRET)
    expect(project([...history, reply('b')]).prefix).toBe(result.prefix)
    expect(project([...history, reply('c')]).prefix).not.toBe(result.prefix)
  })
})

// A reply keeps its prefix in the session log, and a later release compares against it: the
// string for the same request must not change between releases.
describe('the prefix string', () => {
  it('is the same in every release for the same request', () => {
    expect(project([user('a'), reply('b'), user('c')]).prefix).toBe(
      'h:830a3b02730abfba4d891ce858b42c1b.s:c274d35c8e9946e67f9866c2a197d7ab.t:2a7c20ebc43f473c4724d747326ecacd.p:7b4e41276f778d509234d9de4eb58bd9',
    )
  })

  it('does not depend on the order of keys', () => {
    const turned = (value: Readonly<Record<string, unknown>>) =>
      Object.fromEntries(Object.entries(value).toReversed())
    expect(
      project([user('a')], { system: SYSTEM.map(turned), tools: TOOLS.map(turned) }).prefix,
    ).toBe(project([user('a')]).prefix)
  })

  it('tells apart values that print alike without their structure', () => {
    const prefix = (tools: unknown) => project([user('a')], { tools }).prefix
    expect(prefix([12, 3])).not.toBe(prefix([1, 23]))
    expect(prefix(['x'])).not.toBe(prefix({ 0: 'x' }))
    expect(prefix(null)).not.toBe(prefix('null'))
    expect(prefix(undefined)).toBe(prefix(null))
  })

  it('writes every digest at its full width, leading zeros included', () => {
    for (let tools = 0; tools < 256; tools += 1)
      expect(project([user('a')], { tools }).prefix).toMatch(
        /^h:[0-9a-f]{32}\.s:[0-9a-f]{32}\.t:[0-9a-f]{32}\.p:[0-9a-f]{32}$/,
      )
  })
})

describe('the history digest of judged messages, kept by the message', () => {
  it('projects a history of judged messages as it projects plain copies, step after step', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.boolean(), fc.string({ maxLength: 12 })), {
          minLength: 1,
          maxLength: 9,
        }),
        fc.integer({ min: 1, max: 4 }),
        (shape, rounds) => {
          const letters = 'abcdefghjkmnpqrstvwxyz'
          const plain = shape.map(([isUser, text], at) =>
            isUser ? user(letters[at]!, text || 'q') : reply(letters[at]!),
          )
          const judged = plain.map(message => must(judgeModelMessage(message)))
          for (let round = 1; round <= rounds; round += 1) {
            const upto = Math.ceil((plain.length * round) / rounds)
            expect(project(judged.slice(0, upto))).toEqual(
              project(structuredClone(plain.slice(0, upto))),
            )
          }
        },
      ),
      { numRuns: 60 },
    )
  })

  it('tells two histories apart that differ in one message before the end', () => {
    const a = [user('a', 'one'), user('b', 'two'), user('c', 'three')].map(message =>
      must(judgeModelMessage(message)),
    )
    const b = [a[0]!, must(judgeModelMessage(user('b', 'other'))), a[2]!]
    expect(project(a).prefix).not.toBe(project(b).prefix)
    expect(project(a).prefix).toBe(project(a).prefix)
  })

  it('tells apart a judged history with a block left out from it whole, and two histories that leave out the same block', () => {
    const a = [user('a', 'one'), user('b', 'two'), user('c', 'three')].map(message =>
      must(judgeModelMessage(message)),
    )
    const leftOut = a[1]?.blocks[0]
    const omitting = { omitted: (block: unknown) => block === leftOut }
    const whole = project(a).prefix
    const without = project(a, omitting).prefix
    expect(without).not.toBe(whole)
    expect(project(a).prefix).toBe(whole)
    expect(project(a, omitting).prefix).toBe(without)
    const b = [must(judgeModelMessage(user('a', 'other'))), a[1]!, a[2]!]
    expect(project(b, omitting).prefix).not.toBe(without)
  })

  it('reads a message that is not judged afresh: a changed message projects a changed history', () => {
    const plain = structuredClone([user('a', 'one'), user('b', 'two')])
    const before = project(plain).prefix
    const block = plain[1]?.blocks[0] as { text: string } | undefined
    if (block === undefined) throw new Error('fixture')
    block.text = 'changed'
    expect(project(plain).prefix).not.toBe(before)
  })

  it('writes each judged message out once, however often its history is projected', () => {
    const judged = [user('a', 'one'), user('b', 'two'), user('c', 'three')].map(message =>
      must(judgeModelMessage(message)),
    )
    const read = vi.spyOn(Object, 'entries')
    try {
      const first = project(judged)
      expect(project(judged)).toEqual(first)
      project(judged.slice(0, 2))
      for (const message of judged)
        expect(read.mock.calls.filter(([of]) => of === message)).toHaveLength(1)
    } finally {
      read.mockRestore()
    }
  })
})
