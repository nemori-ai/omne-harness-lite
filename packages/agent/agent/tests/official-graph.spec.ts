import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  evaluateLoopExpression,
  LOOP_DEFINITION_CATALOG,
  loopExitRoutes,
  loopNodeExits,
  parseLoopGraph,
  unattendedLoopGraph,
  type LoopExit,
  type LoopGraph,
  type LoopNode,
} from '@omne-harness/agent-contract'
import { canonical } from '../src/canonical.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'

function official(): LoopGraph {
  const parsed = parseLoopGraph(OFFICIAL_GRAPH, LOOP_DEFINITION_CATALOG)
  if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure, null, 2))
  return parsed.ok
}
const exitOf = (node: LoopNode | undefined, outcome: string): LoopExit => {
  const exit = node === undefined ? undefined : new Map(loopNodeExits(node)).get(outcome)
  if (exit === undefined) throw new Error(`no exit for ${outcome}`)
  return exit
}
const again = { to: 'take', set: {}, back: { by: 'budget' } }

describe('the official loop as a graph', () => {
  it('passes the check of the catalog a loop definition is written against', () => {
    expect(parseLoopGraph(OFFICIAL_GRAPH, LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  })

  it('names its version by the digest of its graph and its points', () => {
    const { graph, points } = OFFICIAL_LOOP.definition
    const digest = createHash('sha256').update(canonical({ graph, points })).digest('hex')
    expect(OFFICIAL_LOOP.version).toBe(`sha256:${digest}`)
  })

  it('goes on to act when the reply proposes actions', () => {
    expect(exitOf(official().nodes['model'], 'reply').guarded[0]).toEqual({
      when: 'size(answer.actions) > 0',
      to: 'act',
      set: { reply: 'answer' },
      back: null,
    })
  })

  it('treats an interrupted call, no usable reply and a call not taken as a reply without actions', () => {
    const { nodes } = official()
    const { guarded, otherwise } = exitOf(nodes['model'], 'reply')
    const without = { guarded: guarded.slice(1), otherwise }

    expect(without).toEqual({
      guarded: [{ when: "progression == 'continue'", ...again }],
      otherwise: { to: 'finish', set: {}, back: null },
    })
    for (const outcome of ['interrupted', 'no_reply', 'not_taken'])
      expect(exitOf(nodes['model'], outcome)).toEqual(without)
  })

  it('takes another step after a vetoed finish, a refused reply and a lost call', () => {
    const { nodes } = official()

    expect(exitOf(nodes['finish'], 'vetoed')).toEqual({ guarded: [], otherwise: again })
    expect(exitOf(nodes['model'], 'rejected')).toEqual({ guarded: [], otherwise: again })
    expect(exitOf(nodes['model'], 'lost')).toEqual({ guarded: [], otherwise: again })
  })

  it('acts what a truncated reply sealed, or takes another step, and reaches no end before the model is asked again', () => {
    const { nodes } = official()
    expect(exitOf(nodes['model'], 'truncated')).toEqual({
      guarded: [
        { when: 'size(answer.actions) > 0', to: 'act', set: { reply: 'answer' }, back: null },
      ],
      otherwise: again,
    })
    const reached = new Set<string>()
    const walk = (name: string): void => {
      if (name === 'model' || reached.has(name)) return
      reached.add(name)
      const node = nodes[name]
      if (node === undefined) throw new Error(`no node ${name}`)
      for (const [, exit] of loopNodeExits(node))
        for (const route of [...exit.guarded, exit.otherwise]) walk(route.to)
    }
    walk('act')
    walk('take')
    const ends = [...reached].filter(name => ['finish', 'fail'].includes(nodes[name]?.kind ?? ''))
    expect(ends).toEqual([])
  })

  it('bounds every cycle by the budget of calls and none by a count', () => {
    const bounds = Object.values(official().nodes).flatMap(node =>
      loopNodeExits(node).flatMap(([, exit]) =>
        loopExitRoutes(exit).flatMap(({ back }) => back ?? []),
      ),
    )

    expect(new Set(bounds.map(bound => bound.by))).toEqual(new Set(['budget']))
  })

  it('passes through the three points it declares, each on its side', () => {
    const passes = Object.values(official().nodes).flatMap(node =>
      node.kind === 'call' && node.entry === 'extend'
        ? [{ name: node.request['point'], side: node.request['side'] }]
        : [],
    )

    expect(passes).toEqual(
      OFFICIAL_LOOP.definition.points.map(({ name, side }) => ({
        name: { form: 'literal', value: name },
        side: { form: 'literal', value: side },
      })),
    )
  })

  it('ends as cannot-fit with the reason of the veto when the pass before a compaction is vetoed', () => {
    const { nodes } = official()

    expect(exitOf(nodes['before_compaction'], 'vetoed').otherwise).toEqual({
      to: 'fail_cannot_fit',
      set: { veto: 'answer.veto' },
      back: null,
    })
    expect(nodes['fail_cannot_fit']).toMatchObject({
      request: {
        reason: { form: 'expression', source: 'veto' },
        cause: { form: 'literal', value: 'cannot-fit' },
      },
      exits: {},
    })
  })

  it('skips the batch_ready pass for a batch every action of which was denied', () => {
    const { guarded, otherwise } = exitOf(official().nodes['act'], 'done')
    const denied = { answer: { outcomes: [{ id: 'a', kind: 'denied' }] } }
    const mixed = {
      answer: {
        outcomes: [
          { id: 'a', kind: 'denied' },
          { id: 'b', kind: 'result' },
        ],
      },
    }

    expect(guarded.map(route => route.to)).toEqual(['batch_ready'])
    expect(otherwise).toEqual(again)
    expect(evaluateLoopExpression(guarded[0]!.when, denied)).toEqual({ ok: false })
    expect(evaluateLoopExpression(guarded[0]!.when, mixed)).toEqual({ ok: true })
  })

  it('waits for a person when the model call is blocked, and fails saying so when nobody can be waited for', () => {
    const attended = official()
    const unattended = unattendedLoopGraph(attended)
    const reason = unattended.nodes['fail_blocked']

    expect(exitOf(attended.nodes['model'], 'blocked').otherwise.to).toBe('wait_person')
    expect(attended.nodes['wait_person']).toMatchObject({ entry: 'take', unattended: 'nobody' })
    expect(unattended.nodes['wait_person']).toEqual({
      kind: 'choice',
      evaluated: { guarded: [], otherwise: { to: 'fail_blocked', set: {}, back: null } },
    })
    expect(
      reason?.kind === 'call' &&
        reason.request['reason']?.form === 'expression' &&
        evaluateLoopExpression(reason.request['reason'].source, {}),
    ).toEqual({ ok: 'the model call was blocked and there is nobody to wait for' })
  })
})
