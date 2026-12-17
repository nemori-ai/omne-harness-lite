import type { LoopPointDeclaration } from './loop-definition.ts'
import type { LoopData, LoopFinalStanding } from './loop-record.ts'

/** The standing of a finished entry a test writes by hand: nothing walked. */
export const NO_STANDING: LoopFinalStanding = Object.freeze({ exits: [], shares: [], stopped: [] })

/** The point a graph of a test hands what a node answered to: nothing may act there, the record keeps the object. */
export const HEARD_POINT: LoopPointDeclaration = Object.freeze({
  name: 'heard',
  side: 'after',
  shape: {},
  allows: [],
  rewritable: [],
})
const HEAR = { kind: 'extend', point: 'heard', side: 'after', object: '{"value": heard}' } as const

export const hearThen = (to: string): LoopData => ({ ...HEAR, exits: { passed: { to } } })

/** One step of a graph a test writes: a node of the catalog with the fields it takes as plain values. `hear` hands the answer of the step before it to the point `heard`; `if-actions` walks its steps only when the last model reply proposed actions. */
export type LoopStep =
  | 'take'
  | 'hear'
  | 'model'
  | 'act'
  | 'compact'
  | readonly ['tool', name: string, argument?: LoopData]
  | readonly ['extend', point: string, object: LoopData, side?: 'before' | 'after']
  | readonly ['if-actions', ...LoopStep[]]

type Node = Readonly<Record<string, LoopData>>
const again = { to: 'model', back: 'budget' } as const
const written = (value: LoopData): string => JSON.stringify(value)
const ACTED = 'reply.actions.map(action, action.id)'
const PROPOSED = 'has(reply.actions) && size(reply.actions) > 0'
const MODEL_OUTCOMES = [
  'reply',
  'truncated',
  'interrupted',
  'no_reply',
  'not_taken',
  'rejected',
  'needs_compaction',
  'lost',
  'blocked',
] as const

function fieldsOf(step: Exclude<LoopStep, readonly ['if-actions', ...LoopStep[]]>): Node {
  if (step === 'act') return { kind: 'act', actions: ACTED }
  if (step === 'hear') return HEAR
  if (typeof step === 'string') return { kind: step }
  if (step[0] === 'tool')
    return { kind: 'tool', name: written(step[1]), arguments: written(step[2] ?? null) }
  return { kind: 'extend', point: step[1], side: step[3] ?? 'before', object: written(step[2]) }
}

function outcomesOf(step: LoopStep): readonly string[] {
  if (step === 'take') return ['taken']
  if (step === 'hear') return ['passed']
  if (step === 'model') return MODEL_OUTCOMES
  if (step === 'act' || step === 'compact') return ['done']
  if (step[0] === 'tool') return ['result', 'failed', 'blocked']
  return (step[3] ?? 'before') === 'before' ? ['passed', 'vetoed'] : ['passed']
}

export type LoopEnd =
  | Readonly<{ finish?: string }>
  | Readonly<{ reply: string }>
  | Readonly<{ fail: string }>

function endOf(end: LoopEnd): Node {
  if ('fail' in end) return { kind: 'fail', reason: written(end.fail) }
  const exits = { vetoed: { to: 'end', back: 'budget' } }
  if ('reply' in end) return { kind: 'finish', reply: end.reply, exits }
  return end.finish === undefined
    ? { kind: 'finish', exits }
    : { kind: 'finish', reply: written(end.finish), exits }
}

type Walk = Readonly<{ start: string; nodes: readonly (readonly [string, Node])[] }>

function walk(steps: readonly LoopStep[], after: string, prefix: string): Walk {
  const names = steps.map((_, at) => `${prefix}${String(at + 1)}`)
  const nodes = steps.flatMap((step, at): Walk['nodes'] => {
    const name = names[at] ?? after
    const to = names[at + 1] ?? after
    if (typeof step !== 'string' && step[0] === 'if-actions') {
      const inner = walk(step.slice(1) as LoopStep[], to, `${name}_`)
      const evaluated = [{ when: PROPOSED, to: inner.start }, { to }]
      return [[name, { kind: 'choice', exits: { evaluated } }], ...inner.nodes]
    }
    const kept = step === 'hear' ? {} : { heard: 'answer' }
    const leave = { to, set: step === 'model' ? { ...kept, reply: 'answer' } : kept }
    const exits = Object.fromEntries(outcomesOf(step).map(outcome => [outcome, leave]))
    return [[name, { ...fieldsOf(step), exits }]]
  })
  return { start: names[0] ?? after, nodes }
}

const VARS = { reply: null, heard: null }

/** A graph that walks its steps in their order whatever each answers, then ends: `act` runs what the last model reply proposed. */
export function straightLoop(steps: readonly LoopStep[], end: LoopEnd = {}): LoopData {
  const { start, nodes } = walk(steps, 'end', 'step_')
  return { start, vars: VARS, nodes: { ...Object.fromEntries(nodes), end: endOf(end) } } as LoopData
}

type React = LoopEnd &
  Readonly<{ compaction?: boolean; hear?: 'act' | 'all'; after?: readonly LoopStep[] }>

/** The ReAct graph: take, then ask the model and run what it proposes until a reply proposes nothing, then walk `after` and end. `compaction` compacts when the model asks for it; `hear` hands the answers of `act`, or of every node of the loop, to the point `heard`. */
export function reactLoop(options: React = {}): LoopData {
  const { compaction = false, hear } = options
  const tail = walk(options.after ?? [], 'end', 'then_')
  const out = { to: tail.start }
  const heardThen = (via: string) => ({ to: via, set: { heard: 'answer' } })
  const acting = [{ when: 'size(answer.actions) > 0', set: { reply: 'answer' }, to: 'act' }, out]
  const exits =
    hear === 'all'
      ? Object.fromEntries(
          MODEL_OUTCOMES.map(each => [
            each,
            { to: 'hear_model', set: { heard: 'answer', reply: 'answer' } },
          ]),
        )
      : {
          ...Object.fromEntries(MODEL_OUTCOMES.map(each => [each, out])),
          reply: acting,
          truncated: [acting[0], again],
          needs_compaction: compaction ? { to: 'compact' } : out,
        }
  const route = [
    ...(compaction
      ? [{ when: "has(reply.blocked) && reply.blocked == 'needs-compaction'", to: 'compact' }]
      : []),
    { when: PROPOSED, to: 'act' },
    out,
  ]
  return {
    start: 'take',
    vars: VARS,
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'model' } } },
      model: { kind: 'model', exits },
      act: {
        kind: 'act',
        actions: ACTED,
        exits: { done: hear === undefined ? again : heardThen('hear_act') },
      },
      ...(hear === undefined ? {} : { hear_act: { ...HEAR, exits: { passed: again } } }),
      ...(hear === 'all'
        ? {
            hear_model: { ...HEAR, exits: { passed: { to: 'route' } } },
            route: { kind: 'choice', exits: { evaluated: route } },
          }
        : {}),
      ...(compaction
        ? {
            compact: {
              kind: 'compact',
              exits: { done: hear === 'all' ? heardThen('hear_compact') : again },
            },
          }
        : {}),
      ...(compaction && hear === 'all'
        ? { hear_compact: { ...HEAR, exits: { passed: again } } }
        : {}),
      ...Object.fromEntries(tail.nodes),
      end: endOf(options),
    },
  } as LoopData
}
