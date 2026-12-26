import {
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
  standardKeymap,
} from '@codemirror/commands'
import { EditorState, Prec, Transaction, type Extension, type StateEffect } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { MenuPoint } from '@omne-harness/ui-kit'
import {
  APART,
  changeBetween,
  chipsBetween,
  fitting,
  cutOf,
  isBlank,
  joined,
  hasRoomFor,
  inFront,
  pointedAnew,
  settled,
  toldApart,
  TOO_MANY,
  NO_WORDS,
  startOf,
  wordsOf,
  type Chip,
  type Pointed,
  type Told,
  type Words,
} from '../model/words.ts'
import { carriedIn, carry, DRAGGED } from './carried-words.ts'
import { isPointedDrag } from './dropped-things.ts'
import { exchanged, exchanging, stoodAt, type Exchanged } from './exchanged-chips.ts'
import { carriedOver, chipsField, chipsUndone, putChips } from './pointed-chips.ts'
import { dress, dressing, LOOK, type Dressing } from './words-dress.ts'

export type WordsHooks = Readonly<{
  changed: (words: Words, caret: number, isTyped: boolean) => void
  composing: (on: boolean) => void
  /** Whether somebody took the key: then it writes nothing. Not asked while an input method composes. */
  pressed: (event: KeyboardEvent) => boolean
  carried?: (pointed: readonly Pointed[]) => void
  full?: (why: string) => void
  exchanged?: (now: Exchanged) => void
  asked?: (chip: Chip, at: MenuPoint) => void
}>

export type WordsDress = Dressing & Readonly<{ attributes: Readonly<Record<string, string>> }>

type Handlers = Parameters<typeof EditorView.domEventHandlers>[0]

type Late = Readonly<{ change: () => void; givenBack: Words }>

const isBare = (state: EditorState): boolean => state.doc.length === 0

export class WordsEditor {
  readonly #view: EditorView
  readonly #hooks: WordsHooks
  readonly #extensions: readonly Extension[]
  #attributes: WordsDress['attributes'] = {}
  #composing: ReturnType<typeof setTimeout> | undefined
  #isComposing = false
  #late: Late[] = []
  #dragged = false
  #worn = ''

