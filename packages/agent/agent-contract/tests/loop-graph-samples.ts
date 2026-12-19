import {
  LOOP_DEFINITION_CATALOG,
  parseLoopGraph,
  type LoopGraph,
  type LoopGraphProblem,
  type LoopNodeCatalog,
} from '@omne-harness/agent-contract'

type Raw = Record<string, any>

/** A conversation loop that follows every rule: take, ask the model, act on what it proposes. */
export const conversing = (): Raw => ({
  start: 'take',
  vars: { progression: null, reply: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { set: { progression: 'answer.progression' }, to: 'model' } },
    },
    model: {
      kind: 'model',
      exits: {
        reply: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          { when: "progression == 'continue'", to: 'take', back: 'budget' },
          { to: 'finish' },
        ],
        truncated: [
          { when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' },
          { to: 'take', back: 'budget' },
        ],
        interrupted: { to: 'finish' },
        no_reply: { to: 'finish' },
        not_taken: { to: 'finish' },
        rejected: { to: 'take', back: { max: 3, exhausted: 'fail' } },
        needs_compaction: { to: 'fail' },
        lost: { to: 'take', back: 'budget' },
        blocked: { to: 'fail' },
      },
    },
    act: {
      kind: 'act',
      actions: 'reply.actions.map(a, a.id)',
      exits: { done: { to: 'take', back: 'budget' } },
    },
    finish: { kind: 'finish', exits: { vetoed: { to: 'take', back: 'budget' } } },
    fail: { kind: 'fail', reason: "'stopped'" },
  },
})

/** A loop that fans a list out to a sub-region per item and settles them all. */
export const fanning = (): Raw => ({
  start: 'each',
  vars: { items: [1, 2], results: [] },
  nodes: {
    each: {
      kind: 'map',
      over: 'items',
      join: 'settle',
      limit: 2,
      body: {
        start: 'read',
        vars: { got: null },
        nodes: {
          read: {
            kind: 'tool',
            name: "'read_file'",
            arguments: "{'line': item, 'at': index}",
            exits: {
              result: { set: { got: 'answer' }, to: 'ok' },
              failed: { to: 'bad' },
              blocked: { to: 'bad' },
            },
          },
          ok: { kind: 'return', value: 'got' },
          bad: { kind: 'raise', reason: "'not read'" },
        },
      },
      exits: { done: { set: { results: 'answer.results' }, to: 'finish' } },
    },
    finish: { kind: 'finish', exits: { vetoed: { to: 'finish', back: 'budget' } } },
  },
})

export type Found = Pick<LoopGraphProblem, 'code' | 'path' | 'node' | 'exit'>

/** Where the check found each problem: nothing when the graph follows every rule. */
export function problemsOf(
  raw: unknown,
  catalog: LoopNodeCatalog = LOOP_DEFINITION_CATALOG,
): Found[] {
  const parsed = parseLoopGraph(raw, catalog)
  return 'ok' in parsed
    ? []
    : parsed.failure.map(({ code, path, node, exit }) => ({ code, path, node, exit }))
}

export function graphOf(
  raw: unknown,
  catalog: LoopNodeCatalog = LOOP_DEFINITION_CATALOG,
): LoopGraph {
  const parsed = parseLoopGraph(raw, catalog)
  if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure, null, 2))
  return parsed.ok
}

export const at = (
  code: string,
  node: string | null,
  exit: string | null = null,
  path: string[] = [],
): Found => ({ code, path, node, exit }) as Found
