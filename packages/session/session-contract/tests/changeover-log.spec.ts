import { describe, expect, it } from 'vitest'
import {
  foldInputFate,
  isGoesOnInput,
  prepareLogTerms,
  reduce,
  type HistoryEntry,
  type InputId,
  type RunId,
  type RunTerminal,
  type WorkSnapshot,
} from '../src/index.ts'
import { NO_SOURCE, changeover } from '../src/changeover.ts'
import { withChangeover } from '../src/decision-support.ts'
import { encodeEntry, type SessionEntry } from '../src/entries.ts'
import { evidence, testingDerivedInputs } from '../src/testing.ts'
import { OPERATIONS, RUN_LOOP, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import { REAL, committed, type Session } from './changeover-session.ts'

function after(...names: string[]): Session {
  let node: Node = origin({ core: REAL })
  for (const name of names) {
    const operation = OPERATIONS.find(item => item.name === name)!
    node = { ...node, session: committed(operation.act(node, name)!) }
  }
  return node.session
}

/** The log goes on with these entries, whoever wrote them. */
function followed(snapshot: WorkSnapshot, ...written: SessionEntry[]) {
  const revision = String(BigInt(snapshot.revision) + 1n) as HistoryEntry['revision']
  const source = { owner: 'session', via: 'direct', source: evidence('log') } as const
  const entries = written.map((entry, at) => ({
    ...encodeEntry(entry, source),
    id: String(9000 + at) as HistoryEntry['id'],
    revision,
  }))
  return reduce(snapshot, { revision, entries })
}
function refusal(...given: Parameters<typeof followed>): string {
  const reduced = followed(...given)
  if (reduced.kind === 'reduced') throw new Error('read on')
  return reduced.diagnostic
}
function kept(...given: Parameters<typeof followed>): WorkSnapshot {
  const reduced = followed(...given)
  if (reduced.kind !== 'reduced') throw new Error(reduced.diagnostic)
  return reduced.snapshot
}

const ran = after('completed').snapshot
const last = (ran.run as Extract<WorkSnapshot['run'], { kind: 'terminal' }>).terminal.run
const handedOff = { run: last, baton: { text: 'baton', archive: 'origin', diagnostic: '' } }
const closed = { ...ran, handedOff } as WorkSnapshot
const loop = { name: RUN_LOOP } as never
const ON = 'in-on' as InputId
const opens = (more: object = {}): SessionEntry =>
  ({ kind: 'session.opened', ordinal: 2, after: last, goesOn: null, ...more }) as SessionEntry
const dropped = (input: string): SessionEntry => ({ kind: 'intake.dropped', input }) as SessionEntry

describe('a log that opens a session where none can open is not read on', () => {
  it.each([
    ['while the Run goes on', after('handoff').snapshot, {}, 'before the Run'],
    ['after another Run', closed, { after: 'other' }, 'before the Run'],
    ['without a handoff', ran, {}, 'without a handoff'],
    ['with a number left out', closed, { ordinal: 3 }, 'does not follow'],
  ])('%s', (_when, snapshot, more, why) => {
    expect(refusal(snapshot, opens(more))).toContain(why)
  })

  it('and is where one can', () => {
    expect(kept(closed, opens())).toMatchObject({ segment: { ordinal: 2, from: '9000' } })
  })
})

describe('a handoff in the log', () => {
  const saved = (after('handoff').snapshot.handedOff ?? handedOff).baton
  const again = { kind: 'session.handed-off', baton: saved } as SessionEntry

  it('is of a Run that goes on, and the only one of it', () => {
    expect(refusal(ran, again)).toContain('outside a Run')
    expect(refusal(after('handoff').snapshot, again)).toContain('second handoff')
  })
})

describe('the inputs that wait for the work to come to an end', () => {
  const held = [
    { input: 'by-itself', run: null },
    { input: 'of-a-run', run: last },
  ]
  const waiting = { ...closed, deferredInputs: held } as unknown as WorkSnapshot

  it('wait on while the work goes on, and no longer once nothing does', () => {
    const goesOn = { input: ON, loop }
    expect(kept(waiting, opens({ goesOn }))).toMatchObject({ deferredInputs: held })
    expect(kept(waiting, opens())).toMatchObject({ deferredInputs: [held[1]] })
    const goingOn = { input: ON, runs: [last], loop }
    const going = { ...waiting, goingOn, pending: [ON, 'said'] } as unknown as WorkSnapshot
    const snapshot = kept(going, dropped(ON))
    expect(snapshot).toMatchObject({ pending: ['said'], deferredInputs: [held[1]] })
    expect(snapshot.goingOn).toBeUndefined()
  })
})

describe('only the input that goes on with the work is dropped, and only while it waits', () => {
  const goingOn = { input: ON, runs: [last], loop }
  it.each([
    ['another one', { goingOn, pending: [ON, 'said'] }, 'said'],
    ['one that a Run took', { goingOn, pending: [] }, ON],
    ['one where nothing goes on', { pending: [ON] }, ON],
  ])('not %s', (_what, more, input) => {
    const snapshot = { ...ran, ...more } as unknown as WorkSnapshot
    expect(refusal(snapshot, dropped(input))).toContain('not the input that goes on')
  })

  it('released by a freeze it goes with the others', () => {
    const { snapshot, log } = after('handoff', 'completed', 'freeze')
    expect(log.some(entry => entry.kind === 'intake.released')).toBe(true)
    expect([snapshot.pending, snapshot.goingOn]).toEqual([[], undefined])
  })
})

describe('what is resident from the session before', () => {
  const resident = (capability: string) => ({
    capability,
    version: '1',
    shape: { kind: 'string', value: capability },
    admitted: evidence(capability),
  })
  const segment = (text: string) => ({ key: 'skills', text, sources: [] })
  const next = {
    ...ran,
    adoptsAnew: true,
    residents: [resident('Shell')],
    segments: [segment('one')],
  } as unknown as WorkSnapshot

  it('is gone with the first entry of what the next one adopts, be it a tool or a text', () => {
    const tool = { kind: 'session.tool-resident-admitted', resident: resident('Shell') }
    const text = { kind: 'session.prompt-segment-admitted', segment: segment('other') }
    const byTool = kept(next, tool as never)
    expect(byTool.residents).toHaveLength(1)
    expect([byTool.segments, byTool.adoptsAnew]).toEqual([undefined, undefined])
    const byText = kept(next, text as never)
    expect(byText.segments).toMatchObject([{ text: 'other' }])
    expect([byText.residents, byText.adoptsAnew]).toEqual([[], undefined])
  })
})

describe('what the end of a Run writes', () => {
  const released = ({ log }: Session) =>
    log.flatMap(entry => (entry.kind === 'run.attempt-released' ? [entry.reason] : []))

  it.each([
    ['completed', 'ended'],
    ['paused', 'bounded'],
    ['stop', 'cancelled'],
  ])('ended as %s it lets go of the attempt as %s, handed off or not', (end, reason) => {
    expect(released(after(end))).toEqual([reason])
    expect(released(after('handoff', end))).toEqual([reason])
  })

  const closing = after('handoff').snapshot
  const run = closing.handedOff!.run
  const terminal: RunTerminal = { run, outcome: 'handed-off', evidence: evidence('end') }
  const derived = prepareLogTerms(
    { consequences: [{ kind: 'ended' }] } as never,
    testingDerivedInputs(),
  )
  const goesOn = (terms: typeof derived) =>
    withChangeover([], changeover(closing, terminal, evidence('end'), { paused: false, terms }))

  it('hands the input that goes on over with the entries, to be kept as one that was accepted', () => {
    const { admitted } = goesOn(derived) as { admitted?: readonly { input: string }[] }
    expect(admitted).toHaveLength(1)
    expect(admitted![0]!.input).toSatisfy(isGoesOnInput)
    expect(withChangeover([], { entries: [], admitted: null })).not.toHaveProperty('admitted')
    expect(withChangeover([], NO_SOURCE)).toMatchObject({ kind: 'rejected' })
  })

  it('is nothing of a handoff where the Run handed nothing off', () => {
    expect(changeover(ran, terminal, evidence('end'), { paused: false, terms: derived })).toEqual({
      entries: [],
      admitted: null,
    })
  })
})

describe('where an input is that a Run took and handed off', () => {
  const fate = (session: Session, input: InputId) => foldInputFate(input, session.log, 'attended')

  it('is where the input is that goes on for it, and at its end where nothing does', () => {
    const took = ['person', 'hand', 'take', 'handoff']
    const { snapshot } = after(...took)
    const input = snapshot.taken![0]!
    const wentWith = snapshot.handedOff!.run as RunId
    expect(fate(after(...took, 'completed'), input)).toEqual({ kind: 'taken', run: wentWith })
    expect(fate(after(...took, 'stop'), input)).toMatchObject({ kind: 'settled', by: 'cancelled' })
    const on = after(...took, 'completed', 'start', 'hand', 'take', 'completed')
    expect(fate(on, input)).toMatchObject({ kind: 'answered', terminal: 'completed' })
  })

  it('is also where one is that was waiting before, and is not accepted once more', () => {
    const log = [
      { kind: 'intake.routed', input: 'asked', source: {} },
      { kind: 'run.started', run: 'run-1', initial: ['asked'] },
      { kind: 'message.delivered', input: 'asked' },
      { kind: 'run.batch-taken', run: 'run-1', batch: { ordered: ['asked'] } },
      { kind: 'run.terminal', terminal: { run: 'run-1', outcome: 'handed-off' } },
      { kind: 'session.opened', after: 'run-1', goesOn: { input: ON } },
    ] as unknown as SessionEntry[]
    const asked = (more: object[] = []) =>
      foldInputFate('asked' as InputId, [...log, ...(more as SessionEntry[])], 'attended')
    expect(asked()).toEqual({ kind: 'taken', run: 'run-1' })
    const took = [
      { kind: 'run.started', run: 'run-2', initial: [ON] },
      { kind: 'message.delivered', input: ON },
      { kind: 'run.batch-taken', run: 'run-2', batch: { ordered: [ON] } },
    ]
    expect(asked(took)).toEqual({ kind: 'taken', run: 'run-2' })
  })
})
