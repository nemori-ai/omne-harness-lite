import { describe, expect, it } from 'vitest'
import type { InputId, RunId, RunTerminal } from '@omne-harness/session-contract'
import type { SessionEntry } from '../src/entries.ts'
import { INPUT_FATE_KINDS, foldInputFate } from '../src/input-fate.ts'

const I = 'input-1' as InputId
const OTHER = 'input-2' as InputId
const R1 = 'run_1' as RunId
const R2 = 'run_2' as RunId

const entry = (value: Record<string, unknown>) => value as unknown as SessionEntry
const routed = (input: InputId = I) =>
  entry({ kind: 'intake.routed', input, destination: 'next-run', run: null, source: {} })
const started = (run: RunId, ...initial: InputId[]) => entry({ kind: 'run.started', run, initial })
const taken = (run: RunId, ...ordered: InputId[]) =>
  entry({ kind: 'run.batch-taken', run, batch: { ordered } })
const reply = () => entry({ kind: 'message.assistant', message: {} })
const terminal = (run: RunId, outcome: RunTerminal['outcome']) =>
  entry({ kind: 'run.terminal', terminal: { run, outcome } })
const handed = (input: InputId, result: Record<string, unknown>) =>
  entry({ kind: 'intake.handed-over', input, execution: 'x', result })
const released = (...inputs: InputId[]) => entry({ kind: 'intake.released', inputs })
const archived = () => entry({ kind: 'session.archived', tasks: [], scope: {} })
const frozen = () => entry({ kind: 'session.frozen', capability: 'probe', evidence: {} })

const fate = (...entries: SessionEntry[]) => foldInputFate(I, entries, 'attended')
const alone = (...entries: SessionEntry[]) => foldInputFate(I, entries, 'unattended')

