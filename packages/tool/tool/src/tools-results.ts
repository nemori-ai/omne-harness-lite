import { judgeContentBlock } from '@omne-harness/content-block'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { type Attachment, type ToolFailure, type ToolResult } from '@omne-harness/tool-contract'
import {
  callFailureText,
  defaultResultPolicy,
  isPersonText,
  isToolBrief,
  PERSON_TEXT_MAX_BYTES,
  TOOL_BRIEF_MAX,
  type CallFailure,
  type OutputCodec,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { formatSection } from '@omne-harness/unix-format'
import { toolsAdoption } from './tools-protocol.ts'

export type MessageResult = ToolResult<ToolMessageContentBlock>
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value))
}
type Shown = Readonly<{
  content: readonly ToolMessageContentBlock[]
  brief?: string
  resultView?: 'auto'
}>
/** Without what is for a person alone, up to the most of it one result holds: whether an answer fits does not depend on it. */
export function shownBytes(value: Shown): number {
  const { brief: _brief, resultView: _view, ...shown } = value
  const beside = value.content
    .filter(isPersonText)
    .reduce((bytes, block) => bytes + jsonBytes(block) + 1, 0)
  return jsonBytes(shown) - Math.min(beside, PERSON_TEXT_MAX_BYTES)
}
export function message(
  text: string,
  content: readonly ToolMessageContentBlock[] = [],
  attachments: readonly Attachment[] = [],
): MessageResult {
  let id = 'Tools.status'
  const used = new Set<string>(content.map(block => block.id))
  while (used.has(id)) id += '.'
  const block = judgeContentBlock({
    kind: 'text',
    id,
    visibility: { toModel: true, toHuman: true },
    text,
  })
  if ('rejected' in block || block.ok.kind !== 'text')
    throw new TypeError('Invalid Tools status block')
  return {
    content: [block.ok, ...content],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments,
  }
}
const GONE = 'this result, or this part of it, is not kept any more'
function toldOf(failure: ToolFailure): CallFailure {
  switch (failure.kind) {
    case 'not-found':
      return {
        kind: 'closed',
        why: GONE,
        instead: 'make the call again if its work may be repeated',
      }
    case 'denied':
      return { kind: 'denied', why: 'this session may not read it', change: null }
    case 'invalid':
      return {
        kind: 'invalid',
        problems: [{ at: failure.field, got: null, takes: failure.reason }],
      }
    case 'invalid-cursor':
      return {
        kind: 'invalid',
        problems: [
          {
            at: 'after',
            got: null,
            takes: 'a place that reading this gave; leave it out to begin anew',
          },
        ],
      }
    case 'unsupported':
      return {
        kind: 'closed',
        why: 'it is too large for one answer here, or of a kind this model does not take',
        instead: 'have the call write its output to a file, and read that in parts',
      }
    case 'unavailable':
      return { kind: 'fault', what: 'what keeps the results gave no answer', effect: 'none' }
    default:
      return { kind: 'fault', what: `it answered only ${failure.kind}`, effect: 'none' }
  }
}
export const failureResult = (failure: ToolFailure): MessageResult =>
  message(callFailureText('Tools read_result', toldOf(failure)))
