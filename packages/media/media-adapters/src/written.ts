import type { Representation } from '@omne-harness/media-contract'

/** What a block carries of a representation: its snapshot, and the words in line when they are few. */
export function written(representation: Representation): Readonly<Record<string, unknown>> {
  const { definition, engine } = representation
  if (representation.outcome === 'inconvertible') {
    const { reason } = representation
    const why = reason === undefined ? {} : { reason }
    return { snapshot: { outcome: 'inconvertible', definition, engine, ...why } }
  }
  const { text, others } = representation
  const inline = typeof text === 'string'
  const snapshot = { outcome: 'converted', definition, engine, text: inline ? null : text, others }
  return inline ? { transcript: text, snapshot } : { snapshot }
}
