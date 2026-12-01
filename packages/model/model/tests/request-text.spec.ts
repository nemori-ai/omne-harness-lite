import { Hash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { judgeFixedModelRequest, judgeModelMessage } from '@omne-harness/model-contract/provider'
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

it('writes the text of each judged message once, whatever later request it is in', () => {
  const user = (id: string) => ({
    id: `msg_${id.padEnd(22, '0')}`,
    role: 'user',
    blocks: [
      { kind: 'text', id: `b-${id}`, visibility: { toHuman: true, toModel: true }, text: 'hello' },
    ],
  })
  const old = [unbox(judgeModelMessage(user('u1'))), unbox(judgeModelMessage(user('u2')))]
  const judged = unbox(judgeFixedModelRequest({ ...request, messages: old } as never))
  const later = unbox(
    judgeFixedModelRequest({
      ...request,
      messages: [...old, unbox(judgeModelMessage(user('u3')))],
    } as never),
  )
  const reused = (Reflect.get(later, 'messages') as readonly object[]).slice(0, old.length)
  expect(reused.every((message, at) => message === old[at])).toBe(true)
  const read = vi.spyOn(Object, 'keys')
  canonical(judged)
  const text = canonical(later)
  expect(
    read.mock.calls.filter(([of]) => (old as readonly object[]).includes(of as object)),
  ).toHaveLength(old.length)
  expect(text).toBe(canonical(structuredClone(later)))
  expect(modelRequestDigest(later)).toBe(modelRequestDigest(structuredClone(later)))
})

it('hashes a longer judged request from where the shorter one ended, to the same digest', () => {
  const user = (id: string) =>
    unbox(
      judgeModelMessage({
        id: `msg_${id.padEnd(22, '0')}`,
        role: 'user',
        blocks: [
          {
            kind: 'text',
            id: `b-${id}`,
            visibility: { toHuman: true, toModel: true },
            text: 'x'.repeat(2000),
          },
        ],
      }),
    )
  const history = Array.from({ length: 60 }, (_, at) => user(`h${at}`))
  const shorter = unbox(
    judgeFixedModelRequest({ ...request, messages: history.slice(0, 59) } as never),
  )
  const longer = unbox(judgeFixedModelRequest({ ...request, messages: history } as never))
  expect(modelRequestDigest(shorter)).toBe(modelRequestDigest(structuredClone(shorter)))
  const update = vi.spyOn(Hash.prototype, 'update')
  const digested = modelRequestDigest(longer)
  const hashed = update.mock.calls.reduce((sum, [text]) => sum + String(text).length, 0)
  update.mockRestore()
  expect(digested).toBe(modelRequestDigest(structuredClone(longer)))
  const split = vi.spyOn(Object, 'keys')
  const other = unbox(judgeFixedModelRequest({ ...request, messages: history.slice(1) } as never))
  canonical(other)
  modelRequestDigest(other)
  expect(split.mock.calls.filter(([of]) => of === other)).toHaveLength(1)
  expect(hashed).toBeLessThan(canonical(longer).length / 10)
})

it('hashes a judged request without messages as its whole text', () => {
  const empty = unbox(judgeFixedModelRequest({ ...request, messages: [] } as never))
  expect(modelRequestDigest(empty)).toBe(modelRequestDigest(structuredClone(empty)))
  expect(canonical(empty)).toBe(canonical(structuredClone(empty)))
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
