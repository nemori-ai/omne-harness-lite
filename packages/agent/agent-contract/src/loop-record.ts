import { goesOn, isLasting } from '@omne-harness/canonical-json/record'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { memberActPlace, nestedActionOf } from './identity.ts'
import type { ActionId } from './identity.ts'
import type { LoopAct, LoopSlot } from './loop-act.ts'
import type { LoopRecordBreak, LoopRecordRule } from './loop-record-rules.ts'
import type { LoopOutcome } from './loop-outcome.ts'
import type { LoopFinalStanding } from './loop-record-shape.ts'
export * from './loop-record-shape.ts'
import { NEEDS_COMPACTION } from './loop-record-shape.ts'
import type {
  CallNo,
  LoopAdoptionPin,
  LoopIssueTarget,
  LoopReadTarget,
  LoopActTarget,
  LoopAtOnceTarget,
  LoopEffectTarget,
  LoopAnswer,
  LoopRecordEntry,
  LoopCall,
  LoopNested,
  LoopCard,
  LoopRecordState,
  AgentPass,
  LoopCut,
  LoopRecordView,
  LoopObligation,
  LoopHumanWait,
} from './loop-record-shape.ts'

type Lists = Pick<
  LoopRecordView,
  | 'calls'
  | 'passes'
  | 'acts'
  | 'cards'
  | 'compactions'
  | 'nested'
  | 'cuts'
  | 'fed'
  | 'openLive'
  | 'voided'
  | 'stopping'
>
type Owned = { -readonly [K in keyof Lists]?: Lists[K][number][] }

type Draft = Lists & {
  readonly closed: Closed
  adoption: LoopAdoptionPin
  state: LoopRecordState
  length: number
  readonly owned: Owned
}

function own<K extends keyof Lists>(draft: Draft, name: K): Lists[K][number][] {
  const { owned } = draft
  const known = owned[name] as Lists[K][number][] | undefined
  if (known !== undefined) return known
  const made: Lists[K][number][] = [...draft[name]]
  Object.assign(owned, { [name]: made })
  Object.assign(draft, { [name]: made })
  return made
}

function put<K extends keyof Lists>(draft: Draft, name: K, at: number, value: Lists[K][number]) {
  Object.freeze(value)
  own(draft, name)[at] = value
}

function add<K extends keyof Lists>(draft: Draft, name: K, value: Lists[K][number]): void {
  Object.freeze(value)
  own(draft, name).push(value)
}

type Step = LoopRecordRule | null

type Folded = Readonly<{
  entries: readonly LoopRecordEntry[]
  through: number
  view: LoopRecordView
}>

type FoldLoopRecord = (
  entries: readonly LoopRecordEntry[],
) => Outcome<LoopRecordView, LoopRecordBreak>

/** A fold that starts from the last one it made of the record, kept by its first entry: a record read in two forms takes two. */
export function loopRecordFold(): FoldLoopRecord {
  const folds = new WeakMap<LoopRecordEntry, Folded>()
  const foldedBefore = (entries: readonly LoopRecordEntry[]): Folded | undefined => {
    const [first] = entries
    const last = first && folds.get(first)
    return last && goesOn(last.entries, last.through, entries) ? last : undefined
  }
  return entries => {
    const before = foldedBefore(entries)
    if (before?.through === entries.length) return succeed(before.view)
    const fresh = entries.slice(before?.through)
    const folded = before === undefined ? foldedAnew(entries) : extendLoopRecord(before.view, fresh)
    if ('ok' in folded && fresh.every(isLasting))
      folds.set(entries[0]!, { entries, through: entries.length, view: folded.ok })
    return folded
  }
}

const foldWhole = loopRecordFold()

export function foldLoopRecord(
  entries: readonly LoopRecordEntry[],
): Outcome<LoopRecordView, LoopRecordBreak> {
  return foldWhole(entries)
}

function foldedAnew(entries: readonly LoopRecordEntry[]): Outcome<LoopRecordView, LoopRecordBreak> {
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
    cuts: [],
    fed: [],
    openLive: [],
    voided: [],
    stopping: [],
    state: { kind: 'open' },
    length: 1,
  }
  return extendLoopRecord(start, rest)
}

