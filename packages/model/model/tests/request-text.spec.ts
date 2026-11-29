import { afterEach, expect, it, vi } from 'vitest'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { canonical, digest, modelRequestDigest } from '../src/testing/value.ts'
import { request, unbox } from './memory-fixture.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

const fields = (given: unknown) => ({ version: 1, fields: { call: 'c', request: given } })

it('writes the text of a request the judge has judged once, for every digest it is in', () => {
  const judged = unbox(judgeFixedModelRequest(request))
  const read = vi.spyOn(Object, 'keys')
  const first = digest(fields(judged))
  const again = digest(fields(judged))
  const alone = modelRequestDigest(judged)
  expect(read.mock.calls.filter(([of]) => of === judged)).toHaveLength(1)
  expect(again).toBe(first)
  const copied = structuredClone(judged)
  expect(first).toBe(digest(fields(copied)))
  expect(alone).toBe(modelRequestDigest(copied))
  expect(canonical(judged)).toBe(canonical(copied))
})

it('writes the text of any other value anew, so a change in it shows', () => {
  const plain = { ...structuredClone(request), toolChoice: 'none' }
  const before = digest(fields(plain))
  const read = vi.spyOn(Object, 'keys')
  expect(digest(fields(plain))).toBe(before)
  expect(read.mock.calls.filter(([of]) => of === plain)).toHaveLength(1)
  Object.assign(plain, { toolChoice: 'auto' })
  expect(digest(fields(plain))).not.toBe(before)
})
