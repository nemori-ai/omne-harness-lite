import { describe, expect, it } from 'vitest'
import { slotNamed, slotOf } from '../src/engine/call-life.ts'

const INPUT = { principal: 'p', tenant: 't', request: { tool: 'Files' } } as never

describe('the slot Tool says a request goes to, as the intent records it', () => {
  it('is the name Tool answers', async () => {
    const asked: unknown[] = []
    const tools = { placing: async (input: unknown) => (asked.push(input), 'worker-2') }
    expect(await slotOf(tools, INPUT)).toBe('worker-2')
    expect(asked).toEqual([INPUT])
  })

  it.each([
    ['Tool has no such question', {}],
    ['Tool answers nothing', { placing: async () => undefined }],
    ['Tool answers no name', { placing: async () => '' }],
    [
      'Tool answers a failure, as a port that reaches no provider does',
      { placing: async () => ({ failure: { kind: 'unavailable' } }) },
    ],
    ['asking Tool fails', { placing: () => Promise.reject(new Error('down')) }],
  ])('is none when %s', async (_name, tools) => {
    expect(await slotOf(tools as never, INPUT)).toBeUndefined()
  })
})

describe('the slot as an intent and a hand-over carry it', () => {
  it('is a member of its own when there is one, and no member at all when there is none', () => {
    expect(slotNamed('worker-2')).toStrictEqual({ slot: 'worker-2' })
    expect(slotNamed(undefined)).toStrictEqual({})
  })
})
