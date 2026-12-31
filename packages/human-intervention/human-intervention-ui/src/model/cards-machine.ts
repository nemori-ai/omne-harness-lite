import type {
  HumanInterventionCardItem,
  HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import type { BodyOf, ClientOf, ObservationEnd } from '@omne-harness/sdk/core'
import {
  EMPTY_FORM,
  filledOf,
  keptOf,
  withoutSecrets,
  type FormDraft,
  type FormFilled,
  type FormKept,
} from './form-draft.ts'

type Client = ClientOf<HumanInterventionProtocol>
type Answer<K extends Exclude<keyof Client, 'observe'>> = Awaited<ReturnType<Client[K]>>
export type ListAnswer = Answer<'list-cards'>
export type ReplyAnswer =
  | Answer<'submit-reply'>
  | Answer<'query-submit-reply'>
  | Answer<'submit-form'>
  | Answer<'query-submit-form'>
export type CardAnswer = Answer<'read-card'>
export type Reply = BodyOf<HumanInterventionProtocol['operations']['submit-reply']>['reply']
export type CardRef = HumanInterventionCardItem['card']['ref']
export type CardsEnd = ObservationEnd<HumanInterventionProtocol['observations']['observe-cards']>

export type Notice = Readonly<{
  kind: 'refused' | 'unavailable' | 'unknown'
  text: string
}>

/** Why a card closed without this reply: neutral, since being closed is not a failure. */
export type ClosedReason = Readonly<{ kind: 'done'; text: string }>

export type Live =
  | Readonly<{ kind: 'off' }>
  | Readonly<{ kind: 'on'; generation: number; attempt: number }>
  | Readonly<{ kind: 'retrying'; generation: number; attempt: number }>
  | Readonly<{ kind: 'denied' }>

type Addressed = Readonly<{ card: CardRef; expectedRevision: string; replyId: string }>
export type Outgoing =
  | (Addressed & Readonly<{ reply: Reply }>)
  | (Addressed & Readonly<{ form: FormFilled }>)
/** What stays of an outgoing answer while its result is awaited or unknown: a form without its secret values. */
export type Sent =
  | (Addressed & Readonly<{ reply: Reply }>)
  | (Addressed & Readonly<{ form: FormKept }>)

export type Submit =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'submitting'; sent: Sent }>
  | Readonly<{ kind: 'unknown'; sent: Sent; confirming: boolean; notice: Notice }>
  | Readonly<{ kind: 'refused'; notice: Notice }>

export type Entry = Readonly<{ key: string; item: HumanInterventionCardItem; submit: Submit }>

export type Choice =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'option'; optionId: string }>
  | Readonly<{ kind: 'words' }>
  | Readonly<{ kind: 'decline' }>
  | Readonly<{ kind: 'form' }>

export type Draft = Readonly<{ choice: Choice; text: string; form?: FormDraft }>

export type Planned = Readonly<{ key: string; replyId: string }>

export type Queued = Readonly<{ key: string; sent: Outgoing }>

/** One paper being sent card by card: the card whose answer is awaited, and those still to go with what they send. */
export type Batch = Readonly<{ sending: string; queue: readonly Queued[] }>

export type Closed = Readonly<{
  key: string
  item: HumanInterventionCardItem
  draft: Draft
  notice: ClosedReason
}>

/** A section recorded while its submit still runs: it holds its place until the submit ends, then leaves with the rest. */
export type Recorded = Readonly<{ key: string; item: HumanInterventionCardItem; draft: Draft }>

export type Read =
  | Readonly<{ kind: 'never' }>
  | Readonly<{
      kind: 'reading'
      token: number
      collected: readonly HumanInterventionCardItem[]
      partial: boolean
    }>
  | Readonly<{ kind: 'read'; partial: boolean }>
  | Readonly<{ kind: 'failed'; notice: Notice }>

export type State = Readonly<{
  entries: readonly Entry[]
  read: Read
  issued: number
  again: boolean
  live: Live
  generations: number
  drafts: Readonly<Record<string, Draft>>
  batches: Readonly<Record<string, Batch>>
  closed: readonly Closed[]
  recorded: readonly Recorded[]
}>

/** The awaiting-answer count: the cards listed as waiting for the person to answer. */
export const awaitingCount = (state: State): number => state.entries.length

