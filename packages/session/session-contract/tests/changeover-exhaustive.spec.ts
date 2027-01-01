// @module-tag slow
import { beforeAll, describe, expect, it } from 'vitest'
import { RULES, search, type Bounds, type Found, type Rule } from './changeover-search.ts'
import { REAL, type Core } from './changeover-session.ts'

const TIMEOUT = 300_000

/** A step delivers what it takes, and the take is told in a later commit: a reply may come between. */
const TOLD_LATER = [
  'hand',
  'deliver',
  'reply',
  'take',
  'failed',
  'completed',
  'stop-first',
  'paused',
  'handoff',
  'start',
  'person',
]

/** Every operation for a few steps from each point of a handoff; then the operations of one question for more. */
const SEARCHES: readonly Omit<Bounds, 'core'>[] = [
  { depth: 4 },
  { depth: 4, given: ['handoff'] },
  { depth: 4, given: ['handoff', 'completed'] },
  { depth: 3, given: ['handoff', 'paused'] },
  { depth: 3, given: ['handoff', 'completed', 'start'] },
  { depth: 3, given: ['handoff', 'paused'], attendance: 'unattended' },
  {
    depth: 7,
    operations: ['person', 'later', 'handoff', 'completed', 'stop-first', 'start', 'hand', 'take'],
  },
  {
    depth: 8,
    given: ['person', 'hand'],
    operations: TOLD_LATER,
  },
  {
    depth: 8,
    given: ['person', 'hand'],
    operations: TOLD_LATER.filter(name => name !== 'handoff'),
    attendance: 'unattended',
  },
  {
    depth: 7,
    operations: ['other-loop', 'handoff', 'completed', 'failed', 'start', 'stop', 'interrupt'],
  },
  {
    depth: 7,
    operations: ['person', 'handoff', 'completed', 'archive', 'unarchive', 'freeze', 'compact'],
  },
  {
    depth: 8,
    operations: ['call', 'moves', 'outcome', 'stop-call', 'handoff', 'completed', 'start'],
  },
  {
    depth: 6,
    given: ['call', 'moves'],
    operations: ['outcome', 'stop-call', 'handoff', 'stop', 'archive', 'unarchive', 'freeze'],
  },
  {
    depth: 6,
    given: ['call', 'moves', 'handoff'],
    operations: ['outcome', 'stop-call', 'completed', 'stop-first', 'start', 'person', 'take'],
  },
]

describe('a work thread through its handoffs, over the real decide and reduce', () => {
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

  it('reaches what a person may do while a session closes, between two, and in the one that goes on', () => {
    const stops = ['stop-first', 'archive', 'person', 'later', 'other-loop', 'interrupt', 'compact']
    const expected = stops.flatMap(name =>
      ['closing', 'between', 'goes-on'].map(phase => `${name}@${phase}`),
    )
    expect(expected.filter(pair => !reached.has(pair))).toEqual([])
  })

  it('reaches the outcome and the stop of a call before, while, between and after the handoff', () => {
    const phases = ['first', 'closing', 'between', 'goes-on', 'later']
    const expected = ['outcome', 'stop-call'].flatMap(name => phases.map(at => `${name}@${at}`))
    expect(expected.filter(pair => !reached.has(pair))).toEqual([])
  })
})

type Reduce = Core['reduce']
type Snapshot = Extract<ReturnType<Reduce>, { kind: 'reduced' }>['snapshot']
const spoiled = (spoil: (before: Snapshot, after: Snapshot) => Snapshot): Core => ({
  ...REAL,
  reduce: (before, batch, ...reads) => {
    const reduced = REAL.reduce(before, batch, ...reads)
    if (reduced.kind !== 'reduced' || before === null) return reduced
    return { ...reduced, snapshot: spoil(before, reduced.snapshot) }
  },
})
const opens = (before: Snapshot, after: Snapshot) =>
  after.segment?.ordinal !== before.segment?.ordinal
const without = (after: Snapshot, field: keyof Snapshot): Snapshot =>
  Object.fromEntries(Object.entries(after).filter(([key]) => key !== field)) as Snapshot

