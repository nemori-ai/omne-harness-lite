import type { UserAttachment } from '@omne-harness/session-protocol'
import type { HistoryEntry } from './content.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'

/** What a person wrote, as the composer can hold it again. */
export type Words = Readonly<{ text: string; attachments: readonly UserAttachment[] }>

/** The words that wait in line at a position Session names: undefined when none do, null when the composer cannot hold them. */
export type InLine = (position: string) => Words | null | undefined

const REF = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const

function attachmentOf(block: { readonly [key: string]: Plain }): UserAttachment | null {
  const { kind, ref } = block
  if ((kind !== 'image' && kind !== 'voice' && kind !== 'file') || !isRecord(ref)) return null
  const [storage, key, mediaType, bytes, digest] = REF.map(name => textOf(ref[name]))
  if (storage === undefined || key === undefined || mediaType === undefined) return null
  if (bytes === undefined || digest === undefined) return null
  return { kind, ref: { storage, key, mediaType, bytes, digest } }
}

const hidden = ({ visibility }: { readonly [key: string]: Plain }): boolean =>
  isRecord(visibility) && visibility['toHuman'] === false

/** The words of a message, whole; null when a part of it is nothing the composer can hold. */
export function wordsOf(entry: HistoryEntry): Words | null {
  const message = isRecord(entry.payload) ? entry.payload['message'] : undefined
  if (!isRecord(message)) return null
  const said: string[] = []
  const attachments: UserAttachment[] = []
  for (const block of listOf(message['blocks'])) {
    if (!isRecord(block) || hidden(block)) return null
    const text = block['kind'] === 'text' ? textOf(block['text']) : undefined
    if (text !== undefined) {
      if (text !== '') said.push(text)
      continue
    }
    const attachment = attachmentOf(block)
    if (attachment === null) return null
    attachments.push(attachment)
  }
  return { text: said.join('\n'), attachments }
}