export type Event =
  | Readonly<{ kind: 'read-list' }>
  | Readonly<{ kind: 'list-answered'; token: number; answer: ListAnswer }>
  | Readonly<{ kind: 'draft'; key: string; draft: Draft }>
  | Readonly<{ kind: 'submit-group'; group: string; planned: readonly Planned[] }>
  | Readonly<{ kind: 'reply-answered'; key: string; replyId: string; answer: ReplyAnswer }>
  | Readonly<{ kind: 'confirm'; key: string }>
  | Readonly<{ kind: 'dismiss'; key: string }>
  | Readonly<{ kind: 'watch' }>
  | Readonly<{ kind: 'unwatch' }>
  | Readonly<{ kind: 'frame'; generation: number }>
  | Readonly<{ kind: 'observation-ended'; generation: number; end: CardsEnd }>
  | Readonly<{ kind: 'reconnect-due'; generation: number }>
  | Readonly<{ kind: 'card-read'; key: string; answer: CardAnswer }>

export type Effect =
  | Readonly<{ kind: 'list'; token: number; cursor: string | null }>
  | Readonly<{ kind: 'submit'; key: string; sent: Outgoing }>
  | Readonly<{ kind: 'query'; key: string; sent: Sent }>
  | Readonly<{ kind: 'read-card'; key: string; card: CardRef }>
  | Readonly<{ kind: 'observe'; generation: number }>
  | Readonly<{ kind: 'stop-observing' }>
  | Readonly<{ kind: 'reconnect-later'; generation: number; attempt: number }>

export type Step = Readonly<{ state: State; effects: readonly Effect[] }>

export const EMPTY_DRAFT: Draft = { choice: { kind: 'none' }, text: '' }

export const INITIAL: State = {
  entries: [],
  read: { kind: 'never' },
  issued: 0,
  again: false,
  live: { kind: 'off' },
  generations: 0,
  drafts: {},
  batches: {},
  closed: [],
  recorded: [],
}

export const keyOf = (ref: CardRef): string =>
  JSON.stringify([ref.request.tenantRef, ref.request.requestId, ref.cardId])

export const groupOf = (item: HumanInterventionCardItem): string => item.origin.sessionRef ?? ''

export function replyOf(draft: Draft | undefined): Reply | null {
  if (draft === undefined) return null
  if (draft.choice.kind === 'option') return { kind: 'selection', optionId: draft.choice.optionId }
  if (draft.choice.kind === 'decline') return { kind: 'decline' }
  if (draft.choice.kind !== 'words' || draft.text.trim() === '') return null
  return { kind: 'text', text: draft.text }
}

type Told = Readonly<{ reply: Reply }> | Readonly<{ form: FormFilled }>

export function toldOf(item: HumanInterventionCardItem, draft: Draft | undefined): Told | null {
  const question = item.card.question
  if (draft?.choice.kind === 'form') {
    const form = question.kind === 'form' ? filledOf(question, draft.form ?? EMPTY_FORM) : null
    return form === null ? null : { form }
  }
  const reply = replyOf(draft)
  return reply === null ? null : { reply }
}

export const busy = (submit: Submit): boolean =>
  submit.kind === 'submitting' || submit.kind === 'unknown'

export type Sheet = Readonly<{
  entries: readonly Entry[]
  closed: readonly Closed[]
  recorded: readonly Recorded[]
  running: boolean
  missing: readonly string[]
  open: readonly string[]
  ready: boolean
}>

type Sendable = Readonly<{ entry: Entry; told: Told | null }>

function sendableOf(state: State, group: string): readonly Sendable[] {
  return state.entries
    .filter(entry => groupOf(entry.item) === group && !busy(entry.submit))
    .map(entry => ({ entry, told: toldOf(entry.item, state.drafts[entry.key]) }))
}

const leavable = (entry: Entry): boolean => entry.item.card.question.kind === 'release'

type Answered = Readonly<{ entry: Entry; told: Told }>

const answeredOf = (state: State, group: string): readonly Answered[] =>
  sendableOf(state, group).flatMap(({ entry, told }) => (told === null ? [] : [{ entry, told }]))

export function sheetOf(state: State, group: string): Sheet {
  const unanswered = sendableOf(state, group).filter(item => item.told === null)
  const keysOf = (items: readonly Sendable[]) => items.map(item => item.entry.key)
  const missing = keysOf(unanswered.filter(item => !leavable(item.entry)))
  const running = state.batches[group] !== undefined
  return {
    entries: state.entries.filter(entry => groupOf(entry.item) === group),
    closed: state.closed.filter(closed => groupOf(closed.item) === group),
    recorded: state.recorded.filter(recorded => groupOf(recorded.item) === group),
    running,
    missing,
    open: keysOf(unanswered.filter(item => leavable(item.entry))),
    ready: !running && answeredOf(state, group).length > 0 && missing.length === 0,
  }
}