export function extendLoopRecord(
  view: LoopRecordView,
  entries: readonly LoopRecordEntry[],
): Outcome<LoopRecordView, LoopRecordBreak> {
  const before = closedThrough.get(view) ?? closedAfter(view)
  const draft: Draft = { ...view, owned: {}, closed: before }
  for (const entry of entries) {
    const broken = apply(draft, entry)
    if (broken !== null) return fail({ at: draft.length, rule: broken })
    draft.length += 1
  }
  const { owned, closed: _before, ...rest } = draft
  for (const list of Object.values(owned)) Object.freeze(list)
  const extended: LoopRecordView = Object.freeze(rest)
  closedThrough.set(extended, closedAfter(extended, before))
  return succeed(extended)
}

/** How far every call, and every act, is closed; and from where on lie the acts and the passes of the calls after. */
type Closed = Readonly<{ calls: number; acts: number; actsOfOpen: number; passesOfOpen: number }>
type Listed = Pick<LoopRecordView, 'calls' | 'acts' | 'passes' | 'openLive'>

const closedThrough = new WeakMap<object, Closed>()

const callClosed = (view: Pick<LoopRecordView, 'openLive'>, call: LoopCall): boolean =>
  call.held || (call.fed && !view.openLive.includes(call.call))
const actClosed = (act: LoopAct): boolean =>
  act.slot !== null || act.held || (act.use === 'judge' && act.verdict !== null)

const NONE_CLOSED: Closed = { calls: 0, acts: 0, actsOfOpen: 0, passesOfOpen: 0 }

function past(list: readonly Readonly<{ call: CallNo }>[], from: number, calls: number): number {
  let at = from
  while (at < list.length && list[at]!.call <= calls) at += 1
  return at
}

function closedAfter(view: Listed, before: Closed = NONE_CLOSED): Closed {
  let { calls, acts } = before
  while (calls < view.calls.length && callClosed(view, view.calls[calls]!)) calls += 1
  while (acts < view.acts.length && actClosed(view.acts[acts]!)) acts += 1
  const actsOfOpen = past(view.acts, before.actsOfOpen, calls)
  return { calls, acts, actsOfOpen, passesOfOpen: past(view.passes, before.passesOfOpen, calls) }
}

type Passing = Pick<AgentPass, 'call' | 'action'> & Readonly<{ point: string }>

function passIn(
  { passes }: Pick<LoopRecordView, 'passes'>,
  { calls, passesOfOpen }: Closed,
  { call, point, action }: Passing,
): number {
  for (let at = passes.length - 1; at >= (call > calls ? passesOfOpen : 0); at -= 1) {
    const pass = passes[at]!
    if (pass.call === call && pass.point === point && pass.action === action) return at
  }
  return -1
}

const actsIn = (
  { acts }: Pick<LoopRecordView, 'acts'>,
  { calls, actsOfOpen }: Closed,
  call: CallNo,
): readonly LoopAct[] =>
  (call > calls ? acts.slice(actsOfOpen) : acts).filter(item => item.call === call)

/** The pass of a call at a point; one of a call still open is found without going through the calls closed before it. */
export const loopPass = (view: LoopRecordView, passing: Passing): AgentPass | undefined =>
  view.passes[passIn(view, closedThrough.get(view) ?? NONE_CLOSED, passing)]

export const loopActs = (view: LoopRecordView, call: CallNo): readonly LoopAct[] =>
  actsIn(view, closedThrough.get(view) ?? NONE_CLOSED, call)

export function loopOpenTail(
  view: Pick<LoopRecordView, 'calls' | 'acts' | 'openLive'>,
): Pick<LoopRecordView, 'calls' | 'acts'> {
  const { calls, acts } = closedThrough.get(view) ?? closedAfter({ ...view, passes: [] })
  return { calls: view.calls.slice(calls), acts: view.acts.slice(acts) }
}

