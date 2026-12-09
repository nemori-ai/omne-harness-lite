import {
  LOOP_DEFINITION_CATALOG,
  parseLoopGraph,
  type LoopGraph,
  type LoopRegionStanding,
} from '@omne-harness/agent-contract'
import type { LoopEngineCall } from '../../src/graph-engine/index.ts'
import type { Asked, Bounds, ModelState } from './reference-model.ts'

export function graphOf(raw: unknown): LoopGraph {
  const parsed = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure, null, 2))
  return parsed.ok
}

const call = (result: unknown, otherwise: unknown) => ({
  kind: 'tool',
  name: "'work'",
  exits: { result, failed: otherwise, blocked: otherwise },
})

/** The graph the model takes: P, a map over 1..n of A then B with a bounded way back, S, then the end. */
export function representative({ n, l, m, join }: Bounds): LoopGraph {
  const again = m === 0 ? { to: 'bad' } : { to: 'A', back: { max: m, exhausted: 'bad' } }
  return graphOf({
    start: 'P',
    nodes: {
      P: call({ to: 'map' }, { to: 'failed' }),
      map: {
        kind: 'map',
        over: `[${Array.from({ length: n }, (_, at) => at + 1).join(', ')}]`,
        join,
        limit: l,
        body: {
          start: 'A',
          nodes: {
            A: call({ to: 'B' }, { to: 'bad' }),
            B: call({ to: 'good' }, again),
            good: { kind: 'return', value: 'item' },
            bad: { kind: 'raise' },
          },
        },
        exits: join === 'settle' ? { done: { to: 'S' } } : { won: { to: 'S' }, none: { to: 'S' } },
      },
      S: call({ to: 'F' }, { to: 'failed' }),
      F: { kind: 'finish', exits: { vetoed: { to: 'F', back: 'budget' } } },
      failed: { kind: 'fail', reason: "'failed'" },
    },
  })
}

/** The calls of the engine as the model names them: a withdrawal is C of the item whose call it withdraws. */
export function askedOf(calls: readonly LoopEngineCall[]): Asked[] {
  const itemOf = ({ place }: LoopEngineCall) => (place.shares[0]?.share ?? -1) + 1
  return calls
    .filter(({ place }) => place.node !== 'failed')
    .map(each =>
      each.ask.kind === 'withdraw'
        ? ['C', itemOf(calls[each.ask.of - 1]!)]
        : [each.place.node, itemOf(each)],
    )
}

/** What the model would have for the standing of the engine, while the map is where the top stands. */
export function modelOf(
  { n, join }: Bounds,
  standing: LoopRegionStanding,
): Pick<ModelState, 'top'> & Partial<ModelState> {
  if (standing.shares === null) return { top: standing.node }
  const inst: Record<number, string> = {}
  const round: Record<number, number> = {}
  standing.shares.forEach((share, at) => {
    const item = at + 1
    if (typeof share === 'string') {
      inst[item] = { unopened: 'idle', returned: 'ok', raised: 'fail', withdrawn: 'cancelled' }[
        share
      ]
      return
    }
    inst[item] = share.withdrawn ? 'X' : share.node
    round[item] = share.walked.find(({ node }) => node === 'B')?.times ?? 0
  })
  const won = standing.shares.indexOf('returned') + 1
  const started = standing.shares.filter(share => share !== 'unopened').length
  const winner = join === 'first' ? won : 0
  return { top: 'map', inst, round, won: winner, next: winner > 0 ? n + 1 : started + 1 }
}
