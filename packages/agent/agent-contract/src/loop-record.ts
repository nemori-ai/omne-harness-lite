import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { nestedActionOf } from './identity.ts'
import type {
  ActionId,
  AgentOperationId,
  CardRoundId,
  ConsumptionId,
  DurableEvidence,
  InputBatchId,
  PassageId,
} from './identity.ts'
import type { LoopAct, LoopSlot, LoopVerdict } from './loop-act.ts'
import type { LoopRecordBreak, LoopRecordRule } from './loop-record-rules.ts'
import type { Preparation } from './request.ts'
import type { CompactionTaskIdentity } from './compaction.ts'
import type { LoopFailure, LoopFailureCause, LoopOutcome } from './loop-outcome.ts'
import type { LoopAttendance } from './loop-unattended.ts'
import type { ConsumerRef } from './identity.ts'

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
  attendance: LoopAttendance
}>

export type LoopIssueTarget =
  | Readonly<{ kind: 'model'; action: ActionId; named?: 'chat' | 'decide' | 'generate' }>
  | Readonly<{ kind: 'tool'; tool: string; action: ActionId }>
  | Readonly<{ kind: 'compact'; action: ActionId }>

export type LoopActTarget = Readonly<{ kind: 'act'; actions: readonly ActionId[] }>

export type LoopEffectTarget = LoopIssueTarget | LoopActTarget

export type LoopFinishTarget = Readonly<{
  kind: 'finish'
  outcome: Readonly<{ kind: 'complete' }> | Readonly<{ kind: 'fail'; failure: LoopFailure }>
  vetoable?: true
}>

export type LoopAnswer =
  | Readonly<{ kind: 'received'; consumption: ConsumptionId }>
  /** A model reply received whose admission rejected it: the result stays, the reply is not in the history. */
  | Readonly<{ kind: 'rejected'; consumption: ConsumptionId; reason: string }>
  | Readonly<{ kind: 'inline'; value: LoopData }>
  | Readonly<{ kind: 'slots' }>
  /** The call ends the execution as failed: a model unavailable, a request that cannot fit, a compaction that failed. */
  | Readonly<{
      kind: 'failed'
      consumption: ConsumptionId | null
      cause: LoopFailureCause
      diagnostic: string
    }>

export type NeededCompaction = Extract<Preparation, { kind: 'needs-compaction' }>

export type LoopCompactionTask = Readonly<{
  task: CompactionTaskIdentity
  consumption: ConsumptionId
  consumer: ConsumerRef
}>

export const LOOP_CARD_CLOSINGS = [
  'invalidated',
  'superseded',
  'refused',
  'cancelled',
  'released',
  'withdrawn',
] as const
export type LoopCardClosing = (typeof LOOP_CARD_CLOSINGS)[number]

/** Agent's points: a pass at one hangs under the call it serves (0 is the execution itself) and takes no call number. */
export const AGENT_POINTS = [
  'execution_started',
  'before_model_call',
  'after_model_call',
  'before_action',
  'after_action',
  'before_terminal',
  'after_terminal',
] as const
export type AgentPoint = (typeof AGENT_POINTS)[number]
export type AgentPassOutcome = 'go' | 'veto'

