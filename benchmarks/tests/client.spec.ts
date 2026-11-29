import { describe, expect, it } from 'vitest'
import { fateOf, runEnded } from '../src/driver/client.ts'

const printed = (fate: unknown): string => JSON.stringify({ messageId: 'm', body: { fate } })

describe('the fate of the input a round began with', () => {
  it('reads the fate the command line prints', () => {
    expect(fateOf(printed({ kind: 'taken', run: 'run-1' }))).toEqual({
      kind: 'taken',
      run: 'run-1',
    })
  })

  it('refuses a print that carries no fate, and shows it', () => {
    for (const text of [
      '{}',
      '{"body":{}}',
      '{"body":{"fate":{}}}',
      '{"body":{"fate":{"kind":3}}}',
    ])
      expect(() => fateOf(text)).toThrow(`no fate was read: ${text}`)
  })

  it('takes the round as ended once the input is answered by a run that is no longer active', () => {
    for (const terminal of ['completed', 'failed', 'cancelled'])
      expect(runEnded({ kind: 'answered', terminal })).toBe(true)
  })

  it('goes on waiting while the input is pending, taken, or answered by a run still active', () => {
    expect(runEnded({ kind: 'pending' })).toBe(false)
    expect(runEnded({ kind: 'taken' })).toBe(false)
    expect(runEnded({ kind: 'answered', terminal: 'active' })).toBe(false)
  })

  it('gives up with the reason when the input will never be answered', () => {
    expect(() => runEnded({ kind: 'settled', by: 'archived' })).toThrow(
      'the input was settled by archived',
    )
    expect(() => runEnded({ kind: 'settled' })).toThrow('the input was settled by ?')
    expect(() => runEnded({ kind: 'refused', reason: 'too long' })).toThrow(
      'the input was refused: too long',
    )
    expect(() => runEnded({ kind: 'refused' })).toThrow('the input was refused: ?')
  })
})
