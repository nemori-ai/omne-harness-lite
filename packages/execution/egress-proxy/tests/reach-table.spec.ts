import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  destinationAt,
  type DestinationKey,
  type ReachAnswer,
} from '@omne-harness/execution-environment-contract'
import {
  NOBODY_ANSWERS,
  NO_ANSWER,
  reachStep,
  reachTableOf,
  type ReachEffect,
  type ReachEvent,
  type ReachTable,
} from '../src/reach-table.ts'

const keys = ['a.example', 'b.example'].map(host => destinationAt(host, 443)!.key)
const open = { kind: 'open', because: 'told' } as const
const shut = { kind: 'shut', why: 'no' } as const

type Act =
  | Readonly<{ kind: 'dial'; to: number }>
  | Readonly<{ kind: 'answer'; question: number; answer: ReachAnswer }>
  | Readonly<{ kind: 'time-up' | 'hang-up' | 'close'; connection: number }>
  | Readonly<{ kind: 'call-ends' }>
  | Readonly<{ kind: 'next-call' }>
const nth = fc.nat({ max: 7 })
const acts: fc.Arbitrary<Act[]> = fc.array(
  fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({ kind: fc.constant('dial' as const), to: fc.nat({ max: 1 }) }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('answer' as const),
        question: nth,
        answer: fc.constantFrom<ReachAnswer>(open, shut, { kind: 'unavailable' }),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constantFrom('time-up' as const, 'hang-up' as const, 'close' as const),
        connection: nth,
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({ kind: fc.constantFrom('call-ends' as const, 'next-call' as const) }),
    },
  ),
  { maxLength: 40 },
)

type Step = typeof reachStep
/** The variables of EgressDecision beside the table, and what they must satisfy after every step. */
function follow(
  step: Step,
  script: readonly Act[],
  brought: readonly number[],
): string | undefined {
  let call = 1
  let table = reachTableOf(
    '1',
    brought.map(index => [keys[index]!, open] as const),
  )
  const questions: { for: string; to: DestinationKey }[] = []
  const ruled = new Set(brought.map(index => `1 ${keys[index]}`))
  const through = new Map<string, string>()
  const held = new Set<string>()
  const done = new Set<string>()
  let dialled = 0
  let wrong: string | undefined

  const meet = (effects: readonly ReachEffect[], during: string | null) => {
    for (const effect of effects)
      switch (effect.kind) {
        case 'ask':
          if (questions.some(each => each.for === effect.for && each.to === effect.to))
            wrong ??= 'AskedOnce'
          if (during === null) wrong ??= 'NothingNewWhenKept'
          questions.push({ for: effect.for, to: effect.to })
          break
        // The question stays out: its answer may still come, and must then count for nobody.
        case 'let-go':
          break
        case 'pass':
        case 'refuse':
          if (done.has(effect.connection)) wrong ??= 'answered twice'
          done.add(effect.connection)
          held.delete(effect.connection)
          if (effect.kind === 'pass')
            through.set(effect.connection, `${call} ${dests.get(effect.connection)}`)
      }
  }
  const dests = new Map<string, DestinationKey>()
  const run = (event: ReachEvent) => {
    const during = table.holder
    const [next, effects] = step(table, event)
    table = next
    meet(effects, during)
  }
  for (const act of script) {
    if (act.kind === 'dial') {
      const connection = `c${(dialled += 1)}`
      dests.set(connection, keys[act.to]!)
      held.add(connection)
      run({ kind: 'connect', connection, to: keys[act.to]! })
    } else if (act.kind === 'answer') {
      const [question] = questions.splice(act.question % Math.max(questions.length, 1), 1)
      if (question === undefined) continue
      if (act.answer.kind === 'open') ruled.add(`${question.for} ${question.to}`)
      run({ ...question, kind: 'answered', answer: act.answer })
    } else if (act.kind === 'call-ends') run({ kind: 'held-by', holder: null })
    else if (act.kind === 'next-call') {
      if (table.holder === null) run({ kind: 'held-by', holder: String((call += 1)) })
    } else {
      const connection = [...held][act.connection % Math.max(held.size, 1)]
      if (connection === undefined) continue
      if (act.kind === 'time-up') run({ kind: 'waited-out', connection })
      else {
        held.delete(connection)
        done.add(connection)
        run({ kind: 'hung-up', connection })
      }
      if (held.has(connection)) wrong ??= 'NobodyWaitsForever'
    }
    for (const under of through.values()) if (!ruled.has(under)) wrong ??= 'NothingWithoutAnswer'
    if (table.holder === null && held.size > 0) wrong ??= 'somebody waits for nobody'
    if ([...held].toSorted().join() !== [...table.held.keys()].toSorted().join())
      wrong ??= 'the table forgot who waits'
    if (wrong !== undefined) return wrong
  }
  return undefined
}

