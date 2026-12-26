import {
  history,
  historyKeymap,
  insertNewline,
  invertedEffects,
  isolateHistory,
  standardKeymap,
} from '@codemirror/commands'
import {
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type ChangeDesc,
  type Extension,
  type Text,
} from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from '@codemirror/view'
import type { AssistMark } from '../model/composer-assistant.ts'
import {
  APART,
  changeBetween,
  chipsBetween,
  cutOf,
  joined,
  NO_WORDS,
  readAloud,
  startOf,
  wordsOf,
  type Chip,
  type Pointed,
  type Words,
} from '../model/words.ts'
import { carriedIn, carry } from './carried-words.ts'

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
    const said = readAloud(pointed)
    face.setAttribute('aria-label', refusal === undefined ? said : `${said}，${refusal.text}`)
    if (refusal !== undefined) face.dataset['refused'] = ''
    face.textContent = pointed.shown
    return face
  }
  override ignoreEvent(): boolean {
    return false
  }
}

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

const carriedOver = (chips: readonly Chip[], changes: ChangeDesc): readonly Chip[] =>
  chips.flatMap(chip => {
    const from = changes.mapPos(chip.from, 1)
    const to = changes.mapPos(chip.to, -1)
    return from < to ? [{ ...chip, from, to }] : []
  })

const stillWhole = (chips: readonly Chip[], doc: Text): readonly Chip[] =>
  chips.filter(({ from, to, pointed }) => doc.sliceString(from, to) === pointed.shown)

const putChips = StateEffect.define<readonly Chip[]>({ map: carriedOver })

const chipsField = StateField.define<readonly Chip[]>({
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
const chipsUndone = invertedEffects.of(transaction =>
  transaction.docChanged || transaction.effects.some(effect => effect.is(putChips))
    ? [putChips.of(transaction.startState.field(chipsField))]
    : [],
)

type Dressing = Readonly<{ marks: readonly AssistMark[]; ghost: string }>
const dress = StateEffect.define<Dressing>()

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

const dressing = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(held, transaction) {
    const put = transaction.effects.findLast(effect => effect.is(dress))
    return put === undefined
      ? held.map(transaction.changes)
      : drawnDressing(put.value, transaction.newDoc.length)
  },
  provide: field => EditorView.decorations.from(field),
})

export type WordsHooks = Readonly<{
  /** The words, the things in them or the caret are other than they were. */
  changed: (words: Words, caret: number) => void
  composing: (on: boolean) => void
  /** Whether somebody took the key: then it writes nothing. Not asked while an input method composes. */
  pressed: (event: KeyboardEvent) => boolean
}>

export type WordsDress = Dressing & Readonly<{ attributes: Readonly<Record<string, string>> }>

const INSET = 'calc(var(--spacing) * 0.5)'