  constructor(parent: HTMLElement, hooks: WordsHooks, start: Words) {
    this.#hooks = hooks
    this.#extensions = [
      history(),
      chipsUndone,
      exchanging,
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
        for (const { effects } of transactions)
          for (const effect of effects)
            if (effect.is(exchanged)) this.#hooks.exchanged?.(effect.value)
      }),
      Prec.highest(EditorView.domEventHandlers(this.#onKeys())),
      EditorView.domEventHandlers(this.#onCarrying()),
      keymap.of([
        { key: 'Enter', run: insertNewline, shift: insertNewline },
        { key: 'Alt-Enter', run: insertNewline },
        { key: 'Alt-ArrowDown', run: () => this.#askBeside() },
        ...historyKeymap,
        ...standardKeymap,
      ]),
    ]
    this.#view = new EditorView({ parent, state: this.#stateOf(start) })
    this.element.removeAttribute('aria-multiline')
  }

  get element(): HTMLElement {
    return this.#view.contentDOM
  }

  readonly read = (): Words => {
    const { doc } = this.#view.state
    return { text: doc.toString(), chips: this.#view.state.field(chipsField) }
  }

  /** Tells whether nothing was written and the caret not moved since. */
  readonly stillness = (): (() => boolean) => {
    const { doc, selection } = this.#view.state
    return () => this.#view.state.doc.eq(doc) && this.#view.state.selection.eq(selection)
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
    ...told: readonly StateEffect<Exchanged>[]
  ): void {
    const { state } = this.#view
    const changes = state.changes({ from, to, insert: put.text })
    const beside = carriedOver(state.field(chipsField), changes)
    const placed = this.#fitted(put, beside.length).chips.map(chip => ({
      ...chip,
      from: chip.from + from,
      to: chip.to + from,
    }))
    const chips = [...beside, ...placed]
    this.#view.dispatch({
      changes,
      effects: [putChips.of(chips.toSorted((one, other) => one.from - other.from)), ...told],
      ...(caret === null ? {} : { selection: { anchor: caret }, scrollIntoView: true }),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.complete',
    })
  }

  #fitted(words: Words, beside: number): Words {
    const left = fitting(words, beside)
    if (left !== words) this.#hooks.full?.(`${TOO_MANY}，多出来的只是字`)
    return left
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

  giveBack(words: Words): void {
    this.#onceComposed(() => {
      if (isBlank(this.read())) this.start(words)
      else this.replace(...this.#apart(words), null)
    }, words)
  }

  readonly all = (): Words =>
    this.#late.reduce((words, { givenBack }) => inFront(givenBack, words), this.read())

  /** What an input method is writing is left alone until it is done. */
  #onceComposed(change: () => void, givenBack = NO_WORDS): void {
    if (this.#isComposing) this.#late.push({ change, givenBack })
    else change()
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

  exchange(was: Pick<Pointed, 'source' | 'identity'>, now: Pointed): void {
    this.#onceComposed(() => this.#exchange(was, now))
  }

  #exchange({ source, identity }: Pick<Pointed, 'source' | 'identity'>, now: Pointed): void {
    for (const { from, to, pointed, refusal } of this.read().chips.toReversed()) {
      if (refusal === undefined || pointed.source !== source || pointed.identity !== identity)
        continue
      const [chip] = chipsBetween('', [pointedAnew(pointed, now)], '').chips
      if (chip !== undefined)
        this.replace(from, to, { text: chip.pointed.shown, chips: [chip] }, null)
    }
  }

  settle({ source, identity }: Pick<Pointed, 'source' | 'identity'>, told: Told): void {
    this.#onceComposed(() => {
      const { chips } = this.read()
      const next = chips.map(chip =>
        chip.pointed.source === source && chip.pointed.identity === identity
          ? settled(chip, told, chips)
          : chip,
      )
      this.#view.dispatch({
        effects: putChips.of(
          chips.map((chip, at) =>
            next[at]?.pointed.shown === chip.pointed.shown ? next[at] : chip,
          ),
        ),
        annotations: Transaction.addToHistory.of(false),
      })
      for (const [at, { from, to, pointed }] of [...chips.entries()].toReversed()) {
        const chip = next[at]
        if (chip === undefined || chip.pointed.shown === pointed.shown) continue
        const { shown: text } = chip.pointed
        this.replace(from, to, { text, chips: [{ ...chip, from: 0, to: text.length }] }, null)
      }
    })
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
    if (!hasRoomFor(this.read().chips, pointed.length)) return false
    this.#onceComposed(() => {
      const { from, to } = this.#view.state.selection.main
      this.#pointOver(from, to, pointed)
    })
    return true
  }

  #pointOver(from: number, to: number, pointed: readonly Pointed[]): boolean {
    const { text, chips } = this.read()
    if (!hasRoomFor(chips, pointed.length)) {
      this.#hooks.full?.(TOO_MANY)
      return false
    }
    const told = pointed.map(each => toldApart(each, chips))
    this.replace(from, to, chipsBetween(text.slice(0, from), told, text.slice(to)))
    return true
  }

  leaveFor(id: string, chip: Chip): void {
    this.#onceComposed(() => this.#leaveFor(id, chip))
  }

  #nearest({ pointed, from: stood }: Chip): Chip | undefined {
    return this.read()
      .chips.filter(({ pointed: { source, identity, shown } }) =>
        [source, identity, shown].every(
          (each, at) => each === [pointed.source, pointed.identity, pointed.shown][at],
        ),
      )
      .toSorted((one, other) => Math.abs(one.from - stood) - Math.abs(other.from - stood))[0]
  }

  #leaveFor(id: string, left: Chip): void {
    const chip = this.#nearest(left)
    if (chip === undefined) return this.#hooks.exchanged?.({ id, isAttached: false })
    const { text } = this.read()
    const { from, to } = chip
    const isApart = /^(?:|.*\s)$/su.test(text.slice(0, from)) && text[to] === ' '
    this.replace(
      from,
      isApart ? to + 1 : to,
      NO_WORDS,
      null,
      exchanged.of({ id, isAttached: true }),
    )
  }

  pointInstead(id: string, pointed: Pointed): boolean {
    if (!hasRoomFor(this.read().chips, 1)) return false
    this.#onceComposed(() => this.#pointInstead(id, pointed))
    return true
  }

  #pointInstead(id: string, pointed: Pointed): void {
    const { text, chips } = this.read()
    const at = this.#view.state.field(stoodAt).get(id) ?? this.caret
    const put = chipsBetween(text.slice(0, at), [toldApart(pointed, chips)], text.slice(at))
    this.replace(at, at, put, at + put.text.length, exchanged.of({ id, isAttached: false }))
  }

  /** Other words altogether: nothing written before can be undone into them. */
  start(words: Words): void {
    this.#worn = ''
    this.#view.setState(this.#stateOf(this.#fitted(words, 0)))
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
    this.#late = []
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
    this.#isComposing = false
    this.#hooks.composing(false)
    for (const { change } of this.#late.splice(0)) change()
  }

  #askBeside(): boolean {
    const { head } = this.#view.state.selection.main
    const chip = this.read().chips.find(({ from, to }) => to === head || from === head)
    const at = this.#view.coordsAtPos(head)
    if (chip === undefined) return false
    this.#hooks.asked?.(chip, { x: at?.left ?? 0, y: at?.bottom ?? 0 })
    return true
  }

  #askAt({ target, clientX: x, clientY: y }: MouseEvent): boolean {
    const face = target instanceof Element ? target.closest('.omne-pointed') : null
    if (face === null) return false
    const from = this.#view.posAtDOM(face)
    const chip = this.read().chips.find(each => each.from === from)
    if (chip !== undefined) this.#hooks.asked?.(chip, { x, y })
    return chip !== undefined
  }

  #onKeys(): Handlers {
    return {
      click: event => event.button === 0 && this.#askAt(event),
      contextmenu: event => this.#askAt(event),
      keydown: event => {
        if (event.isComposing) return false
        this.#composed()
        return this.#hooks.pressed(event)
      },
      compositionstart: () => {
        this.#composed()
        this.#isComposing = true
        this.#hooks.composing(true)
      },
      compositionend: () => {
        this.#composing = setTimeout(() => this.#composed())
      },
    }
  }

  #onCarrying(): Handlers {
    const chosen = () => this.#view.state.selection.main
    const take = (data: DataTransfer | null, by?: typeof DRAGGED): boolean => {
      const { from, to, empty } = chosen()
      if (data === null || empty) return false
      carry(data, cutOf(this.read(), from, to), by)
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
        if (carried !== null)
          this.#take(carried, () => this.replace(chosen().from, chosen().to, carried))
        return carried !== null || data.files.length > 0
      },
      dragstart: event => {
        take(event.dataTransfer, DRAGGED)
        this.#dragged = true
        return false
      },
      dragend: () => {
        this.#dragged = false
      },
      drop: event => {
        const { dataTransfer: data } = event
        if (data === null || data.files.length > 0 || isPointedDrag(data)) return true
        const carried = carriedIn(data, DRAGGED)
        if (carried === null) return false
        const at = this.#view.posAtCoords(event, false)
        this.#take(carried, () => this.#move(carried, at))
        return true
      },
    }
  }

  #take({ chips }: Words, put: () => void): void {
    put()
    if (chips.length > 0) this.#hooks.carried?.(chips.map(({ pointed }) => pointed))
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
