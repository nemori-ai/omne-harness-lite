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

const withSchema = (argumentsSchema: unknown) => ({
  ...request,
  tools: [{ name: 'tool', description: '', argumentsSchema }],
})

const listOf = (items: readonly unknown[]) => ({ kind: 'array', items })

const nested = (levels: number): unknown =>
  levels === 0 ? { kind: 'null' } : listOf([nested(levels - 1)])

const nulls = (length: number) => listOf(Array.from({ length }, () => ({ kind: 'null' })))

function lists(size: number) {
  const whole = Math.floor(size / MODEL_INPUT_LIMITS.maxArrayLength)
  return listOf([
    ...Array.from({ length: whole }, () => nulls(MODEL_INPUT_LIMITS.maxArrayLength)),
    nulls(size % MODEL_INPUT_LIMITS.maxArrayLength),
  ])
}

type Sized = Readonly<{ name: string; of: (size: number) => unknown; ceiling: number }>

const SIZED: readonly Sized[] = [
  {
    name: 'members',
    of: size => withSchema(lists(size)),
    ceiling: MODEL_INPUT_LIMITS.maxNodes,
  },
  {
    name: 'text',
    of: size => requestOf(['y'.repeat(MODEL_INPUT_LIMITS.maxStringLength), 'x'.repeat(size)]),
    ceiling: MODEL_INPUT_LIMITS.maxStringLength,
  },
  { name: 'depth', of: size => withSchema(nested(size)), ceiling: MODEL_INPUT_LIMITS.maxDepth },
]

function largest(taken: (size: number) => boolean, ceiling: number): number {
  let low = 0
  let high = ceiling
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (taken(middle)) low = middle
    else high = middle - 1
  }
  return low
}

describe.each(SIZED)('a judged request at the edge of the budget: $name', ({ of, ceiling }) => {
  const root = admission('edge')
  const admitted = (size: number) => judgeAdmit({ ...root, request: of(size) })
  const edge = largest(size => 'ok' in admitted(size), ceiling)

  it('is shared when a copy of it is the largest the admission takes', () => {
    const judged = must(judgeFixedModelRequest(of(edge)))
    expect(must(judgeAdmit({ ...root, request: judged })).request).toBe(judged)
  })

  it('is refused one size up and at the largest size it was judged at alone, as a copy is', () => {
    const alone = largest(size => 'ok' in judgeFixedModelRequest(of(size)), ceiling)
    expect(alone).toBeGreaterThan(edge)
    for (const size of [edge + 1, alone]) {
      const judged = must(judgeFixedModelRequest(of(size)))
      const refused = judgeAdmit({ ...root, request: judged })
      expect(refused).toHaveProperty('failure')
      expect(refused).toEqual(judgeAdmit({ ...root, request: structuredClone(judged) }))
    }
  })

  it('is shared again when the admission that judged it takes it a second time', () => {
    const first = must(admitted(edge))
    expect(must(judgeAdmit({ ...root, request: first.request })).request).toBe(first.request)
  })

  it('is charged at its own size, not at that of what follows it, when what follows it grows', () => {
    const first = must(admitted(edge))
    const grown = {
      ...root,
      consumer: { ...root.consumer, purpose: `${root.consumer.purpose}${'x'.repeat(64)}` },
    }
    const again = judgeAdmit({ ...grown, request: first.request })
    expect(again).toEqual(judgeAdmit({ ...grown, request: structuredClone(first.request) }))
  })
})