export type LoopRecordEntry =
  | Readonly<{ kind: 'adopted'; adoption: LoopAdoptionPin }>
  | Readonly<{ kind: 'taken'; call: CallNo; batch: InputBatchId }>
  /** A call to the outside as the decider asked it, written before admission is asked. */
  | Readonly<{ kind: 'asked'; call: CallNo; target: LoopEffectTarget; request: LoopData }>
  | Readonly<{ kind: 'issued'; call: CallNo; target: LoopIssueTarget | LoopFinishTarget }>
  | Readonly<{
      kind: 'blocked'
      call: CallNo
      target: LoopIssueTarget
      by: string
      reason: string
    }>
  | Readonly<{
      kind: 'pass-opened'
      call: CallNo
      point: string
      object: LoopData
      chain: readonly string[]
    }>
  | Readonly<{ kind: 'member'; call: CallNo; index: number; conclusion: LoopData }>
  | Readonly<{
      kind: 'agent-pass'
      call: number
      point: AgentPoint
      action: ActionId | null
      chain: readonly string[]
    }>
  | Readonly<{
      kind: 'agent-member'
      call: number
      point: AgentPoint
      action: ActionId | null
      index: number
      conclusion: LoopData
    }>
  | Readonly<{
      kind: 'agent-passed'
      call: number
      point: AgentPoint
      action: ActionId | null
      outcome: AgentPassOutcome
      effect: LoopData
    }>
  | Readonly<{
      kind: 'reminded'
      call: number
      point: string
      action: ActionId | null
      index: number
    }>
  | Readonly<{ kind: 'judged'; call: CallNo; action: ActionId; verdict: LoopVerdict }>
  | Readonly<{
      kind: 'nested-asked'
      call: CallNo
      parent: ActionId
      ordinal: number
      request: LoopData
    }>
  | Readonly<{
      kind: 'nested-judged'
      call: CallNo
      parent: ActionId
      ordinal: number
      verdict: LoopVerdict
    }>
  | Readonly<{ kind: 'sent'; call: CallNo; action: ActionId }>
  | Readonly<{ kind: 'slot'; call: CallNo; action: ActionId; slot: LoopSlot }>
  | Readonly<{ kind: 'said'; call: CallNo; action: ActionId }>
  | Readonly<{
      kind: 'card-opened'
      call: number
      action: ActionId | null
      point: string
      passage: PassageId
      round: CardRoundId
      request: LoopData
    }>
  | Readonly<{ kind: 'card-presented'; round: CardRoundId; cards: readonly DurableEvidence[] }>
  | Readonly<{ kind: 'card-answered'; round: CardRoundId; answer: LoopData }>
  | Readonly<{
      kind: 'card-closed'
      round: CardRoundId
      why: Exclude<LoopCardClosing, 'released'>
    }>
  | Readonly<{
      kind: 'card-closed'
      round: CardRoundId
      why: 'released'
      control: AgentOperationId
    }>
  | Readonly<{ kind: 'fed'; call: CallNo; answer: LoopAnswer }>
  | Readonly<{ kind: 'compaction-needed'; call: CallNo; preparation: NeededCompaction }>
  | Readonly<{ kind: 'compacting'; call: CallNo; task: LoopCompactionTask }>
  | Readonly<{ kind: 'compacted'; call: CallNo; transition: DurableEvidence }>
  | Readonly<{
      kind: 'custody'
      call: CallNo
      action: ActionId | null
      why: 'background' | 'cancel'
    }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome }>
  | Readonly<{
      kind: 'voided'
      call: CallNo
      action: ActionId
      cause: 'not-accepted' | 'lost'
      again: ActionId | null
      basis: DurableEvidence
    }>

type CallOpening =
  | Extract<LoopRecordEntry, { kind: 'taken' | 'asked' }>
  | (Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }> & Readonly<{ request?: LoopData }>)
type CallSettling = Readonly<{ fed: boolean; held: boolean }>

export type LoopCall =
  | (CallOpening & CallSettling)
  | (Readonly<{
      kind: 'pass'
      call: CallNo
      point: string
      object: LoopData
      chain: readonly string[]
    }> &
      CallSettling &
      Readonly<{ members: number; reminded: readonly number[] }>)

export type LoopNested = Readonly<{
  call: CallNo
  parent: ActionId
  ordinal: number
  action: ActionId
  verdict: LoopVerdict | null
}>

export type LoopCardState = 'opened' | 'presented' | 'answered' | 'closed'

export type LoopCard = Readonly<{
  call: number
  action: ActionId | null
  point: string
  passage: PassageId
  round: CardRoundId
  state: LoopCardState
  closing: LoopCardClosing | null
  cards: readonly DurableEvidence[]
}>

export type LoopRecordState =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome }>

export type AgentPass = Readonly<{
  call: number
  point: AgentPoint
  action: ActionId | null
  chain: readonly string[]
  members: number
  outcome: AgentPassOutcome | null
  effect: LoopData | null
  reminded: readonly number[]
}>

export type LoopCompaction = Readonly<{
  call: CallNo
  preparation: NeededCompaction
  compact: CallNo | null
  task: LoopCompactionTask | null
  transition: DurableEvidence | null
}>

export type LoopRecordView = Readonly<{
  adoption: LoopAdoptionPin
  calls: readonly LoopCall[]
  passes: readonly AgentPass[]
  acts: readonly LoopAct[]
  cards: readonly LoopCard[]
  compactions: readonly LoopCompaction[]
  nested: readonly LoopNested[]
  fed: readonly CallNo[]
  voided: readonly Pick<Extract<LoopRecordEntry, { kind: 'voided' }>, 'call' | 'action' | 'cause'>[]
  state: LoopRecordState
  length: number
}>

