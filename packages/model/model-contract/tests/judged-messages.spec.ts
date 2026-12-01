import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import {
  isJudgedModelMessage,
  judgeFixedModelRequest,
  judgeModelMessage,
  MODEL_INPUT_LIMITS,
} from '@omne-harness/model-contract/provider'
import { InputTree } from '../src/input-tree.ts'
import { judgeModelMessage as judgeHere } from '../src/judged-messages.ts'
import { must, request } from './scripted-support.ts'

const visibility = { toHuman: true, toModel: true }

const messageOf = (at: number, text: string) => ({
  id: `msg_${String(at).padStart(22, 'a')}`,
  role: at % 2 === 0 ? 'user' : 'assistant',
  blocks: [{ kind: 'text', id: `t${String(at)}`, visibility, text }],
})

const requestWith = (messages: readonly unknown[]) => ({ ...request, messages })

function strings(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (typeof value !== 'object' || value === null) return 0
  return Object.entries(value).reduce(
    (n, [key, child]) => n + (Array.isArray(value) ? 0 : key.length) + strings(child),
    0,
  )
}

describe('a request made of messages the judge judged one by one', () => {
  it('keeps those very message objects and reads none of them', () => {
    const judged = [0, 1, 2].map(at => must(judgeModelMessage(messageOf(at, `text ${at}`))))
    const read = vi.spyOn(Reflect, 'ownKeys')
    try {
      const fixed = must(judgeFixedModelRequest(requestWith(judged)))
      if (!('messages' in fixed)) throw new Error('a request of messages')
      fixed.messages.forEach((message, at) => expect(message).toBe(judged[at]))
      const members = new Set<unknown>()
      const walk = (value: unknown): void => {
        if (typeof value !== 'object' || value === null) return
        members.add(value)
        for (const child of Object.values(value)) walk(child)
      }
      for (const message of judged) walk(message)
      expect(read.mock.calls.filter(([of]) => members.has(of))).toHaveLength(0)
    } finally {
      read.mockRestore()
    }
  })

  it('gives back the same judged message when it is judged again, and a new one for a copy', () => {
    const judged = must(judgeModelMessage(messageOf(0, 'once')))
    expect(must(judgeModelMessage(judged))).toBe(judged)
    const copied = must(judgeModelMessage(structuredClone(judged)))
    expect(copied).not.toBe(judged)
    expect(copied).toEqual(judged)
    expect(Object.isFrozen(judged)).toBe(true)
  })

  it('answers as it answers copies of those messages', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 12 }), texts => {
        const raw = texts.map((text, at) => messageOf(at, text))
        const judged = raw.map(message => must(judgeModelMessage(message)))
        expect(judgeFixedModelRequest(requestWith(judged))).toEqual(
          judgeFixedModelRequest(requestWith(structuredClone(judged))),
        )
      }),
      { numRuns: 50 },
    )
  })

  it('charges each judged message against the budget of the whole request as a copy would be', () => {
    const empty = requestWith([messageOf(0, ''), messageOf(1, '')])
    const remaining = MODEL_INPUT_LIMITS.maxTotalStringLength - strings(empty)
    const half = Math.floor(remaining / 2)
    const full = [messageOf(0, 'x'.repeat(half)), messageOf(1, 'y'.repeat(remaining - half))]
    expect(strings(requestWith(full))).toBe(MODEL_INPUT_LIMITS.maxTotalStringLength)
    const judged = full.map(message => must(judgeModelMessage(message)))
    expect(judgeFixedModelRequest(requestWith(judged))).toHaveProperty('ok')
    const over = [...judged, must(judgeModelMessage(messageOf(2, 'z')))]
    const refused = judgeFixedModelRequest(requestWith(over))
    expect(refused).toHaveProperty('failure')
    expect(refused).toEqual(judgeFixedModelRequest(requestWith(structuredClone(over))))
  })

  it('refuses what judgeMessage refuses, and keeps nothing of it', () => {
    const nobody = { ...messageOf(0, 'x'), role: 'nobody' }
    expect(judgeModelMessage(nobody)).toEqual({ failure: { field: '', reason: 'message' } })
    expect(isJudgedModelMessage(nobody)).toBe(false)
    expect(judgeModelMessage('not a message')).toEqual({
      failure: { field: '', reason: 'message' },
    })
  })

  it('refuses what the input tree refuses, as the input tree answers', () => {
    const cyclic: Record<string, unknown> = { ...messageOf(0, 'x') }
    cyclic['self'] = cyclic
    const deep = { ...messageOf(0, 'x'), nested: nestedTo(MODEL_INPUT_LIMITS.maxDepth + 2) }
    for (const value of [cyclic, deep, { ...messageOf(0, 'x'), call: () => 1 }]) {
      const refused = new InputTree().take(value, '')
      expect(refused).toHaveProperty('failure')
      expect(judgeModelMessage(value)).toEqual(refused)
    }
  })

  it('counts a judged message in a request as a copy of it counts: nodes, strings and depth', () => {
    const judged = [0, 1, 2].map(at => must(judgeHere(messageOf(at, `text ${at}`))))
    let reused = 0
    const usage = (messages: readonly unknown[]) => {
      const tree = new InputTree()
      const taken = tree.take(requestWith(messages), '')
      if (!('ok' in taken)) throw new Error('taken')
      return taken.ok.usage
    }
    type Reusing = { reused(value: unknown, depth: number): unknown }
    const spied = vi.spyOn(InputTree.prototype as unknown as Reusing, 'reused')
    try {
      expect(usage(judged)).toEqual(usage(structuredClone(judged)))
      reused = spied.mock.results.filter(result => result.value !== undefined).length
    } finally {
      spied.mockRestore()
    }
    expect(reused).toBe(judged.length)
    expect(usage(judged).depth).toBeGreaterThan(3)
    const deep = must(
      judgeHere({
        id: `msg_${'d'.repeat(22)}`,
        role: 'assistant',
        blocks: [
          {
            kind: 'tool_call',
            id: 'call-block',
            visibility,
            callId: 'call_deep',
            name: 'Shell',
            arguments: nestedArrays(15),
          },
        ],
      }),
    )
    expect(usage([...judged, deep])).toEqual(usage(structuredClone([...judged, deep])))
    expect(usage([...judged, deep]).depth).toBeGreaterThan(30)
  })

  it('refuses a request of judged messages over the node budget as it refuses copies', () => {
    const blocks = Array.from({ length: 1000 }, (_, at) => ({
      kind: 'text',
      id: `b${String(at)}`,
      visibility,
      text: 'x',
    }))
    const wide = (at: number) => ({ ...messageOf(at, 'x'), blocks })
    const judged = Array.from({ length: 21 }, (_, at) => must(judgeModelMessage(wide(at))))
    const refused = judgeFixedModelRequest(requestWith(judged))
    expect(refused).toMatchObject({ failure: { reason: 'budget-nodes' } })
    expect(refused).toEqual(judgeFixedModelRequest(requestWith(structuredClone(judged))))
  })
})

describe('a message that is not judged', () => {
  it('is not taken as judged, whatever it is', () => {
    for (const value of [null, undefined, 1, 'text', messageOf(0, 'x')])
      expect(isJudgedModelMessage(value)).toBe(false)
  })
})

function nestedArrays(depth: number): unknown {
  let value: unknown = { kind: 'null' }
  for (let at = 0; at < depth; at += 1) value = { kind: 'array', items: [value] }
  return value
}

function nestedTo(depth: number): unknown {
  let value: unknown = 'end'
  for (let at = 0; at < depth; at += 1) value = { inner: value }
  return value
}
