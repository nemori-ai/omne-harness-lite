// @module-tag slow
import { beforeAll, describe, expect, it } from 'vitest'
import { OPERATIONS } from './handoff-operations.ts'
import { PHASES, RULES, type Phase, type Rule } from './handoff-rules.ts'
import { search, type Bounds, type Found } from './handoff-search.ts'
import { REAL, type Core } from './handoff-session.ts'

const TIMEOUT = 300_000

/** What is searched: every operation for a few steps, before the handoff and after each end of its Run; then the operations of one question for more. */
const SEARCHES: readonly Omit<Bounds, 'core'>[] = [
  { depth: 3 },
  { depth: 3, untaken: true },
  { depth: 4, given: ['handoff'] },
  { depth: 3, given: ['call-other', 'handoff'] },
  { depth: 4, given: ['handoff', 'completed'] },
  { depth: 3, given: ['handoff', 'failed'] },
  { depth: 3, given: ['handoff', 'stop'] },
  { depth: 3, given: ['handoff', 'archive'] },
  { depth: 3, given: ['freeze'] },
  { depth: 4, given: ['person', 'handoff', 'completed', 'settle'] },
  {
    depth: 6,
    operations: ['call-other', 'call-same', 'hand', 'handoff', 'completed', 'failed', 'start'],
  },
  {
    depth: 8,
    operations: ['person', 'later', 'hand', 'handoff', 'completed', 'stop', 'settle', 'take-back'],
  },
  {
    depth: 8,
    operations: ['person', 'call-other', 'handoff', 'archive', 'unarchive', 'freeze', 'settle'],
  },
  {
    depth: 8,
    attendance: 'unattended',
    operations: ['person', 'call-other', 'hand', 'handoff', 'failed', 'start'],
  },
]

/** The phases in which an operation is never committed, whoever asks for it. */
const REFUSED: Readonly<Partial<Record<string, readonly Phase[]>>> = {
  plugin: ['leaving', 'ended', 'settled'],
  system: ['leaving', 'ended', 'settled'],
  forward: ['leaving', 'ended', 'settled'],
  handoff: ['leaving', 'ended', 'settled'],
  start: ['leaving'],
  // An archive ends the Run that is leaving.
  unarchive: ['leaving'],
  settle: ['before', 'leaving', 'settled'],
  'settle-undelivered': ['before', 'leaving', 'settled'],
}

describe('one session and its handoff, over the real decide and reduce', () => {
  const broken = new Map<Rule, Found>()
  const reached = new Set<string>()
  beforeAll(() => {
    for (const bounds of SEARCHES) {
      const found = search({ core: REAL, ...bounds })
      for (const pair of found.reached) reached.add(pair)
      for (const [rule, shortest] of found.broken)
        if (shortest.path.length < (broken.get(rule)?.path.length ?? Infinity))
          broken.set(rule, shortest)
    }
  }, TIMEOUT)

  it.each(Object.entries(RULES) as [Rule, string][])('%s: %s', rule => {
    const found = broken.get(rule)
    if (found !== undefined) expect.fail(`${found.path.join(' > ')}\n${found.detail}`)
  })

  it('every operation is committed in every phase of a handoff that takes it', () => {
    const expected = [...OPERATIONS.map(({ name }) => name), 'take-back'].flatMap(name =>
      PHASES.filter(phase => !REFUSED[name]?.includes(phase)).map(phase => `${name}@${phase}`),
    )
    expect(expected.filter(pair => !reached.has(pair))).toEqual([])
    expect([...reached].filter(pair => !expected.includes(pair))).toEqual([])
  })
})

type Reduce = Core['reduce']
const reducing = (
  spoil: (before: Parameters<Reduce>[0] & object, after: Reduced, batch: Batch) => Partial<Reduced>,
): Core => ({
  ...REAL,
  reduce: (before, batch, ...reads) => {
    const reduced = REAL.reduce(before, batch, ...reads)
    if (reduced.kind !== 'reduced' || before === null) return reduced
    const { snapshot } = reduced
    return { ...reduced, snapshot: { ...snapshot, ...spoil(before, snapshot, batch) } }
  },
})
type Reduced = Extract<ReturnType<Reduce>, { kind: 'reduced' }>['snapshot']
type Batch = Parameters<Reduce>[1]

const deciding = (kind: string, forget: 'continuedBy' | 'handedOffRun'): Core => ({
  ...REAL,
  decide: (before, command, ...rest) => {
    if (before === null || command.kind !== kind) return REAL.decide(before, command, ...rest)
    const { [forget]: _forgotten, ...known } = before
    return REAL.decide(known as typeof before, command, ...rest)
  },
})

/** One rule taken out of the real pair each time: the search has to see it. */
const CONTROLS: readonly Readonly<{ without: string; core: Core; breaks: readonly Rule[] }>[] = [
  {
    without: 'the inputs that wait go along when the Run ends',
    core: reducing((before, { handedOffRun }) =>
      before.handedOffRun === undefined || handedOffRun !== undefined
        ? {}
        : { pending: before.pending, tasks: before.tasks },
    ),
    breaks: ['place', 'opens'],
  },
  {
    without: 'the inputs that go along are fixed when the Run ends',
    core: reducing((_before, { handedOffRun, tasks, pending }) =>
      handedOffRun !== undefined
        ? {}
        : {
            tasks: tasks.map(task =>
              task.kind === 'continuity-handoff'
                ? { ...task, forwarded: [...new Set([...task.forwarded, ...pending])] }
                : task,
            ),
          },
    ),
    breaks: ['captured'],
  },
  {
    without: 'an archive keeps the handoff',
    core: reducing((_before, { tasks }, { entries }) =>
      entries.some(entry => entry.kind === 'session.archived')
        ? { tasks: tasks.filter(task => task.kind !== 'continuity-handoff') }
        : {},
    ),
    breaks: ['kept'],
  },
  {
    without: 'an input is answered with the successor',
    core: deciding('accept', 'continuedBy'),
    breaks: ['answers', 'opens'],
  },
  {
    without: 'a settlement waits for the end of the Run',
    core: deciding('receive', 'handedOffRun'),
    breaks: ['settles'],
  },
]

it.each(CONTROLS)('the search sees a session without this: $without', ({ core, breaks }) => {
  const operations = ['person', 'plugin', 'handoff', 'completed', 'archive', 'settle']
  const { broken } = search({ core, depth: 4, operations })
  expect([...broken.keys()]).toEqual(expect.arrayContaining([...breaks]))
})
