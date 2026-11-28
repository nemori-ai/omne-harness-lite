import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { Failure } from './evaluation.ts'
import type { ActionId, AgentOperationId, ConsumptionId, InputBatchId } from './identity.ts'

export type CallNo = number

export type LoopData =
  | null
  | boolean
  | number
  | string
  | readonly LoopData[]
  | Readonly<{ [key: string]: LoopData }>

export type LoopAdoptionPin = Readonly<{
  name: string
  version: string
  startedAt: number
  seed: number
}>

export type LoopEffectTarget =
  | Readonly<{ kind: 'model'; action: ActionId }>
  | Readonly<{ kind: 'act'; action: ActionId }>
  | Readonly<{ kind: 'tool'; tool: string; action: ActionId }>

export type LoopFailure = Readonly<{
  category: 'exception' | 'invariant' | 'rejected'
  failureKind: Failure['kind']
  diagnostic: string
  at: string
}>

export type LoopFinishTarget = Readonly<{
  kind: 'finish'
  outcome: Readonly<{ kind: 'complete' }> | Readonly<{ kind: 'fail'; failure: LoopFailure }>
}>

export type LoopAnswer =
  | Readonly<{ kind: 'received'; consumption: ConsumptionId }>
  | Readonly<{ kind: 'inline'; value: LoopData }>

export type LoopOutcome =
  | Readonly<{ kind: 'complete' }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'fail'; failure: LoopFailure }>

export type LoopRecordEntry =
  | Readonly<{ kind: 'adopted'; adoption: LoopAdoptionPin }>
  | Readonly<{ kind: 'taken'; call: CallNo; batch: InputBatchId }>
  /** A call to the outside as the decider asked it, written before admission is asked. */
  | Readonly<{ kind: 'asked'; call: CallNo; target: LoopEffectTarget; request: LoopData }>
  | Readonly<{ kind: 'issued'; call: CallNo; target: LoopEffectTarget | LoopFinishTarget }>
  | Readonly<{
      kind: 'blocked'
      call: CallNo
      target: LoopEffectTarget
      by: string
      reason: string
    }>
  | Readonly<{ kind: 'pass-opened'; call: CallNo; point: string; chain: readonly string[] }>
  | Readonly<{ kind: 'member'; call: CallNo; index: number; conclusion: LoopData }>
  | Readonly<{ kind: 'fed'; call: CallNo; answer: LoopAnswer }>
  | Readonly<{ kind: 'custody'; call: CallNo; why: 'background' | 'cancel' }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome }>

type CallOpening =
  | Extract<LoopRecordEntry, { kind: 'taken' | 'asked' }>
  | (Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }> & Readonly<{ request?: LoopData }>)
type CallSettling = Readonly<{ fed: boolean; held: boolean }>

export type LoopCall =
  | (CallOpening & CallSettling)
  | (Readonly<{ kind: 'pass'; call: CallNo; point: string; chain: readonly string[] }> &
      CallSettling &
      Readonly<{ members: number }>)

export type LoopRecordState =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome }>

export type LoopRecordView = Readonly<{
  adoption: LoopAdoptionPin
  calls: readonly LoopCall[]
  fed: readonly CallNo[]
  state: LoopRecordState
  length: number
}>

export type LoopRecordRule =
  | 'not-adopted'
  | 'adopted-again'
  | 'call-out-of-order'
  | 'after-cancel'
  | 'after-finish'
  | 'unknown-call'
  | 'not-asked'
  | 'unanswered'
  | 'not-a-pass'
  | 'member-out-of-order'
  | 'settled'
  | 'not-external'
  | 'custody-reason'
  | 'already-cancelled'
  | 'finish-outcome'
  | 'obligations-open'

export type LoopRecordBreak = Readonly<{ at: number; rule: LoopRecordRule }>

export type LoopObligation = Readonly<{ call: CallNo; kind: 'model' | 'act' | 'tool' | 'pass' }>

type Draft = {
  adoption: LoopAdoptionPin
  calls: LoopCall[]
  fed: CallNo[]
  state: LoopRecordState
  length: number
}

type Step = LoopRecordRule | null

export function foldLoopRecord(
  entries: readonly LoopRecordEntry[],
): Outcome<LoopRecordView, LoopRecordBreak> {
  const [first, ...rest] = entries
  if (first?.kind !== 'adopted') return fail({ at: 0, rule: 'not-adopted' })
  const start: LoopRecordView = {
    adoption: first.adoption,
    calls: [],
    fed: [],
    state: { kind: 'open' },
    length: 1,
  }
  return extendLoopRecord(start, rest)
}