export type LoopObligation =
  | Readonly<{ call: CallNo; kind: 'model' | 'tool' | 'compact' | 'act'; action: ActionId }>
  | Readonly<{ call: CallNo; kind: 'pass' }>
  | Readonly<{ call: number; kind: 'card'; round: CardRoundId }>

export type LoopHumanWait = Readonly<{
  call: number
  action: ActionId | null
  point: string
  passage: PassageId
  round: CardRoundId
  cards: readonly DurableEvidence[]
}>

export const NEEDS_COMPACTION = 'needs-compaction'

type Draft = {
  adoption: LoopAdoptionPin
  calls: LoopCall[]
  passes: AgentPass[]
  acts: LoopAct[]
  cards: LoopCard[]
  compactions: LoopCompaction[]
  nested: LoopNested[]
  fed: CallNo[]
  voided: LoopRecordView['voided'][number][]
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
    passes: [],
    acts: [],
    cards: [],
    compactions: [],
    nested: [],
    fed: [],
    voided: [],
    state: { kind: 'open' },
    length: 1,
  }
  return extendLoopRecord(start, rest)
}

export function extendLoopRecord(
  view: LoopRecordView,
  entries: readonly LoopRecordEntry[],
): Outcome<LoopRecordView, LoopRecordBreak> {
  const draft: Draft = {
    ...view,
    calls: [...view.calls],
    passes: [...view.passes],
    acts: [...view.acts],
    cards: [...view.cards],
    compactions: [...view.compactions],
    nested: [...view.nested],
    fed: [...view.fed],
    voided: [...view.voided],
  }
  for (const entry of entries) {
    const broken = apply(draft, entry)
    if (broken !== null) return fail({ at: draft.length, rule: broken })
    draft.length += 1
  }
  return succeed(
    Object.freeze({
      ...draft,
      calls: [...draft.calls],
      passes: [...draft.passes],
      acts: [...draft.acts],
      cards: [...draft.cards],
      compactions: [...draft.compactions],
      nested: [...draft.nested],
      fed: [...draft.fed],
      voided: [...draft.voided],
    }),
  )
}

/** What is still open: outside calls neither fed nor held, sent actions without a slot, cards not answered or closed. */
export function loopObligations(view: LoopRecordView): readonly LoopObligation[] {
  const calls = view.calls.flatMap((call): LoopObligation[] => {
    if (call.fed || call.held) return []
    if (call.kind === 'pass') return [{ call: call.call, kind: 'pass' }]
    if (call.kind === 'issued' && call.target.kind !== 'finish')
      return [{ call: call.call, kind: call.target.kind, action: call.target.action }]
    return []
  })
  const acts = view.acts.flatMap((act): LoopObligation[] =>
    act.sent && act.slot === null && !act.held
      ? [{ call: act.call, kind: 'act', action: act.action }]
      : [],
  )
  const cards = view.cards.flatMap((card): LoopObligation[] =>
    isOpen(card) ? [{ call: card.call, kind: 'card', round: card.round }] : [],
  )
  return [...calls, ...acts, ...cards]
}

export function loopHumanWaits(view: LoopRecordView): readonly LoopHumanWait[] {
  return view.cards.flatMap(({ call, action, point, passage, round, state, cards }) =>
    state === 'presented' ? [{ call, action, point, passage, round, cards }] : [],
  )
}

/** The allowed actions of a batch the barrier and the order let out now, in the order they were named. */
export function loopSendable(view: LoopRecordView, call: CallNo): readonly ActionId[] {
  if (!barrierOpen(view, call)) return []
  const acts = view.acts.filter(act => act.call === call)
  return acts.flatMap((act, at) =>
    act.verdict?.kind === 'allowed' && !act.sent && !waitsOnEarlier(acts.slice(0, at), act)
      ? [act.action]
      : [],
  )
}

const isOpen = (card: LoopCard): boolean => card.state === 'opened' || card.state === 'presented'

function barrierOpen(view: Pick<LoopRecordView, 'acts' | 'cards'>, call: CallNo): boolean {
  const open = view.cards.some(card => card.call === call && isOpen(card))
  return !open && view.acts.every(act => act.call !== call || act.verdict !== null)
}