/** What is still open: outside calls neither fed nor held, sent actions without a slot, cards not answered or closed. */
export function loopObligations(view: LoopRecordView): readonly LoopObligation[] {
  const tail = loopOpenTail(view)
  const calls = tail.calls.flatMap((call): LoopObligation[] => {
    if (callClosed(view, call)) return []
    if (call.kind === 'pass') return [{ call: call.call, kind: 'pass' }]
    if (call.kind === 'issued' && call.target.kind !== 'finish')
      return [{ call: call.call, kind: call.target.kind, action: call.target.action }]
    return []
  })
  const acts = tail.acts.flatMap((act): LoopObligation[] =>
    isOut(act) ? [{ call: act.call, kind: 'act', action: act.action }] : [],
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

const isOut = (act: LoopAct): boolean => act.sent && act.slot === null && !act.held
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
  withdrawing: (draft, { call, of }) => {
    const waited = draft.calls[of - 1]
    if (waited === undefined || waited.fed || of >= call) return 'withdrawn-unwaited'
    return open(draft, call, { kind: 'withdrawal', call, of, fed: false, held: false })
  },
  'agent-pass': (draft, entry) => agentPass(draft, entry),
  'agent-member': (draft, entry) => agentSettled(draft, entry),
  'agent-passed': (draft, entry) => agentSettled(draft, entry),
  reminded: (draft, entry) => reminded(draft, entry),
  'truncation-reminded': (draft, { call }) => {
    const at = draft.cuts.findIndex(cut => cut.call === call)
    const cut = draft.cuts[at]
    if (cut === undefined) return 'not-truncated'
    if (cut.reminded) return 'settled'
    put(draft, 'cuts', at, { ...cut, reminded: true })
    return null
  },
  'again-reminded': (draft, { call }) => {
    const asked = draft.calls[call - 1]
    const asks = asked?.kind === 'asked' && asked.target.kind === 'model' && !asked.fed
    return asks ? null : 'not-asked'
  },
  judged: (draft, entry) => judged(draft, entry),
  'nested-asked': (draft, entry) => nestedAsked(draft, entry),
  'nested-judged': (draft, entry) => nestedJudged(draft, entry),
  'member-asked': (draft, entry) => memberAsked(draft, entry),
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
  finished: (draft, entry) => finished(draft, entry.outcome, entry.standing),
  voided: (draft, entry) => voidedIntent(draft, entry),
  'live-ended': (draft, entry) => liveEnded(draft, entry.call),
  stopping: (draft, entry) => stopping(draft, entry.call, entry.action),
}

function apply(draft: Draft, entry: LoopRecordEntry): Step {
  if (draft.state.kind === 'finished') return observed(draft, entry)
  const rule = RULES[entry.kind] as (draft: Draft, entry: LoopRecordEntry) => Step
  return rule(draft, entry)
}

function open(draft: Draft, call: CallNo, opened: LoopCall): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  if (call !== draft.calls.length + 1) return 'call-out-of-order'
  add(draft, 'calls', opened)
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
    add(draft, 'acts', {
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
  put(draft, 'calls', call - 1, changed)
  return null
}

function answered(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }>,
  target: LoopIssueTarget | LoopReadTarget,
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

function lastAnsweredBefore(draft: Draft, call: CallNo): Answered | undefined {
  for (let at = call - 2; at >= 0; at -= 1) {
    const found = draft.calls[at]
    if (found === undefined || !isAnswered(found)) continue
    if (found.target.kind === 'model' || found.target.kind === 'compact') return found
  }
  return undefined
}

// One preparation compacts at most once, right after the model call that saved it; the next request needs none.
function compactionRule(
  draft: Draft,
  entry: Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }>,
  target: LoopIssueTarget | LoopReadTarget,
): Step {
  const last = lastAnsweredBefore(draft, entry.call)
  if (target.kind !== 'compact' || entry.kind !== 'issued')
    return needsCompaction(entry) && isCompaction(last) ? 'compacted-already' : null
  const at = draft.compactions.length - 1
  const needed = draft.compactions[at]
  if (!needsCompaction(last) || needed === undefined || needed.call !== last?.call)
    return 'not-compactable'
  if (needed.compact !== null) return 'compacted-already'
  put(draft, 'compactions', at, { ...needed, compact: entry.call })
  return null
}

function carriesPass(draft: Draft, call: CallNo): boolean {
  const last = lastAnsweredBefore(draft, call)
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
  add(draft, 'compactions', {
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
  put(draft, 'compactions', at, { ...found, task: entry.task })
  return null
}

function compacted(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'compacted' }>): Step {
  const at = draft.compactions.findIndex(item => item.compact === entry.call)
  const found = draft.compactions[at]
  if (found === undefined || found.task === null) return 'not-compacting'
  if (found.transition !== null || draft.calls[entry.call - 1]?.fed) return 'compacted-already'
  put(draft, 'compactions', at, { ...found, transition: entry.transition })
  return null
}

const needsCompaction = (call: LoopCall | LoopRecordEntry | undefined): boolean =>
  call?.kind === 'blocked' && call.target.kind === 'model' && call.by === NEEDS_COMPACTION

const isCompaction = (call: LoopCall | undefined): boolean =>
  call?.kind === 'issued' && call.target.kind === 'compact'

type Answered = Extract<LoopCall, { kind: 'issued' | 'blocked' }> &
  Readonly<{ target: LoopIssueTarget }>

const isAnswered = (call: LoopCall): call is Answered =>
  (call.kind === 'issued' || call.kind === 'blocked') && call.target.kind !== 'finish'

const sameTarget = (left: LoopEffectTarget, right: LoopIssueTarget | LoopReadTarget): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

const passAt = (draft: Draft, call: number, point: string, action: ActionId | null): number =>
  passIn(draft, draft.closed, { call, point, action })

function actAt({ acts, closed }: Draft, call: CallNo, action: ActionId): number {
  for (let at = acts.length - 1; at >= (call > closed.calls ? closed.actsOfOpen : 0); at -= 1) {
    const act = acts[at]!
    if (act.call === call && act.action === action) return at
  }
  return -1
}

const actsOf = (draft: Draft, call: CallNo): readonly LoopAct[] => actsIn(draft, draft.closed, call)

const isBatch = (draft: Draft, call: number): boolean => {
  const found = draft.calls[call - 1]
  return found?.kind === 'asked' && found.target.kind === 'act'
}

function agentPass(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'agent-pass' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, point, action, chain } = entry
  if (call > draft.calls.length) return 'unknown-call'
  const actionPoint = point === 'before_action' || point === 'after_action'
  const ofMember = action !== null && draft.acts[actAt(draft, call, action)]?.use !== undefined
  const named = (isBatch(draft, call) || ofMember) && actionPoint
  if (named !== (action !== null)) return 'not-in-batch'
  if (action !== null) {
    const act = draft.acts[actAt(draft, call, action)]
    const nested = point === 'before_action' && nestedAt(draft, call, action) !== undefined
    if (act === undefined && !nested) return 'not-in-batch'
    const passed = act?.sent === true || act?.slot?.kind === 'denied'
    if (point === 'after_action' && !passed) return 'not-sent'
  }
  if (passAt(draft, call, point, action) >= 0) return 'pass-again'
  add(draft, 'passes', {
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
    if (entry.point === 'before_terminal' && memberActsOpen(draft, entry.call))
      return 'member-waits'
    put(draft, 'passes', at, { ...found, members: found.members + 1 })
    return null
  }
  const done = entry.outcome === 'go' ? found.members === found.chain.length : found.members > 0
  if (!done) return 'members-open'
  put(draft, 'passes', at, { ...found, outcome: entry.outcome, effect: entry.effect })
  return null
}

const passOpenAtEnd = (draft: Draft, { call, point, outcome }: AgentPass): boolean =>
  outcome === null &&
  point !== 'after_terminal' &&
  !(point === 'before_terminal' && draft.fed.includes(call))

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
  put(draft, 'passes', at, { ...found, reminded: [...found.reminded, entry.index] })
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
  put(draft, 'acts', at, { ...found, verdict })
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
  add(draft, 'nested', { call, parent, ordinal, action: action.ok, verdict: null })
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
  put(draft, 'nested', at, { ...found, verdict: entry.verdict })
  return null
}

const memberActsOpen = (draft: Draft, call: CallNo): boolean =>
  actsOf(draft, call).some(act => act.use !== undefined && !actClosed(act))

function memberAsked(
  draft: Draft,
  { call, action, use }: Extract<LoopRecordEntry, { kind: 'member-asked' }>,
): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const pass = draft.passes[passAt(draft, call, 'before_terminal', null)]
  const place = memberActPlace(action)
  if (pass === undefined || place?.call !== call) return 'not-a-pass'
  if (pass.outcome !== null) return 'settled'
  if (place.member !== pass.members || place.member >= pass.chain.length)
    return 'member-out-of-order'
  const before = actsOf(draft, call).filter(
    act => memberActPlace(act.action)?.member === place.member,
  )
  if (place.ordinal !== before.length) return 'out-of-order'
  const asked = { call, action, verdict: null, sent: false, slot: null, held: false, said: false }
  add(draft, 'acts', { ...asked, use })
  return null
}

