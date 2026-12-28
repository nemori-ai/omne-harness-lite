import {
  CONTENT_BLOCK_KINDS,
  judgeBlockIdentity,
  judgeContentBlock,
  type BlockId,
  type ContentBlock,
  type ContentBlockRejection,
  type ThinkingContentBlock,
  type Visibility,
} from '@omne-harness/content-block'
import { judgeJsonValue, type JsonValue } from '@omne-harness/json-text'
import {
  REASONING_STATE_FIELDS,
  judgeReasoningState,
  type ReasoningStatePart,
} from './reasoning.ts'
import { hasUnreadableOwn, isPlainRecord, isRecord, nonEmpty } from './values.ts'

export type ToolCallPart = Readonly<{
  kind: 'tool_call'
  id: BlockId
  visibility: Visibility
  callId: string
  name: string
  arguments: JsonValue
}>

export type IncompleteToolCallPart = Readonly<{
  kind: 'tool_call_incomplete'
  id: BlockId
  visibility: Visibility
  callId: string
  name: string
  partial: string
}>

export type UnparsedToolCallPart = Readonly<{
  kind: 'tool_call_unparsed'
  id: BlockId
  visibility: Visibility
  callId: string
  name: string
  raw: string
}>

export const TOOL_RESULT_OUTCOMES = ['failed', 'stopped', 'denied', 'background'] as const
export type ToolResultOutcome = (typeof TOOL_RESULT_OUTCOMES)[number]

export type ToolResultPart = Readonly<{
  kind: 'tool_result'
  id: BlockId
  visibility: Visibility
  callId: string
  group?: string
  /** How the call ended where it did not complete; absent, it completed or nothing is known of it. */
  outcome?: ToolResultOutcome
  /** The call only read: it changed nothing. */
  readOnly?: true
  /** What the call came to, in one line for a person; no model is given it. */
  brief?: string
  /** The tool wants its result shown as a view where one is made; no model is given it. */
  resultView?: 'auto'
}>

export type MessageContentBlock = Exclude<ContentBlock, ThinkingContentBlock>

export type CallPart = ToolCallPart | IncompleteToolCallPart | UnparsedToolCallPart

export type ToolPart = CallPart | ToolResultPart

export type MessagePart = ContentBlock | ToolPart | ReasoningStatePart

type ToolKind = ToolPart['kind']
const REASONING_STATE_KIND = 'reasoning_state'
type ToolField =
  | 'id'
  | 'visibility'
  | 'callId'
  | 'name'
  | 'arguments'
  | 'partial'
  | 'raw'
  | 'group'
  | 'outcome'
  | 'readOnly'
  | 'brief'
  | 'resultView'

export type PartRejection =
  | 'extra'
  | 'unknown'
  | 'json'
  | 'payload'
  | 'pairs'
  | ToolField
  | ContentBlockRejection

export type PartJudgment = { readonly ok: MessagePart } | { readonly rejected: PartRejection }

const TOOL_FIELDS: Readonly<Record<ToolKind, readonly ToolField[]>> = {
  tool_call: ['id', 'visibility', 'callId', 'name', 'arguments'],
  tool_call_incomplete: ['id', 'visibility', 'callId', 'name', 'partial'],
  tool_call_unparsed: ['id', 'visibility', 'callId', 'name', 'raw'],
  tool_result: ['id', 'visibility', 'callId'],
}

function isToolKind(kind: string): kind is ToolKind {
  return Object.hasOwn(TOOL_FIELDS, kind)
}

function isKnownPartKind(kind: string): boolean {
  return CONTENT_BLOCK_KINDS.some(known => known === kind) || isToolKind(kind)
}

export function isToolPart(part: MessagePart): part is ToolPart {
  return isToolKind(part.kind)
}

function reject(rejected: PartRejection): PartJudgment {
  return { rejected }
}

const TOOL_OPTIONAL_FIELDS: Readonly<Partial<Record<ToolKind, readonly ToolField[]>>> = {
  tool_result: ['group', 'outcome', 'readOnly', 'brief', 'resultView'],
}
const GROUP_CHARS = 128
const BRIEF_CHARS = 40
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

function keyRejection(
  fields: readonly PartRejection[],
  optional: readonly ToolField[],
  value: Record<string, unknown>,
): PartRejection | undefined {
  const allowed = (key: string): boolean =>
    key === 'kind' || fields.some(field => field === key) || optional.some(field => field === key)
  if (Object.keys(value).some(key => !allowed(key))) return 'extra'
  return fields.find(field => !Object.hasOwn(value, field))
}

