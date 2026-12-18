import {
  judgeBlockIdentity,
  type BlockId,
  type BlockIdentityRejection,
  type Visibility,
} from '@omne-harness/content-block'
import { judgeJsonValue, type JsonValue } from '@omne-harness/json-text'
import { closedFields, hasDuplicates, nonEmpty, readDataItems } from './values.ts'

export const REPLAY_TAG_MAX_LENGTH = 256

export type ReasoningStatePart = Readonly<{
  kind: 'reasoning_state'
  id: BlockId
  visibility: Visibility
  /** The residue of the upstream's native reasoning items, without the text its pairs hold. */
  payload: JsonValue
  pairs: readonly BlockId[]
}>

export const REPLAY_PREFIX_MAX_LENGTH = 1024

export type ReasoningReplay = Readonly<{
  scope: string
  format: string
  at: readonly number[]
  /** The digest of what preceded this message when its reasoning state was produced. */
  prefix?: string
  /** The model call that produced this message. */
  call?: string
}>

export type ReasoningStateField = 'id' | 'visibility' | 'payload' | 'pairs'

export const REASONING_STATE_FIELDS: readonly ReasoningStateField[] = [
  'id',
  'visibility',
  'payload',
  'pairs',
]

export type ReasoningStateRejection = BlockIdentityRejection | 'payload' | 'pairs'

export type ReasoningStateJudgment =
  | { readonly ok: ReasoningStatePart }
  | { readonly rejected: ReasoningStateRejection }

const REPLAY_KEYS = ['scope', 'format', 'at'] as const satisfies readonly (keyof ReasoningReplay)[]

function isBlockRef(raw: string): raw is BlockId {
  return raw.length > 0
}

function readPairs(raw: unknown): readonly BlockId[] | undefined {
  const ids = readDataItems(raw, item =>
    typeof item === 'string' && isBlockRef(item) ? item : undefined,
  )
  return ids === undefined || hasDuplicates(ids) ? undefined : Object.freeze(ids)
}

export function judgeReasoningState(value: Record<string, unknown>): ReasoningStateJudgment {
  const identity = judgeBlockIdentity(value)
  if ('rejected' in identity) return { rejected: identity.rejected }
  if (identity.ok.visibility.toHuman) return { rejected: 'visibility' }
  const payload = judgeJsonValue(value.payload)
  if ('rejected' in payload) return { rejected: 'payload' }
  const pairs = readPairs(value.pairs)
  if (pairs === undefined) return { rejected: 'pairs' }
  return { ok: { kind: 'reasoning_state', ...identity.ok, payload: payload.ok, pairs } }
}

export function isReplayTag(value: unknown): value is string {
  return nonEmpty(value) && value.length <= REPLAY_TAG_MAX_LENGTH
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function readAt(raw: unknown): readonly number[] | undefined {
  const at = readDataItems(raw, item => (isIndex(item) ? item : undefined))
  if (at === undefined) return undefined
  let previous = -1
  for (const index of at) {
    if (index <= previous) return undefined
    previous = index
  }
  return Object.freeze(at)
}

function isPrefix(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= REPLAY_PREFIX_MAX_LENGTH
}

const OPTIONAL_REPLAY_KEYS = ['prefix', 'call'] as const

export function judgeReplay(raw: unknown): ReasoningReplay | undefined {
  const present =
    typeof raw === 'object' && raw !== null
      ? OPTIONAL_REPLAY_KEYS.filter(key => Object.hasOwn(raw, key))
      : []
  const fields = closedFields(raw, [...REPLAY_KEYS, ...present])
  if (fields === undefined) return undefined
  const { scope, format, prefix, call } = fields
  if (!isReplayTag(scope) || !isReplayTag(format)) return undefined
  const at = readAt(fields.at)
  if (at === undefined) return undefined
  if (present.includes('prefix') && !isPrefix(prefix)) return undefined
  if (present.includes('call') && !isReplayTag(call)) return undefined
  return Object.freeze({
    scope,
    format,
    at,
    ...(present.includes('prefix') ? { prefix: prefix as string } : {}),
    ...(present.includes('call') ? { call: call as string } : {}),
  })
}
