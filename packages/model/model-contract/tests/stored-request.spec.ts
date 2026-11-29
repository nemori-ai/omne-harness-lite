import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isJudgedModelRequest,
  judgeAdmit,
  judgeFixedModelRequest,
  judgeStoredModelRequest,
} from '@omne-harness/model-contract/provider'
import { admission, must, request } from './scripted-support.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

const requestOf = (descriptions: readonly string[]) => ({
  ...request,
  tools: descriptions.map((description, at) => ({
    name: `tool_${String(at)}`,
    description,
    argumentsSchema: { kind: 'null' },
  })),
})

describe('a request read back from the text this side stored', () => {
  it('is the request the judge gives for the same content', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { maxLength: 12 }), descriptions => {
        const given = requestOf(descriptions)
        expect(judgeStoredModelRequest(JSON.stringify(given))).toEqual(
          judgeFixedModelRequest(given),
        )
      }),
      { numRuns: 50 },
    )
  })

  it('is a judged request: frozen, and given back as it is when judged again', () => {
    const read = must(judgeStoredModelRequest(JSON.stringify(requestOf(['one', 'two']))))
    expect(isJudgedModelRequest(read)).toBe(true)
    expect(Object.isFrozen(read)).toBe(true)
    expect(Object.isFrozen(read.suppliers)).toBe(true)
    expect(must(judgeFixedModelRequest(read))).toBe(read)
    const admitted = must(judgeAdmit({ ...admission('stored'), request: read }))
    expect(admitted.request).toEqual(read)
  })

  it('is refused as the judge refuses it: text that is no JSON, and a shape that is no request', () => {
    expect(judgeStoredModelRequest('{"kind":')).toEqual({ failure: { field: '', reason: 'json' } })
    for (const broken of [{ ...request, kind: 'image' }, { ...request, suppliers: [] }, 5, null])
      expect(judgeStoredModelRequest(JSON.stringify(broken))).toEqual(
        judgeFixedModelRequest(broken),
      )
  })

  it('makes no hardened copy of what it parsed', () => {
    const text = JSON.stringify(requestOf(['one', 'two', 'three']))
    const defined = vi.spyOn(Object, 'defineProperty')
    must(judgeStoredModelRequest(text))
    const stored = defined.mock.calls.length
    must(judgeFixedModelRequest(JSON.parse(text)))
    expect(defined.mock.calls.length - stored).toBeGreaterThan(20)
    expect(stored).toBe(0)
  })
})
