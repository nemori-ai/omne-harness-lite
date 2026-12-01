import { Hash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { canonical, digest, modelRequestDigest, writeFingerprint } from '../src/testing/value.ts'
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

it('hashes a judged request once, and a write fingerprint names it by that digest', () => {
  const judged = unbox(judgeFixedModelRequest(request))
  const copied = unbox(judgeFixedModelRequest(structuredClone(request)))
  const other = unbox(judgeFixedModelRequest({ ...structuredClone(request), toolChoice: 'auto' }))
  const write = (given: unknown) => ({ call: 'c', operation: 'o', request: given })
  expect(modelRequestDigest(judged)).toBe(modelRequestDigest(copied))
  const update = vi.spyOn(Hash.prototype, 'update')
  const first = writeFingerprint(write(judged))
  const hashed = update.mock.calls.reduce((sum, [text]) => sum + String(text).length, 0)
  expect(hashed).toBeLessThan(canonical(judged).length)
  expect(writeFingerprint(write(copied))).toBe(first)
  expect(writeFingerprint(write(other))).not.toBe(first)
  expect(writeFingerprint({ ...write(judged), call: 'd' })).not.toBe(first)
})

it('names a plain request in a write fingerprint by its whole text', () => {
  const plain = structuredClone(request)
  const before = writeFingerprint({ call: 'c', request: plain })
  Object.assign(plain, { toolChoice: 'auto' })
  expect(writeFingerprint({ call: 'c', request: plain })).not.toBe(before)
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
