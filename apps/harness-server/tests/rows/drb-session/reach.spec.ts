import { describe, expect, it } from 'vitest'
import type { WorkFacts } from '../../../src/rows/drb-session/consumers.ts'
import { moveOf } from '../../../src/rows/drb-session/reach.ts'

const drb = (id: string) => ({ kind: 'drb', drb: id, basis: `${id}@1` }) as const
const facts = (selection: string | null, previous: string | null): WorkFacts => ({
  selection: selection === null ? null : drb(selection),
  previous: previous === null ? null : drb(previous),
  busy: false,
})

describe('what a committed batch changed in what a session reaches', () => {
  it('reads one move from the kinds of the batch, and none from a batch that changed nothing of it', () => {
    const work = facts('drb_b', 'drb_a')
    const cases = [
      [['session.workspace-changed'], { from: 'drb_a', to: 'drb_b' }],
      [['session.archived'], { from: 'drb_b', to: null }],
      [['session.unarchived'], { from: null, to: 'drb_b' }],
      [['session.created', 'session.workspace-changed'], { from: null, to: 'drb_b' }],
      [['run.terminal'], null],
    ] as const
    expect(cases.map(([kinds]) => moveOf(kinds, work))).toEqual(cases.map(([, move]) => move))
    expect(moveOf(['session.workspace-changed'], facts(null, 'drb_a'))).toEqual({
      from: 'drb_a',
      to: null,
    })
  })
})