const LOOK = EditorView.theme({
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

type Handlers = Parameters<typeof EditorView.domEventHandlers>[0]

const isBare = (state: EditorState): boolean => state.doc.length === 0

/** Where words are written, with things pointed at standing whole among them. */
export class WordsEditor {
  readonly #view: EditorView
  readonly #hooks: WordsHooks
  readonly #extensions: readonly Extension[]
  #attributes: WordsDress['attributes'] = {}
  #composing: ReturnType<typeof setTimeout> | undefined
  #dragged = false
  #worn = ''

  constructor(parent: HTMLElement, hooks: WordsHooks, start: Words) {
    this.#hooks = hooks
    this.#extensions = [
      history(),
      chipsUndone,
      dressing,
      LOOK,
      EditorView.lineWrapping,
      EditorState.tabSize.of(4),
      EditorView.contentAttributes.of(view => ({
        ...this.#attributes,
        ...(isBare(view.state) ? { 'data-empty': '' } : {}),
      })),
      EditorView.updateListener.of(({ docChanged, selectionSet, transactions }) => {
        const isPointed = transactions.some(({ effects }) =>
          effects.some(each => each.is(putChips)),
        )
        if (docChanged || selectionSet || isPointed) this.#tell()
      }),
      Prec.highest(EditorView.domEventHandlers(this.#onKeys())),
      EditorView.domEventHandlers(this.#onCarrying()),
      keymap.of([
        { key: 'Enter', run: insertNewline, shift: insertNewline },
        { key: 'Alt-Enter', run: insertNewline },
        ...historyKeymap,
        ...standardKeymap,
      ]),
    ]
    this.#view = new EditorView({ parent, state: this.#stateOf(start) })
  }

  get element(): HTMLElement {
    return this.#view.contentDOM
  }

  readonly read = (): Words => {
    const { doc } = this.#view.state
    return { text: doc.toString(), chips: this.#view.state.field(chipsField) }
  }

  get caret(): number {
    return this.#view.state.selection.main.head
  }

  focus(): void {
    this.#view.focus()
  }

  /** Written by somebody else than the person's own keys: one undo takes the whole of it back. */
  replace(from: number, to: number, put: Words, caret = from + put.text.length): void {
    const { state } = this.#view
    const changes = state.changes({ from, to, insert: put.text })
    const placed = put.chips.map(chip => ({ ...chip, from: chip.from + from, to: chip.to + from }))
    const chips = [...carriedOver(state.field(chipsField), changes), ...placed]
    this.#view.dispatch({
      changes,
      effects: putChips.of(chips.toSorted((one, other) => one.from - other.from)),
      selection: { anchor: caret },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.complete',
      scrollIntoView: true,
    })
  }

  /** The words as they are to read: the things in what does not change stay. */
  rewrite(text: string, caret: number): void {
    const { from, to, insert } = changeBetween(this.read().text, text)
    this.replace(from, to, wordsOf(insert), caret)
  }

  /** At the caret, whatever is selected. */
  insert(words: Words): void {
    const { from } = this.#view.state.selection.main
    this.replace(from, from, words)
  }

  /** Puts words before what is written, for the person to go on at the end of it all. */
  begin(words: Words): void {
    const { text } = this.read()
    const start = startOf({ text })
    this.replace(0, start, words, words.text.length + text.length - start)
  }

  /** Puts words that were written before apart from what is written now, and the caret after them. */
  putBack(words: Words): void {
    const { text } = this.read()
    const start = startOf({ text })
    const isAlone = start === text.length || words.text === ''
    this.replace(0, start, isAlone ? words : joined(words, APART), words.text.length)
  }

  point(pointed: readonly Pointed[]): void {
    const { state } = this.#view
    const { from, to } = state.selection.main
    const put = chipsBetween(state.sliceDoc(0, from), pointed, state.sliceDoc(to))
    this.replace(from, to, put)
  }

  /** Other words altogether: nothing written before can be undone into them. */
  start(words: Words): void {
    this.#worn = ''
    this.#view.setState(this.#stateOf(words))
    this.#tell()
  }

  dress({ attributes, ...rest }: WordsDress): void {
    const worn = JSON.stringify([attributes, rest])
    if (worn === this.#worn) return
    this.#worn = worn
    this.#attributes = attributes
    this.#view.dispatch({ effects: dress.of(rest) })
  }

  close(): void {
    clearTimeout(this.#composing)
    this.#view.destroy()
  }

  #tell(): void {
    this.#hooks.changed(this.read(), this.caret)
  }

  #stateOf({ text, chips }: Words): EditorState {
    return EditorState.create({
      doc: text,
      selection: { anchor: text.length },
      extensions: [chipsField.init(() => chips), ...this.#extensions],
    })
  }

  /** An input method is done once the words it wrote are in, a moment after it says so. */
  #composed(): void {
    if (this.#composing === undefined) return
    clearTimeout(this.#composing)
    this.#composing = undefined
    this.#hooks.composing(false)
  }

  #onKeys(): Handlers {
    return {
      keydown: event => {
        if (event.isComposing) return false
        this.#composed()
        return this.#hooks.pressed(event)
      },
      compositionstart: () => {
        this.#composed()
        this.#hooks.composing(true)
      },
      compositionend: () => {
        this.#composing = setTimeout(() => this.#composed())
      },
    }
  }

  #onCarrying(): Handlers {
    const chosen = () => this.#view.state.selection.main
    const take = (data: DataTransfer | null): boolean => {
      const { from, to, empty } = chosen()
      if (data === null || empty) return false
      carry(data, cutOf(this.read(), from, to))
      return true
    }
    return {
      copy: event => take(event.clipboardData),
      cut: event => {
        if (!take(event.clipboardData)) return false
        this.replace(chosen().from, chosen().to, NO_WORDS)
        return true
      },
      paste: ({ clipboardData: data }) => {
        if (data === null) return false
        const carried = carriedIn(data)
        if (carried !== null) this.replace(chosen().from, chosen().to, carried)
        return carried !== null || data.files.length > 0
      },
      dragstart: event => {
        take(event.dataTransfer)
        this.#dragged = true
        return false
      },
      dragend: () => {
        this.#dragged = false
      },
      drop: event => {
        const { dataTransfer: data } = event
        if (data === null || data.files.length > 0) return true
        const carried = carriedIn(data)
        if (carried === null) return false
        this.#move(carried, this.#view.posAtCoords(event, false))
        return true
      },
    }
  }

  /** What was dragged is taken from where it stood in the same step. */
  #move(carried: Words, at: number): void {
    const words = this.read()
    const { from, to } = this.#view.state.selection.main
    if (!this.#dragged) return this.replace(at, at, carried)
    if (at >= from && at <= to) return
    const end = words.text.length
    const all =
      at < from
        ? [cutOf(words, 0, at), carried, cutOf(words, at, from), cutOf(words, to, end)]
        : [cutOf(words, 0, from), cutOf(words, to, at), carried, cutOf(words, at, end)]
    this.replace(0, end, joined(...all), at < from ? at + carried.text.length : at)
  }
}
