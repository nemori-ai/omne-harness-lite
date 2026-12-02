import type {
  Access,
  AgentExecutionId,
  Failure,
  LoopData,
  LoopProgramCall,
  LoopProgramOutcome,
  LoopProgramRun,
  LoopPrograms,
  LoopRecordView,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { differs, endingOf, LOOP_ENTRIES, requestOf, type ScriptRequest } from './script.ts'

// One wake: the decider runs from its first line and is fed the recorded answers in their order.

export type AskedCall = Readonly<{ call: number; request: ScriptRequest }>

export type Wake =
  /** The calls asked beyond the record, in the order they were asked. */
  | Readonly<{ kind: 'asked'; calls: readonly AskedCall[] }>
  /** Every recorded answer is delivered and nothing new is asked: the decider waits on open calls. */
  | Readonly<{ kind: 'waiting' }>
  /** The decider asked something else than the record holds at this call. */
  | Readonly<{ kind: 'diverged'; call: number; reason: string }>
  | Readonly<{ kind: 'exceeded'; diagnostic: string }>

export type WakeInput<P> = Access<P> &
  Readonly<{
    execution: AgentExecutionId
    source: string
    view: LoopRecordView
    /** The answer of every fed call. */
    answers: ReadonlyMap<number, LoopData>
  }>

class Replay {
  private readonly issued = new Map<number, ScriptRequest>()
  private readonly asked: AskedCall[] = []
  private run: LoopProgramRun | null = null
  private next = 0
  private settle: (wake: Wake) => void = () => undefined
  private done = false
  private idleEarly = false
  readonly result: Promise<Wake>
  private readonly view: LoopRecordView
  private readonly answers: ReadonlyMap<number, LoopData>

  constructor(view: LoopRecordView, answers: ReadonlyMap<number, LoopData>) {
    this.view = view
    this.answers = answers
    this.result = new Promise(resolve => {
      this.settle = resolve
    })
  }

  started(run: LoopProgramRun): void {
    this.run = run
    void run.outcome.then(outcome => this.ended(outcome))
    if (this.done) return run.abort()
    const before = this.next
    this.pump()
    if (this.idleEarly && this.next === before) this.idle()
  }

  call(call: LoopProgramCall): void {
    if (this.done) return
    const request = requestOf(call)
    if (typeof request === 'string')
      return this.end({ kind: 'diverged', call: call.ordinal, reason: request })
    if (!this.known(call.ordinal, request)) return
    this.pump()
  }

  idle(): void {
    if (this.done) return
    if (this.run === null) {
      this.idleEarly = true
      return
    }
    this.pump()
    const owed = this.view.fed[this.next]
    if (owed !== undefined)
      return this.end({
        kind: 'diverged',
        call: owed,
        reason: 'the record answers a call not asked',
      })
    this.end(this.asked.length > 0 ? { kind: 'asked', calls: this.asked } : { kind: 'waiting' })
  }

  private ended(outcome: LoopProgramOutcome): void {
    if (this.done) return
    this.pump()
    const owed = this.view.fed[this.next]
    if (owed !== undefined)
      return this.end({
        kind: 'diverged',
        call: owed,
        reason: 'the decider ended before this call',
      })
    if (!this.known(this.issued.size + 1, endingOf(outcome))) return
    this.end({ kind: 'asked', calls: this.asked })
  }

  // A call within the record must be the recorded one; a call beyond it is asked now.
  private known(ordinal: number, request: ScriptRequest): boolean {
    const recorded = this.view.calls[ordinal - 1]
    if (recorded !== undefined) {
      const reason = differs(request, recorded)
      if (reason !== null) {
        this.end({ kind: 'diverged', call: ordinal, reason })
        return false
      }
    } else this.asked.push({ call: ordinal, request })
    this.issued.set(ordinal, request)
    return true
  }

  private pump(): void {
    const run = this.run
    if (run === null) return
    for (let call = this.view.fed[this.next]; call !== undefined; call = this.view.fed[this.next]) {
      if (!this.issued.has(call)) return
      const answer = this.answers.get(call)
      if (answer === undefined) throw new TypeError(`the record feeds call ${call} with no answer`)
      this.next += 1
      run.answer(call, answer)
    }
  }

  private end(wake: Wake): void {
    if (this.done) return
    this.done = true
    this.run?.abort()
    this.settle(wake)
  }
}

export async function wake<P>(
  programs: LoopPrograms<P>,
  input: WakeInput<P>,
): Promise<Outcome<Wake, Failure>> {
  const { view, answers, source, execution, ...access } = input
  const replay = new Replay(view, answers)
  const run = await programs.run({
    ...access,
    execution,
    source,
    entries: LOOP_ENTRIES,
    startedAt: view.adoption.startedAt,
    seed: view.adoption.seed,
    onCall: call => replay.call(call),
    onIdle: () => replay.idle(),
  })
  if ('failure' in run) return fail(run.failure)
  replay.started(run.ok)
  return succeed(await replay.result)
}