function judgeGroup(value: unknown): string | undefined | 'group' {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return 'group'
  const points = Array.from(value)
  if (points.length < 1 || points.length > GROUP_CHARS || hasControl(value)) return 'group'
  return value
}

const isBrief = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.isWellFormed() &&
  Array.from(value).length <= BRIEF_CHARS &&
  !hasControl(value)

function judgeCall(value: Record<string, unknown>, base: Base): PartJudgment {
  if (!nonEmpty(value.name)) return reject('name')
  const judged = judgeJsonValue(value.arguments)
  if ('rejected' in judged) return reject('arguments')
  return { ok: { kind: 'tool_call', ...base, name: value.name, arguments: judged.ok } }
}

function judgeIncomplete(value: Record<string, unknown>, base: Base): PartJudgment {
  if (base.visibility.toHuman || base.visibility.toModel) return reject('visibility')
  if (typeof value.name !== 'string') return reject('name')
  if (typeof value.partial !== 'string') return reject('partial')
  return {
    ok: { kind: 'tool_call_incomplete', ...base, name: value.name, partial: value.partial },
  }
}

function judgeUnparsed(value: Record<string, unknown>, base: Base): PartJudgment {
  if (typeof value.name !== 'string') return reject('name')
  if (typeof value.raw !== 'string') return reject('raw')
  return { ok: { kind: 'tool_call_unparsed', ...base, name: value.name, raw: value.raw } }
}

const isOutcome = (value: unknown): value is ToolResultOutcome =>
  TOOL_RESULT_OUTCOMES.some(known => known === value)

type Base = Readonly<{ id: BlockId; visibility: Visibility; callId: string }>

function judgeToolPart(kind: ToolKind, value: Record<string, unknown>): PartJudgment {
  const closed = keyRejection(TOOL_FIELDS[kind], TOOL_OPTIONAL_FIELDS[kind] ?? [], value)
  if (closed !== undefined) return reject(closed)
  const identity = judgeBlockIdentity(value)
  if ('rejected' in identity) return reject(identity.rejected)
  if (!nonEmpty(value.callId)) return reject('callId')
  const base: Base = { ...identity.ok, callId: value.callId }
  switch (kind) {
    case 'tool_call':
      return judgeCall(value, base)
    case 'tool_call_incomplete':
      return judgeIncomplete(value, base)
    case 'tool_call_unparsed':
      return judgeUnparsed(value, base)
    case 'tool_result': {
      const group = judgeGroup(value.group)
      if (group === 'group') return reject('group')
      const { outcome, readOnly, brief, resultView } = value
      if (outcome !== undefined && !isOutcome(outcome)) return reject('outcome')
      if (readOnly !== undefined && readOnly !== true) return reject('readOnly')
      if (brief !== undefined && !isBrief(brief)) return reject('brief')
      if (resultView !== undefined && resultView !== 'auto') return reject('resultView')
      return {
        ok: {
          kind,
          ...base,
          ...(group === undefined ? {} : { group }),
          ...(outcome === undefined ? {} : { outcome }),
          ...(readOnly === undefined ? {} : { readOnly }),
          ...(brief === undefined ? {} : { brief }),
          ...(resultView === undefined ? {} : { resultView }),
        },
      }
    }
  }
}

function judgeReasoningPart(value: Record<string, unknown>): PartJudgment {
  const closed = keyRejection(REASONING_STATE_FIELDS, [], value)
  if (closed !== undefined) return reject(closed)
  const judged = judgeReasoningState(value)
  return 'rejected' in judged ? reject(judged.rejected) : { ok: judged.ok }
}

function isReadable(value: Record<string, unknown>): boolean {
  return isPlainRecord(value) && !hasUnreadableOwn(value)
}

function judgeByKind(value: unknown): PartJudgment | undefined {
  if (!isPlainRecord(value) || typeof value.kind !== 'string') return undefined
  if (isToolKind(value.kind)) return judgeToolPart(value.kind, value)
  if (value.kind === REASONING_STATE_KIND) return judgeReasoningPart(value)
  return isKnownPartKind(value.kind) ? undefined : reject('unknown')
}

export function judgePart(value: unknown): PartJudgment {
  if (isRecord(value) && !isReadable(value)) return reject('json')
  const byKind = judgeByKind(value)
  if (byKind !== undefined) return byKind
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) return reject(judged.rejected)
  return { ok: judged.ok }
}
