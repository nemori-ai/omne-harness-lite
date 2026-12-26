import { RUN_OUTCOMES, type RunOutcome } from '@omne-harness/session-protocol'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import {
  compareDecimal,
  isRecord,
  listOf,
  textOf,
  toPlain,
  type JsonTree,
  type Plain,
} from './plain.ts'

export type HistoryEntry = Readonly<{
  entryId: string
  revision: string
  kind: string
  payload: Plain
  at?: string
}>

export type LiveBlock =
  | Readonly<{ kind: 'sealed'; index: string; block: Plain }>
  | Readonly<{
      kind: 'growing'
      index: string
      mode: 'append' | 'replace'
      content: string
      value: string
      tool?: string
    }>

export type Live = Readonly<{
  cursor: string
  revision: string
  phase: string
  blocks: readonly LiveBlock[]
  anchor: string
}>

export type LiveStatus =
  | Readonly<{ kind: 'gap'; reason: 'buffer' | 'source-history' }>
  | Readonly<{ kind: 'refreshing' }>
  | null

/** What a reply had written when its run was cancelled or failed and the log kept none of it: the view keeps it. */
export type Kept = Readonly<{ anchor: string; blocks: readonly LiveBlock[] }>

export type Content = Readonly<{
  entries: readonly HistoryEntry[]
  /** Which session of the thread the earliest entry of each page read is of, by the entry. */
  segments: Readonly<Record<string, number>>
  live: Live | null
  liveStatus: LiveStatus
  readThrough: string | null
  kept: readonly Kept[]
  /** The anchor of the reply this view last let go of: the log holds it, or its run ended. */
  closed: string | null
  replies: Readonly<Record<string, string>>
}>

export const EMPTY_CONTENT: Content = {
  entries: [],
  segments: {},
  live: null,
  liveStatus: null,
  readThrough: null,
  kept: [],
  closed: null,
  replies: {},
}

export type WireEntry = Readonly<{
  entryId: string
  revision: string
  kind: string
  payload: JsonTree
  at?: Instant
}>

function byLogOrder(left: HistoryEntry, right: HistoryEntry): number {
  return (
    compareDecimal(left.revision, right.revision) || compareDecimal(left.entryId, right.entryId)
  )
}

function maxDecimal(left: string | null, right: string): string {
  return left === null || compareDecimal(left, right) < 0 ? right : left
}

export function reachesKnown(content: Content, page: readonly WireEntry[]): boolean {
  if (content.entries.length === 0) return false
  const known = new Set(content.entries.map(entry => entry.entryId))
  return page.some(entry => known.has(entry.entryId))
}

export const entryOf = (entry: WireEntry): HistoryEntry => ({
  entryId: entry.entryId,
  revision: entry.revision,
  kind: entry.kind,
  payload: toPlain(entry.payload),
  ...(entry.at === undefined ? {} : { at: encodeInstant(entry.at) }),
})

/** `segment`: which session of the thread the earliest entry of the page is of, as the page says it. */
export function mergeHistory(content: Content, page: readonly WireEntry[], segment = 1): Content {
  const read = page.map(entryOf).sort(byLogOrder)
  const byId = new Map(content.entries.map(entry => [entry.entryId, entry]))
  for (const entry of read) byId.set(entry.entryId, entry)
  const [earliest] = read
  const segments =
    earliest === undefined ? content.segments : { ...content.segments, [earliest.entryId]: segment }
  const merged = landed({ ...content, segments, entries: [...byId.values()].sort(byLogOrder) })
  return content.live === null ? merged : withLive(merged, content.live, content.liveStatus)
}

function landed(content: Content): Content {
  const kept: Kept[] = []
  const replies = { ...content.replies }
  for (const each of content.kept) {
    const after = content.entries.find(
      entry =>
        (entry.kind === 'message.assistant' || entry.kind === 'run.terminal') &&
        compareDecimal(entry.revision, each.anchor) > 0,
    )
    if (after?.kind === 'message.assistant') replies[after.entryId] = each.anchor
    else kept.push(each)
  }
  return kept.length === content.kept.length ? content : { ...content, kept, replies }
}

