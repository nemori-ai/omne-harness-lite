import type { Context } from '@deepseek-ai/cordis'
import {
  judgeJsonValue,
  readJsonText,
  writeJsonText,
  type JsonValue,
} from '@omne-harness/json-text'
import type { NeedBinding, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import type { Adoption, SessionAccess } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { describeCall } from '@omne-harness/tool-contract'
import { z } from 'zod'
import { contentDigest } from '../agent-adoptions/definition-mappings.ts'
import { RECENT_TOOL_CALLS_KEY, recentToolCallsProducer } from './recent-tool-calls-producer.ts'

const text = z.string().min(1)
const RECENT_LIMIT = 12
const TARGET_MAX = 60
const PAGE_BYTES = 65_536
const PAGES = 2
const CALL_KINDS = ['message.assistant', 'message.tool', 'session.opened']
const ARGUMENT_LIMITS = {
  maxBytes: 4 * PAGE_BYTES,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 10_000,
  maxStringLength: 4 * PAGE_BYTES,
  maxNumberLength: 64,
}

export const recentToolCallsSchema = z
  .strictObject({
    calls: z
      .array(z.strictObject({ id: text, tool: text, target: text.nullable() }).readonly())
      .readonly(),
  })
  .readonly()
export type RecentToolCalls = z.infer<typeof recentToolCallsSchema>
export type RecentToolCallItem = RecentToolCalls['calls'][number]

declare module '@omne-harness/runtime-context-contract' {
  interface ContextBlocks {
    'session.recent-tool-calls': RecentToolCalls
  }
}

export const recentToolCallsDescriptor = Object.freeze({
  key: RECENT_TOOL_CALLS_KEY,
  kind: 'supplied',
  schema: recentToolCallsSchema,
  consumers: ['model'],
  required: true,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'stable',
  recovery: 'persisted',
} satisfies SuppliedBlockDescriptor<typeof RECENT_TOOL_CALLS_KEY, RecentToolCalls>)

export const recentToolCallsModelBinding = Object.freeze({
  key: RECENT_TOOL_CALLS_KEY,
  need: Object.freeze({
    name: 'session.recent-tool-calls-for-model',
    shape: recentToolCallsSchema,
    consumer: 'model',
    purpose:
      'The model is told the ids and brief targets of recent answered tool calls in this session',
    necessity: 'required',
  }),
} satisfies NeedBinding<typeof RECENT_TOOL_CALLS_KEY, RecentToolCalls>)

export const recentToolCallsBindings = Object.freeze([recentToolCallsModelBinding])
export const recentToolCallsBlock = Object.freeze({
  key: RECENT_TOOL_CALLS_KEY,
  producer: recentToolCallsProducer,
  declaration: recentToolCallsDescriptor,
})

export const SESSION_RECENT_TOOL_CALLS_BLOCK: Adoption = Object.freeze({
  owner: '@omne-harness/harness-server',
  name: 'session.recent-tool-calls-block',
  revision: '1',
  digest: contentDigest(z.toJSONSchema(recentToolCallsSchema)),
})

type Block = Readonly<{ kind?: unknown; callId?: unknown; name?: unknown; arguments?: unknown }>
type Entry = Readonly<{
  kind?: unknown
  payload?: Readonly<{ message?: Readonly<{ blocks?: readonly Block[] }> }>
}>
type Summary = Omit<RecentToolCallItem, 'id'>

function clipHead(raw: string): string {
  const clean = raw.trim().replace(/\s+/gu, ' ')
  const points = Array.from(clean)
  return points.length <= TARGET_MAX ? clean : `${points.slice(0, TARGET_MAX).join('')}…`
}

/** The arguments as the value tree a message holds; a page of the log may give them as plain JSON. */
function treeOf(given: unknown): JsonValue {
  const judged = judgeJsonValue(given)
  if ('ok' in judged) return judged.ok
  const read = readJsonText(JSON.stringify(given) ?? 'null', ARGUMENT_LIMITS)
  return read.kind === 'ok' ? read.value : { kind: 'null' }
}

function summarizeCall(name: string, given: unknown): Summary {
  const { tool, target } = describeCall(name, treeOf(given))
  return { tool, target: target === null ? null : clipHead(target) }
}

const blocksOf = (entry: unknown): readonly Block[] =>
  (entry as Entry | null)?.payload?.message?.blocks ?? []

function collectAsked(blocks: readonly Block[], asked: Map<string, Summary>): void {
  for (const block of blocks) {
    if (
      (block.kind === 'tool_call' || block.kind === 'tool_call_unparsed') &&
      typeof block.callId === 'string' &&
      typeof block.name === 'string'
    )
      asked.set(block.callId, summarizeCall(block.name, block.arguments))
  }
}

function matchAnswered(
  blocks: readonly Block[],
  asked: ReadonlyMap<string, Summary>,
): RecentToolCallItem | null {
  const [head] = blocks
  if (head?.kind !== 'tool_result' || typeof head.callId !== 'string') return null
  const summary = asked.get(head.callId)
  return summary === undefined ? null : { id: head.callId, ...summary }
}

/** Extracts the latest answered tool calls in chronological order, capped at 12. */
export function recentToolCallsIn(entries: readonly unknown[]): readonly RecentToolCallItem[] {
  return answeredIn(entries).calls
}

/** The latest answered calls, and whether a result was read whose call lies further back. */
function answeredIn(entries: readonly unknown[]) {
  const asked = new Map<string, Summary>()
  const answered: RecentToolCallItem[] = []
  let unpaired = false
  for (const entry of entries) {
    const blocks = blocksOf(entry)
    collectAsked(blocks, asked)
    const item = matchAnswered(blocks, asked)
    if (item !== null) answered.push(item)
    else if (blocks[0]?.kind === 'tool_result') unpaired = true
  }
  return { calls: answered.slice(-RECENT_LIMIT), unpaired }
}

/** What the current session holds of the entries, and whether they reach back to where it began. */
function ofThisSession(entries: readonly unknown[]) {
  const opened = entries.findLastIndex(entry => (entry as Entry).kind === 'session.opened')
  return { held: entries.slice(opened + 1), whole: opened !== -1 }
}

function decodePage(entries: readonly Readonly<{ kind: string; payload: JsonValue }>[]): unknown[] {
  return [...entries].reverse().map(entry => ({
    kind: entry.kind,
    payload: JSON.parse(writeJsonText(entry.payload)) as unknown,
  }))
}

export async function recentToolCallsOf(
  ctx: Context,
  access: SessionAccess<unknown>,
): Promise<RecentToolCalls | undefined> {
  const service = ctx.intercept(sessionKey, { caller: 'reader' }).get(sessionKey, false) as
    | SessionService
    | undefined
  if (service === undefined) return undefined
  let page = await service.history.begin({
    ...access,
    kinds: CALL_KINDS,
    from: null,
    direction: 'backward',
    pageBytes: PAGE_BYTES,
  })
  let entries: unknown[] = []
  for (let read = 1; ; read += 1) {
    if (!('ok' in page)) return undefined
    const { held, whole } = ofThisSession(decodePage(page.ok.entries))
    entries = [...held, ...entries]
    const { calls, unpaired } = answeredIn(entries)
    if (
      whole ||
      page.ok.exhausted ||
      page.ok.next === null ||
      calls.length >= RECENT_LIMIT ||
      (read >= PAGES && !unpaired)
    )
      return { calls }
    page = await service.history.next({ ...access, cursor: page.ok.next })
  }
}

/** The block as the release puts it on `session.context-blocks`. */
export const recentToolCallsSessionBlock = (ctx: Context) => ({
  born: recentToolCallsBlock,
  read: (access: SessionAccess<unknown>) => recentToolCallsOf(ctx, access),
})
