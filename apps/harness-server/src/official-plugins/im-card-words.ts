import {
  mayAnswerOutside,
  type Card,
  type Decision,
  type Question,
} from '@omne-harness/human-intervention'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { IM_MESSAGE_KIND, messageWords } from '@omne-harness/im-tools'

type Cards = ReturnType<ImHost['cards']>
type Read<T> =
  Extract<T, Readonly<{ kind: 'read' }>> extends Readonly<{ value: infer V }> ? V : never
export type Waiting = Read<Awaited<ReturnType<Cards['waiting']>>>[number]

const lines = (...parts: readonly (string | undefined)[]): string =>
  parts.filter(part => part !== undefined && part !== '').join('\n')

/** Everything a card says, for a place where nothing can be opened; null where a part of it is not here. */
function wordsOf(question: Question): string | null {
  switch (question.kind) {
    case 'question':
      return lines(
        question.title,
        question.description,
        ...(question.detail?.rows ?? []).map(
          ({ label, value }) => `${label}：${typeof value === 'string' ? value : value.join('、')}`,
        ),
        ...question.options.map(({ label, description }) =>
          description === label ? undefined : `· ${label}：${description}`,
        ),
        '也可以直接接着这条消息回一句。',
      )
    case 'release': {
      const { detail } = question
      const typed = detail?.state === 'given' ? detail.typed : undefined
      const words = typed?.kind === IM_MESSAGE_KIND ? messageWords(typed.value) : null
      return words === null ? null : lines(question.title, question.because, words)
    }
    case 'extension':
    case 'form':
      return null
  }
}
/** What may be chosen outside, by the same rule the answer is taken by. */
const optionsOf = (question: Question): Waiting['options'] =>
  question.options
    .filter(
      option =>
        mayAnswerOutside(question, { kind: 'selection', optionId: option.id }) &&
        !('offered' in option && !option.offered),
    )
    .map(({ id, label, role }) => ({ id, label, isMain: role === 'approve' }))
    .toSorted((a, b) => Number(b.isMain) - Number(a.isMain))

const cardKey = ({ request, cardId }: Card['ref']): string =>
  JSON.stringify([request.requestId, cardId])
export const waitingOf = ({ ref, revision, question }: Card): Waiting => ({
  card: cardKey(ref),
  revision,
  title: question.title,
  words: wordsOf(question),
  options: optionsOf(question),
})

/** What was answered, as the person reads it at the end of the card. */
export function saidOf({ question }: Card, { reply }: Decision): string {
  switch (reply.kind) {
    case 'selection':
      return question.options.find(({ id }) => id === reply.optionId)?.label ?? reply.optionId
    case 'text':
      return reply.text
    case 'decline':
      return '没有回答'
    case 'form':
      return '填好了'
  }
}
