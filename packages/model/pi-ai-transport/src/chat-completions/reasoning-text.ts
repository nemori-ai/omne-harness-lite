import type { JsonValue } from '@omne-harness/json-text'
import type { ModelFault, TransportFailure } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { residueText, residueTexts, type PairedText } from '../reasoning-residue.ts'
import { REDACTED } from './details.ts'
import { object, text } from './json.ts'
import type { ReasoningCodec, ReasoningDetail, ReplayPart, ReplayWire } from './vocabulary.ts'

const TEXT_DETAIL = 'reasoning.text'

type Members = Readonly<Record<string, JsonValue>>

function stringMember(raw: Members, key: string): string | null {
  const value = raw[key]
  return value?.kind === 'string' ? value.value : null
}

/** The text of a detail that goes back upstream, or null when the detail does not. */
function replayableText(raw: Members): string | null {
  const written = stringMember(raw, 'text')
  return stringMember(raw, 'type') === TEXT_DETAIL &&
    written !== null &&
    written.length > 0 &&
    written !== REDACTED
    ? written
    : null
}

function itemOf(part: ReplayPart): Members | null {
  if (part.payload.kind !== 'object') return null
  const raw = Object.fromEntries(part.payload.entries.map(entry => [entry.key, entry.value]))
  const kept = raw['text']
  const written = kept === undefined ? null : residueText(kept, part.paired)
  if (written === null) return null
  const item = { ...raw, text: text(written) }
  return replayableText(item) === null ? null : item
}

function seal(
  details: readonly ReasoningDetail[],
  paired: readonly PairedText[],
): Outcome<readonly Readonly<{ payload: JsonValue }>[], ModelFault> {
  const kept = residueTexts(paired)
  const payloads = details.flatMap(detail => {
    const written = replayableText(detail.raw)
    return written === null
      ? []
      : [Object.freeze({ payload: object({ ...detail.raw, text: kept(written) }) })]
  })
  return { ok: Object.freeze(payloads) }
}

function replay(
  parts: readonly ReplayPart[],
  thinking: readonly string[],
): Outcome<ReplayWire, TransportFailure> {
  if (parts.length > 0) {
    const details: Members[] = []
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
  const joined = thinking.join('')
  return { ok: joined.length > 0 ? { kind: 'plain', text: joined } : { kind: 'none' } }
}

export const reasoningTextCodec: ReasoningCodec = Object.freeze({ seal, replay })