export function submittable(state: State, group: string): readonly string[] {
  return sheetOf(state, group).ready ? answeredOf(state, group).map(item => item.entry.key) : []
}

const same = (state: State): Step => ({ state, effects: [] })

type Refusal = Exclude<
  ListAnswer['outcome'] | ReplyAnswer['outcome'],
  'succeeded' | 'not-committed' | 'unknown'
>

const READ_SENTENCES: Readonly<Record<Refusal, string>> = {
  denied: '没有权限，或登录已失效。',
  invalid: '服务端认为这次读取的条件不合规定。',
  limited: '超出了服务端的上限，没有读出来。',
  conflict: '列表在读的时候变了，没有读完。',
  'basis-unavailable': '服务端暂时读不出需要的依据，稍后再试。',
  'protocol-rejected': '服务端不认这个请求的格式。',
  unavailable: '没有发出去。',
  uncertain: '没有收到可信的答复。',
}

const SUBMIT_SENTENCES: Readonly<Record<Refusal, string>> = {
  denied: '没有权限，或登录已失效。这一题没有记上。',
  invalid: '服务端认为这份答复不合这张卡的规定，这一题没有记上。',
  limited: '答复超出了服务端的上限，这一题没有记上。',
  conflict: '这张卡在别处变了，这一题没有记上。看一眼再提交。',
  'basis-unavailable': '服务端暂时读不出需要的依据，这一题没有记上。稍后再试。',
  'protocol-rejected': '服务端不认这个请求的格式，这一题没有记上。',
  unavailable: '没有发出去，这一题没有记上。',
  uncertain: '没有收到可信的答复。',
}

const FORM_INVALID: Readonly<Record<string, string>> = {
  'missing-required': '有必填的字段没有填，这张表没有记上。',
  'wrong-kind': '有字段填的不是它要的那一种值，这张表没有记上。',
  'unknown-field': '这张表的字段在别处变了，没有记上。看一眼再提交。',
  'secret-removed': '出卡方要求加密的字段不能改成不加密，这张表没有记上。',
  'remember-not-offered': '这张表没有给「记住」，没有记上。',
}

const INVALIDATED: Readonly<Record<string, string>> = {
  cancelled: '这次提问已经关掉：那一轮被取消了。',
  archived: '这次提问已经关掉：会话已归档。',
  'origin-terminal': '这次提问已经关掉：提问的那一方已经结束。',
  'continuity-lost': '这次提问已经关掉：提问的那一方接不上了。',
}

export const ALREADY_DECIDED: ClosedReason = {
  kind: 'done',
  text: '已在别处答了，这次的答复没有采用。',
}
export const DECIDED_ELSEWHERE: ClosedReason = {
  kind: 'done',
  text: '已在别处答了。你写的字还在，按「知道了」收起。',
}
const INVALIDATED_OTHER = '这次提问已经关掉。'
const CLOSED_ELSEWHERE: ClosedReason = { kind: 'done', text: INVALIDATED_OTHER }
export const CONFIRMING: Notice = { kind: 'unknown', text: '结果未知，正在确认。' }
export const STILL_UNKNOWN: Notice = {
  kind: 'unknown',
  text: '结果仍未知：这次确认没有说出原来那次提交了没有。',
}
export const NOT_COMMITTED: Notice = {
  kind: 'refused',
  text: '确认过了：原来那次没有提交上。可以再提交。',
}

function refusal(outcome: Refusal, sentences: Readonly<Record<Refusal, string>>): Notice {
  return {
    kind: outcome === 'unavailable' || outcome === 'uncertain' ? 'unavailable' : 'refused',
    text: sentences[outcome],
  }
}

function readList(state: State): Step {
  const token = state.issued + 1
  return {
    state: {
      ...state,
      read: { kind: 'reading', token, collected: [], partial: false },
      issued: token,
    },
    effects: [{ kind: 'list', token, cursor: null }],
  }
}

const queued = (state: State, key: string): boolean =>
  Object.values(state.batches).some(batch => batch.queue.some(item => item.key === key))

const filledIn = (draft: Draft | undefined): draft is Draft =>
  draft !== undefined &&
  (replyOf(draft) !== null ||
    draft.text.trim() !== '' ||
    Object.keys(draft.form?.values ?? {}).length > 0)

