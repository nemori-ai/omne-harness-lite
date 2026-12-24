import type { Message } from '@omne-harness/message'
import type { ModelProvenance } from './values.ts'
export const UNKNOWN_MODEL_PROVENANCE = '@omne-harness/session-contract/unknown-model-provenance'

/** A reminder that came as an input: someone sent it to this session, unlike what the harness tells of the state of things. */
export const DELIVERED_PROVENANCE = '@omne-harness/session-contract/delivered-input'

export function deliveredProvenance(message: Pick<Message, 'blocks'>): readonly ModelProvenance[] {
  const blocks = (message.blocks as readonly Readonly<{ id: unknown }>[]).map(({ id }) =>
    String(id),
  )
  return [{ owner: DELIVERED_PROVENANCE, key: 'input', blocks }]
}

/** What a message placed by an entry of this kind is known to come from; undefined where nothing tells. */
export function placedProvenance(
  kind: string,
  message: Pick<Message, 'role' | 'blocks'>,
): readonly ModelProvenance[] | undefined {
  if (message.role !== 'system_reminder') return []
  return kind === 'message.delivered' ? deliveredProvenance(message) : undefined
}

/** Whether the message itself came as an input; a summary inherits the source of one, and is not one. */
export const wasDelivered = (
  row: Readonly<{ message: Pick<Message, 'role'>; provenance?: readonly ModelProvenance[] }>,
): boolean =>
  row.message.role === 'system_reminder' &&
  row.provenance?.some(source => source.owner === DELIVERED_PROVENANCE) === true

/** A mixed summary inherits every input source; no textual guessing can separate its authors. */
export function summarizeModelProvenance(
  inputs: readonly (readonly ModelProvenance[] | undefined)[],
  blocks: readonly string[],
): readonly ModelProvenance[] {
  const refs = new Map<string, Pick<ModelProvenance, 'owner' | 'key'>>()
  for (const sources of inputs) {
    const values = sources ?? [
      { owner: UNKNOWN_MODEL_PROVENANCE, key: 'unproven-input', blocks: [] },
    ]
    for (const { owner, key } of values) refs.set(JSON.stringify([owner, key]), { owner, key })
  }
  return [...refs.values()].map(ref => ({ ...ref, blocks }))
}

export function projectModelProvenance(
  sources: readonly ModelProvenance[] | undefined,
  withdrawn: ReadonlySet<string>,
): readonly ModelProvenance[] | undefined {
  return sources?.flatMap(source => {
    const blocks = source.blocks.filter(block => !withdrawn.has(block))
    return blocks.length === 0 ? [] : [{ ...source, blocks }]
  })
}
