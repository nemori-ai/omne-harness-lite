import { Hash } from 'node:crypto'
import { sealJson, type JsonValue } from '@omne-harness/json-text'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { list, object, text } from '../src/chat-completions/json.ts'
import { bodyDigest, digestOf, serializeBody } from '../src/payload.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

const item = (at: number): JsonValue =>
  sealJson(
    object({
      type: text('message'),
      role: text('user'),
      content: text(`say "${at}" é😀 `.repeat(30)),
    }),
  )
const items = Array.from({ length: 60 }, (_, at) => item(at))
const bodyOf = (count: number, sealed = true): JsonValue => {
  const made = object({
    include: list([text('reasoning.encrypted_content')]),
    model: text('m'),
    instructions: text('be brief'),
    input: list(items.slice(0, count)),
    tools: list([object({ name: text('look') })]),
  })
  return sealed ? sealJson(made) : made
}

describe('the bytes and digest of a body', () => {
  it('are the bytes of its text and their digest, sealed or not, at every length', () => {
    for (const count of [0, 1, 2, 30, 60])
      for (const sealed of [true, false]) {
        const body = bodyOf(count, sealed)
        const bytes = serializeBody(body)
        expect(bodyDigest(body, bytes)).toBe(digestOf(bytes))
      }
  })

  it('is the digest of its bytes when the list is its only member', () => {
    for (const count of [1, 2, 30]) {
      const body = sealJson(object({ input: list(items.slice(0, count)) }))
      const bytes = serializeBody(body)
      expect(bodyDigest(body, bytes)).toBe(digestOf(bytes))
    }
  })

  it('writes an unsealed body anew, so a change in it shows', () => {
    const entries = [{ key: 'model', value: text('m') }]
    const body: JsonValue = { kind: 'object', entries }
    const before = serializeBody(body)
    entries.push({ key: 'stream', value: text('yes') })
    expect(new TextDecoder().decode(serializeBody(body))).toBe('{"model":"m","stream":"yes"}')
    expect(bodyDigest(body, serializeBody(body))).not.toBe(digestOf(before))
  })

  it('writes a sealed body once', () => {
    const body = bodyOf(10)
    expect(serializeBody(body)).toBe(serializeBody(body))
  })

  it('hashes a longer body from where the shorter one ended', () => {
    const shorter = bodyOf(59)
    bodyDigest(shorter, serializeBody(shorter))
    const longer = bodyOf(60)
    const bytes = serializeBody(longer)
    const update = vi.spyOn(Hash.prototype, 'update')
    const digest = bodyDigest(longer, bytes)
    const hashed = update.mock.calls.reduce((sum, [part]) => sum + String(part).length, 0)
    update.mockRestore()
    expect(digest).toBe(digestOf(bytes))
    expect(hashed).toBeLessThan(bytes.byteLength / 10)
  })
})
