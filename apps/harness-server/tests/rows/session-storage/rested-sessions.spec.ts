import { describe, expect, it } from 'vitest'
import { restedSessions } from '../../../src/rows/session-storage/rested-sessions.ts'

const named = (session: string) => ({ tenant: 't', session })

function world(most: number, inUse: ReadonlySet<string> = new Set()) {
  const gone: string[] = []
  const sessions = restedSessions({
    most,
    inUse: ({ session }) => inUse.has(session),
    letGo: ({ session }) => void gone.push(session),
  })
  return { ...sessions, gone }
}

describe('the sessions at rest a worker keeps warm', () => {
  it('past the bound the one longest at rest is let go, each once', () => {
    const w = world(2)
    for (const session of ['a', 'b', 'c', 'd']) w.rested(named(session))
    expect(w.gone).toEqual(['a', 'b'])
  })

  it('one that rests again counts from its last rest', () => {
    const w = world(2)
    for (const session of ['a', 'b', 'a', 'c']) w.rested(named(session))
    expect(w.gone).toEqual(['b'])
  })

  it('one worked on again is not among them', () => {
    const w = world(1)
    w.rested(named('a'))
    w.woke(named('a'))
    w.rested(named('b'))
    expect(w.gone).toEqual([])
  })

  it('one in use, though it committed nothing yet, is left alone', () => {
    const w = world(1, new Set(['a']))
    w.rested(named('a'))
    w.rested(named('b'))
    expect(w.gone).toEqual([])
  })

  it('none kept warm: each goes as it rests', () => {
    const w = world(0)
    w.rested(named('a'))
    expect(w.gone).toEqual(['a'])
  })
})