const brought = fc.uniqueArray(fc.nat({ max: 1 }), { maxLength: 2 })
/** Rare among random ones: the answer to one call comes while the next one waits for the same destination. */
const lateAnswer: Act[] = [
  { kind: 'dial', to: 0 },
  { kind: 'call-ends' },
  { kind: 'next-call' },
  { kind: 'dial', to: 0 },
  { kind: 'answer', question: 0, answer: open },
]
const holds = (step: Step) =>
  fc.check(
    fc.property(acts, brought, (script, from) => {
      expect(follow(step, script, from)).toBeUndefined()
    }),
    { numRuns: 4000, examples: [[lateAnswer, []]] },
  )

describe('the table of destinations, whatever comes in whatever order', () => {
  it('keeps what EgressDecision says', () => {
    const { failed, counterexample } = holds(reachStep)
    expect(failed && counterexample).toBe(false)
  })

  const callOf = (table: ReachTable, event: ReachEvent) =>
    event.kind === 'answered' && table.holder !== null ? { ...event, for: table.holder } : event
  it.each<[string, Step]>([
    ['an answer counts for whichever call holds it', (t, e) => reachStep(t, callOf(t, e))],
    [
      'a guard that cannot answer lets through',
      (t, e) =>
        reachStep(
          t,
          e.kind === 'answered' && e.answer.kind === 'unavailable' ? { ...e, answer: open } : e,
        ),
    ],
    [
      'somebody is asked though no call holds it',
      (t, e) =>
        e.kind === 'connect' ? reachStep({ ...t, holder: t.holder ?? '1' }, e) : reachStep(t, e),
    ],
    [
      'every connection asks',
      (t, e) => {
        const [next, effects] = reachStep(t, e)
        return e.kind === 'connect' && effects.length === 0 && t.holder !== null
          ? [next, [{ kind: 'ask', for: t.holder, to: e.to }]]
          : [next, effects]
      },
    ],
    ['time does not run out', (t, e) => (e.kind === 'waited-out' ? [t, []] : reachStep(t, e))],
    [
      'what waits is not refused when the call ends',
      (t, e) => (e.kind === 'held-by' ? [reachStep(t, e)[0], []] : reachStep(t, e)),
    ],
  ])('is caught when %s', (_rule, broken) => {
    expect(holds(broken).failed).toBe(true)
  })
})

describe('what a connection is told', () => {
  const at = (table: ReachTable, event: ReachEvent) => reachStep(table, event)
  const dial = (connection: string): ReachEvent => ({ kind: 'connect', connection, to: keys[0]! })

  it('is the answer of the guard, word for word, for everybody who waited and everybody after', () => {
    const [asked] = at(reachTableOf('1', []), dial('one'))
    const [both, none] = at(asked, dial('two'))
    expect(none).toEqual([])
    const by = { kind: 'shut', why: 'the person said no', next: 'ask for it' } as const
    const [after, effects] = at(both, { kind: 'answered', for: '1', to: keys[0]!, answer: by })
    expect(effects).toEqual([
      { kind: 'refuse', connection: 'one', by },
      { kind: 'refuse', connection: 'two', by },
    ])
    expect(at(after, dial('three'))[1]).toEqual([{ kind: 'refuse', connection: 'three', by }])
  })

  it('stays with one that ran out of time alone: another still gets the answer', () => {
    const [asked] = at(reachTableOf('1', []), dial('one'))
    const [both] = at(asked, dial('two'))
    const [left, effects] = at(both, { kind: 'waited-out', connection: 'one' })
    expect(effects.map(effect => effect.kind)).toEqual(['refuse'])
    const told = at(left, { kind: 'answered', for: '1', to: keys[0]!, answer: open })[1]
    expect(told).toEqual([{ kind: 'pass', connection: 'two', by: open }])
  })

  it('ends with the call that asked: what it was told stays open to what it left, nothing else', () => {
    const [asked] = at(reachTableOf('1', [[keys[1]!, open]]), dial('one'))
    expect(at(asked, { kind: 'held-by', holder: '1' })).toEqual([asked, []])
    const [left, effects] = at(asked, { kind: 'held-by', holder: null })
    expect(effects).toEqual([
      { kind: 'refuse', connection: 'one', by: NOBODY_ANSWERS },
      { kind: 'let-go', for: '1', to: keys[0] },
    ])
    expect([...left.known.keys()]).toEqual([keys[1]])
    expect(at(left, dial('two'))[1]).toEqual([
      { kind: 'refuse', connection: 'two', by: NOBODY_ANSWERS },
    ])
    expect(at(left, { kind: 'held-by', holder: '2' })).toEqual([reachTableOf('2', []), []])
  })

  it('is asked again after a guard that could not answer, and never told by an answer to no question', () => {
    const [asked] = at(reachTableOf('1', []), dial('one'))
    const answer = { kind: 'answered', for: '1', to: keys[0]! } as const
    const [none, effects] = at(asked, { ...answer, answer: { kind: 'unavailable' } })
    expect(effects).toEqual([{ kind: 'refuse', connection: 'one', by: NO_ANSWER }])
    expect(at(none, { ...answer, answer: open })).toEqual([none, []])
    expect(at(none, { kind: 'waited-out', connection: 'one' })).toEqual([none, []])
    expect(at(none, dial('two'))[1]).toEqual([{ kind: 'ask', for: '1', to: keys[0] }])
  })
})
