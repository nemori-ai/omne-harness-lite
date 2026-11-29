import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import {
  judgeAdmit,
  judgeFixedModelRequest,
  MODEL_INPUT_LIMITS,
} from '@omne-harness/model-contract/provider'
import { admission, must, request } from './scripted-support.ts'

const tool = (name: string, description: string) => ({
  name,
  description,
  argumentsSchema: { kind: 'null' },
})

const requestOf = (descriptions: readonly string[]) => ({
  ...request,
  tools: descriptions.map((description, at) => tool(`tool_${String(at)}`, description)),
})

function strings(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (typeof value !== 'object' || value === null) return 0
  return Object.entries(value).reduce(
    (n, [key, child]) => n + (Array.isArray(value) ? 0 : key.length) + strings(child),
    0,
  )
}

type Spied = Readonly<{ mock: Readonly<{ calls: readonly (readonly unknown[])[] }> }>

const readsOf = (spy: Spied, tree: unknown): number => {
  const members = new Set<unknown>()
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    members.add(value)
    for (const child of Object.values(value)) walk(child)
  }
  walk(tree)
  return spy.mock.calls.filter(([of]) => members.has(of)).length
}

describe('admitting a request the judge has judged', () => {
  it('gives that very request back and reads none of it', () => {
    const judged = must(judgeFixedModelRequest(requestOf(['one', 'two', 'three'])))
    const read = vi.spyOn(Reflect, 'ownKeys')
    try {
      const admitted = must(judgeAdmit({ ...admission('judged'), request: judged }))
      expect(admitted.request).toBe(judged)
      expect(readsOf(read, judged)).toBe(0)
      const again = must(judgeAdmit(admitted))
      expect(again.request).toBe(judged)
      expect(readsOf(read, judged)).toBe(0)
      const copied = must(judgeAdmit({ ...admission('copied'), request: structuredClone(judged) }))
      expect(copied.request).not.toBe(judged)
      expect(copied.request).toEqual(judged)
    } finally {
      read.mockRestore()
    }
  })

  it('answers as it answers a copy of that request', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 12 }), descriptions => {
        const judged = must(judgeFixedModelRequest(requestOf(descriptions)))
        const root = admission('same')
        expect(judgeAdmit({ ...root, request: judged })).toEqual(
          judgeAdmit({ ...root, request: structuredClone(judged) }),
        )
      }),
      { numRuns: 50 },
    )
  })

  it('charges it against the budget of the whole admission as a copy would be', () => {
    const input = requestOf(['', ''])
    const remaining = MODEL_INPUT_LIMITS.maxTotalStringLength - strings(input)
    const half = Math.floor(remaining / 2)
    const full = requestOf(['x'.repeat(half), 'y'.repeat(remaining - half)])
    expect(strings(full)).toBe(MODEL_INPUT_LIMITS.maxTotalStringLength)
    const judged = must(judgeFixedModelRequest(full))
    const root = admission('whole-budget')
    const refused = judgeAdmit({ ...root, request: judged })
    expect(refused).toEqual({ failure: { field: '/request', reason: 'budget-strings' } })
    expect(refused).toEqual(judgeAdmit({ ...root, request: structuredClone(judged) }))
  })
})
