import { expect, it } from 'vitest'
import {
  foldInputFate,
  isGoesOnInput,
  judgeRunStart,
  type InputFate,
  type InputId,
  type RunId,
} from '../src/index.ts'
import { OPERATIONS, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import { REAL, committed } from './changeover-session.ts'

const INPUT = 'person' as InputId

function walked(attendance: 'attended' | 'unattended', steps: readonly string[]): Node {
  return steps.reduce(
    (node: Node, step): Node => {
      const operation = OPERATIONS.find(({ name }) => name === step)!
      const answer = operation.act(node, `${step}#${node.path.length}`)
      if (answer === null) throw new Error(`${step} is not taken after ${node.path.join(' > ')}`)
      return { ...node, session: committed(answer), path: [...node.path, step] }
    },
    origin({ core: REAL, ...(attendance === 'attended' ? {} : { attendance }) }),
  )
}

/** Where the input stands: whether it waits for a Run, and its fate, with the first Run called `it`. */
function standing({ session: { log, snapshot }, first }: Node) {
  const fate = foldInputFate(INPUT, log, snapshot.attendance ?? 'attended')
  const named = (run: RunId | null) => (run === first ? 'it' : run)
  const told: InputFate | null =
    fate !== null && 'run' in fate ? ({ ...fate, run: named(fate.run) } as InputFate) : fate
  const from = told?.kind === 'pending' ? { returnedFrom: named(told.returnedFrom) } : {}
  return { waits: snapshot.pending.includes(INPUT), fate: { ...told, ...from } }
}

const answered = (terminal: string) => ({ kind: 'answered', run: 'it', terminal })
const back = { kind: 'pending', returnedFrom: 'it' }
const gone = { kind: 'settled', by: 'cancelled', run: 'it' }
const goesOn = { kind: 'taken', run: 'it' }

type Attendance = 'attended' | 'unattended'
/** How Session ends a Run by itself; then, for each attendance, what an input the Run took comes to: with no reply after it, and with one. */
const ENDS: readonly (readonly [
  string,
  readonly string[],
  Record<Attendance, [object, object]>,
])[] = [
  [
    'cancelled',
    ['stop-first'],
    {
      attended: [gone, answered('cancelled')],
      unattended: [gone, answered('cancelled')],
    },
  ],
  [
    'paused',
    ['paused'],
    {
      attended: [back, answered('failed')],
      unattended: [answered('failed'), answered('failed')],
    },
  ],
  [
    'cancelled in a frozen session',
    ['freeze', 'stop-first'],
    {
      attended: [gone, answered('cancelled')],
      unattended: [gone, answered('cancelled')],
    },
  ],
  [
    'paused in a frozen session',
    ['freeze', 'paused'],
    {
      attended: [{ kind: 'settled', by: 'frozen', run: null }, answered('failed')],
      unattended: [answered('failed'), answered('failed')],
    },
  ],
  [
    'paused after a handoff',
    ['handoff', 'paused'],
    {
      attended: [goesOn, goesOn],
      unattended: [answered('failed'), answered('failed')],
    },
  ],
  [
    'cancelled after a handoff',
    ['handoff', 'stop-first'],
    {
      attended: [gone, answered('cancelled')],
      unattended: [gone, answered('cancelled')],
    },
  ],
  [
    'archived',
    ['archive'],
    {
      attended: [gone, answered('cancelled')],
      unattended: [gone, answered('cancelled')],
    },
  ],
]

const CELLS = ENDS.flatMap(([name, ends, said]) =>
  (['attended', 'unattended'] as const).flatMap(attendance =>
    [false, true].map(replied => ({
      name: `${name}, ${attendance}, ${replied ? 'answered' : 'not answered'}`,
      attendance,
      ends,
      took: ['person', 'hand', 'deliver', ...(replied ? ['reply'] : [])],
      expected: said[attendance][replied ? 1 : 0],
    })),
  ),
)

it.each(CELLS)(
  'the log tells of a take before or after Session ends the Run, and the input is in one place: $name',
  ({ attendance, ends, took, expected }) => {
    const waits = (expected as { kind: string }).kind === 'pending'
    const at = (...steps: string[]) => standing(walked(attendance, steps))
    expect(at(...took, 'take', ...ends)).toEqual({ waits, fate: expected })
    expect(at(...took, ...ends)).toEqual({ waits, fate: expected })
    expect(at(...took, ...ends, 'take')).toEqual({ waits, fate: expected })
  },
)

it.each([
  ['attended', true],
  ['unattended', false],
] as const)(
  'what goes on with the work and was not taken, as its Run hands off and is paused: %s',
  (attendance, goesOn) => {
    const steps = ['handoff', 'completed', 'start', 'handoff', 'paused']
    const { snapshot, log } = walked(attendance, steps).session
    const waits = snapshot.pending.filter(isGoesOnInput)
    expect(waits).toHaveLength(goesOn ? 1 : 0)
    expect(snapshot.goingOn?.input).toBe(waits[0])
    expect(judgeRunStart(snapshot, 'interactive').kind).toBe(
      goesOn ? 'awaiting-person' : 'no-input',
    )
    const fate = foldInputFate('first' as InputId, log, attendance)
    expect(fate).toMatchObject(
      goesOn ? { kind: 'taken' } : { kind: 'answered', terminal: 'failed' },
    )
  },
)
