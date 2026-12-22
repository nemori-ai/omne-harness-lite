import type { Recorded } from './cards-machine.ts'
import { labelOf } from './option-label.ts'

/** What was answered, in the words of the card; null when nothing was. */
export function answerOf({
  item,
  draft,
}: Pick<Recorded, 'item' | 'draft'>): Readonly<{ text: string; declined: boolean }> | null {
  const choice = draft.choice
  switch (choice.kind) {
    case 'none':
      return null
    case 'decline':
      return { text: '不回答这一题', declined: true }
    case 'form':
      return { text: '填了这张表', declined: false }
    case 'words':
      return { text: draft.text.trim(), declined: false }
    default: {
      const option = item.card.question.options.find(each => each.id === choice.optionId)
      const role = option !== undefined && 'role' in option ? option.role : undefined
      return {
        text: option === undefined ? choice.optionId : labelOf(option.label).text,
        declined: role === 'reject',
      }
    }
  }
}
