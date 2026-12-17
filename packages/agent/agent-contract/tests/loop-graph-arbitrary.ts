import fc from 'fast-check'
import type { LoopNode, LoopRegion } from '@omne-harness/agent-contract'

export type Raw = Record<string, any>

// What each kind is answered with, written out from the node table of the spec: the check must agree.
type Shape = Readonly<{ fields: Raw; outcomes: readonly string[] }>
const ANYWHERE: readonly Shape[] = [
  { fields: { kind: 'tool', name: "'read'" }, outcomes: ['result', 'failed', 'blocked'] },
  {
    fields: { kind: 'tool', name: "'build'", detach: true },
    outcomes: ['backgrounded', 'failed', 'blocked'],
  },
  { fields: { kind: 'choice' }, outcomes: ['evaluated'] },
  {
    fields: { kind: 'extend', point: 'p', side: 'before', object: '{}' },
    outcomes: ['passed', 'vetoed'],
  },
  { fields: { kind: 'extend', point: 'p', side: 'after', object: '{}' }, outcomes: ['passed'] },
]
const TOP: readonly Shape[] = [
  ...ANYWHERE,
  { fields: { kind: 'take' }, outcomes: ['taken'] },
  { fields: { kind: 'take', wait: true }, outcomes: ['taken', 'nobody'] },
  { fields: { kind: 'take', wait: ['s1', 's2'], most: 2 }, outcomes: ['taken', 'unreachable'] },
  { fields: { kind: 'act', actions: '[]' }, outcomes: ['done'] },
  { fields: { kind: 'compact' }, outcomes: ['done'] },
  { fields: { kind: 'finish' }, outcomes: ['vetoed'] },
  { fields: { kind: 'fail', reason: "'r'", vetoable: true }, outcomes: ['vetoed'] },
  {
    fields: { kind: 'model' },
    outcomes: [
      'reply',
      'truncated',
      'interrupted',
      'no_reply',
      'not_taken',
      'rejected',
      'needs_compaction',
      'lost',
      'blocked',
    ],
  },
]
const MAPS: readonly Shape[] = [
  { fields: { kind: 'map', over: '[1, 2]', join: 'settle' }, outcomes: ['done'] },
  { fields: { kind: 'map', over: '[1, 2]', join: 'first', limit: 1 }, outcomes: ['won', 'none'] },
]

/** The outcomes the node table gives a node written this way. */
export function outcomesOf(raw: Raw): readonly string[] {
  const shape = [...TOP, ...MAPS].find(({ fields }) =>
    ['kind', 'wait', 'side', 'vetoable', 'join', 'detach'].every(
      name => JSON.stringify(fields[name]) === JSON.stringify(raw[name]),
    ),
  )
  if (shape === undefined) throw new Error(`no shape for ${JSON.stringify(raw)}`)
  return shape.outcomes
}

export const nodeName = (index: number, count: number) =>
  index >= count ? 'end' : `n${String(index)}`
/** The index a node name stands for; the end counts as past every other. */
export const nodeIndex = (name: string) => (name === 'end' ? Infinity : Number(name.slice(1)))

// A route back (to this node or an earlier one) always carries a bound, and a used-up count goes forward:
// so the routes without a bound only go forward and cannot close a cycle.
function routeArb(index: number, count: number, forced: number | null): fc.Arbitrary<Raw> {
  return fc
    .record({
      target: forced === null ? fc.nat({ max: count }) : fc.constant(forced),
      bound: fc.constantFrom('budget', 'count', 'none'),
      after: fc.integer({ min: index + 1, max: count }),
      max: fc.integer({ min: 1, max: 3 }),
      sets: fc.boolean(),
    })
    .map(({ target, bound, after, max, sets }) => {
      const counted = { max, exhausted: nodeName(after, count) }
      const back =
        bound === 'count' ? counted : bound === 'budget' || target <= index ? 'budget' : undefined
      return {
        to: nodeName(target, count),
        ...(sets ? { set: { v: 'v + 1' } } : {}),
        ...(back === undefined ? {} : { back }),
      }
    })
}

function exitArb(index: number, count: number, forced: number | null): fc.Arbitrary<unknown> {
  return fc
    .tuple(fc.array(routeArb(index, count, null), { maxLength: 2 }), routeArb(index, count, forced))
    .map(([guarded, otherwise]) =>
      guarded.length === 0
        ? otherwise
        : [...guarded.map(route => ({ when: 'v > 0', ...route })), otherwise],
    )
}

function nodeArb(index: number, count: number, depth: number): fc.Arbitrary<Raw> {
  const shapes = [...(depth === 0 ? TOP : ANYWHERE), ...(depth < 2 ? MAPS : [])]
  return fc.constantFrom(...shapes).chain(({ fields, outcomes }) => {
    // The first outcome always has a route to the next node, so every node is reached.
    const exits = fc.tuple(
      ...outcomes.map((_, at) => exitArb(index, count, at === 0 ? index + 1 : null)),
    )
    const body = fields['kind'] === 'map' ? regionArb(depth + 1) : fc.constant(undefined)
    return fc.tuple(exits, body).map(([read, region]) => ({
      ...fields,
      ...(region === undefined ? {} : { body: region }),
      exits: Object.fromEntries(outcomes.map((outcome, at) => [outcome, read[at]])),
    }))
  })
}

/** A region that follows every rule by the way it is built. */
export function regionArb(depth = 0): fc.Arbitrary<Raw> {
  const end = depth === 0 ? { kind: 'fail', reason: "'r'" } : { kind: 'return', value: 'v' }
  return fc.integer({ min: 1, max: 4 }).chain(count =>
    fc
      .tuple(...Array.from({ length: count }, (_, index) => nodeArb(index, count, depth)))
      .map(nodes => ({
        start: 'n0',
        vars: { v: 0 },
        nodes: {
          ...Object.fromEntries(nodes.map((node, index) => [nodeName(index, count), node])),
          end,
        },
      })),
  )
}

/** Every region of a graph, the top one first. */
export function regionsOf(region: LoopRegion): LoopRegion[] {
  return [
    region,
    ...Object.values(region.nodes).flatMap(node =>
      node.kind === 'map' ? regionsOf(node.body) : [],
    ),
  ]
}

/** Whether the node waits for a person, read off the node itself. */
export const waitsForPerson = (node: LoopNode) =>
  node.kind === 'call' &&
  node.entry === 'take' &&
  node.request['wait']?.form === 'literal' &&
  node.request['wait'].value === true
