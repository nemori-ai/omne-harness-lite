import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { NeedBinding, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import {
  createSessionBlockPlugin,
  type SessionBlockPluginInput,
} from '@omne-harness/session-adapters/cordis'
import type { Adoption, SessionAccess } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { contentDigest } from '../agent-adoptions/definition-mappings.ts'
import type { SessionScopeBlock } from './modes.ts'
import { RECENT_TOOL_CALLS_KEY, recentToolCallsProducer } from './recent-tool-calls-producer.ts'

const text = z.string().min(1)
const RECENT_LIMIT = 12
const TARGET_MAX = 60
const PAGE_BYTES = 65_536
const PAGES = 2
const CALL_KINDS = ['message.assistant', 'message.tool']
const TARGET_KEYS = ['script', 'path', 'url', 'query'] as const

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
type Entry = Readonly<{ payload?: Readonly<{ message?: Readonly<{ blocks?: readonly Block[] }> }> }>
type Fields = Readonly<Record<string, unknown>>
type Summary = Omit<RecentToolCallItem, 'id'>

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function plainArgs(raw: unknown): Fields {
  if (!isObject(raw)) return {}
  if (typeof raw['kind'] === 'string' && ('entries' in raw || 'items' in raw || 'value' in raw))
    return plainArgs(JSON.parse(writeJsonText(raw as JsonValue)))
  return raw
}

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

function clipHead(raw: string): string {
  const clean = raw.trim().replace(/\s+/gu, ' ')
  const points = Array.from(clean)
  return points.length <= TARGET_MAX ? clean : `${points.slice(0, TARGET_MAX).join('')}…`
}

function targetOf(params: Fields): string | null {
  for (const key of TARGET_KEYS) {
    const found = nonEmpty(params[key])
    if (found !== null) return clipHead(found)
  }
  const edits = params['edits']
  const firstPath = Array.isArray(edits) && isObject(edits[0]) ? nonEmpty(edits[0]['path']) : null
  return firstPath === null ? null : clipHead(firstPath)
}

function summarizeCall(name: string, rawArgs: unknown): Summary {
  const args = plainArgs(rawArgs)
  const command = nonEmpty(args['command'])
  const params = isObject(args['params']) ? args['params'] : args
  return { tool: command === null ? name : `${name} ${command}`, target: targetOf(params) }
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
    entries = [...decodePage(page.ok.entries), ...entries]
    const { calls, unpaired } = answeredIn(entries)
    if (
      page.ok.exhausted ||
      page.ok.next === null ||
      calls.length >= RECENT_LIMIT ||
      (read >= PAGES && !unpaired)
    )
      return { calls }
    page = await service.history.next({ ...access, cursor: page.ok.next })
  }
}

type Coordinator = SessionBlockPluginInput<
  typeof RECENT_TOOL_CALLS_KEY,
  RecentToolCalls
>['coordinator']

export function recentToolCallsScopeBlock(
  ctx: Context,
  coordinator: Coordinator,
): SessionScopeBlock {
  return {
    plugin: (tenant, principal) =>
      createSessionBlockPlugin({
        name: 'session-recent-tool-calls-block',
        block: recentToolCallsBlock,
        tenant,
        principal,
        coordinator,
        value: access => recentToolCallsOf(ctx, access),
      }),
  }
}
