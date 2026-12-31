import {
  LOOP_DEFINITION_CATALOG,
  NEEDS_COMPACTION,
  parseLoopGraph,
  unattendedLoopGraph,
  type ExecutionRevision,
  type LoopAttendance,
  type LoopData,
  type LoopDetachedStanding,
  type LoopFinalStanding,
  type LoopGraph,
  type LoopRecordView,
  type LoopStood,
} from '@omne-harness/agent-contract'
import {
  exitCounts,
  finalStanding,
  nodePath,
  standing,
  start,
  step,
  type LoopBudget,
  type LoopEngineCall,
  type LoopEngineState,
} from '../graph-engine/index.ts'
import {
  differs,
  isRecord,
  requestOf,
  type AskedCall,
  type LoopRequest,
  type Wake,
} from './loop-request.ts'

/** What the decider hears of a model call Model authoritatively never took, once the execution only closes. */
export const MODEL_NOT_TAKEN = 'the model took no call'

const said = (heard: LoopData, key: string) => (isRecord(heard) ? heard[key] : undefined)

function modelOutcome(heard: LoopData): string {
  const blocked = said(heard, 'blocked')
  if (blocked !== undefined) return blocked === NEEDS_COMPACTION ? 'needs_compaction' : 'blocked'
  if (said(heard, 'rejected') !== undefined) return 'rejected'
  if (said(heard, 'lost') === true) return 'lost'
  if (said(heard, 'truncated') === true) return 'truncated'
  if (said(heard, 'ok') === true) return 'reply'
  if (said(heard, 'interrupted') === true) return 'interrupted'
  return said(heard, 'text') === MODEL_NOT_TAKEN ? 'not_taken' : 'no_reply'
}

const DONE = new Map([
  ['tool', 'result'],
  ['code', 'result'],
  ['chat', 'reply'],
  ['generate', 'made'],
  ['embed', 'placed'],
  ['rerank', 'ranked'],
  ['media', 'result'],
  ['live_open', 'opened'],
])

function answered(heard: LoopData, done: string): string {
  if (said(heard, 'blocked') !== undefined) return 'blocked'
  return said(heard, 'ok') === true ? done : 'failed'
}

function decided(heard: LoopData): string {
  if (said(heard, 'refused') === true) return 'refused'
  const choice = said(heard, 'choice')
  return answered(heard, typeof choice === 'string' ? choice : 'failed')
}

const delegated = (done: string) => (heard: LoopData) =>
  said(heard, 'withdrawn') === true ? 'withdrawn' : answered(heard, done)

const vetoedOr = (heard: LoopData, otherwise: string) =>
  said(heard, 'veto') === undefined ? otherwise : 'vetoed'

const contextRead = (heard: LoopData) =>
  said(heard, 'refused') !== undefined
    ? 'refused'
    : said(heard, 'unavailable') !== undefined
      ? 'unavailable'
      : 'read'

const SELECTED = new Map([
  ...['selected', 'unchanged', 'cleared'].map(said => [said, 'selected'] as const),
  ...['refused', 'unfit', 'not-permitted'].map(said => [said, 'refused'] as const),
  ['unavailable', 'unavailable'],
])

function selectedLoop(heard: LoopData): string {
  if (said(heard, 'blocked') !== undefined) return 'blocked'
  const outcome = said(said(heard, 'data') ?? null, 'outcome')
  const known = typeof outcome === 'string' ? SELECTED.get(outcome) : undefined
  return said(heard, 'ok') === true && known !== undefined ? known : 'unknown'
}

const saidOf = (ends: readonly string[]) => (heard: LoopData) =>
  ends.find(end => said(heard, end) !== undefined) ?? 'unavailable'

const ENDS = new Map<string, (heard: LoopData) => string>([
  ...[...DONE].map(([entry, done]) => [entry, (heard: LoopData) => answered(heard, done)] as const),
  ['take', heard => (said(heard, 'unreachable') === true ? 'unreachable' : 'taken')],
  ['model', modelOutcome],
  ['decide', decided],
  ['agent', delegated('report')],
  ['workflow', delegated('result')],
  ['select_loop', selectedLoop],
  ['extend', heard => vetoedOr(heard, 'passed')],
  ['act', () => 'done'],
  ['compact', () => 'done'],
  ['runtime_context', contextRead],
  ['live_say', saidOf(['taken', 'seen', 'refused', 'unavailable'])],
  ['live_end', saidOf(['requested', 'settled', 'unavailable'])],
  ['live_relay', heard => (said(heard, 'refused') === undefined ? 'given' : 'refused')],
])

/** The outcome of a node that the answer the record fed its call amounts to. */
export function outcomeOf(entry: string, heard: LoopData): string {
  if (said(heard, 'backgrounded') !== undefined) return 'backgrounded'
  return ENDS.get(entry)?.(heard) ?? 'vetoed'
}

