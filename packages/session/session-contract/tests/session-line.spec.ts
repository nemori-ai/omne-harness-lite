import { describe, expect, it } from 'vitest'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  headOf,
  isHead,
  lineOf,
  sendAlongLine,
  type SessionFailure,
  type SessionId,
  type SessionLineId,
} from '@omne-harness/session-contract'

const id = (text: string) => text as SessionId
type Answers = Readonly<Record<string, Outcome<string, SessionFailure>>>

async function along(address: string, answers: Answers) {
  const asked: string[] = []
  const answer = await sendAlongLine(id(address), async session => {
    asked.push(session)
    return answers[session] ?? fail<SessionFailure>({ kind: 'denied', action: 'accept' })
  })
  return { answer, asked }
}
const continued = (successor: string) =>
  fail<SessionFailure>({ kind: 'continued', successor: id(successor) })

describe('a send along the line of a session', () => {
  it('ends at the address when that session takes it, or knows it already', async () => {
    const { answer, asked } = await along('s1', { s1: succeed('taken'), s2: succeed('second') })
    expect(answer).toEqual({ ok: 'taken' })
    expect(asked).toEqual(['s1'])
  })

  it('goes on to each session that continues the one before, until one takes it', async () => {
    const line = { s1: continued('s2'), s2: continued('s3'), s3: succeed('taken') }
    const { answer, asked } = await along('s1', line)
    expect(answer).toEqual({ ok: 'taken' })
    expect(asked).toEqual(['s1', 's2', 's3'])
  })

  it('answers unavailable while the session that goes on is not created yet, never denied', async () => {
    const { answer } = await along('s1', { s1: continued('s2') })
    expect(answer).toMatchObject({ failure: { kind: 'unavailable' } })
    const none = await along('s1', {
      s1: continued('s2'),
      s2: fail<SessionFailure>({ kind: 'not-found' }),
    })
    expect(none.answer).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('answers a refusal of the address, and one further on, as it came', async () => {
    expect((await along('s1', {})).answer).toEqual({
      failure: { kind: 'denied', action: 'accept' },
    })
    const archived = await along('s1', {
      s1: continued('s2'),
      s2: fail<SessionFailure>({ kind: 'archived' }),
    })
    expect(archived.answer).toEqual({ failure: { kind: 'archived' } })
  })
})

describe('the line of a session', () => {
  it('is the one it was created with, else its own', () => {
    expect(lineOf({ session: id('s1') })).toBe('s1')
    expect(lineOf({ session: id('s2'), line: 's1' as SessionLineId })).toBe('s1')
  })

  it('goes on at its last session only', () => {
    const line = { kind: 'line', line: 's1' as SessionLineId, created: true } as const
    expect(headOf({ ...line, segments: [id('s1'), id('s2')] })).toBe('s2')
    expect(() => headOf({ ...line, segments: [] })).toThrow(TypeError)
    expect(isHead({})).toBe(true)
    expect(isHead({ continuedBy: id('s2') })).toBe(false)
  })
})