function sent(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'sent' }>): Step {
  if (draft.state.kind === 'cancelled') return 'after-cancel'
  const { call, action, untilMs } = entry
  const at = actAt(draft, call, action)
  const found = draft.acts[at]
  if (found === undefined) return 'not-in-batch'
  if (found.sent) return 'sent-again'
  if (found.verdict?.kind !== 'allowed' || found.use === 'judge') return 'not-allowed'
  if (!barrierOpen(draft, call)) return 'barrier-closed'
  const siblings = actsOf(draft, call)
  if (waitsOnEarlier(siblings.slice(0, siblings.indexOf(found)), found)) return 'out-of-order'
  put(draft, 'acts', at, { ...found, sent: true, ...(untilMs !== undefined && { untilMs }) })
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
  put(draft, 'acts', at, { ...found, slot })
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
  put(draft, 'acts', actAt(draft, entry.call, entry.action), { ...found, said: true })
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
  add(draft, 'cards', {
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
      put(draft, 'cards', at, { ...found, state: 'presented', cards: entry.cards })
      return null
    case 'card-answered':
      if (cancelled) return 'after-cancel'
      if (found.state !== 'presented') return 'not-presented'
      put(draft, 'cards', at, { ...found, state: 'answered' })
      return null
    case 'card-closed':
      if ((entry.why === 'cancelled') !== cancelled) return 'closing-reason'
      put(draft, 'cards', at, { ...found, state: 'closed', closing: entry.why })
      return null
  }
}

export function loopVoidable(
  view: Pick<LoopRecordView, 'calls' | 'acts'>,
  call: CallNo,
  action: ActionId,
): 'model' | 'tool' | null {
  const found = view.calls[call - 1]
  if (found?.kind === 'issued' && !found.fed) {
    const { target } = found
    const outside = target.kind === 'model' || target.kind === 'tool'
    return outside && target.action === action ? target.kind : null
  }
  const act = view.acts.find(item => item.call === call && item.action === action)
  return act?.sent === true && act.slot === null ? 'tool' : null
}

// A void sends a model intent the Model never took again under its next action; any other void is answered next.
function voidedIntent(draft: Draft, entry: Extract<LoopRecordEntry, { kind: 'voided' }>): Step {
  const { call, action, cause, again } = entry
  const intent = loopVoidable(draft, call, action)
  if (intent === null || (intent === 'tool' && cause !== 'not-accepted')) return 'not-voidable'
  if (again !== null && (intent !== 'model' || cause !== 'not-accepted' || again === action))
    return 'not-voidable'
  add(draft, 'voided', { call, action, cause })
  const found = draft.calls[call - 1]
  if (again === null || found?.kind !== 'issued' || found.target.kind !== 'model') return null
  const request = found.request ?? null
  const next = { ...found.target, action: again }
  put(draft, 'calls', call - 1, {
    kind: 'asked',
    call,
    target: next,
    request,
    fed: false,
    held: false,
  })
  return null
}

const isLive = (call: LoopCall): boolean =>
  call.kind === 'issued' && call.target.kind === 'model' && call.target.named === 'live'

// A live call stays open from the answer that opened it until its end is recorded; nothing else closes it.
function liveEnded(draft: Draft, call: CallNo): Step {
  const found = draft.calls[call - 1]
  if (found === undefined) return 'unknown-call'
  if (!isLive(found)) return 'not-live'
  if (!found.fed) return 'unanswered'
  const at = draft.openLive.indexOf(call)
  if (at < 0) return 'settled'
  own(draft, 'openLive').splice(at, 1)
  return null
}

function stopping(draft: Draft, call: CallNo, action: ActionId): Step {
  const isOfMember = draft.acts[actAt(draft, call, action)]?.use !== undefined
  if (draft.state.kind !== 'cancelled' && !isOfMember) return 'stopping-before-cancel'
  if (draft.stopping.includes(action)) return 'stopping-again'
  const owed = loopObligations(draft).some(
    o => o.call === call && 'action' in o && o.action === action,
  )
  if (!owed) return 'settled'
  add(draft, 'stopping', action)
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

const AT_ONCE: ReadonlySet<string> = new Set(['read', 'live'])

export function answersAtOnce(target: LoopEffectTarget): target is LoopAtOnceTarget {
  return AT_ONCE.has(target.kind)
}

function outsideTarget(found: Exclude<LoopCall, Readonly<{ kind: 'withdrawal' }>>): string | null {
  if (found.kind === 'pass' || found.kind === 'taken') return null
  return found.target.kind === 'act' ? null : found.target.kind
}

function endsOutside(
  answer: LoopAnswer,
  found: Exclude<LoopCall, Readonly<{ kind: 'withdrawal' }>>,
  batched: boolean,
): boolean {
  if (answer.kind !== 'failed' && answer.kind !== 'handed-off') return false
  const target = outsideTarget(found)
  if (answer.kind === 'handed-off') return target !== 'compact'
  return !batched && target !== 'model' && target !== 'compact'
}

function fedTo(draft: Draft, call: CallNo, answer: LoopAnswer): Step {
  return settle(draft, call, found => {
    if (found.fed) return 'settled'
    if (found.kind === 'withdrawal') {
      if (answer.kind !== 'inline') return 'answer-shape'
      add(draft, 'fed', call)
      return { ...found, fed: true }
    }
    const batched = found.kind === 'asked' && found.target.kind === 'act'
    if (!batched && answer.kind === 'slots') return 'answer-shape'
    if (batched && answer.kind !== 'slots' && answer.kind !== 'failed') return 'answer-shape'
    const model = found.kind === 'issued' && found.target.kind === 'model'
    if ((answer.kind === 'rejected' || answer.kind === 'truncated') && !model) return 'answer-shape'
    if (endsOutside(answer, found, batched)) return 'answer-shape'
    if (batched && actsOf(draft, call).some(act => act.slot === null)) return 'unanswered'
    if (!batched && actsOf(draft, call).some(isOut)) return 'unanswered'
    if (answer.kind === 'slots' && actsOf(draft, call).some(act => !act.said)) return 'unsaid'
    if (found.kind === 'asked' && !batched && !answersAtOnce(found.target)) return 'unanswered'
    if (isLive(found) && answer.kind === 'inline') add(draft, 'openLive', call)
    if (answer.kind === 'truncated') add(draft, 'cuts', cutOf(call, answer))
    add(draft, 'fed', call)
    return { ...found, fed: true }
  })
}

function cutOf(call: CallNo, answer: Extract<LoopAnswer, { kind: 'truncated' }>): LoopCut {
  const { source, dropped, nothingKept } = answer
  const lost = nothingKept === undefined ? {} : { nothingKept }
  return { call, source, dropped, ...lost, reminded: false }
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
  put(draft, 'acts', at, { ...found, held: true })
  return null
}

function finished(draft: Draft, outcome: LoopOutcome, standing: LoopFinalStanding): Step {
  const cancelled = draft.state.kind === 'cancelled'
  if (cancelled !== (outcome.kind === 'cancelled')) return 'finish-outcome'
  if (outcome.kind === 'complete' && !draft.calls.some(finishCalled)) return 'finish-outcome'
  if (
    loopObligations(draft).length > 0 ||
    (!cancelled && draft.passes.some(pass => passOpenAtEnd(draft, pass)))
  )
    return 'obligations-open'
  draft.state = { kind: 'finished', outcome, standing }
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