function overtaken(content: Content, anchor: string): Content {
  const { live } = content
  const whole = live !== null && live.blocks.every(block => block.kind === 'sealed')
  return whole && live.anchor !== anchor && live.blocks.length > 0
    ? landed({ ...content, kept: [...content.kept, { anchor: live.anchor, blocks: live.blocks }] })
    : content
}

/** A live reply is drawn until the log holds the reply after its anchor, and never again once the view let it go. */
function withLive(content: Content, live: Live, liveStatus: LiveStatus): Content {
  const reply = content.entries.find(
    entry => entry.kind === 'message.assistant' && compareDecimal(entry.revision, live.anchor) > 0,
  )
  if (reply === undefined && live.anchor !== content.closed) return { ...content, live, liveStatus }
  const replies =
    reply === undefined || content.live === null
      ? content.replies
      : { ...content.replies, [reply.entryId]: live.anchor }
  return { ...content, live: null, liveStatus: null, closed: live.anchor, replies }
}

export function readThroughTo(content: Content, upper: string): Content {
  return { ...content, readThrough: maxDecimal(content.readThrough, upper) }
}

/** Whether a run that ended so may have left a reply it was writing out of the log. */
const CUTS_SHORT: Readonly<Record<RunOutcome, boolean>> = {
  completed: false,
  failed: true,
  cancelled: true,
  'handed-off': false,
}

/** Whether the run the reply belonged to ended cancelled or failed after it began, with no reply of its in the log. */
function stoppedAfter(entries: readonly HistoryEntry[], anchor: string): boolean {
  for (const entry of entries) {
    if (compareDecimal(entry.revision, anchor) <= 0) continue
    if (entry.kind === 'message.assistant') return false
    const outcome = terminalOf(entry)?.outcome
    if (outcome !== undefined) return outcome !== null && CUTS_SHORT[outcome]
  }
  return false
}

const writes = (block: LiveBlock): boolean =>
  block.kind === 'sealed' ||
  ((block.content === 'text' || block.content === 'tool-arguments') && block.value.trim() !== '')

export function settleLive(content: Content, revision: string): Content {
  const live = content.live
  if (live === null) return content.liveStatus === null ? content : { ...content, liveStatus: null }
  if (content.readThrough === null || compareDecimal(content.readThrough, revision) < 0)
    return content
  const kept =
    live.blocks.some(writes) && stoppedAfter(content.entries, live.anchor)
      ? [...content.kept, { anchor: live.anchor, blocks: live.blocks }]
      : content.kept
  return { ...content, live: null, liveStatus: null, kept, closed: live.anchor }
}

function blockOf(value: Plain): LiveBlock | null {
  if (!isRecord(value)) return null
  const index = textOf(value['index'])
  if (index === undefined) return null
  if (value['kind'] === 'sealed') return { kind: 'sealed', index, block: value['block'] ?? null }
  const mode = value['mode']
  const content = textOf(value['content'])
  const text = textOf(value['value'])
  if (value['kind'] !== 'growing' || (mode !== 'append' && mode !== 'replace')) return null
  if (content === undefined || text === undefined) return null
  const tool = textOf(value['tool'])
  return {
    kind: 'growing',
    index,
    mode,
    content,
    value: text,
    ...(tool === undefined ? {} : { tool }),
  }
}

type Projection = Readonly<{
  cursor: string
  revision: string
  phase: string | undefined
  base: Readonly<{ cursor: string; revision: string }> | undefined
  blocks: readonly LiveBlock[]
}>

function projectionOf(tree: JsonTree): Projection | null {
  const value = toPlain(tree)
  if (!isRecord(value) || value['projection'] !== 'model-output-v1') return null
  const cursor = textOf(value['cursor'])
  const revision = textOf(value['revision'])
  if (cursor === undefined || revision === undefined) return null
  const blocks: LiveBlock[] = []
  for (const item of listOf(value['blocks'])) {
    const block = blockOf(item)
    if (block === null) return null
    blocks.push(block)
  }
  return { cursor, revision, phase: textOf(value['phase']), base: baseOf(value['base']), blocks }
}

