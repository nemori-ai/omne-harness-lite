import { describe, expect, it } from 'vitest'
import type { WorkFacts } from '../../../src/rows/drb-session/consumers.ts'
import { reachOf } from '../../../src/rows/drb-session/reach.ts'

const facts = (selection: string | null, archived = false): WorkFacts => ({
  selection: selection === null ? null : { kind: 'drb', drb: selection, basis: `${selection}@1` },
  archived,
  busy: false,
})

describe('what a session reaches when a committed batch may have changed it', () => {
  it('reads it from the state of the session, and nothing from a batch that cannot change it', () => {
    const cases = [
      [['session.workspace-changed'], facts('drb_b'), 'drb_b'],
      [['session.workspace-changed'], facts(null), null],
      [['session.created'], facts('drb_b'), 'drb_b'],
      [['session.unarchived'], facts('drb_b'), 'drb_b'],
      [['session.archived'], facts('drb_b', true), null],
      [['session.workspace-changed'], facts('drb_b', true), null],
      [['run.terminal'], facts('drb_b'), undefined],
    ] as const
    expect(cases.map(([kinds, work]) => reachOf(kinds, work))).toEqual(cases.map(each => each[2]))
  })
})
