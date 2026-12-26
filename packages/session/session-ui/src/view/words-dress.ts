import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { AssistMark } from '../model/composer-assistant.ts'

/** What is left to type, after the words: it is drawn, and is no part of them. */
class Ghost extends WidgetType {
  readonly words: string
  constructor(words: string) {
    super()
    this.words = words
  }
  override eq(other: Ghost): boolean {
    return this.words === other.words
  }
  override toDOM(): HTMLElement {
    const drawn = document.createElement('span')
    drawn.dataset['ghost'] = this.words
    drawn.setAttribute('aria-hidden', 'true')
    return drawn
  }
}

export type Dressing = Readonly<{ marks: readonly AssistMark[]; ghost: string }>
export const dress = StateEffect.define<Dressing>()

function drawnDressing({ marks, ghost }: Dressing, length: number): DecorationSet {
  const drawn = marks
    .filter(({ from, to }) => from < to && to <= length)
    .map(({ from, to, tone, label }) =>
      Decoration.mark({ tagName: 'mark', attributes: { 'data-tone': tone, title: label } }).range(
        from,
        to,
      ),
    )
  const left = Decoration.widget({ widget: new Ghost(ghost), side: 1 }).range(length)
  return Decoration.set(ghost === '' ? drawn : [...drawn, left], true)
}

export const dressing = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(held, transaction) {
    const put = transaction.effects.findLast(effect => effect.is(dress))
    return put === undefined
      ? held.map(transaction.changes)
      : drawnDressing(put.value, transaction.newDoc.length)
  },
  provide: field => EditorView.decorations.from(field),
})

const INSET = 'calc(var(--spacing) * 0.5)'

export const LOOK = EditorView.theme({
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'var(--omne-leading-reading)',
  },
  '.cm-content': {
    position: 'relative',
    padding: `${INSET} ${INSET} 0`,
    color: 'var(--omne-ink-primary)',
    caretColor: 'currentcolor',
    fontSize: 'var(--omne-text-body)',
  },
  '.cm-line': { padding: '0' },
  '.cm-content[data-empty]::before': {
    position: 'absolute',
    color: 'var(--omne-ink-faint)',
    content: 'attr(aria-placeholder)',
    pointerEvents: 'none',
  },
})
