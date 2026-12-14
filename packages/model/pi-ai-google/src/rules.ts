import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import type { ModelFault, TransportFailure } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ReasoningCodec,
  ReasoningDetail,
  ReplayPart,
  ReplayWire,
  VendorHooks,
} from '@omne-harness/pi-ai-transport/chat-completions'
import { chatTextHooks } from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_OWNER } from './owner.ts'
import type { GoogleRecord } from './record.ts'

/** The format the gateway writes on a Gemini thought signature. */
const DETAIL_FORMAT = 'google-gemini-v1'
/** The text a gateway writes in place of ciphertext it withholds. It is never a replayable item. */
const REDACTED = '[REDACTED]'
const ENCRYPTED = 'reasoning.encrypted'

function stringMember(raw: Readonly<Record<string, JsonValue>>, key: string): string | null {
  const value = raw[key]
  return value?.kind === 'string' ? value.value : null
}

// The signature is the reasoning state; the gateway sends the thought summaries of the same reply
// nowhere upstream, so they are shown and not sealed.
function isReplayable(raw: Readonly<Record<string, JsonValue>>): boolean {
  const data = stringMember(raw, 'data')
  return (
    stringMember(raw, 'type') === ENCRYPTED &&
    stringMember(raw, 'format') === DETAIL_FORMAT &&
    data !== null &&
    data.length > 0 &&
    data !== REDACTED
  )
}

function byKey(left: string, right: string): number {
  if (left < right) return -1
  return left > right ? 1 : 0
}

function payloadOf(detail: ReasoningDetail): string {
  return writeJsonText({
    kind: 'object',
    entries: Object.keys(detail.raw)
      .toSorted(byKey)
      .flatMap(key => {
        const value = detail.raw[key]
        return value === undefined ? [] : [{ key, value }]
      }),
  })
}

function payloadLimits(payload: string): JsonLimits {
  const bound = Math.max(1, payload.length * 4)
  return {
    maxBytes: bound,
    maxDepth: bound,
    maxItems: bound,
    maxMembers: bound,
    maxStringLength: bound,
    maxNumberLength: bound,
  }
}

function itemOf(part: ReplayPart): Readonly<Record<string, JsonValue>> | null {
  const read = readJsonText(part.payload, payloadLimits(part.payload))
  if (read.kind !== 'ok' || read.value.kind !== 'object') return null
  const raw = Object.fromEntries(read.value.entries.map(entry => [entry.key, entry.value]))
  return isReplayable(raw) ? raw : null
}

function seal(
  details: readonly ReasoningDetail[],
): Outcome<readonly Readonly<{ payload: string }>[], ModelFault> {
  return {
    ok: Object.freeze(
      details
        .filter(detail => isReplayable(detail.raw))
        .map(detail => Object.freeze({ payload: payloadOf(detail) })),
    ),
  }
}

function replay(
  parts: readonly ReplayPart[],
  thinking: readonly string[],
): Outcome<ReplayWire, TransportFailure> {
  if (parts.length > 0) {
    const details: Readonly<Record<string, JsonValue>>[] = []
    for (const part of parts) {
      const item = itemOf(part)
      if (item === null)
        return {
          failure: { kind: 'invalid', field: 'reasoning_state', reason: 'payload-not-replayable' },
        }
      details.push(item)
    }
    return { ok: { kind: 'details', details } }
  }
  const text = thinking.join('')
  return { ok: text.length > 0 ? { kind: 'plain', text } : { kind: 'none' } }
}

const geminiSignature: ReasoningCodec = Object.freeze({ seal, replay })

const SIGNATURE_REFUSED = /INVALID_THOUGHT_SIGNATURE|(?:Corrupted|Invalid) thought signature/

/** A thought signature the upstream does not take is a 400 that names no place. */
export function signatureRefused(status: number, body: string): string | null {
  return status === 400 && SIGNATURE_REFUSED.test(body) ? 'thought_signature_invalid' : null
}

/** The rules of a Gemini record: the shared chat rules with the signature as reasoning state. */
export function googleHooks(record: GoogleRecord): VendorHooks {
  return Object.freeze({
    ...chatTextHooks(GOOGLE_OWNER, record),
    reasoning: geminiSignature,
    replayRefused: signatureRefused,
  })
}