const concurrent = (act: LoopAct): boolean =>
  act.verdict?.kind === 'allowed' && act.verdict.concurrent

// An allowed action starts after each earlier one started, and after it ended unless both may run at the same time.
const waitsOnEarlier = (earlier: readonly LoopAct[], act: LoopAct): boolean =>
  earlier.some(
    item =>
      item.verdict?.kind === 'allowed' &&
      (!item.sent || (item.slot === null && !(concurrent(item) && concurrent(act)))),
  )

type Rule<K extends LoopRecordEntry['kind']> = (
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: K }>,
) => Step

const issuedOrBlocked: Rule<'issued' | 'blocked'> = (draft, entry) => {
  if (draft.cards.some(card => card.call === entry.call && isOpen(card))) return 'card-open'
  return entry.target.kind === 'finish'
    ? open(draft, entry.call, { ...entry, fed: false, held: false })
    : answered(draft, entry, entry.target)
}

const RULES: { readonly [K in LoopRecordEntry['kind']]: Rule<K> } = {
  adopted: () => 'adopted-again',
  taken: (draft, entry) => open(draft, entry.call, { ...entry, fed: false, held: false }),
  asked: (draft, entry) =>
    entry.target.kind === 'act'
      ? batch(draft, entry, entry.target)
      : open(draft, entry.call, { ...entry, fed: false, held: false }),
  issued: (draft, entry) => issuedOrBlocked(draft, entry),
  blocked: (draft, entry) => issuedOrBlocked(draft, entry),
  'pass-opened': (draft, { call, point, object, chain }) =>
    open(draft, call, {
      kind: 'pass',
      call,
      point,
      object,
      chain,
      members: 0,
      reminded: [],
      fed: false,
      held: false,
    }),
  member: (draft, entry) => concluded(draft, entry.call, entry.index),
  'agent-pass': (draft, entry) => agentPass(draft, entry),
  'agent-member': (draft, entry) => agentSettled(draft, entry),
  'agent-passed': (draft, entry) => agentSettled(draft, entry),
  reminded: (draft, entry) => reminded(draft, entry),
  judged: (draft, entry) => judged(draft, entry),
  'nested-asked': (draft, entry) => nestedAsked(draft, entry),
  'nested-judged': (draft, entry) => nestedJudged(draft, entry),
  sent: (draft, entry) => sent(draft, entry),
  slot: (draft, entry) => slotted(draft, entry),
  said: (draft, entry) => said(draft, entry),
  'card-opened': (draft, entry) => cardOpened(draft, entry),
  'card-presented': (draft, entry) => cardSettled(draft, entry),
  'card-answered': (draft, entry) => cardSettled(draft, entry),
  'card-closed': (draft, entry) => cardSettled(draft, entry),
  fed: (draft, entry) => fedTo(draft, entry.call, entry.answer),
  'compaction-needed': (draft, entry) => compactionNeeded(draft, entry),
  compacting: (draft, entry) => compacting(draft, entry),
  compacted: (draft, entry) => compacted(draft, entry),
  custody: (draft, entry) =>
    entry.action === null
      ? handedOver(draft, entry.call, entry.why)
      : actHeld(draft, entry.call, entry.action, entry.why),
  cancelled: (draft, entry) => {
    if (draft.state.kind === 'cancelled') return 'already-cancelled'
    draft.state = { kind: 'cancelled', control: entry.control }
    return null
  },
  finished: (draft, entry) => finished(draft, entry.outcome),
  voided: (draft, entry) => voidedIntent(draft, entry),
}

function apply(draft: Draft, entry: LoopRecordEntry): Step {
  if (draft.state.kind === 'finished') return observed(draft, entry)
  const rule = RULES[entry.kind] as (draft: Draft, entry: LoopRecordEntry) => Step
  return rule(draft, entry)
}

function open(draft: Draft, call: CallNo, opened: LoopCall): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  if (call !== draft.calls.length + 1) return 'call-out-of-order'
  draft.calls.push(opened)
  return null
}

