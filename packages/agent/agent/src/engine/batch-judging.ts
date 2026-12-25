import { randomUUID } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeActionBatchId,
  extendLoopRecord,
  loopHumanWaits,
  type ActionId,
  type AdmissionDecision,
  type DurableEvidence,
  type LoopCard,
  type LoopDenial,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopVerdict,
} from '@omne-harness/agent-contract'
import {
  admissionDown,
  admissionPlace,
  allowedRequest,
  askAdmission,
  ASKED_AGAIN,
  CLOSED_UNANSWERED,
  deniedBy,
  undecided,
  type AdmissionAsk,
  type Asked,
  sourceHalt,
  verdictOf,
} from './admission-steps.ts'
import type { ToolCallDescription } from '../construction.ts'
import { toolRequestMaterial } from '../tool-calls.ts'
import type { BatchCall, BatchSteps } from './batch-steps.ts'
import { asking, plainData } from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { rewrittenArguments, vetoReason } from './passes.ts'
import { keptRequestIdentity, loopConsumer, minted } from './requests.ts'

// A batch is judged in passes, each one commit once every chain ended: allowing is saved only by a pass that leaves no
// action undecided, so a later refusal of the batch never meets one; a pass admission cannot decide refuses the rest.

type Undecided = ReadonlyMap<ActionId, Readonly<{ reason: string; category: LoopDenial }>>
type Asking = Readonly<{ ask: AdmissionAsk; concurrent: boolean; last: LoopCard | undefined }>
type Waiting = Asking & Readonly<{ last: LoopCard }>
type Sorted = Readonly<{
  kind: 'sorted'
  entries: LoopRecordEntry[]
  asks: Asking[]
  waiting: Waiting[]
  refusal: Undecided | null
}>
type Answers = Readonly<{
  kind: 'asked'
  decisions: (Decided | null)[]
  settled: string[]
  passages: Asked['passage'][]
  refusal: Undecided | null
}>
type Moved = Readonly<{ kind: 'step'; step: Step }>
type Chained =
  | Moved
  | Readonly<{ kind: 'verdict'; action: ActionId; verdict: LoopVerdict }>
  | Readonly<{ kind: 'ask'; ask: AdmissionAsk; concurrent: boolean }>
  | Halt
type Halt = Readonly<{ kind: 'wait' }> | Readonly<{ kind: 'undecidable'; reason: string }>
type Decided = Exclude<AdmissionDecision, { kind: 'unavailable' | 'undecidable' }>

const refusing = (undecidedOnes: Undecided) => (undecidedOnes.size === 0 ? null : undecidedOnes)

function refusedAs(why: string | Undecided, action: ActionId): LoopVerdict {
  if (typeof why === 'string') return deniedBy('admission', why, null)
  const own = why.get(action)
  return own === undefined
    ? deniedBy('admission', 'an action of the same batch could not be decided', 'beside')
    : deniedBy('admission', own.reason, own.category)
}

