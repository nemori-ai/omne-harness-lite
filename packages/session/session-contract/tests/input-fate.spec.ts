import { describe, expect, it } from 'vitest'
import type { InputId, RunId, SessionId } from '@omne-harness/session-contract'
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
const terminal = (run: RunId, outcome: 'completed' | 'failed' | 'cancelled') =>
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

  describe('when the work goes on in another session', () => {
    const next = 'session-2' as SessionId
    const handedOff = (...forwarded: InputId[]) =>
      entry({ kind: 'session.handed-off', successor: next, forwarded })
    const sentOn = { kind: 'pending', returnedFrom: null, continuedBy: next }

    it('an input that went along is told there, at once or when the Run ended still holding it', () => {
      const free = [started(R1), taken(R1, OTHER), routed(), handedOff(I)]
      expect(fate(...free)).toEqual(sentOn)
      expect(fate(...free, terminal(R1, 'completed'), archived())).toEqual(sentOn)
      const held = [started(R1), taken(R1, OTHER), routed(), handedOff()]
      expect(fate(...held)).toEqual({ kind: 'pending', returnedFrom: null })
      for (const outcome of ['completed', 'failed', 'cancelled'] as const)
        expect(fate(...held, terminal(R1, outcome), archived())).toEqual(sentOn)
    })

    it('an input the Run that handed off took is not told as ended: the work it is part of goes on', () => {
      const open = [routed(), started(R1), taken(R1, I)]
      expect(fate(...open, handedOff())).toEqual({ kind: 'taken', run: R1 })
      expect(fate(...open, reply(), handedOff())).toMatchObject({ terminal: 'active' })
      for (const outcome of ['completed', 'failed', 'cancelled'] as const)
        for (const said of [[], [reply()]]) {
          const going = [...open, ...said, handedOff()]
          const goesOn = { ...fate(...going), continuedBy: next }
          expect(fate(...going, terminal(R1, outcome))).toEqual(goesOn)
          expect(alone(...going, terminal(R1, outcome))).toEqual(goesOn)
          const later = [started(R2), reply(), terminal(R2, 'completed'), archived()]
          expect(fate(...going, terminal(R1, outcome), ...later)).toEqual(goesOn)
        }
    })

    it('an input another Run of the same session answered stays answered', () => {
      const before = [routed(), started(R1), taken(R1, I), reply(), terminal(R1, 'completed')]
      const answered = { kind: 'answered', run: R1, terminal: 'completed' }
      expect(fate(...before, started(R2), handedOff(), terminal(R2, 'completed'))).toEqual(answered)
      const after = [started(R2), handedOff(), terminal(R2, 'completed')]
      expect(
        fate(...after, routed(), started(R1), taken(R1, I), reply(), terminal(R1, 'completed')),
      ).toEqual(answered)
    })
  })

  it('reads only the kinds it names, each of which reads without another entry, and is exactly in one cell at every prefix', () => {
    expect([...INPUT_FATE_KINDS].sort()).toEqual(
      [
        'control.progress',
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
        'session.handed-off',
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

  it('does not close on a completed or cancelled Run, nor in an attended session', () => {
    for (const outcome of ['completed', 'cancelled'] as const)
      expect(alone(routed(), started(R1, I), terminal(R1, outcome))).toEqual({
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
