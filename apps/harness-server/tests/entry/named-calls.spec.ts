import { describe, expect, it } from 'vitest'
import { releaseLoopLiveCallsOf, releaseNamedCallsOf } from '../../src/entry/named-calls.ts'

const bare = { get: () => undefined } as never

describe('the release assembly of the calls a loop makes of models by name (C216)', () => {
  it('judges opening a live call as the chat of the same model, its instructions the prompt', () => {
    const named = releaseNamedCallsOf(bare)
    const live = { command: 'live', fields: { model: 'v-1', instructions: 'be brief' } } as const
    expect(named.gate(live)).toEqual({
      name: 'Models',
      arguments: {
        command: 'chat',
        intent: 'a loop asks live of v-1',
        params: { model: 'v-1', prompt: 'be brief' },
      },
    })
    const chat = { command: 'chat', fields: { model: 'v-1', prompt: 'hi' } } as const
    expect(named.gate(chat)).toEqual({
      name: 'Models',
      arguments: {
        command: 'chat',
        intent: 'a loop asks chat of v-1',
        params: { model: 'v-1', prompt: 'hi' },
      },
    })
  })

  it('answers unavailable for a live call while this tree holds no live calls', async () => {
    const live = releaseLoopLiveCallsOf(bare)
    const at = { principal: null, tenant: null, call: 'c', operation: 'o' } as never
    const unavailable = { failure: { kind: 'unavailable' } }
    expect(await live.end(at)).toMatchObject(unavailable)
    expect(await live.command(at)).toMatchObject(unavailable)
    expect(await live.media(at)).toMatchObject(unavailable)
  })
})
