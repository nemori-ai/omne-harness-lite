import { NO_STANDING } from '@omne-harness/agent-contract/testing'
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
  it('reads a failure that says the node of the graph the loop stopped at, and refuses one whose node is not text', () => {
    const at = {
      ...failing({}),
      target: {
        kind: 'finish',
        outcome: {
          kind: 'fail',
          failure: {
            kind: 'node-failed',
            category: 'exception',
            failureKind: 'invalid',
            node: 'fan/read',
            ...failure,
          },
        },
      },
    }
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(at)))).toEqual({ ok: at })
    for (const node of ['', 3, null]) {
      const bad = JSON.parse(JSON.stringify(at)) as {
        target: { outcome: { failure: { node: unknown } } }
      }
      bad.target.outcome.failure.node = node
      expect(decodeLoopRecordEntry(bad)).toEqual({ failure: 'the failed node is not text' })
    }
  })

  it.each([
    [{ category: 'surprise' }, 'the failure category is unknown'],
    [{ failureKind: 'odd' }, 'the failure kind is unknown'],
  ])('refuses a node failure that says %o', (said, refusal) => {
    const bad = failing({}) as unknown as { target: { outcome: { failure: object } } }
    bad.target.outcome.failure = { ...bad.target.outcome.failure, ...said }
    expect(decodeLoopRecordEntry(bad)).toEqual({ failure: refusal })
  })

  it('refuses a node failure with a field it does not know', () => {
    const bad = failing({}) as unknown as { target: { outcome: { failure: object } } }
    bad.target.outcome.failure = { ...bad.target.outcome.failure, place: 'read' }
    expect(decodeLoopRecordEntry(bad)).toHaveProperty('failure')
  })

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

  it('reads back the standing an execution ended with, and refuses one that is not counts by node', () => {
    const standing = {
      exits: [
        { node: 'take', exit: 'taken', to: 'model', times: 3 },
        { node: 'fan/work', exit: 'failed', to: 'bad', times: 0 },
      ],
      shares: [{ node: 'fan', returned: 2, raised: 1, withdrawn: 0 }],
      stopped: [{ node: 'fan/work', times: 2 }],
    }
    const entry = { kind: 'finished', outcome: { kind: 'complete' }, standing }
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    const refused = (wrong: unknown) => decodeLoopRecordEntry({ ...entry, standing: wrong })
    expect(refused({ ...standing, more: [] })).toEqual({
      failure: 'the standing has the field "more"',
    })
    expect(
      refused({ ...standing, exits: [{ node: 'take', exit: 'taken', to: 'model', times: -1 }] }),
    ).toEqual({
      failure: 'the times of an exit count is not a whole number from 0',
    })
    expect(
      refused({
        ...standing,
        exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1, call: 2 }],
      }),
    ).toEqual({
      failure: 'an exit count has the field "call"',
    })
    expect(
      refused({ ...standing, shares: [{ node: '', returned: 0, raised: 0, withdrawn: 0 }] }),
    ).toEqual({
      failure: 'the node of a share count is not text',
    })
    expect(refused({ ...standing, shares: [{ node: 'fan', returned: 0, raised: 0 }] })).toEqual({
      failure: 'the withdrawn shares of a share count is not a whole number from 0',
    })
    expect(refused({ exits: {}, shares: [], stopped: [] })).toEqual({
      failure: 'the exit counts is not a list',
    })
    expect(refused({ ...standing, stopped: [{ node: 'fan/work', times: 0 }] })).toEqual({
      failure: 'the stopped calls of a stop count is not a whole number from 1',
    })
    expect(refused({ ...standing, stopped: [{ node: '', times: 1 }] })).toEqual({
      failure: 'the node of a stop count is not text',
    })
    expect(refused({ ...standing, stopped: {} })).toEqual({
      failure: 'the stop counts is not a list',
    })
    expect(refused({ ...standing, stopped: [{ node: 'fan/work', times: 1, call: 2 }] })).toEqual({
      failure: 'a stop count has the field "call"',
    })
    expect(refused({ ...standing, shares: {} })).toEqual({
      failure: 'the share counts is not a list',
    })
    expect(
      refused({ ...standing, exits: [{ node: '', exit: 'taken', to: 'model', times: 1 }] }),
    ).toEqual({
      failure: 'the node of an exit count is not text',
    })
    expect(refused({ ...standing, exits: [{ node: 'take', exit: 'taken', times: 1 }] })).toEqual({
      failure: 'the node an exit count led to is not text',
    })
    expect(
      refused({ ...standing, exits: [{ node: 'take', exit: 'taken', to: '', times: 1 }] }),
    ).toEqual({
      failure: 'the node an exit count led to is not text',
    })
    expect(
      refused({ ...standing, exits: [{ node: 'take', exit: 7, to: 'model', times: 1 }] }),
    ).toEqual({
      failure: 'the exit of an exit count is not text',
    })
    const share = { node: 'fan', returned: 0, raised: 0, withdrawn: 0 }
    expect(refused({ ...standing, shares: [{ ...share, extra: 1 }] })).toEqual({
      failure: 'a share count has the field "extra"',
    })
    expect(refused({ ...standing, shares: [{ ...share, returned: 0.5 }] })).toEqual({
      failure: 'the returned shares of a share count is not a whole number from 0',
    })
    expect(refused({ ...standing, shares: [{ ...share, raised: -1 }] })).toEqual({
      failure: 'the raised shares of a share count is not a whole number from 0',
    })
    expect(decodeLoopRecordEntry({ kind: 'finished', outcome: { kind: 'complete' } })).toEqual({
      failure: 'the standing is not an object',
    })
    expect(decodeLoopRecordEntry({ ...entry, more: 1 })).toEqual({
      failure: 'the entry has the field "more"',
    })
    expect(decodeLoopRecordEntry({ ...entry, outcome: { kind: 'nope' } })).not.toHaveProperty('ok')
  })

  it('reads an execution that ended on its limit of transitions in one wake', () => {
    const entry = {
      kind: 'finished',
      standing: NO_STANDING,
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
