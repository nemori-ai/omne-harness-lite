import { saidMentions, type SaidMention } from './said-mentions.ts'
import {
  EMPTY_CONTENT,
  terminalOf,
  type Content,
  type HistoryEntry,
  type Kept,
  type LiveBlock,
} from './content.ts'
import { deliveredFiles } from './file-preview.ts'
import { wordsOf, type InLine } from './waiting-words.ts'
import {
  inputOf,
  toldBy,
  type ToldChange,
  type ToldFile,
  type ToldLanding,
} from './others-changed.ts'
import { callHeads, callPiece, type CallBlock, type CallHead } from './live-call.ts'
import { compareDecimal, isRecord, listOf, plainOfTree, textOf, type Plain } from './plain.ts'
import { movedBy, workspaceChangeWords } from './workspace-change.ts'

export type CallOutcome =
  | 'returned'
  | 'failed'
  | 'denied'
  | 'background'
  | 'ended'
  | 'cancelled'
  /** In the background until an archive took it in, or until it ended with nobody left to tell. */
  | 'withdrawn'
  | 'kept'

export type ToolResultView = Readonly<{
  parts: readonly Part[]
  outcome: CallOutcome
  brief?: string
  view?: string
}>

export const RESULT_VIEW_BLOCK = 'omne.result-view'

export type Part =
  | Readonly<{ kind: 'text'; key: string; text: string; block?: string }>
  | Readonly<{ kind: 'named'; key: string; name: string; text: string }>
  | Readonly<{ kind: 'thinking'; key: string; text: string }>
  | Readonly<{
      kind: 'tool-call'
      key: string
      callId: string | null
      name: string | null
      arguments: Plain
      raw: string | null
      state: 'complete' | 'incomplete' | 'unparsed' | 'generating'
      result: ToolResultView | null
      ended: boolean
      reference?: string
      saidAt?: string
      writing?: string
    }>
  | Readonly<{ kind: 'gathered'; key: string; calls: readonly ToolCallView[] }>
  | Readonly<{ kind: 'tool-result'; key: string; callId: string; result: ToolResultView }>
  | Readonly<{
      kind: 'media'
      key: string
      media: string
      detail: string
      source: BlockSource | null
    }>
  | Readonly<{ kind: 'unknown'; key: string; partKind: string }>

export type Item =
  | Readonly<{
      kind: 'message'
      key: string
      row?: string
      role: 'user' | 'assistant' | 'tool'
      parts: readonly Part[]
      live: boolean
      message?: string
      /** What it told the model was on show, as the log holds it. */
      saw?: readonly string[]
      mentions?: readonly SaidMention[]
      at?: string
      time?: string
    }>
  | Readonly<{ kind: 'note'; key: string; label: string; parts: readonly Part[] }>
  | Readonly<{
      kind: 'marker'
      key: string
      label: string
      failedRun: string | null
      run?: string
      failures?: number
      after?: string
    }>
  | CallBlock
  | Readonly<{
      kind: 'others-changed'
      key: string
      files: readonly ToldFile[]
      landings: readonly ToldLanding[]
    }>
  | Readonly<{ kind: 'unknown'; key: string; entryKind: string }>

type Block = { readonly [key: string]: Plain }
type PartFrom = (block: Block, key: string, kind: string, message: string | null) => Part

export type BlockSource = Readonly<{ message: string; block: string; content: Plain }>

const replyRow = (anchor: string): string => `reply:${anchor}`

const media: PartFrom = (block, key, kind, message) => {
  const id = textOf(block['id'])
  return {
    kind: 'media',
    key,
    media: kind,
    detail: textOf(block['transcript']) ?? '',
    source: message === null || id === undefined ? null : { message, block: id, content: block },
  }
}

const PART: ReadonlyMap<string, PartFrom> = new Map<string, PartFrom>([
  [
    'text',
    (block, key) => {
      const text = textOf(block['text']) ?? ''
      const named = isRecord(block['origin']) ? textOf(block['origin']['name']) : undefined
      const id = textOf(block['id'])
      return named === undefined
        ? { kind: 'text', key, text, ...(id === undefined ? {} : { block: id }) }
        : { kind: 'named', key, name: named, text }
    },
  ],
  ['thinking', (block, key) => ({ kind: 'thinking', key, text: textOf(block['text']) ?? '' })],
  ['image', media],
  ['file', media],
  ['voice', media],
  ['tool_call', (block, key) => toolCall(key, block, 'complete')],
  ['tool_call_incomplete', (block, key) => toolCall(key, block, 'incomplete')],
  ['tool_call_unparsed', (block, key) => toolCall(key, block, 'unparsed')],
])

function contentPart(block: Plain, key: string, message: string | null = null): Part {
  if (!isRecord(block)) return { kind: 'unknown', key, partKind: typeof block }
  const kind = textOf(block['kind']) ?? '(none)'
  const build = PART.get(kind)
  return build === undefined
    ? { kind: 'unknown', key, partKind: kind }
    : build(block, key, kind, message)
}

