import { describe, expect, it } from 'vitest'
import { liveRefusal } from '../src/live/refusal.ts'

const body = (error: unknown) => JSON.stringify({ error })
const at = (param: string | null, code: string | null = 'invalid_value') =>
  body({ type: 'invalid_request_error', code, param, message: 'no' })

describe('what a live session refused by the upstream means', () => {
  it.each([
    ['a word of the history', 400, at('session.input[3].content'), 'content', true],
    ['a history that is no JSON to it', 400, at(null, 'invalid_json'), 'content', true],
    ['the instructions alone', 400, at('session.instructions'), 'content', false],
    ['nothing it names', 400, at(null), 'unknown', true],
    ['nothing at all', 422, '{}', 'unknown', true],
    ['a body that is no JSON', 413, '<html>', 'unknown', true],
    ['a list for a body', 400, '[1]', 'unknown', true],
    ['the offer', 400, at('transport.sdp'), 'unknown', false],
    ['a field that only ends like the history', 400, at('x.session.input'), 'unknown', false],
    ['a model that is not there', 400, at(null, 'model_not_found'), 'model', false],
    ['a model that is no live one', 404, at(null, 'invalid_model'), 'model', false],
    ['the model by its field', 400, at('session.model'), 'model', false],
    [
      'the history, of a status that is about something else',
      404,
      at('session.input'),
      'unknown',
      false,
    ],
    ['a fault of its own', 503, '', 'upstream', false],
  ])('%s', (_what, status, answer, reason, shorter) => {
    expect(liveRefusal(status, answer)).toMatchObject({ reason, shorter })
  })

  it('keeps the field and the words the upstream gave in the fault, and only what it gave', () => {
    const said = (error: unknown) => liveRefusal(400, body(error)).fault.diagnostic
    expect(said({ param: 'session.input', message: 'too long' })).toBe(
      'http-400: session.input: too long',
    )
    expect(said({ message: 'too long' })).toBe('http-400: too long')
    expect(said({ param: '', message: '' })).toBe('http-400')
  })
})