function batch(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'asked' }>,
  target: LoopActTarget,
): Step {
  const { actions } = target
  if (actions.length === 0 || new Set(actions).size !== actions.length) return 'batch-shape'
  if (draft.acts.some(act => actions.includes(act.action))) return 'acted-again'
  const opened = open(draft, entry.call, { ...entry, fed: false, held: false })
  if (opened !== null) return opened
  for (const action of actions)
    draft.acts.push({
      call: entry.call,
      action,
      verdict: null,
      sent: false,
      slot: null,
      held: false,
      said: false,
    })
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

function answered(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }>,
  target: LoopIssueTarget,
): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const compaction = compactionRule(draft, entry, target)
  if (compaction !== null) return compaction
  return settle(draft, entry.call, found => {
    if (found.kind !== 'asked' || found.fed || !sameTarget(found.target, target)) return 'not-asked'
    if (entry.kind === 'issued' && target.kind !== 'compact' && !carriesPass(draft, entry.call)) {
      const point = target.kind === 'model' && !target.named ? 'before_model_call' : 'before_action'
      if (draft.passes[passAt(draft, entry.call, point, null)]?.outcome !== 'go')
        return 'not-passed'
    }
    return { ...entry, request: found.request, fed: false, held: false }
  })
}

// One preparation compacts at most once, right after the model call that saved it; the next request needs none.
function compactionRule(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }>,
  target: LoopIssueTarget,
): Step {
  const last = draft.calls
    .slice(0, entry.call - 1)
    .filter(isAnswered)
    .filter(call => call.target.kind === 'model' || call.target.kind === 'compact')
    .at(-1)
  if (target.kind !== 'compact' || entry.kind !== 'issued')
    return needsCompaction(entry) && isCompaction(last) ? 'compacted-already' : null
  const at = draft.compactions.length - 1
  const needed = draft.compactions[at]
  if (!needsCompaction(last) || needed === undefined || needed.call !== last?.call)
    return 'not-compactable'
  if (needed.compact !== null) return 'compacted-already'
  draft.compactions[at] = { ...needed, compact: entry.call }
  return null
}

function carriesPass(draft: Draft, call: CallNo): boolean {
  const last = draft.calls
    .slice(0, call - 1)
    .filter(isAnswered)
    .filter(item => item.target.kind === 'model' || item.target.kind === 'compact')
    .at(-1)
  const compaction = draft.compactions.find(item => item.compact === last?.call)
  return compaction?.transition != null && compaction.preparation.original.beforeModelCall !== null
}

function compactionNeeded(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'compaction-needed' }>,
): Step {
  const found = draft.calls[entry.call - 1]
  if (!needsCompaction(found) || found?.fed) return 'not-compactable'
  if (draft.compactions.some(item => item.call === entry.call)) return 'compacted-already'
  draft.compactions.push({
    call: entry.call,
    preparation: entry.preparation,
    compact: null,
    task: null,
    transition: null,
  })
  return null
}

function compacting(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'compacting' }>): Step {
  const at = draft.compactions.findIndex(item => item.compact === entry.call)
  const found = draft.compactions[at]
  if (found === undefined) return 'not-compacting'
  if (found.task !== null) return 'compacted-already'
  draft.compactions[at] = { ...found, task: entry.task }
  return null
}

function compacted(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'compacted' }>): Step {
  const at = draft.compactions.findIndex(item => item.compact === entry.call)
  const found = draft.compactions[at]
  if (found === undefined || found.task === null) return 'not-compacting'
  if (found.transition !== null || draft.calls[entry.call - 1]?.fed) return 'compacted-already'
  draft.compactions[at] = { ...found, transition: entry.transition }
  return null
}

const needsCompaction = (call: LoopCall | LoopRecordEntry | undefined): boolean =>
  call?.kind === 'blocked' && call.target.kind === 'model' && call.by === NEEDS_COMPACTION

const isCompaction = (call: LoopCall | undefined): boolean =>
  call?.kind === 'issued' && call.target.kind === 'compact'

const isAnswered = (
  call: LoopCall,
): call is Extract<LoopCall, { kind: 'issued' | 'blocked' }> &
  Readonly<{ target: LoopIssueTarget }> =>
  (call.kind === 'issued' || call.kind === 'blocked') && call.target.kind !== 'finish'

const sameTarget = (left: LoopEffectTarget, right: LoopIssueTarget): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

const passAt = (draft: Draft, call: number, point: string, action: ActionId | null): number =>
  draft.passes.findIndex(
    item => item.call === call && item.point === point && item.action === action,
  )