function merge(state: State, items: readonly HumanInterventionCardItem[], partial: boolean): Step {
  const known = new Map(state.entries.map(entry => [entry.key, entry]))
  const listed = items.map(item => {
    const key = keyOf(item.card.ref)
    return { key, item, submit: known.get(key)?.submit ?? { kind: 'none' as const } }
  })
  const keys = new Set(listed.map(entry => entry.key))
  const gone = state.entries.filter(entry => !keys.has(entry.key))
  const held = (entry: Entry) => busy(entry.submit) || queued(state, entry.key)
  const typed = (entry: Entry) => filledIn(state.drafts[entry.key])
  const kept = gone.filter(entry => held(entry) || (partial && typed(entry)))
  const closing = gone.filter(entry => !held(entry) && !partial && typed(entry))
  const entries = [...listed, ...kept]
  const present = new Set(entries.map(entry => entry.key))
  const drafts = Object.fromEntries(
    Object.entries(state.drafts).filter(([key]) => present.has(key)),
  )
  const closed = [
    ...state.closed,
    ...closing.map(({ key, item }) => ({
      key,
      item,
      draft: keptDraft(item, state.drafts[key] ?? EMPTY_DRAFT),
      notice: CLOSED_ELSEWHERE,
    })),
  ]
  return {
    state: { ...state, entries, drafts, closed },
    effects: closing.map(({ key, item }) => ({ kind: 'read-card', key, card: item.card.ref })),
  }
}

function cardRead(state: State, key: string, answer: CardAnswer): Step {
  const held = state.closed.find(closed => closed.key === key)
  if (held === undefined || answer.outcome !== 'succeeded') return same(state)
  const card = answer.body.item.card
  const notice =
    card.kind === 'decided'
      ? DECIDED_ELSEWHERE
      : card.kind === 'invalidated'
        ? { kind: 'done' as const, text: INVALIDATED[card.reason] ?? INVALIDATED_OTHER }
        : held.notice
  if (notice === held.notice) return same(state)
  const closed = state.closed.map(each => (each.key === key ? { ...each, notice } : each))
  return same({ ...state, closed })
}

function readDone(state: State): Step {
  return state.again ? readList({ ...state, again: false }) : same(state)
}

function listAnswered(state: State, token: number, answer: ListAnswer): Step {
  const read = state.read
  if (read.kind !== 'reading' || read.token !== token) return same(state)
  if (answer.outcome !== 'succeeded')
    return readDone({
      ...state,
      read: { kind: 'failed', notice: refusal(answer.outcome, READ_SENTENCES) },
    })
  const page = answer.body
  const collected = [...read.collected, ...page.items]
  const partial = read.partial || page.completeness === 'partial'
  if (page.next !== null)
    return {
      state: { ...state, read: { kind: 'reading', token, collected, partial } },
      effects: [{ kind: 'list', token, cursor: page.next }],
    }
  const merged = merge(state, collected, partial)
  const done = readDone({ ...merged.state, read: { kind: 'read', partial } })
  return { state: done.state, effects: [...merged.effects, ...done.effects] }
}

function put(state: State, entry: Entry, effects: readonly Effect[] = []): Step {
  return {
    state: {
      ...state,
      entries: state.entries.map(candidate => (candidate.key === entry.key ? entry : candidate)),
    },
    effects,
  }
}

const find = (state: State, key: string): Entry | undefined =>
  state.entries.find(candidate => candidate.key === key)

function draft(state: State, key: string, value: Draft): Step {
  const entry = find(state, key)
  if (entry === undefined || busy(entry.submit)) return same(state)
  if (state.batches[groupOf(entry.item)] !== undefined) return same(state)
  return same({ ...state, drafts: { ...state.drafts, [key]: value } })
}

function withoutBatch(state: State, group: string): State {
  const { [group]: _ended, ...rest } = state.batches
  const recorded = state.recorded.filter(held => groupOf(held.item) !== group)
  return { ...state, batches: rest, recorded }
}

const keptSent = (sent: Outgoing): Sent =>
  'form' in sent ? { ...sent, form: keptOf(sent.form) } : sent

/** A draft once its card is sent or can no longer be sent: a form without its secret values. */
function keptDraft(item: HumanInterventionCardItem, draft: Draft): Draft {
  const question = item.card.question
  return question.kind === 'form' && draft.form !== undefined
    ? { ...draft, form: withoutSecrets(question, draft.form) }
    : draft
}