function baseOf(base: Plain | undefined): Projection['base'] {
  const cursor = isRecord(base) ? textOf(base['cursor']) : undefined
  const revision = isRecord(base) ? textOf(base['revision']) : undefined
  return cursor === undefined || revision === undefined ? undefined : { cursor, revision }
}

export type LiveApplied =
  | Readonly<{ kind: 'applied'; content: Content }>
  | Readonly<{ kind: 'base-mismatch' }>
  | Readonly<{ kind: 'unreadable' }>

export function applySnapshot(content: Content, tree: JsonTree, anchor: string): LiveApplied {
  const projection = projectionOf(tree)
  if (projection === null || projection.phase === undefined || projection.base !== undefined)
    return { kind: 'unreadable' }
  const { cursor, revision, phase, blocks } = projection
  return {
    kind: 'applied',
    content: withLive(
      overtaken(content, anchor),
      { cursor, revision, phase, blocks, anchor },
      null,
    ),
  }
}

export function applyDelta(content: Content, tree: JsonTree): LiveApplied {
  const projection = projectionOf(tree)
  if (projection === null || projection.base === undefined) return { kind: 'unreadable' }
  const live = content.live
  if (live === null && content.closed !== null) return { kind: 'applied', content }
  if (
    live === null ||
    live.cursor !== projection.base.cursor ||
    live.revision !== projection.base.revision
  )
    return { kind: 'base-mismatch' }
  const blocks = [...live.blocks]
  for (const block of projection.blocks) {
    const at = blocks.findIndex(held => held.index === block.index)
    if (at === -1) blocks.push(block)
    else blocks[at] = block
  }
  return {
    kind: 'applied',
    content: {
      ...content,
      live: {
        ...live,
        cursor: projection.cursor,
        revision: projection.revision,
        phase: projection.phase ?? live.phase,
        blocks,
      },
      liveStatus: null,
    },
  }
}

/** How a run ended; null where the log names an end this page does not know. */
export type Terminal = Readonly<{ run: string | null; outcome: RunOutcome | null }>

export function terminalOf(entry: HistoryEntry): Terminal | null {
  if (entry.kind !== 'run.terminal') return null
  const payload = isRecord(entry.payload) ? entry.payload : {}
  const terminal = isRecord(payload['terminal']) ? payload['terminal'] : {}
  const outcome = RUN_OUTCOMES.find(known => known === terminal['outcome']) ?? null
  return { run: textOf(terminal['run']) ?? null, outcome }
}

/** The entry a run started at, among the entries read; null when it is not among them. */
export function runStartOf(entries: readonly HistoryEntry[], run: string): string | null {
  const started = entries.find(
    entry =>
      entry.kind === 'run.started' &&
      isRecord(entry.payload) &&
      textOf(entry.payload['run']) === run,
  )
  return started?.entryId ?? null
}

/** The run of the last entry a run started at, among the entries read; null when none is among them. */
export function lastStartedRun(entries: readonly HistoryEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry?.kind === 'run.started' && isRecord(entry.payload))
      return textOf(entry.payload['run']) ?? null
  }
  return null
}

export function runOutcomeOf(entries: readonly HistoryEntry[], run: string): RunOutcome | null {
  const terminals = entries.map(terminalOf)
  return terminals.findLast(terminal => terminal?.run === run)?.outcome ?? null
}

/** Whether the session may wait for the person after a run that ended so: Session says whether it does. */
const MAY_WAIT: Readonly<Record<RunOutcome, boolean>> = {
  completed: false,
  failed: true,
  cancelled: false,
  'handed-off': true,
}

function mayWaitAfter(entry: HistoryEntry): boolean {
  const outcome = terminalOf(entry)?.outcome ?? null
  return outcome !== null && MAY_WAIT[outcome]
}

export function mayWaitAfterLast(content: Content): boolean {
  const last = content.entries.findLast(entry => entry.kind === 'run.terminal')
  return last !== undefined && mayWaitAfter(last)
}

export function mayWaitAfterArrived(content: Content, page: readonly WireEntry[]): boolean {
  const known = new Set(content.entries.map(entry => entry.entryId))
  return page.some(entry => !known.has(entry.entryId) && mayWaitAfter(entryOf(entry)))
}
