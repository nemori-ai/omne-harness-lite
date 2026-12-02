import {
  LOOP_DEFINITION_CATALOG,
  NEEDS_COMPACTION,
  parseLoopGraph,
  type Failure,
  type LoopData,
  type LoopDefinition,
  type LoopGraph,
  type LoopPrograms,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  start,
  step,
  type LoopBudget,
  type LoopEngineCall,
  type LoopEngineState,
} from '../graph-engine/index.ts'
import { wake, type AskedCall, type Wake, type WakeInput } from './replay.ts'
import { differs, isRecord, requestOf, type ScriptRequest } from './script.ts'

/** What the decider hears of a model call Model authoritatively never took, once the execution only closes. */
export const MODEL_NOT_TAKEN = 'the model took no call'

const said = (heard: LoopData, key: string) => (isRecord(heard) ? heard[key] : undefined)

function modelOutcome(heard: LoopData): string {
  const blocked = said(heard, 'blocked')
  if (blocked !== undefined) return blocked === NEEDS_COMPACTION ? 'needs_compaction' : 'blocked'
  if (said(heard, 'rejected') !== undefined) return 'rejected'
  if (said(heard, 'lost') === true) return 'lost'
  if (said(heard, 'ok') === true) return 'reply'
  if (said(heard, 'interrupted') === true) return 'interrupted'
  return said(heard, 'text') === MODEL_NOT_TAKEN ? 'not_taken' : 'no_reply'
}

function toolOutcome(heard: LoopData): string {
  if (said(heard, 'blocked') !== undefined) return 'blocked'
  return said(heard, 'ok') === true ? 'result' : 'failed'
}

const vetoedOr = (heard: LoopData, otherwise: string) =>
  said(heard, 'veto') === undefined ? otherwise : 'vetoed'

/** The outcome of a node that the answer the record fed its call amounts to. */
export function outcomeOf(entry: string, heard: LoopData): string {
  switch (entry) {
    case 'take':
      return 'taken'
    case 'model':
      return modelOutcome(heard)
    case 'tool':
      return toolOutcome(heard)
    case 'extend':
      return vetoedOr(heard, 'passed')
    case 'act':
    case 'compact':
      return 'done'
    default:
      return 'vetoed'
  }
}

type Fields = Readonly<Record<string, LoopData>>
const ARGUMENTS: Readonly<Record<string, (request: Fields) => LoopData>> = {
  take: ({ wait }) => (wait === true ? { wait } : null),
  act: ({ actions = null }) => ({ ids: actions }),
  tool: ({ name = null, arguments: given = null }) => ({ name, arguments: given }),
  extend: ({ point = null, object = null }) => ({ point, object }),
  finish: ({ reply = null }) => reply,
  fail: ({ reason = null, cause }) => (cause === undefined ? reason : { reason, cause }),
}

/** The request a call of the engine is to the driver, or why the driver has no such request. */
export function requestFor({ call, ask }: LoopEngineCall): ScriptRequest | string {
  if (ask.kind === 'withdraw')
    return `the driver cannot withdraw call ${String(ask.of)} for a loop yet`
  const argument = ARGUMENTS[ask.entry]?.(ask.request) ?? null
  const request = requestOf({ ordinal: call, entry: ask.entry, argument })
  return typeof request === 'object' && request.kind === 'fail'
    ? { ...request, vetoable: ask.request['vetoable'] === true }
    : request
}

type Recorded = Pick<LoopRecordView, 'fed' | 'calls'>

const located = (...parts: readonly (string | null)[]) =>
  parts.filter(part => part !== null).join(': ')

/** The graph engine as the decider of one drive: it folds what the record fed on from where the last wake left it. */
export class GraphDecider {
  private readonly graph: LoopGraph
  private readonly budget: LoopBudget
  private state: LoopEngineState
  private readonly calls: LoopEngineCall[]
  private fed = 0
  private matched = 0

  constructor(graph: LoopGraph, budget: LoopBudget) {
    const begun = start(graph, budget)
    this.graph = graph
    this.budget = budget
    this.state = begun.state
    this.calls = [...begun.calls]
  }

  wake(view: Recorded, answers: Pick<ReadonlyMap<number, LoopData>, 'get'>): Wake {
    for (; this.state.fault === null && this.fed < view.fed.length; this.fed += 1) {
      const call = view.fed[this.fed]!
      const asked = this.calls[call - 1]
      const heard = answers.get(call)
      if (asked === undefined)
        return { kind: 'diverged', call, reason: 'the record answers a call not asked' }
      if (heard === undefined) throw new TypeError(`the record feeds call ${call} with no answer`)
      const outcome = asked.ask.kind === 'node' ? outcomeOf(asked.ask.entry, heard) : 'withdrawn'
      const next = step(this.graph, this.state, { call, outcome, data: heard }, this.budget)
      if ('failure' in next) return { kind: 'diverged', call, reason: next.failure.reason }
      this.state = next.ok.state
      this.calls.push(...next.ok.calls)
    }
    return this.asked(view)
  }

  // A call within the record must be the recorded one; a call beyond it is asked now.
  private asked(view: Recorded): Wake {
    const { fault } = this.state
    const requests = this.calls.slice(this.matched).map(requestFor)
    if (fault?.kind === 'evaluation') {
      const reason = located(fault.place.node, fault.exit, fault.source, fault.reason)
      requests.push({ kind: 'fail', reason, cannotFit: false, vetoable: false })
    }
    const asked: AskedCall[] = []
    for (const [at, request] of requests.entries()) {
      const call = this.matched + at + 1
      if (typeof request === 'string') return { kind: 'diverged', call, reason: request }
      const recorded = view.calls[call - 1]
      const reason = recorded === undefined ? null : differs(request, recorded)
      if (reason !== null) return { kind: 'diverged', call, reason }
      if (recorded === undefined) asked.push({ call, request })
    }
    this.matched = Math.min(this.calls.length, view.calls.length)
    if (fault?.kind === 'transitions') return { kind: 'exceeded', diagnostic: fault.reason }
    return asked.length > 0 ? { kind: 'asked', calls: asked } : { kind: 'waiting' }
  }
}

export function graphDecider(raw: LoopData, budget: LoopBudget): GraphDecider {
  const parsed = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  if ('ok' in parsed) return new GraphDecider(parsed.ok, budget)
  const found = parsed.failure.map(({ node, exit, reason }) => located(node, exit, reason))
  throw new TypeError(`the loop's graph does not pass its check: ${found.join('; ')}`)
}

type Asking<P> = Omit<WakeInput<P>, 'source'>
export type Decider<P> = (asking: Asking<P>) => Promise<Outcome<Wake, Failure>>

/** How a drive wakes its decider: the graph engine for a loop written as a graph, which passed its check before; else its script. */
export function deciderOf<P>(
  loop: LoopDefinition,
  programs: LoopPrograms<P>,
  transitions: number,
): Decider<P> {
  const { graph, source } = loop
  if (graph === undefined) return asking => wake(programs, { ...asking, source })
  const decider = graphDecider(graph, { transitions })
  return async ({ view, answers }) => succeed(decider.wake(view, answers))
}