function toolCall(key: string, block: Block, state: 'complete' | 'incomplete' | 'unparsed'): Part {
  const raw = textOf(block['partial']) ?? textOf(block['raw']) ?? null
  return {
    kind: 'tool-call',
    key,
    callId: textOf(block['callId']) ?? null,
    name: textOf(block['name']) ?? null,
    arguments: state === 'complete' ? argumentsOf(block['arguments'] ?? null) : null,
    raw,
    state,
    result: null,
    ended: false,
  }
}

function argumentsOf(value: Plain): Plain {
  return plainOfTree(value) ?? value
}

const NOTICE_OUTCOME: ReadonlyMap<string, CallOutcome> = new Map([
  ['failed', 'failed'],
  ['stopped', 'cancelled'],
  ['denied', 'denied'],
  ['placeholder', 'background'],
  ['run-ended', 'ended'],
  ['returned', 'returned'],
])

function noticeOf(block: Plain): CallOutcome | undefined {
  const id = isRecord(block) && block['kind'] === 'text' ? textOf(block['id']) : undefined
  return id === undefined ? undefined : NOTICE_OUTCOME.get(id.slice(id.lastIndexOf('/') + 1))
}

export const sentKey = (message: string): string => `sent:${message}`

const hiddenBlock = (block: Plain): boolean =>
  isRecord(block) && isRecord(block['visibility']) && block['visibility']['toHuman'] === false

const hiddenMessage = ({ blocks }: MessageRead): boolean =>
  blocks.length > 0 && blocks.every(hiddenBlock)

function messageParts({ blocks, id }: MessageRead, prefix: string): Part[] {
  const parts: Part[] = []
  let result: { parts: Part[]; outcome: CallOutcome; view?: string } | null = null
  blocks.forEach((block, at) => {
    const key = `${prefix}:${at}`
    if (isRecord(block) && block['kind'] === 'reasoning_state') return
    if (hiddenBlock(block)) return
    if (isRecord(block) && block['kind'] === 'tool_result') {
      const brief = textOf(block['brief'])
      result = { parts: [], outcome: 'returned', ...(brief === undefined ? {} : { brief }) }
      parts.push({ kind: 'tool-result', key, callId: textOf(block['callId']) ?? '', result })
      return
    }
    const notice = result === null ? undefined : noticeOf(block)
    if (result !== null && notice !== undefined) {
      result.outcome = notice
      return
    }
    const part = contentPart(block, key, id)
    if (result !== null && part.kind === 'text' && part.block === RESULT_VIEW_BLOCK)
      result.view = part.text
    else if (result !== null && part.kind !== 'tool-call') result.parts.push(part)
    else parts.push(part)
  })
  return parts
}

function toolMessageParts(entry: HistoryEntry, message: MessageRead): Part[] {
  const parts = messageParts(message, entry.entryId)
  const files = new Set(deliveredFiles([entry]).map(file => file.source.content))
  if (files.size === 0) return parts
  const delivered = (part: Part): boolean =>
    part.kind === 'media' && part.source !== null && files.has(part.source.content)
  return parts.flatMap((part): Part[] => {
    if (part.kind !== 'tool-result' || part.result.outcome !== 'returned') return [part]
    const cards = part.result.parts.filter(delivered)
    if (cards.length === 0) return [part]
    const details = part.result.parts.filter(each => !delivered(each))
    return [{ ...part, result: { ...part.result, parts: details } }, ...cards]
  })
}

type MessageRead = Readonly<{ role: string; id: string | null; blocks: readonly Plain[] }>

function messageOf(entry: HistoryEntry): MessageRead | null {
  const payload = entry.payload
  const message = isRecord(payload) ? payload['message'] : undefined
  if (!isRecord(message)) return null
  return {
    role: textOf(message['role']) ?? '',
    id: textOf(message['id']) ?? null,
    blocks: listOf(message['blocks']),
  }
}

function liveParts(blocks: readonly LiveBlock[], prefix: string): Part[] {
  return blocks.flatMap((block): Part[] => {
    const key = `${prefix}:${block.index}`
    if (block.kind === 'sealed') {
      if (isRecord(block.block) && block.block['kind'] === 'reasoning_state') return []
      return [contentPart(block.block, key)]
    }
    switch (block.content) {
      case 'text':
        return [{ kind: 'text', key, text: block.value }]
      case 'thinking':
        return [{ kind: 'thinking', key, text: block.value }]
      case 'tool-arguments':
        return [
          {
            kind: 'tool-call',
            key,
            callId: null,
            name: null,
            arguments: null,
            raw: block.value,
            state: 'generating',
            result: null,
            ended: false,
            ...(block.tool === undefined ? {} : { writing: block.tool }),
          },
        ]
      case 'voice':
        return [{ kind: 'media', key, media: 'voice', detail: '', source: null }]
      default:
        return [{ kind: 'unknown', key, partKind: block.content }]
    }
  })
}