const actAt = (draft: Draft, call: CallNo, action: ActionId): number =>
  draft.acts.findIndex(item => item.call === call && item.action === action)

const actsOf = (draft: Draft, call: CallNo): readonly LoopAct[] =>
  draft.acts.filter(item => item.call === call)

const isBatch = (draft: Draft, call: number): boolean => {
  const found = draft.calls[call - 1]
  return found?.kind === 'asked' && found.target.kind === 'act'
}

function agentPass(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'agent-pass' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, point, action, chain } = entry
  if (call > draft.calls.length) return 'unknown-call'
  const actionPoint = point === 'before_action' || point === 'after_action'
  const named = isBatch(draft, call) && actionPoint
  if (named !== (action !== null)) return 'not-in-batch'
  if (action !== null) {
    const act = draft.acts[actAt(draft, call, action)]
    const nested = point === 'before_action' && nestedAt(draft, call, action) !== undefined
    if (act === undefined && !nested) return 'not-in-batch'
    const passed = act?.sent === true || act?.slot?.kind === 'denied'
    if (point === 'after_action' && !passed) return 'not-sent'
  }
  if (passAt(draft, call, point, action) >= 0) return 'pass-again'
  draft.passes.push({
    call,
    point,
    action,
    chain,
    members: 0,
    outcome: null,
    effect: null,
    reminded: [],
  })
  return null
}

function agentSettled(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'agent-member' | 'agent-passed' }>,
): Step {
  const at = passAt(draft, entry.call, entry.point, entry.action)
  const found = draft.passes[at]
  if (found === undefined) return 'not-a-pass'
  if (found.outcome !== null) return 'settled'
  if (entry.kind === 'agent-member') {
    if (entry.index !== found.members || entry.index >= found.chain.length)
      return 'member-out-of-order'
    draft.passes[at] = { ...found, members: found.members + 1 }
    return null
  }
  const done = entry.outcome === 'go' ? found.members === found.chain.length : found.members > 0
  if (!done) return 'members-open'
  draft.passes[at] = { ...found, outcome: entry.outcome, effect: entry.effect }
  return null
}

const passOpenAtEnd = (pass: AgentPass): boolean =>
  pass.outcome === null && pass.point !== 'after_terminal'

function observed(draft: Draft, entry: LoopRecordEntry): Step {
  const observes =
    (entry.kind === 'agent-member' || entry.kind === 'agent-passed') &&
    entry.point === 'after_terminal'
  return observes ? agentSettled(draft, entry) : 'after-finish'
}

function reminded(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'reminded' }>): Step {
  if (draft.calls[entry.call - 1]?.kind === 'pass') return loopReminded(draft, entry)
  const at = passAt(draft, entry.call, entry.point, entry.action)
  const found = draft.passes[at]
  if (found === undefined) return 'not-a-pass'
  if (found.outcome === null || entry.index >= found.members) return 'member-out-of-order'
  if (found.reminded.includes(entry.index)) return 'settled'
  draft.passes[at] = { ...found, reminded: [...found.reminded, entry.index] }
  return null
}

function loopReminded(
  draft: Draft,
  { call, point, action, index }: Extract<LoopRecordEntry, { kind: 'reminded' }>,
): Step {
  return settle(draft, call, found => {
    if (found.kind !== 'pass' || found.point !== point || action !== null) return 'not-a-pass'
    if (!found.fed || index >= found.members) return 'member-out-of-order'
    if (found.reminded.includes(index)) return 'settled'
    return { ...found, reminded: [...found.reminded, index] }
  })
}

function judged(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'judged' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, action, verdict } = entry
  const at = actAt(draft, call, action)
  const found = draft.acts[at]
  if (found === undefined) return 'not-in-batch'
  if (found.verdict !== null) return 'judged-again'
  if (draft.cards.some(card => card.call === call && card.action === action && isOpen(card)))
    return 'card-open'
  if (
    verdict.kind === 'allowed' &&
    draft.passes[passAt(draft, call, 'before_action', action)]?.outcome !== 'go'
  )
    return 'not-passed'
  draft.acts[at] = { ...found, verdict }
  return null
}

const nestedAt = (draft: Draft, call: CallNo, action: ActionId): LoopNested | undefined =>
  draft.nested.find(item => item.call === call && item.action === action)

