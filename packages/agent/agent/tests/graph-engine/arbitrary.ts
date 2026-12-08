import fc from 'fast-check'

type Raw = Record<string, any>

const name = (index: number, count: number) => (index >= count ? 'end' : `n${String(index)}`)
const WHENS = ['v > 1', 'v % 2 == 0', 'true', 'false', 'has(answer.n) && answer.n > 2']
const SETS = [{}, { v: 'v + 1' }, { v: '0' }, { w: 'answer' }, { v: 'v + 2', w: 'v' }]

// A route to this node or an earlier one carries a bound, and a used-up count goes forward.
function routeArb(index: number, count: number, forced: number | null): fc.Arbitrary<Raw> {
  return fc
    .record({
      target: forced === null ? fc.nat({ max: count }) : fc.constant(forced),
      counted: fc.boolean(),
      after: fc.integer({ min: index + 1, max: count }),
      max: fc.integer({ min: 1, max: 2 }),
      set: fc.constantFrom(...SETS),
    })
    .map(({ target, counted, after, max, set }) => {
      const back = counted ? { max, exhausted: name(after, count) } : 'budget'
      return { to: name(target, count), set, ...(target <= index || counted ? { back } : {}) }
    })
}

function exitArb(index: number, count: number, forced: number | null): fc.Arbitrary<unknown> {
  const guarded = fc.tuple(fc.constantFrom(...WHENS), routeArb(index, count, null))
  return fc
    .tuple(fc.array(guarded, { maxLength: 2 }), routeArb(index, count, forced))
    .map(([table, otherwise]) => [...table.map(([when, route]) => ({ when, ...route })), otherwise])
}

const CALLS: readonly (readonly [Raw, readonly string[]])[] = [
  [{ kind: 'tool', name: "'work'", arguments: "{'v': v}" }, ['result', 'failed', 'blocked']],
  [
    { kind: 'workflow', name: "'flow'", input: "'the items'" },
    ['result', 'failed', 'withdrawn', 'blocked'],
  ],
  [{ kind: 'extend', point: 'p', side: 'before', object: "{'w': w}" }, ['passed', 'vetoed']],
  [{ kind: 'extend', point: 'p', side: 'after', object: '{}' }, ['passed']],
  [{ kind: 'choice' }, ['evaluated']],
]
const MAPS: readonly (readonly [Raw, readonly string[]])[] = [
  [{ kind: 'map', join: 'settle' }, ['done']],
  [{ kind: 'map', join: 'first' }, ['won', 'none']],
]

function nodeArb(index: number, count: number, depth: number): fc.Arbitrary<Raw> {
  return fc.constantFrom(...CALLS, ...(depth < 2 ? MAPS : [])).chain(([fields, outcomes]) => {
    const exits = fc.tuple(
      ...outcomes.map((_, at) => exitArb(index, count, at === 0 ? index + 1 : null)),
    )
    const map =
      fields['kind'] === 'map'
        ? fc.record({
            over: fc.constantFrom('[]', '[1]', '[1, 2]', '[1, 2, 3]', '[v, v + 1]'),
            limit: fc.constantFrom(1, 2, null),
            body: regionArb(depth + 1),
          })
        : fc.constant({})
    return fc.tuple(exits, map).map(([read, more]) => ({
      ...fields,
      ...more,
      exits: Object.fromEntries(outcomes.map((outcome, at) => [outcome, read[at]])),
    }))
  })
}

/** A graph the check accepts, built to exercise what the engine does with exits, bounds, variables and maps. */
export function regionArb(depth = 0): fc.Arbitrary<Raw> {
  const ends =
    depth === 0
      ? { end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } } }
      : {
          end: {
            kind: 'choice',
            exits: { evaluated: [{ when: 'v % 2 == 0', to: 'good' }, { to: 'bad' }] },
          },
          good: { kind: 'return', value: 'v + item' },
          bad: { kind: 'raise', reason: 'w' },
        }
  return fc.integer({ min: 1, max: 4 }).chain(count =>
    fc
      .tuple(...Array.from({ length: count }, (_, index) => nodeArb(index, count, depth)))
      .map(nodes => ({
        start: 'n0',
        vars: { v: 0, w: null },
        nodes: {
          ...Object.fromEntries(nodes.map((node, index) => [name(index, count), node])),
          ...ends,
        },
      })),
  )
}

export const picksArb = fc.array(fc.nat(), { minLength: 30, maxLength: 30 })
