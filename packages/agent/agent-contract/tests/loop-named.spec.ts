import { describe, expect, it } from 'vitest'
import { loopNamedCallOf } from '../src/loop-named.ts'

describe('the call of a model by its name a recorded call is', () => {
  const fields = { model: 'm-1', prompt: 'hi' }

  it('is the command its target records with the fields its request holds', () => {
    expect(loopNamedCallOf({ kind: 'model', named: 'chat' }, fields)).toEqual({
      command: 'chat',
      fields,
    })
    expect(loopNamedCallOf({ kind: 'model', named: 'decide' }, fields)?.command).toBe('decide')
  })

  it('has no fields where the record kept none: a request left out, blanked, or not a mapping', () => {
    for (const request of [undefined, null, 'text', ['a', 'list']])
      expect(loopNamedCallOf({ kind: 'model', named: 'generate' }, request)).toEqual({
        command: 'generate',
        fields: {},
      })
  })

  it('is none for the model call of the conversation and for a target that is no model call', () => {
    expect(loopNamedCallOf({ kind: 'model' }, fields)).toBeNull()
    expect(loopNamedCallOf({ kind: 'tool', named: 'chat' } as never, fields)).toBeNull()
  })
})