function terminalMarker(entry: HistoryEntry): Item {
  const terminal = terminalOf(entry)
  const outcome = terminal?.outcome ?? ''
  return {
    kind: 'marker',
    key: entry.entryId,
    label: outcome === 'failed' ? '这一轮失败了' : '',
    failedRun: outcome === 'failed' ? (terminal?.run ?? null) : null,
    ...(terminal?.run == null ? {} : { run: terminal.run }),
  }
}

type Walk = {
  readonly segments: Content['segments']
  segment: number
  readonly results: Map<string, ToolResultView>
  readonly byReference: Map<string, Part>
  readonly references: Map<string, string>
  readonly toolParts: Map<string, Part[]>
  readonly callIds: Set<string>
  readonly endedCalls: Set<Part>
  readonly openCalls: Part[]
  readonly taken: Set<string>
  readonly accepted: Map<string, string>
  readonly saw: Map<string, readonly string[]>
  readonly mentions: Map<string, readonly SaidMention[]>
  readonly drawn: Set<string>
  readonly inLine: Set<string>
  readonly reminders: Map<string, HistoryEntry>
  readonly takenReminders: Set<string>
  /** What the reminder of each input tells of, and which changes are drawn already. */
  readonly toldOf: Map<string, readonly ToldChange[]>
  /** By the reference of a call that was in the background: how it ended when no input tells of it. */
  readonly settled: Map<string, 'withdrawn' | 'kept'>
  readonly drawnChanges: Set<string>
  readonly briefsOfCalls: Map<string, string>
  readonly heads: ReadonlyMap<string, CallHead>
  readonly headed: Set<string>
  readonly replies: Content['replies']
  runOpen: boolean
  runSeen: boolean
  at: string | undefined
}

const idOf = (message: MessageRead | null): string | null => message?.id ?? null

const called = (walk: Walk, callId: string): string => `${walk.segment}/${callId}`

function enter(walk: Walk, entry: HistoryEntry): void {
  const next = entry.kind === 'session.opened' ? walk.segment + 1 : walk.segment
  walk.segment = walk.segments[entry.entryId] ?? next
}

type Closed = { readonly revision: string; readonly result: { outcome: CallOutcome } }

function settleClosed(entries: readonly HistoryEntry[], closed: readonly Closed[]): void {
  const cancelled = new Set(
    entries.flatMap(entry => (terminalOf(entry)?.outcome === 'cancelled' ? [entry.revision] : [])),
  )
  for (const { revision, result } of closed)
    if (cancelled.has(revision)) result.outcome = 'cancelled'
}

function walkOf({ entries, segments, replies }: Content): Walk {
  const walk: Walk = {
    segments,
    segment: 1,
    results: new Map(),
    byReference: new Map(),
    references: new Map(),
    toolParts: new Map(),
    callIds: new Set(),
    endedCalls: new Set(),
    openCalls: [],
    taken: new Set(),
    accepted: new Map(),
    saw: new Map(),
    mentions: new Map(),
    drawn: new Set(),
    inLine: new Set(),
    reminders: new Map(),
    takenReminders: new Set(),
    toldOf: new Map(),
    settled: new Map(),
    drawnChanges: new Set(),
    briefsOfCalls: new Map(),
    heads: callHeads(entries),
    headed: new Set(),
    replies,
    runOpen: false,
    runSeen: false,
    at: undefined,
  }
  const closed: Closed[] = []
  const bound = new Map<string, string>()
  const consumed = new Map<string, string>()
  let asked: readonly string[] = []
  for (const entry of entries) {
    enter(walk, entry)
    if (entry.kind === 'call.bound') {
      const made = noteBinding(bound, entry.payload)
      const call = made === null ? undefined : asked[made.ordinal]
      if (made !== null && call !== undefined) walk.references.set(call, made.reference)
      noteConsumption(consumed, entry.payload)
    }
    if (entry.kind === 'call.background-settled') noteSettled(walk.settled, consumed, entry.payload)
    const told = toldBy(entry)
    if (told !== null) walk.toldOf.set(told.input, told.changes)
    noteBrief(walk.briefsOfCalls, entry)
    const message = messageOf(entry)
    if (entry.kind === 'message.assistant') asked = callsAsked(walk, message)
    noteMessage(walk, entry, message)
    if (entry.kind !== 'message.tool' || message === null) continue
    noteReferences(walk, bound, message)
    noteToolMessage(walk, closed, entry, message)
  }
  settleClosed(entries, closed)
  walk.segment = 1
  return walk
}

function noteBrief(briefs: Map<string, string>, { kind, payload }: HistoryEntry): void {
  if (kind !== 'intake.routed' || !isRecord(payload)) return
  const { origin, brief } = payload
  const call = callOfOutcome(origin)
  const said = textOf(brief)
  if (call !== undefined && said !== undefined) briefs.set(call, said)
}

