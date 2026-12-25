import { describe, expect, it } from 'vitest'
import type { Relation, SessionId, SessionLineId } from '@omne-harness/session-contract'
import { continuesFrom, segmentsTo } from '../src/continuity.ts'

const id = (text: string) => text as SessionId
const lineId = (text: string) => text as SessionLineId
const basis = { owner: 'session', record: 'r', revision: '1', digest: 'd' }
const made = (session: string, relation?: Relation, line?: string) => ({
  session: id(session),
  ...(relation === undefined ? {} : { relation }),
  ...(line === undefined ? {} : { line: lineId(line) }),
})
const handoff = (origin: string, chain?: readonly string[]): Relation => ({
  kind: 'handoff',
  origin: id(origin),
  basis,
  ...(chain === undefined ? {} : { chain: chain.map(id) }),
})

describe('whether a session continues another by continuity handoffs', () => {
  it('the successor continues its origin, and every session before it on the line', () => {
    expect(continuesFrom(made('s2', handoff('s1'), 's1'), id('s1'))).toBe(true)
    const third = made('s3', handoff('s2', ['s1', 's2']), 's1')
    expect(continuesFrom(third, id('s2'))).toBe(true)
    expect(continuesFrom(third, id('s1'))).toBe(true)
  })

  it('a session outside the line is not continued, and no session continues itself', () => {
    const third = made('s3', handoff('s2', ['s1', 's2']), 's1')
    expect(continuesFrom(third, id('other'))).toBe(false)
    expect(continuesFrom(third, id('s3'))).toBe(false)
  })

  it('a main session, a child, and a session with no relation continue nothing', () => {
    expect(continuesFrom(made('s2', { kind: 'main' }), id('s1'))).toBe(false)
    expect(continuesFrom(made('s2', { kind: 'child', parent: id('s1'), basis }), id('s1'))).toBe(
      false,
    )
    expect(continuesFrom(made('s2'), id('s1'))).toBe(false)
  })

  it('a session a dispatch handed work to begins its own line, and so do the ones that continue it', () => {
    const dispatched = made('s2', handoff('s1'))
    expect(continuesFrom(dispatched, id('s1'))).toBe(false)
    expect(segmentsTo(dispatched)).toEqual(['s2'])
    const next = made('s3', handoff('s2', ['s1', 's2']), 's2')
    expect(segmentsTo(next)).toEqual(['s2', 's3'])
    expect(continuesFrom(next, id('s1'))).toBe(false)
    expect(continuesFrom(next, id('s2'))).toBe(true)
  })
})
