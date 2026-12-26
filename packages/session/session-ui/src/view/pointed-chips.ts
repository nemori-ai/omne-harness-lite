import { invertedEffects } from '@codemirror/commands'
import { StateEffect, StateField, type ChangeDesc, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { chordLabel } from '@omne-harness/shell-contract'
import { MAC } from './mac.ts'
import { readAloud, type Chip } from '../model/words.ts'

const same = (one: Chip, other: Chip): boolean =>
  one.pointed === other.pointed && one.refusal === other.refusal

/** One thing in the words, drawn whole: the caret passes it, and one press takes it away. */
class ChipFace extends WidgetType {
  readonly chip: Chip
  constructor(chip: Chip) {
    super()
    this.chip = chip
  }
  override eq(other: ChipFace): boolean {
    return same(this.chip, other.chip)
  }
  override toDOM(): HTMLElement {
    const { pointed, refusal } = this.chip
    const face = document.createElement('span')
    face.className = 'omne-pointed'
    face.dataset['kind'] = pointed.kind
    face.setAttribute('role', 'img')
    const said = [readAloud(pointed), ...(refusal === undefined ? [] : [refusal.text]), HEARD]
    face.setAttribute('aria-label', said.join('，'))
    if (refusal !== undefined) face.dataset['refused'] = ''
    const more = pointed.isTooLong ? TOO_LONG : pointed.quote?.text
    face.title = [...(more === undefined ? [] : [more]), KEYS].join('\n\n')
    face.textContent = pointed.shown
    return face
  }
  override ignoreEvent(): boolean {
    return false
  }
}

const TOO_LONG = '选得太长，只告诉它在哪几行'
const KEYS = `${chordLabel('Alt+↓', MAC)} 看能做的`
const HEARD = `按 ${MAC ? 'Option' : 'Alt'} 加下箭头看能做的`

export const carriedOver = (chips: readonly Chip[], changes: ChangeDesc): readonly Chip[] =>
  chips.flatMap(chip => {
    const from = changes.mapPos(chip.from, 1)
    const to = changes.mapPos(chip.to, -1)
    return from < to ? [{ ...chip, from, to }] : []
  })

const stillWhole = (chips: readonly Chip[], doc: Text): readonly Chip[] =>
  chips.filter(({ from, to, pointed }) => doc.sliceString(from, to) === pointed.shown)

export const putChips = StateEffect.define<readonly Chip[]>({ map: carriedOver })

export const chipsField = StateField.define<readonly Chip[]>({
  create: () => [],
  update(held, transaction) {
    const put = transaction.effects.findLast(effect => effect.is(putChips))
    if (put === undefined && (held.length === 0 || !transaction.docChanged)) return held
    return stillWhole(put?.value ?? carriedOver(held, transaction.changes), transaction.newDoc)
  },
  provide: field => [
    EditorView.decorations.from(field, chips =>
      Decoration.set(
        chips.map(chip =>
          Decoration.replace({ widget: new ChipFace(chip) }).range(chip.from, chip.to),
        ),
      ),
    ),
    EditorView.atomicRanges.of(view =>
      Decoration.set(
        view.state.field(field).map(({ from, to }) => Decoration.mark({}).range(from, to)),
      ),
    ),
  ],
})

/** An undo puts back the things that stood in the words as well as the words. */
export const chipsUndone = invertedEffects.of(transaction =>
  transaction.docChanged || transaction.effects.some(effect => effect.is(putChips))
    ? [putChips.of(transaction.startState.field(chipsField))]
    : [],
)