function sawIn(payload: Plain): readonly string[] {
  const mentions = isRecord(payload) ? listOf(payload['mentions'] ?? null) : []
  return mentions.flatMap(each => {
    const shown = isRecord(each) && each['by'] === 'interface' ? textOf(each['shown']) : undefined
    return shown === undefined ? [] : [shown]
  })
}

function noteMessage(walk: Walk, entry: HistoryEntry, message: MessageRead | null): void {
  const id = idOf(message)
  if (id === null) return
  if (entry.kind === 'message.user') {
    walk.accepted.set(id, entry.entryId)
    const saw = sawIn(entry.payload)
    if (saw.length > 0) walk.saw.set(id, saw)
    const mentions = isRecord(entry.payload) ? saidMentions(entry.payload['mentions']) : []
    if (mentions.length > 0) walk.mentions.set(id, mentions)
  }
  if (entry.kind === 'message.system_reminder') walk.reminders.set(id, entry)
  if (entry.kind !== 'message.delivered') return
  if (message?.role === 'user') walk.taken.add(id)
  if (message?.role === 'system_reminder') walk.takenReminders.add(id)
}

function noteToolMessage(
  walk: Walk,
  closed: Closed[],
  entry: HistoryEntry,
  message: MessageRead,
): void {
  const parts = toolMessageParts(entry, message)
  walk.toolParts.set(entry.entryId, parts)
  for (const part of parts) {
    if (part.kind !== 'tool-result') continue
    if (part.result.outcome === 'ended')
      closed.push({ revision: entry.revision, result: part.result as Closed['result'] })
    const call = called(walk, part.callId)
    if (!walk.results.has(call)) walk.results.set(call, part.result)
  }
}

function linkCall(walk: Walk, part: Part): Part {
  if (part.kind !== 'tool-call' || part.callId === null) return part
  const call = called(walk, part.callId)
  const reference = walk.references.get(call)
  const result = settledResult(walk, walk.results.get(call) ?? null, reference)
  const linked = {
    ...part,
    result,
    ...(reference === undefined ? {} : { reference }),
    ...(walk.at === undefined ? {} : { saidAt: walk.at }),
  }
  walk.callIds.add(call)
  walk.openCalls.push(linked)
  if (reference !== undefined) walk.byReference.set(reference, linked)
  return linked
}

/** The placeholder stands for a call in the background until the log says how that came to an end. */
function settledResult(
  walk: Walk,
  result: ToolResultView | null,
  reference: string | undefined,
): ToolResultView | null {
  const settled = reference === undefined ? undefined : walk.settled.get(reference)
  return result?.outcome === 'background' && settled !== undefined
    ? { ...result, outcome: settled }
    : result
}

const endOf = (block: Plain): string | undefined => {
  const id = isRecord(block) ? textOf(block['id']) : undefined
  return id?.slice(id.lastIndexOf('/') + 1)
}

const callsAsked = (walk: Walk, message: MessageRead | null): readonly string[] =>
  (message?.blocks ?? []).flatMap(block => {
    if (!isRecord(block) || !ASKED.has(textOf(block['kind']) ?? '')) return []
    return [called(walk, textOf(block['callId']) ?? '')]
  })

const ASKED: ReadonlySet<string> = new Set(['tool_call', 'tool_call_unparsed'])
const PLACE = /^step-\d+\/tool\/(\d+)$/u

function toolReferenceOf(payload: Plain): string | undefined {
  const registration = isRecord(payload) ? payload['registration'] : undefined
  const binding = isRecord(registration) ? registration['binding'] : undefined
  const producer = isRecord(binding) ? binding['producer'] : undefined
  return isRecord(producer) && producer['kind'] === 'tool' ? textOf(producer['call']) : undefined
}

function noteConsumption(consumed: Map<string, string>, payload: Plain): void {
  const consumption = isRecord(payload) ? textOf(payload['consumption']) : undefined
  const reference = toolReferenceOf(payload)
  if (consumption !== undefined && reference !== undefined) consumed.set(consumption, reference)
}

/** An outcome that became an input is told by that input; one that was only kept is told on the line of its call. */
function noteSettled(
  settled: Map<string, 'withdrawn' | 'kept'>,
  consumed: ReadonlyMap<string, string>,
  payload: Plain,
): void {
  if (!isRecord(payload)) return
  const { consumption, disposition } = payload
  const reference = consumed.get(textOf(consumption) ?? '')
  if (reference === undefined || !isRecord(disposition) || disposition['kind'] !== 'kept') return
  settled.set(reference, disposition['reason'] === 'archived' ? 'withdrawn' : 'kept')
}