it('the search sees it when a take told after the reply opens the bracket again', () => {
  const core = spoiled((before, after) => {
    const told = (after.taken ?? []).filter(input => !before.taken?.includes(input))
    return told.length === 0
      ? after
      : { ...after, unanswered: [...new Set([...(after.unanswered ?? []), ...told])] }
  })
  const given = ['person', 'hand', 'deliver', 'reply']
  const { broken } = search({ core, depth: 3, given, operations: ['take', 'failed'] })
  expect(broken.get('place')?.path.slice(-4)).toEqual(['deliver', 'reply', 'take', 'failed'])
})

/** One rule taken out of the real pair each time: the search has to see it. */
const CONTROLS: readonly Readonly<{ what: string; core: Core; breaks: Rule }>[] = [
  {
    what: 'a stop that names the Run before finds nothing to stop',
    core: spoiled((_before, after) =>
      after.goingOn === undefined ? after : { ...after, goingOn: { ...after.goingOn, runs: [] } },
    ),
    breaks: 'AStopIsAStop',
  },
  {
    what: 'the person is not waited for after a pause',
    core: spoiled((before, after) =>
      opens(before, after) ? without(after, 'awaitingPerson') : after,
    ),
    breaks: 'goesOn',
  },
  {
    what: 'a session goes on in the loop chosen since',
    core: spoiled((_before, after) =>
      after.run.kind === 'active' && after.segment !== undefined
        ? { ...after, run: { ...after.run, loop: { kind: 'named', name: 'live' } } }
        : after,
    ),
    breaks: 'loop',
  },
  {
    what: 'what the Run took comes back as well',
    core: spoiled((before, after) =>
      opens(before, after)
        ? { ...after, pending: [...(before.unanswered ?? []), ...after.pending] }
        : after,
    ),
    breaks: 'place',
  },
  {
    what: 'the residents of the session before stay admitted',
    core: spoiled((before, after) => (opens(before, after) ? without(after, 'adoptsAnew') : after)),
    breaks: 'anew',
  },
]

/** The same for the call in the background. */
const CALL_CONTROLS: readonly Readonly<{ what: string; core: Core; breaks: Rule }>[] = [
  {
    what: 'the next session numbers the calls anew',
    core: spoiled((before, after) =>
      opens(before, after)
        ? {
            ...after,
            backgroundCalls: (after.backgroundCalls ?? []).map(call => ({ ...call, ordinal: 7 })),
          }
        : after,
    ),
    breaks: 'NumbersDiffer',
  },
  {
    what: 'an outcome does not settle its call',
    core: spoiled((before, after) => ({
      ...after,
      backgroundPlaceholders:
        after.backgroundPlaceholders?.length === 0
          ? (before.backgroundPlaceholders ?? [])
          : (after.backgroundPlaceholders ?? []),
    })),
    breaks: 'OutcomeIsTold',
  },
  {
    what: 'the next session forgets which call was stopped',
    core: spoiled((before, after) =>
      opens(before, after)
        ? {
            ...after,
            backgroundCalls: (after.backgroundCalls ?? []).map(({ stop: _stop, ...call }) => call),
          }
        : after,
    ),
    breaks: 'StoppedIsQuiet',
  },
  {
    what: 'the placeholder is not taken for an answer',
    core: spoiled((_before, after) => without(after, 'backgroundCalls')),
    breaks: 'NumbersDiffer',
  },
]

it.each(CALL_CONTROLS)('the search sees it when $what', ({ core, breaks }) => {
  const operations = ['outcome', 'stop-call', 'handoff', 'stop']
  const given = ['call', 'moves']
  expect([...search({ core, depth: 5, given, operations }).broken.keys()]).toContain(breaks)
})

it.each(CONTROLS)('the search sees it when $what', ({ core, breaks }) => {
  const operations = ['other-loop', 'handoff', 'completed', 'paused', 'start', 'stop-first']
  const given = ['take']
  expect([
    ...search({ core, depth: 5, operations: [...operations, ...given] }).broken.keys(),
  ]).toContain(breaks)
})