const located = (...parts: readonly (string | null)[]) =>
  parts.filter(part => part !== null).join(': ')
const failing = (...where: readonly (string | null)[]): LoopRequest => {
  return { kind: 'fail', reason: located(...where), cannotFit: false, vetoable: false }
}

/** The request a call of the engine is to the driver; one the driver cannot make is a failure that says why. */
export function requestFor({ place, ask }: LoopEngineCall): LoopRequest {
  if (ask.kind === 'withdraw') return { kind: 'withdraw', of: ask.of }
  const request = requestOf(ask.entry, ask.request)
  return typeof request === 'string' ? failing(place.node, request) : request
}

export type LoopFolded = Pick<LoopRecordView, 'fed' | 'calls'> &
  Readonly<{ revision: ExecutionRevision }>

/** The graph engine as the decider of one drive: it folds what the record fed on from where the last wake left it. */
export class GraphDecider {
  private readonly graph: LoopGraph
  private readonly budget: LoopBudget
  private state: LoopEngineState
  private readonly calls: LoopEngineCall[]
  private fed = 0
  private matched = 0
  private readonly detached = new Map<string, LoopDetachedStanding>()
  private foldedAt: ExecutionRevision | null = null
  private readonly woken: () => void

  constructor(graph: LoopGraph, budget: LoopBudget, woken: () => void = () => {}) {
    const begun = start(graph, budget)
    this.graph = graph
    this.budget = budget
    this.woken = woken
    this.state = begun.state
    this.calls = [...begun.calls]
  }

  wake(view: LoopFolded, answers: Pick<ReadonlyMap<number, LoopData>, 'get'>): Wake {
    try {
      return this.fold(view, answers)
    } finally {
      this.woken()
    }
  }

  private fold(view: LoopFolded, answers: Pick<ReadonlyMap<number, LoopData>, 'get'>): Wake {
    this.foldedAt = null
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
      this.follow(asked, call, heard)
    }
    this.foldedAt = view.revision
    return this.asked(view)
  }

  standingAfter(
    view: LoopFolded,
    answers: Pick<ReadonlyMap<number, LoopData>, 'get'>,
  ): LoopFinalStanding {
    this.wake(view, answers)
    return finalStanding(this.graph, this.state)
  }

  nodeOf(call: number): string | null {
    const asked = this.calls[call - 1]
    return asked === undefined ? null : nodePath(asked.place)
  }

  standing(): LoopStood | null {
    const revision = this.foldedAt
    if (revision === null) return null
    const root = standing(this.graph, this.state)
    const exits = exitCounts(this.graph, this.state)
    return { revision, root, detached: [...this.detached.values()], exits }
  }

  private follow(asked: LoopEngineCall, call: number, heard: LoopData): void {
    const node = nodePath(asked.place)
    this.detach(node, call, said(heard, 'backgrounded') ?? null)
    const outcomes = said(heard, 'outcomes')
    if (Array.isArray(outcomes))
      for (const one of outcomes)
        if (said(one, 'kind') === 'background') this.detach(node, call, one)
    const inputs = said(heard, 'inputs')
    if (!Array.isArray(inputs)) return
    for (const input of inputs)
      this.detached.delete(String(said(said(input, 'background') ?? null, 'call')))
  }

  private detach(node: string, call: number, went: LoopData): void {
    const reference = said(went, 'call')
    const session = said(went, 'session')
    if (typeof reference === 'string')
      this.detached.set(reference, {
        node,
        call,
        reference,
        ...(typeof session === 'string' ? { session } : {}),
      })
  }

  // A call within the record must be the recorded one; a call beyond it is asked now.
  private asked(view: LoopFolded): Wake {
    const { fault } = this.state
    const requests = this.calls.slice(this.matched).map(requestFor)
    if (fault?.kind === 'evaluation')
      requests.push(failing(fault.place.node, fault.exit, fault.source, fault.reason))
    const asked: AskedCall[] = []
    for (const [at, request] of requests.entries()) {
      const call = this.matched + at + 1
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

/** The graph an execution runs on this written one; where nobody attends, the graph derived from it that waits for no person. */
export function runGraph(raw: LoopData, attendance: LoopAttendance): LoopGraph {
  const parsed = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  if ('ok' in parsed)
    return attendance === 'unattended' ? unattendedLoopGraph(parsed.ok) : parsed.ok
  const found = parsed.failure.map(({ node, exit, reason }) => located(node, exit, reason))
  throw new TypeError(`the loop's graph does not pass its check: ${found.join('; ')}`)
}

export function graphDecider(
  raw: LoopData,
  budget: LoopBudget,
  attendance: LoopAttendance,
  woken?: () => void,
): GraphDecider {
  return new GraphDecider(runGraph(raw, attendance), budget, woken)
}
