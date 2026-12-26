import type { UserAttachment } from '@omne-harness/session-protocol'
import { readWords } from './kept-words.ts'
import type { SentMention } from './looking-at.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import type { Words } from './words.ts'

/** One message that was sent, by the ids it is asked after. `why`: it is known not to be taken. */
export type SentWords = Readonly<{
  acceptId: string
  inputId: string
  words: Words
  attachments: readonly UserAttachment[]
  mentions?: readonly SentMention[]
  why?: string
}>

/** `unfinished`: the names of files whose upload has not ended, which nothing here can take up again. */
export type KeptDraft = Readonly<{
  words: Words
  attachments: readonly UserAttachment[]
  unfinished: readonly string[]
  sent: readonly SentWords[]
}>

const FORMAT = 'omne/session-draft@1'

export const writtenDraft = (draft: KeptDraft) => ({ format: FORMAT, ...draft })

const wordsIn = (value: Plain | undefined): Words =>
  isRecord(value) ? readWords(textOf(value['text']) ?? '', value['chips']) : readWords('', [])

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

function sentIn(value: Plain): readonly SentWords[] {
  if (!isRecord(value)) return []
  const [acceptId, inputId, why] = [value['acceptId'], value['inputId'], value['why']].map(textOf)
  if (acceptId === undefined || inputId === undefined) return []
  const attachments = listOf(value['attachments']).flatMap(attachmentIn)
  const words = wordsIn(value['words'])
  return [{ acceptId, inputId, words, attachments, ...(why === undefined ? {} : { why }) }]
}

/** What a page wrote down here before; whatever of it cannot be read is left out. */
export function readDraft(value: unknown): KeptDraft {
  const kept = isRecord(value as Plain | undefined)
    ? (value as { readonly [key: string]: Plain })
    : {}
  return {
    words: wordsIn(kept['words']),
    attachments: listOf(kept['attachments']).flatMap(attachmentIn),
    unfinished: listOf(kept['unfinished']).flatMap(name => textOf(name) ?? []),
    sent: listOf(kept['sent']).flatMap(sentIn),
  }
}
