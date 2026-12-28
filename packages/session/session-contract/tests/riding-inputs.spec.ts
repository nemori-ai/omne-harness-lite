import { describe, expect, it } from 'vitest'
import {
  admitSource,
  createInputSourceRegistry,
  inputSourceName,
  judgeCompletion,
  judgeRunStart,
  openWork,
  type Attendance,
  type InputId,
  type InputSourceDeclaration,
  type IntakeSubject,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { TESTING_SOURCES } from '@omne-harness/session-contract/testing'
import { foldInputFate } from '../src/input-fate.ts'
import { MAX_RIDING_INPUTS } from '../src/intake.ts'
import { OPERATIONS, accept } from './changeover-operations.ts'
import {
  REAL,
  commit,
  committed,
  created,
  handIn,
  wordsOf,
  type Session,
} from './changeover-session.ts'

const PROBE: IntakeSubject = { kind: 'system', component: 'probe' }
const WORK = 'work' as InputId
const CHAT = 'chat' as InputId
type Step = (session: Session) => Session

const does =
  (name: string): Step =>
  session => {
    const operation = OPERATIONS.find(item => item.name === name)!
    const answer = operation.act({ session, path: [], used: [], first: null }, name)
    if (answer === null) throw new Error(`${name} does not apply`)
    return committed(answer)
  }
const says =
  (name: InputId): Step =>
  session =>
    committed(commit(session, accept(wordsOf('person', name))))
const system =
  (source: InputSourceDeclaration['name']): Step =>
  session =>
    committed(commit(session, accept({ ...wordsOf('system', CHAT), source }), 'system'))
const chat = system(TESTING_SOURCES.riding)
const quiet = system(TESTING_SOURCES.quiet)
const hands =
  (input: InputId): Step =>
  session =>
    committed(handIn(session, input))
const run = (steps: readonly Step[], attendance: Attendance = 'attended'): Session =>
  steps.reduce((held, step) => step(held), created(REAL, { attendance }))
const executionOf = (snapshot: WorkSnapshot) =>
  snapshot.run.kind === 'active' ? snapshot.run.execution.execution : ''

/** Where the chat stands when the Run ends; whether the Run took it. */
const STAGES: Readonly<Record<string, readonly [taken: boolean, ...Step[]]>> = {
  'began with the Run': [false, chat, says(WORK), does('start')],
  'began with the Run and was handed over': [
    false,
    chat,
    says(WORK),
    does('start'),
    hands(CHAT),
    hands(WORK),
  ],
  'came during it': [false, says(WORK), does('start'), hands(WORK), does('take'), chat],
  'was handed over during it': [
    false,
    says(WORK),
    does('start'),
    hands(WORK),
    does('take'),
    chat,
    hands(CHAT),
  ],
  'was taken': [true, says(WORK), does('start'), chat, hands(WORK), hands(CHAT), does('take')],
}
const ENDS = ['completed', 'failed', 'stop', 'handoff'] as const

describe('an input that rides holds nothing up and is not lost (SE-49)', () => {
  it('starts no Run, and is no open work', () => {
    const { snapshot } = run([chat])
    expect(snapshot.ridingInputs).toEqual([CHAT])
    expect(judgeRunStart(snapshot, 'interactive')).toEqual({ kind: 'no-input' })
    expect(openWork(snapshot).pending).toEqual([])
    expect(openWork(run([quiet]).snapshot).pending).toEqual([CHAT])
  })

  it('goes with the Run something else opens, in the order it came', () => {
    expect(judgeRunStart(run([chat, says(WORK)]).snapshot, 'interactive')).toEqual({
      kind: 'eligible',
      initial: [CHAT, WORK],
    })
  })

  it('lets the Run complete while it waits; a quiet input that does not ride holds it', () => {
    const judged = (sent: Step) => {
      const { snapshot } = run([says(WORK), does('start'), hands(WORK), does('take'), sent])
      return judgeCompletion(snapshot, executionOf(snapshot))
    }
    expect(judged(chat)).toEqual({ kind: 'allowed' })
    expect(judged(quiet)).toEqual({ kind: 'blocked', pendingInputs: [CHAT] })
  })

  for (const attendance of ['attended', 'unattended'] as const)
    for (const [stage, [taken, ...steps]] of Object.entries(STAGES))
      for (const end of ENDS)
        it(`${attendance}, ${stage}, ${end}: what was not taken still waits, and the log says the same`, () => {
          const { snapshot, log } = run([...steps, does(end)], attendance)
          const waits = snapshot.pending.includes(CHAT)
          if (!taken) expect(waits).toBe(true)
          const open = waits || (snapshot.unanswered ?? []).includes(CHAT)
          expect(snapshot.ridingInputs ?? []).toEqual(open ? [CHAT] : [])
          for (const input of [CHAT, WORK])
            expect(foldInputFate(input, log, attendance)?.kind === 'pending').toBe(
              snapshot.pending.includes(input),
            )
        })

  it('keeps its place: the next Run takes it before what came after it', () => {
    const next = 'next' as InputId
    const [, ...steps] = STAGES['was handed over during it']!
    const { snapshot } = run([...steps, does('completed'), says(next)])
    expect(judgeRunStart(snapshot, 'interactive')).toEqual({
      kind: 'eligible',
      initial: [CHAT, next],
    })
  })

  it('waits in a bounded number: one more is refused, the words of the person are not', () => {
    const rest = run([]).snapshot
    const many = Array.from({ length: MAX_RIDING_INPUTS }, (_, at) => `line-${at}` as InputId)
    const waits = (lines: readonly InputId[]) => {
      const session = run([])
      const lists = { pending: lines, ridingInputs: lines, uncountedInputs: lines }
      return { ...session, snapshot: { ...rest, ...lists } }
    }
    const heard = { ...wordsOf('system', CHAT), source: TESTING_SOURCES.riding }
    expect(commit(waits(many.slice(1)), accept(heard), 'system').kind).toBe('committed')
    expect(commit(waits(many), accept(heard), 'system')).toEqual({
      kind: 'refused',
      failure: { kind: 'limited', resource: 'pending-inputs', limit: MAX_RIDING_INPUTS },
    })
    expect(commit(waits(many), accept(wordsOf('person', WORK))).kind).toBe('committed')
    // One that was taken waits no more.
    const { snapshot, ...session } = waits(many)
    const taken = { ...session, snapshot: { ...snapshot, pending: many.slice(1) } }
    expect(commit(taken, accept(heard), 'system').kind).toBe('committed')
  })

  it('is cancelled with everything else when the session is archived', () => {
    const { snapshot, log } = run([chat, does('archive')])
    expect(snapshot.pending).toEqual([])
    expect(snapshot.ridingInputs ?? []).toEqual([])
    expect(foldInputFate(CHAT, log, 'attended')).toMatchObject({ kind: 'settled', by: 'archived' })
  })
})

describe('a frame of a call that a part of the system sends (LV-15)', () => {
  const frame = {
    call: 'c-1',
    kind: 'transcript',
    seq: 1,
    who: 'caller',
    text: 'nice weather',
  } as const
  const framed = (sender: 'person' | 'system') => ({
    ...wordsOf(sender, CHAT),
    ...(sender === 'system' ? { source: TESTING_SOURCES.riding } : {}),
    frame,
  })

  it('is kept with the input, and folds at a take as a frame of a call of the session does', () => {
    const heard: Step = session => committed(commit(session, accept(framed('system')), 'system'))
    const session = run([heard, says(WORK), does('start'), hands(CHAT), hands(WORK)])
    expect(session.log).toContainEqual(
      expect.objectContaining({ kind: 'intake.routed', input: CHAT, frame }),
    )
    expect(session.snapshot.liveFrames).toEqual([{ input: CHAT, frame }])
  })

  it('is refused from a person', () => {
    expect(commit(run([]), accept(framed('person')))).toMatchObject({
      kind: 'refused',
      failure: { kind: 'invalid', field: 'value.frame' },
    })
  })
})

describe('a source says that what it sends quietly rides', () => {
  const declared = (
    wake: InputSourceDeclaration['wake'],
    rides?: true,
  ): InputSourceDeclaration => ({
    name: inputSourceName('probe.chat'),
    label: 'Chat',
    accepts: { subject: 'system', component: 'probe', screened: false },
    wake,
    ...(rides ? { rides } : {}),
  })
  const ridesOf = (declaration: InputSourceDeclaration, request: Readonly<{ wake?: boolean }>) => {
    const admitted = admitSource(declaration, PROBE, request)
    return admitted.kind === 'admitted' ? admitted.source.rides : admitted.reason
  }

  it('marks the quiet ones only', () => {
    expect(ridesOf(declared('never', true), {})).toBe(true)
    expect(ridesOf(declared('never'), {})).toBeUndefined()
    expect(ridesOf(declared('as-requested', true), { wake: false })).toBe(true)
    expect(ridesOf(declared('as-requested', true), { wake: true })).toBeUndefined()
    expect(ridesOf(declared('as-requested'), { wake: false })).toBeUndefined()
  })

  it('is refused on a source that always wakes, and kept by the registry on the others', () => {
    const registry = createInputSourceRegistry()
    expect(() => registry.register(declared('always', true))).toThrow(/rides/u)
    registry.register(declared('never', true))
    expect(registry.official(inputSourceName('probe.chat'))).toMatchObject({
      declaration: { rides: true },
    })
  })
})