export class BatchJudging<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly steps: BatchSteps<P, B>
  private described: Readonly<{ call: number; actions: Map<ActionId, ToolCallDescription> }> = {
    call: -1,
    actions: new Map(),
  }

  constructor(host: LoopDrive<P, B>, steps: BatchSteps<P, B>) {
    this.host = host
    this.steps = steps
  }

  async judge(read: LoopRecordRead, view: LoopRecordView, batch: BatchCall): Promise<Step> {
    const sorted = await this.sort(read, view, batch)
    if (sorted.kind !== 'sorted') return this.halt(read, view, batch, sorted, [])
    const { entries, asks, waiting } = sorted
    if (sorted.refusal !== null) return this.refuse(read, view, batch, sorted.refusal, entries)
    if (entries.length === 0 && asks.length === 0) return this.present(read, view, waiting)
    const first = await this.ask(read, batch, asks)
    if (first.kind !== 'asked') return this.halt(read, view, batch, first, entries)
    const kept = new Map<ActionId, AdmissionAsk>()
    const opened = this.decide(read, view, batch.call, asks, first, entries, kept)
    let { refusal } = first
    if (refusal === null && waiting.length > 0 && entries.some(entry => entry.kind === 'judged')) {
      const again = await this.again(read, view, batch, waiting, kept)
      if (again.kind !== 'asked') return this.halt(read, view, batch, again, entries)
      entries.push(...again.entries)
      refusal = again.refusal
    }
    if (refusal !== null) return this.refuse(read, view, batch, refusal, entries)
    const settled = leavesNone(view, batch.call, entries) ? entries : entries.filter(notAllowed)
    if (settled.length === 0) return this.present(read, view, waiting)
    const fixed = await this.fixed(read, settled, kept)
    if (!Array.isArray(fixed)) return this.halt(read, view, batch, fixed, entries)
    const step = await this.save(read, view, batch.call, fixed)
    if (step === 'progress') for (const round of opened) this.host.cards.opened(round)
    return step
  }

  private async sort(
    read: LoopRecordRead,
    view: LoopRecordView,
    batch: BatchCall,
  ): Promise<Sorted | Halt | Moved> {
    const sorted = { kind: 'sorted', entries: [], asks: [], waiting: [] } as Omit<Sorted, 'refusal'>
    let chaining = false
    const undecidedOnes: Map<ActionId, { reason: string; category: LoopDenial }> = new Map()
    for (const [index, act] of view.acts.filter(each => each.call === batch.call).entries()) {
      if (act.verdict !== null) continue
      const chained = await this.chained(read, batch, index)
      if (chained.kind === 'step' && chained.step === 'idle') chaining = true
      else if (chained.kind === 'undecidable')
        undecidedOnes.set(act.action, { reason: chained.reason, category: null })
      else if (chained.kind !== 'verdict' && chained.kind !== 'ask') return chained
      else if (chained.kind === 'verdict')
        sorted.entries.push(judged(batch.call, chained.action, chained.verdict))
      else this.place(view, batch.call, chained, sorted)
    }
    return chaining
      ? { kind: 'step', step: 'idle' }
      : { ...sorted, refusal: refusing(undecidedOnes) }
  }

  private place(
    view: LoopRecordView,
    call: number,
    chained: Readonly<{ ask: AdmissionAsk; concurrent: boolean }>,
    sorted: Omit<Sorted, 'refusal'>,
  ): void {
    const last = this.host.cards.rounds(view, admissionPlace(call, chained.ask.action)).at(-1)
    if (asking(last)) sorted.waiting.push({ ...chained, last })
    else if (last?.state === 'closed' && last.closing !== 'superseded')
      sorted.entries.push(
        judged(call, chained.ask.action, deniedBy('admission', CLOSED_UNANSWERED, 'card-closed')),
      )
    else sorted.asks.push({ ...chained, last })
  }

  private async present(read: LoopRecordRead, view: LoopRecordView, waiting: readonly Waiting[]) {
    for (const { last } of waiting) {
      const moved = await this.host.cards.next(read, view, last)
      if (moved !== 'idle') return moved
    }
    return 'idle'
  }

  private decide(
    read: LoopRecordRead,
    view: LoopRecordView,
    call: number,
    asks: readonly Asking[],
    first: Answers,
    entries: LoopRecordEntry[],
    kept: Map<ActionId, AdmissionAsk>,
  ): readonly LoopCard['round'][] {
    const { cards } = this.host
    const opened: LoopCard['round'][] = []
    for (const [at, { ask, concurrent }] of asks.entries()) {
      const decision = first.decisions[at]
      if (decision === null || decision === undefined) continue
      const place = admissionPlace(call, ask.action)
      if (decision.kind === 'allow')
        kept.set(ask.action, { ...ask, effectiveArguments: first.settled[at]! })
      if (decision.kind !== 'need-decision')
        entries.push(judged(call, ask.action, verdictOf(decision, concurrent)))
      else if (cards.repeats(read, view, place, decision.card))
        entries.push(judged(call, ask.action, deniedBy('admission', ASKED_AGAIN, 'asked-again')))
      else {
        const asked = plainData(decision)
        const { entry, round } = cards.opening(
          view,
          place,
          first.passages[at]!,
          decision.card,
          asked,
        )
        entries.push(entry)
        opened.push(round)
      }
    }
    return opened
  }

  private halt(
    read: LoopRecordRead,
    view: LoopRecordView,
    batch: BatchCall,
    halt: Halt | Moved,
    decided: readonly LoopRecordEntry[],
  ) {
    if (halt.kind === 'step') return halt.step
    const { reason } = halt.kind === 'wait' ? { reason: null } : halt
    return reason === null ? 'idle' : this.refuse(read, view, batch, reason, decided)
  }

  private async chained(read: LoopRecordRead, batch: BatchCall, index: number): Promise<Chained> {
    const { host } = this
    const proposed = await this.steps.proposed(batch, index)
    if ('failure' in proposed)
      return { kind: 'step', step: await this.host.unless(proposed.failure) }
    const { action, original, effectiveArguments } = proposed.ok
    if (original.kind === 'tool_call_unparsed')
      return {
        kind: 'verdict',
        action,
        verdict: deniedBy('tool-requests', unreadable(original.raw), null),
      }
    const requests = host.deps.toolRequests
    if (requests === undefined)
      return { kind: 'undecidable', reason: 'no trusted Tool request source is assembled' }
    if (this.described.call !== batch.call)
      this.described = { call: batch.call, actions: new Map() }
    let described = this.described.actions.get(action)
    if (described === undefined) {
      const consumer = loopConsumer(host.execution, action)
      const asked = await requests.describe({
        ...host.at(),
        action,
        original,
        effectiveArguments,
        consumer,
      })
      if ('failure' in asked)
        return sourceHalt(asked.failure) ?? { kind: 'step', step: await host.unless(asked.failure) }
      described = asked.ok
      this.described.actions.set(action, described)
    }
    if (described.kind === 'answered')
      return {
        kind: 'verdict',
        action,
        verdict: deniedBy('tool-requests', described.text, null),
      }
    const { definition } = described
    const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
    const subject = {
      action,
      original,
      effectiveArguments,
      definition,
      batch: batch.target.actions,
    }
    const before = await host.pass(
      read,
      batch.call,
      action,
      { ...place, dimension: null, purpose: null },
      subject,
    )
    if (typeof before !== 'object' || !('effect' in before)) return { kind: 'step', step: before }
    if (before.effect.route === 'vetoed')
      return {
        kind: 'verdict',
        action,
        verdict: deniedBy('extension', vetoReason(before.effect), 'extension'),
      }
    const left = rewrittenArguments(before.effect) ?? effectiveArguments
    return {
      kind: 'ask',
      ask: { action, original, effectiveArguments: left, definition: definition.adoption },
      concurrent: described.concurrent === true,
    }
  }

  // One pass over the given actions, each asked once under the same mark; any answer that is no verdict halts it.
  private async ask(
    read: LoopRecordRead,
    batch: BatchCall,
    asks: readonly Asking[],
  ): Promise<Halt | Moved | Answers> {
    const mark = { id: this.batchId(batch), pass: randomUUID() }
    const decisions: (Decided | null)[] = []
    const settled: string[] = []
    const passages: Asked['passage'][] = []
    const undecidedOnes: Map<ActionId, { reason: string; category: LoopDenial }> = new Map()
    for (const { ask, last } of asks) {
      const asked = await askAdmission(this.host, read, last, ask, mark)
      if ('failure' in asked) {
        if (asked.failure.kind === 'unavailable') this.host.waits(asked.failure)
        return (
          sourceHalt(asked.failure) ?? { kind: 'step', step: await this.host.unless(asked.failure) }
        )
      }
      const { decision } = asked.ok
      if (decision.kind === 'unavailable') {
        this.host.wakesOn(decision.wake)
        this.host.waits(admissionDown(decision.diagnostic))
        return { kind: 'wait' }
      }
      if (decision.kind === 'undecidable')
        undecidedOnes.set(ask.action, {
          reason: decision.diagnostic,
          category: undecided(decision),
        })
      decisions.push(decision.kind === 'undecidable' ? null : decision)
      settled.push(asked.ok.effectiveArguments)
      passages.push(asked.ok.passage)
    }
    return { kind: 'asked', decisions, settled, passages, refusal: refusing(undecidedOnes) }
  }

  // Asked again without its card, a waiting action that no longer needs the person is withdrawn, unless they answered.
  private async again(
    read: LoopRecordRead,
    view: LoopRecordView,
    batch: BatchCall,
    waiting: readonly Waiting[],
    kept: Map<ActionId, AdmissionAsk>,
  ): Promise<
    | Halt
    | Moved
    | Readonly<{ kind: 'asked'; entries: LoopRecordEntry[]; refusal: Undecided | null }>
  > {
    const asked = await this.ask(
      read,
      batch,
      waiting.map(item => ({ ...item, last: undefined })),
    )
    if (asked.kind !== 'asked') return asked
    const entries: LoopRecordEntry[] = []
    if (asked.refusal !== null) return { kind: 'asked', entries, refusal: asked.refusal }
    for (const [at, { ask, concurrent, last }] of waiting.entries()) {
      const decision = asked.decisions[at]
      if (decision === null || decision === undefined || decision.kind === 'need-decision') continue
      const left = await this.host.cards.withdraw(read, view, last.round, 'superseded')
      if (typeof left !== 'object' || !('answered' in left)) return { kind: 'step', step: left }
      if (left.answered !== null)
        entries.push({ kind: 'card-answered', round: last.round, answer: plainData(left.answered) })
      else {
        entries.push(
          { kind: 'card-closed', round: last.round, why: 'superseded' },
          judged(batch.call, ask.action, verdictOf(decision, concurrent)),
        )
        if (decision.kind === 'allow')
          kept.set(ask.action, { ...ask, effectiveArguments: asked.settled[at]! })
      }
    }
    return { kind: 'asked', entries, refusal: null }
  }

  // Admission cannot decide: no action of the batch goes out, and what a person still has before them is withdrawn.
  private async refuse(
    read: LoopRecordRead,
    view: LoopRecordView,
    batch: BatchCall,
    why: string | Undecided,
    decided: readonly LoopRecordEntry[],
  ): Promise<Step> {
    const denied = decided.filter(
      entry => entry.kind === 'judged' && entry.verdict.kind === 'denied',
    )
    const named = new Set(denied.flatMap(entry => (entry.kind === 'judged' ? [entry.action] : [])))
    const entries: LoopRecordEntry[] = []
    for (const card of view.cards) {
      if (card.call !== batch.call || !asking(card)) continue
      const left = await this.host.cards.withdraw(read, view, card.round, 'refused')
      if (typeof left !== 'object' || !('answered' in left)) return left
      entries.push(
        left.answered === null
          ? { kind: 'card-closed', round: card.round, why: 'refused' }
          : { kind: 'card-answered', round: card.round, answer: plainData(left.answered) },
      )
    }
    entries.push(...denied)
    for (const act of view.acts)
      if (act.call === batch.call && act.verdict === null && !named.has(act.action))
        entries.push(judged(batch.call, act.action, refusedAs(why, act.action)))
    return this.save(read, view, batch.call, entries)
  }

  // One commit for the pass; when it settles a card a person had, Session's waits are said again without it.
  private save(
    read: LoopRecordRead,
    view: LoopRecordView,
    call: number,
    entries: LoopRecordEntry[],
  ) {
    const { host } = this
    const settles = entries.some(
      entry => entry.kind === 'card-closed' || entry.kind === 'card-answered',
    )
    const after = settles ? extendLoopRecord(view, entries) : null
    if (after !== null && !('ok' in after))
      throw new TypeError(`a judging pass breaks ${after.failure.rule} at ${after.failure.at}`)
    const waits =
      after === null
        ? null
        : host.waitsOf(read, host.openOf(after.ok), null, loopHumanWaits(after.ok))
    return host.commit(read, call, `judging-${read.entries.length}`, {
      append: entries,
      ...(waits === null ? {} : { events: [{ kind: 'waiting', waits }] }),
    })
  }

  private async fixed(
    read: LoopRecordRead,
    entries: readonly LoopRecordEntry[],
    kept: ReadonlyMap<ActionId, AdmissionAsk>,
  ): Promise<LoopRecordEntry[] | Halt | Moved> {
    const out: LoopRecordEntry[] = []
    for (const entry of entries) {
      if (entry.kind !== 'judged' || entry.verdict.kind !== 'allowed') {
        out.push(entry)
        continue
      }
      const ask = kept.get(entry.action)
      if (ask === undefined) throw new TypeError(`${entry.action} is allowed without its ask`)
      const request = await this.requested(read, ask, entry.verdict.admission.releaseTarget)
      if (!('evidence' in request)) return request
      out.push({ ...entry, verdict: { ...entry.verdict, request: request.evidence } })
    }
    return out
  }

  private async requested(
    read: LoopRecordRead,
    ask: AdmissionAsk,
    releaseTarget?: string,
  ): Promise<Readonly<{ evidence: DurableEvidence }> | Halt | Moved> {
    const { host } = this
    const requests = host.deps.toolRequests
    if (requests === undefined)
      return { kind: 'undecidable', reason: 'no trusted Tool request source is assembled' }
    const prepared = await allowedRequest(host, requests, ask, releaseTarget)
    if ('unprepared' in prepared) {
      const failure = prepared.unprepared
      return sourceHalt(failure) ?? { kind: 'step', step: await host.unless(failure) }
    }
    const { request } = prepared
    const value = toolRequestMaterial(request)
    const kept = await host.deps.materials.preserve({
      ...host.at(),
      identity: keptRequestIdentity(host.execution, ask.action, read.revision, value, 'allowed'),
      consumer: request.consumer,
      value,
      readers: 'until-release',
    })
    if ('failure' in kept) return { kind: 'step', step: await host.unless(kept.failure) }
    return { evidence: kept.ok }
  }

  private batchId(batch: BatchCall) {
    const id = `${this.host.execution}/act/${batch.call}`
    return minted(decodeActionBatchId(id), id)
  }
}

function unreadable(raw: string): string {
  let why = 'a key is given twice, or the text is past the limits of one call'
  try {
    JSON.parse(raw)
  } catch (error) {
    why = (error as SyntaxError).message
  }
  return `The tool did not run: the arguments of this call could not be read as JSON (${why}). Call it again with one JSON object that follows the parameters of the tool.`
}

const notAllowed = (entry: LoopRecordEntry) =>
  entry.kind !== 'judged' || entry.verdict.kind !== 'allowed'

const leavesNone = (view: LoopRecordView, call: number, entries: readonly LoopRecordEntry[]) => {
  const now = new Set(entries.flatMap(entry => (entry.kind === 'judged' ? [entry.action] : [])))
  return view.acts.every(act => act.call !== call || act.verdict !== null || now.has(act.action))
}

const judged = (call: number, action: ActionId, verdict: LoopVerdict): LoopRecordEntry => ({
  kind: 'judged',
  call,
  action,
  verdict,
})