export const budgetFailure = (): ToolFailure => ({
  kind: 'unsupported',
  adoption: toolsAdoption,
  reason: 'tools-reply-budget-or-provider',
})
export function fits(
  value: MessageResult,
  options: Readonly<{ resultPageBytes: number; replyMaxBytes: number }>,
): boolean {
  return (
    value.content.every(block => jsonBytes(block) <= options.resultPageBytes) &&
    shownBytes(value) <= options.replyMaxBytes
  )
}
export function bounded(
  value: MessageResult,
  options: Readonly<{ resultPageBytes: number; replyMaxBytes: number }>,
): MessageResult {
  return fits(value, options) ? value : failureResult(budgetFailure())
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function none(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 1 && value.kind === 'none'
}
function attachment(value: unknown): Outcome<Attachment, Readonly<{ reason: string }>> {
  const block = judgeContentBlock({
    kind: 'file',
    id: 'attachment',
    visibility: { toModel: true, toHuman: true },
    ref: value,
    transcript: null,
  })
  if ('rejected' in block) return fail({ reason: 'invalid-attachment' })
  const judged = defaultResultPolicy.judge(block.ok)
  return 'ok' in judged && 'ref' in judged.ok
    ? succeed(judged.ok.ref)
    : fail({ reason: 'invalid-attachment' })
}
const RESULT_KEYS: readonly string[] = ['content', 'data', 'original', 'attachments']
const BESIDE_KEYS: readonly string[] = ['ephemeralGroup', 'brief', 'resultView']
/** Of the bytes of an answer, `,"brief":"…","resultView":"auto"` and the text for a person at the most. */
const BESIDE_BYTES = 6 * TOOL_BRIEF_MAX + 11 + 20 + PERSON_TEXT_MAX_BYTES
function validGroup(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const points = Array.from(value)
  if (points.length < 1 || points.length > 128) return false
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false
  }
  return true
}

export function checkMessage(value: unknown): Outcome<MessageResult, Readonly<{ reason: string }>> {
  const keys = record(value) ? Object.keys(value) : []
  const group = record(value) ? value.ephemeralGroup : undefined
  if (
    !record(value) ||
    !RESULT_KEYS.every(key => keys.includes(key)) ||
    keys.some(key => !BESIDE_KEYS.includes(key) && !RESULT_KEYS.includes(key)) ||
    !Array.isArray(value.content) ||
    !Array.isArray(value.attachments) ||
    !none(value.data) ||
    !none(value.original)
  )
    return fail({ reason: 'invalid-tools-result' })
  if (group !== undefined && !validGroup(group)) return fail({ reason: 'invalid-tools-group' })
  const content: ToolMessageContentBlock[] = [],
    attachments: Attachment[] = []
  for (const block of value.content) {
    const checked = judgeContentBlock(block)
    if ('rejected' in checked) return fail({ reason: 'invalid-tools-content' })
    const allowed = defaultResultPolicy.judge(checked.ok)
    if ('failure' in allowed) return allowed
    content.push(allowed.ok)
  }
  for (const item of value.attachments) {
    const checked = attachment(item)
    if ('failure' in checked) return checked
    attachments.push(checked.ok)
  }
  return succeed({
    content,
    attachments,
    data: { kind: 'none' },
    original: { kind: 'none' },
    ...(group === undefined ? {} : { ephemeralGroup: group }),
    ...(isToolBrief(value.brief) ? { brief: value.brief } : {}),
    ...(value.resultView === 'auto' ? { resultView: 'auto' as const } : {}),
  })
}
export function outputCodec(maxBytes: number): OutputCodec<MessageResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new TypeError('Invalid result codec byte budget')
  const check = (value: unknown) => {
    const checked = checkMessage(value)
    return 'ok' in checked && shownBytes(checked.ok) > maxBytes
      ? fail({ reason: 'tools-output-budget' })
      : checked
  }
  return {
    adoption: toolsAdoption,
    encode(value) {
      const checked = check(value)
      return 'failure' in checked ? checked : succeed(Buffer.from(JSON.stringify(checked.ok)))
    },
    decode(bytes) {
      if (bytes.byteLength > maxBytes + BESIDE_BYTES) return fail({ reason: 'tools-output-budget' })
      const text = Buffer.from(bytes).toString('utf8')
      const parsed = readJsonText(text, {
        maxBytes: maxBytes + BESIDE_BYTES,
        maxDepth: 64,
        maxItems: maxBytes,
        maxMembers: maxBytes,
        maxStringLength: maxBytes + BESIDE_BYTES,
        maxNumberLength: 64,
      })
      if (parsed.kind !== 'ok' || !Buffer.from(text).equals(bytes))
        return fail({ reason: 'invalid-tools-output-json' })
      const value: unknown = JSON.parse(text)
      return check(value)
    },
  }
}
export function section(title: string, body: string): string {
  return formatSection(title, body, { indent: 0 })
}
