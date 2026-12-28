import type { TransportFailure } from '@omne-harness/model-contract'
import { isJudgedModelMessage, type ReplayTreatment } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { ChatMessage } from './chat-completions/vocabulary.ts'
import { freezeThrough } from './frozen.ts'

type Kept<T> = Readonly<{ how: string; made: T }>

export const howTreated = (treatment: ReplayTreatment | undefined): string =>
  treatment === undefined ? '' : `${String(treatment.continuable)}|${treatment.thinking}`

const refersToMedia = (message: ChatMessage): boolean =>
  message.blocks.some(block => 'ref' in block && block.visibility.toModel)

/** What a message adds to the requests of one record, worked out once for the last way it went in: a history that
 *  grows is not projected again. A message not judged may change, and one with media goes in as each request reads them. */
export function rememberedPerMessage<T extends object>() {
  const byRecord = new WeakMap<object, WeakMap<ChatMessage, Kept<T>>>()
  return (
    at: Readonly<{ record: object; message: ChatMessage; how: string }>,
    make: () => Outcome<T, TransportFailure>,
    keeps: () => boolean = () => true,
  ): Outcome<T, TransportFailure> => {
    const { record, message, how } = at
    let kept = byRecord.get(record)
    if (kept === undefined) {
      kept = new WeakMap()
      byRecord.set(record, kept)
    }
    const known = kept.get(message)
    if (known?.how === how) return { ok: known.made }
    const made = make()
    if (!('ok' in made) || !isJudgedModelMessage(message) || refersToMedia(message) || !keeps())
      return made
    kept.set(message, { how, made: freezeThrough(made.ok) })
    return made
  }
}