/** A call is bound before it runs: which of the calls of the reply before it, and its reference. */
function noteBinding(
  bound: Map<string, string>,
  payload: Plain,
): Readonly<{ ordinal: number; reference: string }> | null {
  const registration = isRecord(payload) ? payload['registration'] : undefined
  const binding = isRecord(registration) ? registration['binding'] : undefined
  const producer = isRecord(binding) ? binding['producer'] : undefined
  if (!isRecord(binding) || !isRecord(producer) || producer['kind'] !== 'tool') return null
  const action = textOf(binding['action'])
  const reference = textOf(producer['call'])
  if (action === undefined || reference === undefined) return null
  bound.set(action, reference)
  const [, ordinal] = PLACE.exec(action) ?? []
  return ordinal === undefined ? null : { ordinal: Number(ordinal), reference }
}

/** An action is named by its place in its round, so a later round binds the same name again: a result is of the last one bound before it. */
function noteReferences(
  walk: Walk,
  bound: ReadonlyMap<string, string>,
  message: MessageRead,
): void {
  for (const block of message.blocks) {
    if (!isRecord(block) || block['kind'] !== 'tool_result') continue
    const id = textOf(block['id'])
    const call = textOf(block['callId'])
    if (id?.endsWith('/result') !== true || call === undefined) continue
    const reference = bound.get(id.slice(0, -'/result'.length))
    if (reference !== undefined) walk.references.set(called(walk, call), reference)
  }
}

function outcomeOf(message: MessageRead, prefix: string): ToolResultView {
  const result: { parts: Part[]; outcome: CallOutcome } = { parts: [], outcome: 'returned' }
  let ended = false
  message.blocks.forEach((block, at) => {
    if (!isRecord(block) || endOf(block) === 'named') return
    if (isRecord(block['visibility']) && block['visibility']['toHuman'] === false) return
    const notice = noticeOf(block)
    if (notice !== undefined) {
      if (!ended) result.outcome = notice
      ended = true
      return
    }
    result.parts.push(contentPart(block, `${prefix}:${at}`, message.id))
  })
  return result
}

const withResults = (walk: Walk, parts: readonly Part[]): Part[] =>
  parts.map(part => linkCall(walk, part))

type ItemFrom = (walk: Walk, entry: HistoryEntry) => Item | null

const unknownItem: ItemFrom = (_walk, entry) => ({
  kind: 'unknown',
  key: entry.entryId,
  entryKind: entry.kind,
})

function chatOf(walk: Walk, message: MessageRead, key: string, role: 'user' | 'assistant'): Item {
  const id = message.id
  const anchor = role === 'assistant' ? walk.replies[key] : undefined
  const row = anchor === undefined ? undefined : replyRow(anchor)
  const saw = id === null ? undefined : walk.saw.get(id)
  const mentions = id === null ? undefined : walk.mentions.get(id)
  const prefix = role === 'user' && id !== null ? sentKey(id) : (row ?? key)
  return {
    kind: 'message',
    key,
    ...(row === undefined ? {} : { row }),
    role,
    parts: withResults(walk, messageParts(message, prefix)),
    live: false,
    ...(id === null ? {} : { message: id }),
    ...(saw === undefined ? {} : { saw }),
    ...(mentions === undefined ? {} : { mentions }),
  }
}

const assistantItem: ItemFrom = (walk, entry) => {
  const message = messageOf(entry)
  if (message === null) return unknownItem(walk, entry)
  return hiddenMessage(message) ? null : chatOf(walk, message, entry.entryId, 'assistant')
}

/** A person's words stand where a run took them; accepted while a run was underway, they wait in line till then. */
const userItem: ItemFrom = (walk, entry) => {
  const message = messageOf(entry)
  if (message === null) return unknownItem(walk, entry)
  const id = message.id
  if ((id !== null && walk.taken.has(id)) || hiddenMessage(message)) return null
  if (walk.runOpen) {
    walk.inLine.add(entry.entryId)
    return null
  }
  return chatOf(walk, message, entry.entryId, 'user')
}

function changesItem(walk: Walk, key: string, changes: readonly ToldChange[]): Item | null {
  const isNew = (...named: readonly string[]): boolean => {
    const drawn = JSON.stringify(named)
    if (walk.drawnChanges.has(drawn)) return false
    walk.drawnChanges.add(drawn)
    return true
  }
  const files = changes.flatMap(({ id, files }) =>
    files.filter(({ workspace, instance, path }) => isNew(id, workspace, instance, path)),
  )
  const landings = changes.flatMap(({ id, landing }) =>
    landing !== null && isNew(id) ? [landing] : [],
  )
  return files.length + landings.length === 0
    ? null
    : { kind: 'others-changed', key, files, landings }
}

const deliveredItem: ItemFrom = (walk, entry) => {
  const message = messageOf(entry)
  const id = idOf(message)
  if (message === null || id === null) return null
  if (message.role === 'system_reminder') {
    const changes = walk.toldOf.get(inputOf(entry) ?? '')
    if (changes !== undefined) return changesItem(walk, entry.entryId, changes)
    const reminder = walk.reminders.get(id)
    return reminder === undefined ? null : outcomeItem(walk, reminder)
  }
  if (message.role !== 'user' || walk.drawn.has(id) || hiddenMessage(message)) return null
  walk.drawn.add(id)
  return {
    ...chatOf(walk, message, walk.accepted.get(id) ?? entry.entryId, 'user'),
    at: entry.entryId,
  }
}