describe('where one input is now, folded from the log alone (SE-33)', () => {
  it('answers null for an input the log never accepted', () => {
    expect(fate()).toBeNull()
    expect(fate(routed(OTHER), started(R1), taken(R1, OTHER), reply())).toBeNull()
  })

  it('pending: accepted and not taken, also after a hand-over the Agent accepted', () => {
    expect(fate(routed())).toEqual({ kind: 'pending', returnedFrom: null })
    expect(fate(routed(), started(R1), handed(I, { kind: 'accepted', receipt: {} }))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
  })

  it('taken: a Run took it and no complete reply has come yet', () => {
    expect(fate(routed(), started(R1), taken(R1, I))).toEqual({ kind: 'taken', run: R1 })
  })

  it('answered: a reply after the take closes the bracket; the terminal of that Run follows', () => {
    const open = [routed(), started(R1), taken(R1, I), reply()]
    expect(fate(...open)).toEqual({ kind: 'answered', run: R1, terminal: 'active' })
    for (const outcome of ['completed', 'failed', 'cancelled'] as const)
      expect(fate(...open, terminal(R1, outcome))).toEqual({
        kind: 'answered',
        run: R1,
        terminal: outcome,
      })
  })

  it('a later Run and its reply do not move an input that an earlier Run answered', () => {
    const later = [started(R2), taken(R2, OTHER), reply(), terminal(R2, 'failed')]
    expect(
      fate(
        routed(),
        routed(OTHER),
        started(R1),
        taken(R1, I),
        reply(),
        terminal(R1, 'completed'),
        ...later,
      ),
    ).toEqual({ kind: 'answered', run: R1, terminal: 'completed' })
  })

  it('returned after a failure: pending again, with the Run that had it', () => {
    const failed = [routed(), started(R1), taken(R1, I), terminal(R1, 'failed')]
    expect(fate(...failed)).toEqual({ kind: 'pending', returnedFrom: R1 })
    expect(fate(...failed, started(R2), taken(R2, I))).toEqual({ kind: 'taken', run: R2 })
    expect(fate(...failed, started(R2), taken(R2, I), reply(), terminal(R2, 'completed'))).toEqual({
      kind: 'answered',
      run: R2,
      terminal: 'completed',
    })
  })

  it('settled by a cancel: the open bracket ends with the Run and does not come back', () => {
    expect(fate(routed(), started(R1), taken(R1, I), terminal(R1, 'cancelled'))).toEqual({
      kind: 'settled',
      by: 'cancelled',
      run: R1,
    })
  })

  it('answered by a Run that took it and completed, whether its reply came after the take, before it, or not at all', () => {
    const answered = { kind: 'answered', run: R1, terminal: 'completed' }
    const silent = [routed(), started(R1), taken(R1, I), terminal(R1, 'completed')]
    expect(fate(...silent)).toEqual(answered)
    const early = [routed(), started(R1), reply(), taken(R1, I), terminal(R1, 'completed')]
    expect(fate(...early)).toEqual(answered)
    expect(fate(...silent, archived())).toEqual(answered)
  })

  it('settled by the archive or the freeze while it was pending or taken', () => {
    expect(fate(routed(), archived())).toEqual({ kind: 'settled', by: 'archived', run: null })
    expect(fate(routed(), started(R1), taken(R1, I), archived())).toEqual({
      kind: 'settled',
      by: 'archived',
      run: R1,
    })
    expect(fate(routed(), frozen(), released(I))).toEqual({
      kind: 'settled',
      by: 'frozen',
      run: null,
    })
    expect(fate(routed(), frozen(), released(OTHER))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
  })

  it('an archive leaves an answered input answered', () => {
    const done = [routed(), started(R1), taken(R1, I), reply(), terminal(R1, 'completed')]
    expect(fate(...done, archived())).toEqual({ kind: 'answered', run: R1, terminal: 'completed' })
  })

  it("refused: the Agent's message admission rejected it, with the reason", () => {
    const rejection = { kind: 'rejected', reason: 'too-large', rejection: {} }
    expect(fate(routed(), started(R1), handed(I, rejection))).toEqual({
      kind: 'refused',
      reason: 'too-large',
    })
    expect(fate(routed(), routed(OTHER), started(R1), handed(OTHER, rejection))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
  })

  it('a Run that ends does not move an input that is pending or already settled', () => {
    expect(fate(routed(), started(R1), terminal(R1, 'failed'))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
    const cancelled = [routed(), started(R1), taken(R1, I), terminal(R1, 'cancelled')]
    expect(fate(...cancelled, terminal(R1, 'failed'))).toEqual({
      kind: 'settled',
      by: 'cancelled',
      run: R1,
    })
  })

  it('a rejected hand-over refuses only an input that is pending; a taken one stays taken', () => {
    const rejection = { kind: 'rejected', reason: 'late', rejection: {} }
    expect(fate(routed(), started(R1), taken(R1, I), handed(I, rejection))).toEqual({
      kind: 'taken',
      run: R1,
    })
  })

  it('a release settles only an input that is pending', () => {
    expect(fate(routed(), started(R1), taken(R1, I), released(I))).toEqual({
      kind: 'taken',
      run: R1,
    })
    expect(fate(routed(), released(I))).toEqual({ kind: 'settled', by: 'cancelled', run: null })
    expect(fate(routed(), released(I), frozen())).toEqual({
      kind: 'settled',
      by: 'cancelled',
      run: null,
    })
  })

  it('only an acceptance of this input starts its fate: a task row and another kind do not', () => {
    const task = entry({ kind: 'intake.routed', task: { kind: 'routed-input' } })
    const lookalike = entry({ kind: 'run.batch-taken', run: R1, input: I, batch: { ordered: [] } })
    expect(fate(task)).toBeNull()
    expect(fate(lookalike)).toBeNull()
    expect(fate(routed(OTHER))).toBeNull()
    expect(fate(routed(), started(R1), taken(R1, I), reply(), routed())).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
  })

  describe('when the work goes on in the next session', () => {
    const GOES = 'in_goes' as InputId
    const opened = (goesOn: InputId | null, after = R1) =>
      entry({ kind: 'session.opened', ordinal: 2, after, goesOn: goesOn && { input: goesOn } })
    const over = [terminal(R1, 'handed-off'), opened(GOES), routed(GOES)]

    it.each([false, true])(
      'is taken until the Run that goes on is over; answered: %s',
      answered => {
        const said = answered ? [reply()] : []
        const took = [routed(), started(R1, I), taken(R1, I), ...said, ...over]
        expect(fate(...took)).toEqual({ kind: 'taken', run: R1 })
        const goes = [...took, started(R2, GOES), taken(R2, GOES)]
        expect(fate(...goes)).toEqual({ kind: 'taken', run: R2 })
        expect(fate(...goes, reply(), terminal(R2, 'completed'))).toEqual({
          kind: 'answered',
          run: R2,
          terminal: 'completed',
        })
        expect(fate(...goes, terminal(R2, 'failed'))).toEqual({ kind: 'pending', returnedFrom: R2 })
      },
    )

    it('ends with the input that goes on, whatever ends that one', () => {
      const took = [routed(), started(R1, I), taken(R1, I), ...over]
      const dropped = entry({ kind: 'intake.dropped', input: GOES })
      const other = entry({ kind: 'intake.dropped', input: I })
      expect(fate(...took, dropped)).toMatchObject({ kind: 'settled', by: 'cancelled' })
      expect(fate(...took, other)).toEqual({ kind: 'taken', run: R1 })
      expect(fate(...took, archived())).toMatchObject({ kind: 'settled', by: 'archived' })
    })

    it('stays where it was when the Run did not take it', () => {
      expect(fate(started(R1), routed(), ...over)).toEqual({ kind: 'pending', returnedFrom: null })
      const before = [routed(), started(R2), taken(R2, I), reply(), terminal(R2, 'completed')]
      expect(fate(...before, started(R1), ...over)).toMatchObject({ kind: 'answered', run: R2 })
    })

    it('is answered with a failure when nobody is there to go on for', () => {
      const took = [routed(), started(R1, I), taken(R1, I), terminal(R1, 'handed-off')]
      expect(fate(...took, opened(null))).toEqual({
        kind: 'answered',
        run: R1,
        terminal: 'failed',
      })
    })
  })

  it('reads only the kinds it names, each of which reads without another entry, and is exactly in one cell at every prefix', () => {
    expect([...INPUT_FATE_KINDS].sort()).toEqual(
      [
        'intake.dropped',
        'intake.handed-over',
        'intake.released',
        'intake.routed',
        'intake.taken-back',
        'message.assistant',
        'run.batch-taken',
        'run.started',
        'run.terminal',
        'session.archived',
        'session.frozen',
        'session.opened',
      ].sort(),
    )
    const log = [
      routed(),
      started(R1),
      taken(R1, I),
      terminal(R1, 'failed'),
      started(R2),
      taken(R2, I),
      reply(),
    ]
    const cells = log.map((_, at) => foldInputFate(I, log.slice(0, at + 1), 'attended')?.kind)
    expect(cells).toEqual([
      'pending',
      'pending',
      'taken',
      'pending',
      'pending',
      'taken',
      'answered',
    ])
  })
})

describe('a cancelled Run', () => {
  it('ends what it began with, taken or not, and leaves what came in since', () => {
    const settled = { kind: 'settled', by: 'cancelled', run: R1 }
    expect(fate(routed(), started(R1, I), terminal(R1, 'cancelled'))).toEqual(settled)
    expect(fate(started(R1), routed(), terminal(R1, 'cancelled'))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
  })
})

describe('an unattended session: a failed Run answers what it carried with its failure', () => {
  const failedWith = { kind: 'answered', run: R1, terminal: 'failed' }

  it('closes an input of the starting batch, taken or not', () => {
    expect(alone(routed(), started(R1, I), terminal(R1, 'failed'))).toEqual(failedWith)
    expect(alone(routed(), started(R1, I), taken(R1, I), terminal(R1, 'failed'))).toEqual(
      failedWith,
    )
  })

  it('closes an input the execution accepted after the start', () => {
    const accepted = handed(I, { kind: 'accepted', receipt: {} })
    expect(
      alone(routed(OTHER), started(R1, OTHER), routed(), accepted, terminal(R1, 'failed')),
    ).toEqual(failedWith)
  })

  it('leaves pending an input the failed Run was never given, and one a later Run carries', () => {
    const log = [routed(OTHER), started(R1, OTHER), routed(), terminal(R1, 'failed')]
    expect(alone(...log)).toEqual({ kind: 'pending', returnedFrom: null })
    expect(alone(...log, started(R2, I), terminal(R2, 'failed'))).toEqual({
      kind: 'answered',
      run: R2,
      terminal: 'failed',
    })
  })

  it('does not close on a completed Run, nor in an attended session', () => {
    expect(alone(routed(), started(R1, I), terminal(R1, 'completed'))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
    expect(fate(routed(), started(R1, I), terminal(R1, 'failed'))).toEqual({
      kind: 'pending',
      returnedFrom: null,
    })
    expect(fate(routed(), started(R1, I), taken(R1, I), terminal(R1, 'failed'))).toEqual({
      kind: 'pending',
      returnedFrom: R1,
    })
  })
})