function nestedAsked(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'nested-asked' }>,
): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, parent, ordinal } = entry
  const act = draft.acts[actAt(draft, call, parent)]
  if (act === undefined) return 'not-in-batch'
  if (!act.sent || act.slot !== null || act.held) return 'parent-settled'
  const action = nestedActionOf(parent, ordinal)
  if (!('ok' in action) || nestedAt(draft, call, action.ok) !== undefined) return 'nested-again'
  draft.nested.push({ call, parent, ordinal, action: action.ok, verdict: null })
  return null
}

function nestedJudged(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'nested-judged' }>,
): Step {
  const at = draft.nested.findIndex(
    item =>
      item.call === entry.call && item.parent === entry.parent && item.ordinal === entry.ordinal,
  )
  const found = draft.nested[at]
  if (found === undefined) return 'not-asked'
  if (found.verdict !== null) return 'judged-again'
  const { call, action } = found
  if (draft.cards.some(card => card.call === call && card.action === action && isOpen(card)))
    return 'card-open'
  if (entry.verdict.kind === 'allowed') {
    if (draft.state.kind === 'cancelled') return 'after-cancel'
    if (draft.passes[passAt(draft, call, 'before_action', action)]?.outcome !== 'go')
      return 'not-passed'
  }
  draft.nested[at] = { ...found, verdict: entry.verdict }
  return null
}

function sent(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'sent' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, action } = entry
  const at = actAt(draft, call, action)
  const found = draft.acts[at]
  if (found === undefined) return 'not-in-batch'
  if (found.sent) return 'sent-again'
  if (found.verdict?.kind !== 'allowed') return 'not-allowed'
  if (!barrierOpen(draft, call)) return 'barrier-closed'
  const siblings = actsOf(draft, call)
  if (waitsOnEarlier(siblings.slice(0, siblings.indexOf(found)), found)) return 'out-of-order'
  draft.acts[at] = { ...found, sent: true }
  return null
}

function slotted(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'slot' }>): Step {
  const { call, action, slot } = entry
  const at = actAt(draft, call, action)
  const found = draft.acts[at]
  if (found === undefined) return 'not-in-batch'
  if (found.slot !== null || found.held) return 'settled'
  const waits = slotWaits(draft, found, slot)
  if (waits !== null) return waits
  draft.acts[at] = { ...found, slot }
  return null
}

function said(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'said' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const acts = actsOf(draft, entry.call)
  const at = acts.findIndex(act => act.action === entry.action)
  const found = acts[at]
  if (found === undefined) return 'not-in-batch'
  if (found.said) return 'said-again'
  if (acts.some(act => act.slot === null)) return 'unslotted'
  if (acts.slice(0, at).some(act => !act.said)) return 'out-of-order'
  draft.acts[actAt(draft, entry.call, entry.action)] = { ...found, said: true }
  return null
}

function slotWaits(draft: Draft, act: LoopAct, slot: LoopSlot): Step {
  if (slot.kind === 'denied') {
    if (act.verdict?.kind !== 'denied') return 'not-denied'
    return barrierOpen(draft, act.call) ? null : 'barrier-closed'
  }
  if (!act.sent) return 'not-sent'
  if (slot.kind !== 'received') return null
  const after = draft.passes[passAt(draft, act.call, 'after_action', act.action)]
  return after === undefined || after.outcome === null ? 'not-passed' : null
}

function cardOpened(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'card-opened' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, action, point, passage, round } = entry
  if (call > draft.calls.length) return 'unknown-call'
  if (action !== null && actAt(draft, call, action) < 0 && !nestedAt(draft, call, action))
    return 'not-in-batch'
  if (draft.cards.some(card => card.round === round)) return 'round-again'
  const same = (card: LoopCard) =>
    card.call === call && card.action === action && card.point === point
  if (draft.cards.some(card => same(card) && isOpen(card))) return 'card-open'
  draft.cards.push({
    call,
    action,
    point,
    passage,
    round,
    state: 'opened',
    closing: null,
    cards: [],
  })
  return null
}

