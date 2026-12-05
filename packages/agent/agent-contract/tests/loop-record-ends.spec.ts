import { describe, expect, it } from 'vitest'
import { decodeLoopRecordEntry } from '@omne-harness/agent-contract'

const failure = {
  diagnostic: 'x',
  at: '2026-11-28T09:00:00.000Z',
  cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:stopped' },
} as const
const failing = (more: object) => ({
  kind: 'issued',
  call: 3,
  target: {
    kind: 'finish',
    outcome: {
      kind: 'fail',
      failure: { kind: 'node-failed', category: 'exception', failureKind: 'invalid', ...failure },
    },
    ...more,
  },
})

describe('the end a loop asks for, as the record holds it', () => {
  it('reads an asked failure that takes a veto, and one that does not say', () => {
    for (const entry of [failing({ vetoable: true }), failing({})])
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })

  it('refuses an asked end that writes vetoable as anything but true', () => {
    for (const vetoable of [false, 'yes', null])
      expect(decodeLoopRecordEntry(failing({ vetoable }))).toMatchObject({
        failure: expect.any(String),
      })
  })

  it('reads an execution that ended on its limit of transitions in one wake', () => {
    const entry = {
      kind: 'finished',
      outcome: { kind: 'fail', failure: { kind: 'guard', limit: 'transitions', ...failure } },
    }

    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })
})

describe('a withdrawal in the record (C208)', () => {
  it('reads back as written, and is refused when it names no call', () => {
    const entry = { kind: 'withdrawing', call: 4, of: 2 } as const
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    expect('failure' in decodeLoopRecordEntry({ kind: 'withdrawing', call: 4, of: 0 })).toBe(true)
  })
})
