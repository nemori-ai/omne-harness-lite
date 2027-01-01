import {
  judgeContentBlock,
  type BlockId,
  type ContentBlock,
  type TextContentBlock,
} from '@omne-harness/content-block'

/** A text a result holds for a person alone: an app reads it and draws it. No model and no program is given it. */
export type PersonText = Readonly<{ id: string; text: string }>

/** The most one block for a person may take, as JSON: it fits any page of a result beside the rest. */
export const PERSON_TEXT_MAX_BYTES = 32_768

export const isPersonText = (block: ContentBlock): block is TextContentBlock =>
  block.kind === 'text' && block.visibility.toHuman && !block.visibility.toModel

/** The block of such a text, or none: a result stands without one that is no text or too large. */
export function personBlocks(given: PersonText | undefined): readonly TextContentBlock[] {
  if (given === undefined) return []
  const judged = judgeContentBlock({
    kind: 'text',
    id: given.id as BlockId,
    visibility: { toHuman: true, toModel: false },
    text: given.text,
  })
  if (!('ok' in judged) || judged.ok.kind !== 'text') return []
  const bytes = new TextEncoder().encode(JSON.stringify(judged.ok)).byteLength
  return bytes > PERSON_TEXT_MAX_BYTES ? [] : [judged.ok]
}
