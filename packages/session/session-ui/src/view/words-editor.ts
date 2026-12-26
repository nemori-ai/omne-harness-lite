import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from '@codemirror/commands'
import { EditorState, Prec, Transaction, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import {
  APART,
  changeBetween,
  chipsBetween,
  cutOf,
  isBlank,
  joined,
  MOST_POINTED,
  pointedAnew,
  toldApart,
  NO_WORDS,
  startOf,
  wordsOf,
  type Pointed,
  type Words,
} from '../model/words.ts'
import { carriedIn, carry } from './carried-words.ts'
import { isPointedDrag } from './dropped-things.ts'
import { carriedOver, chipsField, chipsUndone, putChips } from './pointed-chips.ts'
import { dress, dressing, LOOK, type Dressing } from './words-dress.ts'

export type WordsHooks = Readonly<{
  changed: (words: Words, caret: number, isTyped: boolean) => void
  composing: (on: boolean) => void
  /** Whether somebody took the key: then it writes nothing. Not asked while an input method composes. */
  pressed: (event: KeyboardEvent) => boolean
}>

export type WordsDress = Dressing & Readonly<{ attributes: Readonly<Record<string, string>> }>

type Handlers = Parameters<typeof EditorView.domEventHandlers>[0]

const isBare = (state: EditorState): boolean => state.doc.length === 0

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
        const isTyped = transactions.some(
          each => each.isUserEvent('input.type') || each.isUserEvent('delete'),
        )
        if (docChanged || selectionSet || isPointed) this.#tell(isTyped)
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

  /** Written by somebody else than the person's own keys: one undo takes the whole of it back. No `caret`: it stays. */
  replace(
    from: number,
    to: number,
    put: Words,
    caret: number | null = from + put.text.length,
  ): void {
    const { state } = this.#view
    const changes = state.changes({ from, to, insert: put.text })
    const placed = put.chips.map(chip => ({ ...chip, from: chip.from + from, to: chip.to + from }))
    const chips = [...carriedOver(state.field(chipsField), changes), ...placed]
    this.#view.dispatch({
      changes,
      effects: putChips.of(chips.toSorted((one, other) => one.from - other.from)),
      ...(caret === null ? {} : { selection: { anchor: caret }, scrollIntoView: true }),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.complete',
    })
  }

  rewrite(text: string, caret: number): void {
    const { from, to, insert } = changeBetween(this.read().text, text)
    this.replace(from, to, wordsOf(insert), caret)
  }

  insert(words: Words): void {
    const { from } = this.#view.state.selection.main
    this.replace(from, from, words)
  }

  begin(words: Words): void {
    const { text } = this.read()
    const start = startOf({ text })
    this.replace(0, start, words, words.text.length + text.length - start)
  }

  putBack(words: Words): void {
    this.replace(...this.#apart(words), words.text.length)
  }

  /** As putting back does, for whoever is writing on: the caret, and what is composed at it, stay. */
  giveBack(words: Words): void {
    if (isBlank(this.read())) this.start(words)
    else this.replace(...this.#apart(words), null)
  }

  #apart(words: Words): [from: number, to: number, put: Words] {
    const { text } = this.read()
    const start = startOf({ text })
    const isAlone = start === text.length || words.text === ''
    return [0, start, isAlone ? words : joined(words, APART)]
  }

  /** In the place of what was typed there to find it; at the caret when that is there no more. */
  pointAt(from: number, was: string, pointed: Pointed): boolean {
    return this.read().text.startsWith(was, from)
      ? this.#pointOver(from, from + was.length, [pointed])
      : this.point([pointed])
  }

  rewriteAt(from: number, to: number, text: string): void {
    this.replace(from, to, wordsOf(text))
  }

  exchange({ source, identity }: Pick<Pointed, 'source' | 'identity'>, now: Pointed): void {
    for (const { from, to, pointed, refusal } of this.read().chips.toReversed()) {
      if (refusal === undefined || pointed.source !== source || pointed.identity !== identity)
        continue
      const [chip] = chipsBetween('', [pointedAnew(pointed, now)], '').chips
      if (chip !== undefined)
        this.replace(from, to, { text: chip.pointed.shown, chips: [chip] }, null)
    }
  }

  version({ source, identity }: Pick<Pointed, 'source' | 'identity'>, version: string): void {
    const chips = this.read().chips.map(chip => {
      const { pointed } = chip
      const isIt = pointed.source === source && pointed.identity === identity
      return isIt && pointed.version === null ? { ...chip, pointed: { ...pointed, version } } : chip
    })
    this.#view.dispatch({
      effects: putChips.of(chips),
      annotations: Transaction.addToHistory.of(false),
    })
  }

  point(pointed: readonly Pointed[]): boolean {
    const { state } = this.#view
    const { from, to } = state.selection.main
    return this.#pointOver(from, to, pointed)
  }

  #pointOver(from: number, to: number, pointed: readonly Pointed[]): boolean {
    const { text, chips } = this.read()
    if (chips.length + pointed.length >= MOST_POINTED) return false
    const told = pointed.map(each => toldApart(each, chips))
    this.replace(from, to, chipsBetween(text.slice(0, from), told, text.slice(to)))
    return true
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

  #tell(isTyped = false): void {
    this.#hooks.changed(this.read(), this.caret, isTyped)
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
        if (data === null || data.files.length > 0 || isPointedDrag(data)) return true
        const carried = carriedIn(data)
        if (carried === null) return false
        this.#move(carried, this.#view.posAtCoords(event, false))
        return true
      },
    }
  }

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
