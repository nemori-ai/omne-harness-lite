import type { UserAttachment } from '@omne-harness/session-protocol'
import { readWords } from './kept-words.ts'
import type { SentMention } from './looking-at.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import type { SenderSeen } from './composer-assistant.ts'
import type { SendHow } from './session-machine.ts'
import type { Words } from './words.ts'

/** One message that was sent, as it was: sent again it is the same request. It may have been taken, but with a `why`:
 * then it is known not to be. `isUnsure`: that was so of an earlier try, whatever comes of a later one. */
export type SentWords = Readonly<{
  acceptId: string
  inputId: string
  words: Words
  attachments: readonly UserAttachment[]
  mentions?: readonly SentMention[]
  seen?: SenderSeen
  how?: SendHow
  why?: string
  isUnsure?: true
}>

/** `unfinished`: the names of files whose upload has not ended, which nothing here can take up again. */
export type KeptDraft = Readonly<{
  words: Words
  attachments: readonly UserAttachment[]
  unfinished: readonly string[]
}>

const DRAFT = 'omne/session-draft@1'
const SENT = 'omne/session-sent@1'

export const NO_DRAFT: KeptDraft = { words: readWords('', []), attachments: [], unfinished: [] }
export const writtenDraft = (draft: KeptDraft) => ({ format: DRAFT, ...draft })
export const writtenSent = (sent: SentWords, order: number) => ({ format: SENT, order, ...sent })

const wordsIn = (value: Plain | undefined): Words =>
  isRecord(value) ? readWords(textOf(value['text']) ?? '', value['chips']) : NO_DRAFT.words

const KINDS: ReadonlySet<string | undefined> = new Set(['image', 'voice', 'file'])
const REFERENCE = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const

function attachmentIn(value: Plain): readonly UserAttachment[] {
  if (!isRecord(value) || !isRecord(value['ref'])) return []
  const kind = textOf(value['kind'])
  const { ref } = value
  if (!KINDS.has(kind) || !REFERENCE.every(name => typeof ref[name] === 'string')) return []
  return [
    { kind, ref: Object.fromEntries(REFERENCE.map(name => [name, ref[name]])) } as UserAttachment,
  ]
}

const recordOf = (value: unknown, format: string) => {
  const read = value as Plain | undefined
  return isRecord(read) && read['format'] === format ? read : null
}

/** What was sent, as a page wrote it down here before; null for what cannot be read as that. */
export function readSent(value: unknown): Readonly<{ sent: SentWords; order: number }> | null {
  const read = recordOf(value, SENT)
  if (read === null) return null
  const [acceptId, inputId, why, how] = ['acceptId', 'inputId', 'why', 'how'].map(name =>
    textOf(read[name]),
  )
  if (acceptId === undefined || inputId === undefined) return null
  const { mentions, seen, order } = read
  const sent = {
    acceptId,
    inputId,
    words: wordsIn(read['words']),
    attachments: listOf(read['attachments']).flatMap(attachmentIn),
    ...(mentions === undefined ? {} : { mentions: mentions as unknown as readonly SentMention[] }),
    ...(seen === undefined ? {} : { seen: seen as unknown as SenderSeen }),
    ...(how === 'first' ? { how: 'first' as const } : {}),
    ...(how === 'after' ? { how: 'after' as const } : {}),
    ...(why === undefined ? {} : { why }),
    ...(read['isUnsure'] === true ? { isUnsure: true as const } : {}),
  }
  return { sent, order: Number(order) || 0 }
}

/** What a page wrote down here before; what of it is no good is left out. Null for what is not written as this program
 * writes it: another version of it may know more. */
export function readDraft(value: unknown): KeptDraft | null {
  if (value === undefined) return NO_DRAFT
  const kept = recordOf(value, DRAFT)
  if (kept === null) return null
  return {
    words: wordsIn(kept['words']),
    attachments: listOf(kept['attachments']).flatMap(attachmentIn),
    unfinished: listOf(kept['unfinished']).flatMap(name => textOf(name) ?? []),
  }
}
