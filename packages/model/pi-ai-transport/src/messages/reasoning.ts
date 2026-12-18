import type { JsonValue } from '@omne-harness/json-text'
import { residueText, residueTexts, type PairedText } from '../reasoning-residue.ts'
import type { ThinkingBlock } from './vocabulary.ts'

const text = (value: string): JsonValue => ({ kind: 'string', value })

function thinkingItem(signature: string, thinking: JsonValue): JsonValue {
  return {
    kind: 'object',
    entries: [
      { key: 'signature', value: text(signature) },
      { key: 'thinking', value: thinking },
      { key: 'type', value: text('thinking') },
    ],
  }
}

function redactedItem(data: string): JsonValue {
  return {
    kind: 'object',
    entries: [
      { key: 'data', value: text(data) },
      { key: 'type', value: text('redacted_thinking') },
    ],
  }
}

/** The interface form of one thinking block, with its members in key order. */
export function thinkingJson(block: ThinkingBlock): JsonValue {
  return block.type === 'thinking'
    ? thinkingItem(block.signature, text(block.thinking))
    : redactedItem(block.data)
}

/** The residue of a reasoning state: the thinking blocks of one reply, in order, each text the paired thinking holds kept as where it lies. */
export function sealThinking(
  blocks: readonly ThinkingBlock[],
  paired: readonly PairedText[],
): JsonValue {
  const kept = residueTexts(paired)
  return {
    kind: 'array',
    items: blocks.map(block =>
      block.type === 'thinking'
        ? thinkingItem(block.signature, kept(block.thinking))
        : redactedItem(block.data),
    ),
  }
}

function member(entries: readonly Readonly<{ key: string; value: JsonValue }>[], key: string) {
  return entries.find(entry => entry.key === key)?.value
}

function word(entries: readonly Readonly<{ key: string; value: JsonValue }>[], key: string) {
  const value = member(entries, key)
  return value?.kind === 'string' ? value.value : null
}

function blockOf(value: JsonValue, paired: readonly PairedText[]): ThinkingBlock | null {
  if (value.kind !== 'object') return null
  const type = word(value.entries, 'type')
  if (type === 'thinking') {
    const kept = member(value.entries, 'thinking')
    const thinking = kept === undefined ? null : residueText(kept, paired)
    const signature = word(value.entries, 'signature')
    return thinking === null || signature === null || signature === ''
      ? null
      : { type, thinking, signature }
  }
  if (type === 'redacted_thinking') {
    const data = word(value.entries, 'data')
    return data === null || data === '' ? null : { type, data }
  }
  return null
}

/** The thinking blocks a residue and its paired thinking make, or null when it is not one this engine sealed. */
export function readThinking(
  payload: JsonValue,
  paired: readonly PairedText[],
): readonly ThinkingBlock[] | null {
  if (payload.kind !== 'array' || payload.items.length === 0) return null
  const blocks: ThinkingBlock[] = []
  for (const item of payload.items) {
    const block = blockOf(item, paired)
    if (block === null) return null
    blocks.push(block)
  }
  return blocks
}