function cardSettled(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'card-presented' | 'card-answered' | 'card-closed' }>,
): Step {
  const at = draft.cards.findIndex(card => card.round === entry.round)
  const found = draft.cards[at]
  if (found === undefined) return 'unknown-card'
  const cancelled = draft.state.kind === 'cancelled'
  if (!isOpen(found)) return 'settled'
  switch (entry.kind) {
    case 'card-presented':
      if (cancelled) return 'after-cancel'
      if (found.state !== 'opened') return 'settled'
      draft.cards[at] = { ...found, state: 'presented', cards: entry.cards }
      return null
    case 'card-answered':
      if (cancelled) return 'after-cancel'
      if (found.state !== 'presented') return 'not-presented'
      draft.cards[at] = { ...found, state: 'answered' }
      return null
    case 'card-closed':
      if ((entry.why === 'cancelled') !== cancelled) return 'closing-reason'
      draft.cards[at] = { ...found, state: 'closed', closing: entry.why }
      return null
  }
}

function voidable(draft: Draft, call: CallNo, action: ActionId): 'model' | 'tool' | null {
  const found = draft.calls[call - 1]
  if (found?.kind === 'issued' && !found.fed) {
    const { target } = found
    const outside = target.kind === 'model' || target.kind === 'tool'
    return outside && target.action === action ? target.kind : null
  }
  const act = draft.acts.find(item => item.call === call && item.action === action)
  return act?.sent === true && act.slot === null ? 'tool' : null
}

// A void sends a model intent the Model never took again under its next action; any other void is answered next.
function voidedIntent(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'voided' }>): Step {
  const { call, action, cause, again } = entry
  const intent = voidable(draft, call, action)
  if (intent === null || (intent === 'tool' && cause !== 'not-accepted')) return 'not-voidable'
  if (again !== null && (intent !== 'model' || cause !== 'not-accepted' || again === action))
    return 'not-voidable'
  draft.voided.push({ call, action, cause })
  const found = draft.calls[call - 1]
  if (again === null || found?.kind !== 'issued' || found.target.kind !== 'model') return null
  const request = found.request ?? null
  const next = { ...found.target, action: again }
  draft.calls[call - 1] = { kind: 'asked', call, target: next, request, fed: false, held: false }
  return null
}

function concluded(draft: Draft, call: CallNo, index: number): Step {
  return settle(draft, call, found => {
    if (found.kind !== 'pass') return 'not-a-pass'
    if (found.fed) return 'settled'
    if (index !== found.members || index >= found.chain.length) return 'member-out-of-order'
    return { ...found, members: found.members + 1 }
  })
}

function fedTo(draft: Draft, call: CallNo, answer: LoopAnswer): Step {
  return settle(draft, call, found => {
    if (found.fed) return 'settled'
    const batched = found.kind === 'asked' && found.target.kind === 'act'
    if (!batched && answer.kind === 'slots') return 'answer-shape'
    if (batched && answer.kind !== 'slots' && answer.kind !== 'failed') return 'answer-shape'
    const model = found.kind === 'issued' && found.target.kind === 'model'
    if (answer.kind === 'rejected' && !model) return 'answer-shape'
    const outside = found.kind !== 'pass' && found.kind !== 'taken' && found.target.kind !== 'act'
    if (
      answer.kind === 'failed' &&
      !batched &&
      !(outside && ['model', 'compact'].includes(found.target.kind))
    )
      return 'answer-shape'
    if (batched && actsOf(draft, call).some(act => act.slot === null)) return 'unanswered'
    if (answer.kind === 'slots' && actsOf(draft, call).some(act => !act.said)) return 'unsaid'
    if (found.kind === 'asked' && !batched) return 'unanswered'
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

function actHeld(draft: Draft, call: CallNo, action: ActionId, why: 'background' | 'cancel'): Step {
  const at = actAt(draft, call, action)
  const found = draft.acts[at]
  if (found === undefined) return 'not-in-batch'
  if (!found.sent) return 'not-sent'
  if (found.slot !== null || found.held) return 'settled'
  if (why !== 'cancel' || draft.state.kind !== 'cancelled') return 'custody-reason'
  draft.acts[at] = { ...found, held: true }
  return null
}

function finished(draft: Draft, outcome: LoopOutcome): Step {
  const cancelled = draft.state.kind === 'cancelled'
  if (cancelled !== (outcome.kind === 'cancelled')) return 'finish-outcome'
  if (outcome.kind === 'complete' && !draft.calls.some(finishCalled)) return 'finish-outcome'
  if (loopObligations(draft).length > 0 || (!cancelled && draft.passes.some(passOpenAtEnd)))
    return 'obligations-open'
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