const toolItem: ItemFrom = (walk, entry) => {
  const unpaired = (walk.toolParts.get(entry.entryId) ?? []).filter(
    part =>
      part.kind !== 'tool-result' ||
      !walk.callIds.has(called(walk, part.callId)) ||
      walk.results.get(called(walk, part.callId)) !== part.result,
  )
  if (unpaired.length === 0) return null
  return { kind: 'message', key: entry.entryId, role: 'tool', parts: unpaired, live: false }
}

const noteItem: ItemFrom = (walk, entry) => {
  const message = messageOf(entry)
  return {
    kind: 'note',
    key: entry.entryId,
    label: '内部工具消息',
    parts: message === null ? [] : withResults(walk, messageParts(message, entry.entryId)),
  }
}

const BACKGROUND_OUTCOME = 'background-tool-execution'

const callOfOutcome = (evidence: Plain | undefined): string | undefined =>
  isRecord(evidence ?? null) && (evidence as Block)['owner'] === BACKGROUND_OUTCOME
    ? textOf((evidence as Block)['record'])
    : undefined

const backgroundOutcomeItem: ItemFrom = (walk, entry) => {
  const id = idOf(messageOf(entry))
  return id !== null && walk.takenReminders.has(id) ? null : outcomeItem(walk, entry)
}

const outcomeItem: ItemFrom = (walk, entry) => {
  const call = isRecord(entry.payload) ? callOfOutcome(entry.payload['source']) : undefined
  const message = messageOf(entry)
  if (call === undefined || message === null) return null
  const original = walk.byReference.get(call)
  if (original?.kind !== 'tool-call') return null
  const key = entry.entryId
  const { outcome, parts } = outcomeOf(message, key)
  const shown = parts.filter(part => part.kind === 'media')
  const brief = walk.briefsOfCalls.get(call)
  const result = {
    outcome,
    parts: parts.filter(part => part.kind !== 'media'),
    ...(brief === undefined ? {} : { brief }),
  }
  const drawn = { ...original, key: `${key}:outcome`, result, ended: true }
  return { kind: 'message', key, role: 'tool', parts: [drawn, ...shown], live: false }
}

const markerItem =
  (label: string): ItemFrom =>
  (_walk, entry) => ({ kind: 'marker', key: entry.entryId, label, failedRun: null })

/** A system command a member gave: on the person's side, as they typed it; its result in what follows. */
const commandItem: ItemFrom = (walk, entry) => {
  const { payload } = entry
  const name = isRecord(payload) ? textOf(payload['name']) : undefined
  const args = isRecord(payload) ? (textOf(payload['args']) ?? '') : ''
  if (name === undefined) return unknownItem(walk, entry)
  const short = name.slice(name.lastIndexOf(':') + 1)
  const text = `/${short}${args === '' ? '' : ` ${args}`}`
  const key = entry.entryId
  return { kind: 'message', key, role: 'user', parts: [{ kind: 'text', key, text }], live: false }
}

/** The session froze: which resident tool lost the shape it was adopted with; the session takes no new turn after it. */
const frozenItem: ItemFrom = (walk, entry) => {
  const { payload } = entry
  const tool = isRecord(payload) ? textOf(payload['capability']) : undefined
  if (tool === undefined) return unknownItem(walk, entry)
  const label = `会话已冻结：常驻工具 ${tool} 的新版与原来的参数不同，原来那一版已用不了。之后不再开始新的一轮`
  return { kind: 'marker', key: entry.entryId, label, failedRun: null }
}

/** Why the run waits for a definition it can use: for the person. A run that went on with the old one is not told. */
const adoptionNoteItem: ItemFrom = (walk, entry) => {
  const note = isRecord(entry.payload) ? entry.payload['note'] : undefined
  const kind = isRecord(note) ? textOf(note['kind']) : undefined
  const reason = isRecord(note) ? textOf(note['reason']) : undefined
  if (reason === undefined || (kind !== 'kept' && kind !== 'waiting'))
    return unknownItem(walk, entry)
  if (kind === 'kept') return null
  const label = `还没开始这一轮，在等能用的定义：${reason}`
  return { kind: 'marker', key: entry.entryId, label, failedRun: null }
}

const openedItem: ItemFrom = (_walk, entry) => {
  const after = isRecord(entry.payload) ? textOf(entry.payload['after']) : undefined
  return {
    kind: 'marker',
    key: entry.entryId,
    label: '前面的内容已经交接，上下文还在，接着说就行',
    failedRun: null,
    ...(after === undefined ? {} : { after }),
  }
}

const ON_FROM_HERE =
  '新开一个会话接着做；想在这里一直做下去，打开「不限交接次数」：在设置的「实验功能」里对全部对话打开，或在这段对话的「更多」里只对它打开'