/** The view with these entries appended, judged by the same rules; the given view is not changed. */
export function extendLoopRecord(
  view: LoopRecordView,
  entries: readonly LoopRecordEntry[],
): Outcome<LoopRecordView, LoopRecordBreak> {
  const draft: Draft = { ...view, calls: [...view.calls], fed: [...view.fed] }
  for (const entry of entries) {
    const broken = apply(draft, entry)
    if (broken !== null) return fail({ at: draft.length, rule: broken })
    draft.length += 1
  }
  return succeed(Object.freeze({ ...draft, calls: [...draft.calls], fed: [...draft.fed] }))
}

/** The calls to the outside that are open: neither fed to the decider nor with the custodian. */
export function loopObligations(view: LoopRecordView): readonly LoopObligation[] {
  return view.calls.flatMap((call): LoopObligation[] => {
    if (call.fed || call.held) return []
    if (call.kind === 'pass') return [{ call: call.call, kind: 'pass' }]
    if (call.kind === 'issued' && call.target.kind !== 'finish')
      return [{ call: call.call, kind: call.target.kind }]
    return []
  })
}

function apply(draft: Draft, entry: LoopRecordEntry): Step {
  if (draft.state.kind === 'finished') return 'after-finish'
  switch (entry.kind) {
    case 'adopted':
      return 'adopted-again'
    case 'taken':
    case 'asked':
      return open(draft, entry.call, { ...entry, fed: false, held: false })
    case 'issued':
    case 'blocked':
      return entry.target.kind === 'finish'
        ? open(draft, entry.call, { ...entry, fed: false, held: false })
        : answered(draft, entry)
    case 'pass-opened':
      return open(draft, entry.call, {
        kind: 'pass',
        call: entry.call,
        point: entry.point,
        chain: entry.chain,
        members: 0,
        fed: false,
        held: false,
      })
    case 'member':
      return concluded(draft, entry.call, entry.index)
    case 'fed':
      return fedTo(draft, entry.call)
    case 'custody':
      return handedOver(draft, entry.call, entry.why)
    case 'cancelled':
      if (draft.state.kind === 'cancelled') return 'already-cancelled'
      draft.state = { kind: 'cancelled', control: entry.control }
      return null
    case 'finished':
      return finished(draft, entry.outcome)
  }
}

function open(draft: Draft, call: CallNo, opened: LoopCall): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  if (call !== draft.calls.length + 1) return 'call-out-of-order'
  draft.calls.push(opened)
  return null
}

function settle(
  draft: Draft,
  call: CallNo,
  change: (found: LoopCall) => LoopCall | LoopRecordRule,
): Step {
  const found = draft.calls[call - 1]
  if (found === undefined) return 'unknown-call'
  const changed = change(found)
  if (typeof changed === 'string') return changed
  draft.calls[call - 1] = changed
  return null
}

// Admission answered an asked call: it is issued or blocked as it was asked, under the same number.
function answered(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }>,
): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  return settle(draft, entry.call, found => {
    if (found.kind !== 'asked' || found.fed || !sameTarget(found.target, entry.target))
      return 'not-asked'
    return { ...entry, request: found.request, fed: false, held: false }
  })
}

const sameTarget = (left: LoopEffectTarget, right: LoopEffectTarget | LoopFinishTarget): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

function concluded(draft: Draft, call: CallNo, index: number): Step {
  return settle(draft, call, found => {
    if (found.kind !== 'pass') return 'not-a-pass'
    if (found.fed) return 'settled'
    if (index !== found.members || index >= found.chain.length) return 'member-out-of-order'
    return { ...found, members: found.members + 1 }
  })
}

function fedTo(draft: Draft, call: CallNo): Step {
  return settle(draft, call, found => {
    if (found.kind === 'asked') return 'unanswered'
    if (found.fed) return 'settled'
    draft.fed.push(call)
    return { ...found, fed: true }
  })
}

function external(call: LoopCall): boolean {
  return call.kind === 'pass' || (call.kind === 'issued' && call.target.kind !== 'finish')
}

function handedOver(draft: Draft, call: CallNo, why: 'background' | 'cancel'): Step {
  return settle(draft, call, found => {
    if (!external(found)) return 'not-external'
    if (found.fed || found.held) return 'settled'
    if (why === 'cancel' && draft.state.kind !== 'cancelled') return 'custody-reason'
    return { ...found, held: true }
  })
}

function finished(draft: Draft, outcome: LoopOutcome): Step {
  const cancelled = draft.state.kind === 'cancelled'
  if (cancelled !== (outcome.kind === 'cancelled')) return 'finish-outcome'
  if (outcome.kind === 'complete' && !draft.calls.some(finishCalled)) return 'finish-outcome'
  if (loopObligations(draft).length > 0) return 'obligations-open'
  draft.state = { kind: 'finished', outcome }
  return null
}

function finishCalled(call: LoopCall): boolean {
  return (
    call.kind === 'issued' &&
    !call.fed &&
    call.target.kind === 'finish' &&
    call.target.outcome.kind === 'complete'
  )
}