function withoutSecretDrafts(state: State, keys: ReadonlySet<string>): State['drafts'] {
  const cleared = state.entries.flatMap(({ key, item }) => {
    const draft = state.drafts[key]
    return keys.has(key) && draft !== undefined ? [[key, keptDraft(item, draft)] as const] : []
  })
  return { ...state.drafts, ...Object.fromEntries(cleared) }
}

function proceed(state: State, group: string, queue: readonly Queued[]): Step {
  const [head, ...rest] = queue
  if (head === undefined) return same(withoutBatch(state, group))
  const submit: Submit = { kind: 'submitting', sent: keptSent(head.sent) }
  return {
    state: {
      ...state,
      batches: { ...state.batches, [group]: { sending: head.key, queue: rest } },
      entries: state.entries.map(entry => (entry.key === head.key ? { ...entry, submit } : entry)),
    },
    effects: [{ kind: 'submit', key: head.key, sent: head.sent }],
  }
}

function submitGroup(state: State, group: string, plan: readonly Planned[]): Step {
  if (!sheetOf(state, group).ready) return same(state)
  const sendable = answeredOf(state, group)
  const queue = sendable.flatMap(({ entry, told }, at) => {
    const planned = plan[at]
    if (planned?.key !== entry.key) return []
    const sent: Outgoing = {
      card: entry.item.card.ref,
      expectedRevision: entry.item.card.revision,
      replyId: planned.replyId,
      ...told,
    }
    return [{ key: entry.key, sent }]
  })
  const distinct = new Set(plan.map(item => item.replyId)).size === plan.length
  const exact = queue.length === sendable.length && plan.length === sendable.length
  if (!exact || !distinct) return same(state)
  const drafts = withoutSecretDrafts(state, new Set(queue.map(item => item.key)))
  return proceed({ ...state, drafts }, group, queue)
}

function advance(step: Step, group: string, key: string): Step {
  const batch = step.state.batches[group]
  if (batch?.sending !== key) return step
  const next = proceed(step.state, group, batch.queue)
  return { state: next.state, effects: [...step.effects, ...next.effects] }
}

function dropDraft(drafts: Readonly<Record<string, Draft>>, key: string) {
  const { [key]: _gone, ...rest } = drafts
  return rest
}

function settled(state: State, entry: Entry, closedBy: ClosedReason | null): Step {
  const remaining = state.entries.filter(candidate => candidate.key !== entry.key)
  const draft = state.drafts[entry.key] ?? EMPTY_DRAFT
  const running = state.batches[groupOf(entry.item)] !== undefined
  const recorded =
    closedBy === null && running
      ? [...state.recorded, { key: entry.key, item: entry.item, draft }]
      : state.recorded
  const closed =
    closedBy === null
      ? state.closed
      : [
          ...state.closed,
          {
            key: entry.key,
            item: entry.item,
            draft,
            notice: closedBy,
          },
        ]
  return readList({
    ...state,
    entries: remaining,
    drafts: dropDraft(state.drafts, entry.key),
    closed,
    recorded,
  })
}

type Succeeded = Extract<ReplyAnswer, { outcome: 'succeeded' }>['body']

function closedBy(result: Succeeded): ClosedReason | null {
  if (result.kind === 'decided') return null
  if (result.kind === 'already-decided') return ALREADY_DECIDED
  return { kind: 'done', text: INVALIDATED[result.reason] ?? INVALIDATED_OTHER }
}

type InFlight = Readonly<{ sent: Sent; recognizing: boolean }>

function outcomeOf(state: State, entry: Entry, flight: InFlight, answer: ReplyAnswer): Step {
  const { sent, recognizing } = flight
  const into = (submit: Submit, effects: readonly Effect[] = []): Step =>
    put(state, { ...entry, submit }, effects)
  if (answer.outcome === 'succeeded') return settled(state, entry, closedBy(answer.body))
  if (answer.outcome === 'not-committed') return into({ kind: 'refused', notice: NOT_COMMITTED })
  if (recognizing) return into({ kind: 'unknown', sent, confirming: false, notice: STILL_UNKNOWN })
  if (answer.outcome === 'unknown' || answer.outcome === 'uncertain')
    return into({ kind: 'unknown', sent, confirming: true, notice: CONFIRMING }, [
      { kind: 'query', key: entry.key, sent },
    ])
  const reason =
    answer.outcome === 'invalid' && 'reason' in answer.body ? answer.body.reason : undefined
  const said = reason === undefined ? undefined : FORM_INVALID[reason]
  const notice = refusal(answer.outcome, SUBMIT_SENTENCES)
  const refused = into({ kind: 'refused', notice: { ...notice, text: said ?? notice.text } })
  return answer.outcome === 'conflict' ? readList(refused.state) : refused
}