const limitItem: ItemFrom = (walk, entry) => {
  const handoffs = isRecord(entry.payload) ? entry.payload['handoffs'] : undefined
  if (typeof handoffs !== 'number') return unknownItem(walk, entry)
  const label = `已交接 ${String(handoffs)} 次，到上限了。这一段再写满，对话就停下，要${ON_FROM_HERE}`
  return { kind: 'marker', key: entry.entryId, label, failedRun: null }
}

const ENDED_WITHOUT: Readonly<Record<string, string>> = {
  'nothing-to-compact': '没有压缩：眼下没有可以压缩的内容',
  'handoffs-spent': `没有压缩：这段对话交接的次数用完了，再压只会丢得更多。${ON_FROM_HERE}`,
  cancelled: '没有压缩：这次压缩被取消了',
}

const compactionEndedItem: ItemFrom = (walk, entry) => {
  const ended = isRecord(entry.payload) ? entry.payload['ended'] : undefined
  const ending = isRecord(ended) ? textOf(ended['ending']) : undefined
  if (!isRecord(ended) || ending === undefined) return unknownItem(walk, entry)
  if (ended['calledFor'] !== 'requested') return null
  const label = ENDED_WITHOUT[ending] ?? '没有压缩成：前面的内容都还在，可以过一会儿再试'
  return { kind: 'marker', key: entry.entryId, label, failedRun: null }
}

const terminalItem: ItemFrom = (walk, entry) => {
  for (const call of walk.openCalls.splice(0)) walk.endedCalls.add(call)
  walk.runOpen = false
  walk.runSeen = true
  return terminalMarker(entry)
}

const startedItem: ItemFrom = (walk, entry) => {
  walk.runOpen = true
  walk.runSeen = true
  return { kind: 'marker', key: entry.entryId, label: '新的一轮开始', failedRun: null }
}

const workspaceItem: ItemFrom = (_walk, entry) => {
  const label = workspaceChangeWords(entry.payload)
  return label === null ? null : { kind: 'marker', key: entry.entryId, label, failedRun: null }
}

const ENTRY_ITEM: ReadonlyMap<string, ItemFrom> = new Map([
  ['message.user', userItem],
  ['message.delivered', deliveredItem],
  ['message.assistant', assistantItem],
  ['message.tool', toolItem],
  ['message.tool_internal', noteItem],
  ['message.system_reminder', backgroundOutcomeItem],
  ['call.bound', () => null],
  ['call.background-settled', () => null],
  ['run.call-recorded', () => null],
  ['message.compaction', markerItem('前面的对话已压缩')],
  ['run.started', startedItem],
  ['run.terminal', terminalItem],
  ['session.command-recorded', commandItem],
  ['session.frozen', frozenItem],
  ['session.handed-off', () => null],
  ['session.opened', openedItem],
  ['session.handoff-limit-reached', limitItem],
  ['session.compaction-ended', compactionEndedItem],
  ['session.adoption-noted', adoptionNoteItem],
  ['session.workspace-changed', workspaceItem],
  ['intake.routed', (walk, entry) => callPiece(entry, walk.heads, walk.headed)],
])

const WITHIN_RUN: ReadonlySet<string> = new Set([
  'message.delivered',
  'message.assistant',
  'message.tool',
  'call.bound',
])

function keptItem(walk: Walk, kept: Kept): Extract<Item, { kind: 'message' }> {
  return {
    kind: 'message',
    key: `kept:${kept.anchor}`,
    row: replyRow(kept.anchor),
    role: 'assistant',
    parts: withResults(walk, liveParts(kept.blocks, replyRow(kept.anchor))),
    live: false,
  }
}

const ended = (part: Part): Part => (part.kind === 'tool-call' ? { ...part, ended: true } : part)

const timed = (item: Item, { at }: HistoryEntry): Item =>
  item.kind === 'message' && at !== undefined ? { ...item, time: at } : item

function walked(content: Content, runActive: boolean): Readonly<{ walk: Walk; items: Item[] }> {
  const walk = walkOf(content)
  const items: Item[] = []
  let left = content.kept
  for (const entry of content.entries) {
    enter(walk, entry)
    if (entry.kind === 'run.terminal') {
      const before = left.filter(each => compareDecimal(each.anchor, entry.revision) < 0)
      left = left.filter(each => !before.includes(each))
      for (const each of before) {
        const item = keptItem(walk, each)
        items.push({ ...item, parts: item.parts.map(ended) })
      }
    }
    walk.at = entry.at
    const beganBeforeLoaded = runActive && !walk.runSeen && WITHIN_RUN.has(entry.kind)
    if (beganBeforeLoaded) walk.runOpen = true
    const item = (ENTRY_ITEM.get(entry.kind) ?? unknownItem)(walk, entry)
    if (item !== null) items.push(timed(item, entry))
  }
  items.push(...left.map(each => keptItem(walk, each)))
  return { walk, items: [...joinCalls(items)] }
}

export function inLine(entries: readonly HistoryEntry[], runActive: boolean): InLine {
  const lined = walked({ ...EMPTY_CONTENT, entries }, runActive).walk.inLine
  const users = entries.filter(entry => entry.kind === 'message.user')
  return position => {
    const message = users.findLast(entry => compareDecimal(entry.entryId, position) < 0)
    return message !== undefined && lined.has(message.entryId) ? wordsOf(message) : undefined
  }
}

export function movedSince(entries: readonly HistoryEntry[]): (position: string) => boolean {
  const changes = entries.filter(entry => entry.kind === 'session.workspace-changed')
  return position => {
    const since = changes.filter(entry => compareDecimal(position, entry.entryId) < 0)
    const [first, last] = [since[0], since.at(-1)]
    return first !== undefined && last !== undefined && movedBy(first.payload, last.payload)
  }
}

export function conversationItems(content: Content, runActive: boolean): readonly Item[] {
  const { walk, items } = walked(content, runActive)
  if (content.live !== null)
    items.push({
      kind: 'message',
      key: 'live',
      row: replyRow(content.live.anchor),
      role: 'assistant',
      parts: withResults(walk, liveParts(content.live.blocks, replyRow(content.live.anchor))),
      live: true,
    })
  return items.map(item => endCalls(item, walk.endedCalls, runActive))
}

function endCalls(item: Item, ended: ReadonlySet<Part>, runActive: boolean): Item {
  if (item.kind !== 'message' && item.kind !== 'note') return item
  let changed = false
  const parts = item.parts.map(part => {
    if (part.kind !== 'tool-call' || part.result !== null || part.ended) return part
    if (!runActive || ended.has(part)) {
      changed = true
      return { ...part, ended: true }
    }
    return part
  })
  return changed ? { ...item, parts } : item
}

type ToolCallView = Extract<Part, { kind: 'tool-call' }>

export type CallStanding = 'working' | 'no-result' | CallOutcome

export function callStanding(part: ToolCallView): CallStanding {
  if (part.result !== null) return part.result.outcome
  return part.ended ? 'no-result' : 'working'
}

type SubjectState = 'working' | 'completed' | 'failed' | 'no-result'

const SUBJECT_STATE: Readonly<Record<CallStanding, SubjectState>> = {
  working: 'working',
  background: 'working',
  returned: 'completed',
  failed: 'failed',
  denied: 'no-result',
  ended: 'no-result',
  cancelled: 'no-result',
  withdrawn: 'no-result',
  kept: 'no-result',
  'no-result': 'no-result',
}

export function toolCallState(part: ToolCallView): SubjectState {
  return SUBJECT_STATE[callStanding(part)]
}

const WHY: Readonly<Partial<Record<CallStanding, 'denied' | 'cancelled' | 'ended'>>> = {
  denied: 'denied',
  cancelled: 'cancelled',
  withdrawn: 'cancelled',
  ended: 'ended',
  kept: 'ended',
}

export const toolCallWhy = (part: ToolCallView): 'denied' | 'cancelled' | 'ended' | null =>
  WHY[callStanding(part)] ?? null

export function toolResultText(
  part: ToolCallView,
  notOfTheTool: (block: string | undefined) => boolean = () => false,
): string | null {
  if (part.result === null) return null
  return part.result.parts
    .flatMap(each => (each.kind === 'text' && !notOfTheTool(each.block) ? [each.text] : []))
    .join('\n')
}

type Marker = Extract<Item, { kind: 'marker' }>

const failedMarker = (item: Item | undefined): item is Marker =>
  item?.kind === 'marker' && item.failedRun !== null

export function firstFrom(items: readonly Item[], entry: string): Item | undefined {
  return items.find(item => {
    const at = item.kind === 'message' ? (item.at ?? item.key) : item.key
    return /^\d+$/u.test(at) && compareDecimal(at, entry) >= 0
  })
}

/** Neighbouring blocks of one call are one block: the first one's key and head, its lines then theirs. */
export function joinCalls(items: readonly Item[]): readonly Item[] {
  const joined: Item[] = []
  for (const item of items) {
    const before = joined.at(-1)
    if (item.kind === 'call' && before?.kind === 'call' && before.call === item.call)
      joined[joined.length - 1] = { ...before, lines: [...before.lines, ...item.lines] }
    else joined.push(item)
  }
  return joined
}

export function joinFailures(items: readonly Item[]): readonly Item[] {
  const joined: Item[] = []
  for (const item of items) {
    const before = joined.at(-1)
    if (!failedMarker(item) || !failedMarker(before)) {
      joined.push(item)
      continue
    }
    const failures = (before.failures ?? 1) + 1
    joined[joined.length - 1] = {
      ...before,
      label: `失败了 ${failures} 次`,
      failedRun: item.failedRun,
      ...(item.run === undefined ? {} : { run: item.run }),
      failures,
    }
  }
  return joined
}