function inFlightOf(submit: Submit, replyId: string): InFlight | null {
  if (submit.kind === 'submitting' && submit.sent.replyId === replyId)
    return { sent: submit.sent, recognizing: false }
  if (submit.kind === 'unknown' && submit.confirming && submit.sent.replyId === replyId)
    return { sent: submit.sent, recognizing: true }
  return null
}

function replyAnswered(state: State, key: string, replyId: string, answer: ReplyAnswer): Step {
  const entry = find(state, key)
  if (entry === undefined) return same(state)
  const flight = inFlightOf(entry.submit, replyId)
  if (flight === null) return same(state)
  return advance(outcomeOf(state, entry, flight, answer), groupOf(entry.item), key)
}

function confirm(state: State, key: string): Step {
  const entry = find(state, key)
  if (entry === undefined) return same(state)
  const current = entry.submit
  if (current.kind !== 'unknown' || current.confirming) return same(state)
  return put(state, { ...entry, submit: { ...current, confirming: true, notice: CONFIRMING } }, [
    { kind: 'query', key, sent: current.sent },
  ])
}

function dismiss(state: State, key: string): Step {
  if (!state.closed.some(closed => closed.key === key)) return same(state)
  return same({ ...state, closed: state.closed.filter(closed => closed.key !== key) })
}

function observe(state: State, attempt: number): Step {
  const generation = state.generations + 1
  const read = readList({
    ...state,
    generations: generation,
    live: { kind: 'on', generation, attempt },
  })
  return { state: read.state, effects: [...read.effects, { kind: 'observe', generation }] }
}

function frame(state: State, generation: number): Step {
  const live = state.live
  if (live.kind !== 'on' || live.generation !== generation) return same(state)
  const settledLive: State =
    live.attempt === 0 ? state : { ...state, live: { ...live, attempt: 0 } }
  return settledLive.read.kind === 'reading'
    ? same({ ...settledLive, again: true })
    : readList(settledLive)
}

const deniedEnd = (end: CardsEnd): boolean =>
  (end.kind === 'ended' && end.reason === 'denied') ||
  (end.kind === 'refused' && end.outcome === 'denied')

function observationEnded(state: State, generation: number, end: CardsEnd): Step {
  const live = state.live
  if (live.kind === 'off' || live.kind === 'denied' || live.generation !== generation)
    return same(state)
  if (deniedEnd(end)) return same({ ...state, live: { kind: 'denied' } })
  if (end.kind === 'aborted') return same(state)
  const attempt = live.attempt + 1
  return {
    state: { ...state, live: { kind: 'retrying', generation, attempt } },
    effects: [{ kind: 'reconnect-later', generation, attempt }],
  }
}

function reconnectDue(state: State, generation: number): Step {
  const live = state.live
  if (live.kind !== 'retrying' || live.generation !== generation) return same(state)
  return observe(state, live.attempt)
}

type Handlers = {
  readonly [K in Event['kind']]: (state: State, event: Extract<Event, { kind: K }>) => Step
}

const HANDLERS: Handlers = {
  'read-list': state => (state.read.kind === 'reading' ? same(state) : readList(state)),
  'list-answered': (state, event) => listAnswered(state, event.token, event.answer),
  draft: (state, event) => draft(state, event.key, event.draft),
  'submit-group': (state, event) => submitGroup(state, event.group, event.planned),
  'reply-answered': (state, event) => replyAnswered(state, event.key, event.replyId, event.answer),
  confirm: (state, event) => confirm(state, event.key),
  dismiss: (state, event) => dismiss(state, event.key),
  watch: state => (state.live.kind === 'off' ? observe(state, 0) : same(state)),
  unwatch: state =>
    state.live.kind === 'off'
      ? same(state)
      : { state: { ...state, live: { kind: 'off' } }, effects: [{ kind: 'stop-observing' }] },
  frame: (state, event) => frame(state, event.generation),
  'observation-ended': (state, event) => observationEnded(state, event.generation, event.end),
  'reconnect-due': (state, event) => reconnectDue(state, event.generation),
  'card-read': (state, event) => cardRead(state, event.key, event.answer),
}

export function step(state: State, event: Event): Step {
  const handle = HANDLERS[event.kind] as (state: State, event: Event) => Step
  return handle(state, event)
}
