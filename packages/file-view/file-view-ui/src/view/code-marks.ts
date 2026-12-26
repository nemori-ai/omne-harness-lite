import {
  RangeSet,
  StateEffect,
  StateField,
  type ChangeSet,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view'

/** Some lines: where the first and the last of them begin. The same place twice is one line. */
export type MarkedLines = Readonly<{ first: number; last: number }>

export type MarkedOverlap = MarkedLines &
  Readonly<{
    id: number
    label: string
    /** The two sides of it, drawn under its lines while the person has it open. */
    card: HTMLElement | null
  }>

export type CodeMarks = Readonly<{
  /** Not saved yet. */
  mine: readonly MarkedLines[]
  others: readonly (MarkedLines & Readonly<{ by: string | null }>)[]
  takenOut: readonly number[]
  overlaps: readonly MarkedOverlap[]
}>

/** How long lines that others just changed stay lit before they fade. */
const LIT_MS = 1200

type Side = 'mine' | 'others' | 'both' | 'gone'

class LineSign extends GutterMarker {
  readonly side: Side

  constructor(side: Side) {
    super()
    this.side = side
  }

  override eq(other: LineSign): boolean {
    return other.side === this.side
  }

  override toDOM(): Node {
    const sign = document.createElement('span')
    sign.className = 'omne-code-sign'
    sign.dataset['side'] = this.side
    return sign
  }
}

const SIGNS = {
  mine: new LineSign('mine'),
  others: new LineSign('others'),
  both: new LineSign('both'),
  gone: new LineSign('gone'),
} as const

class OverlapTag extends WidgetType {
  readonly #overlap: Readonly<{ id: number; label: string; isOpen: boolean }>
  readonly #open: (id: number) => void

  constructor(
    overlap: Readonly<{ id: number; label: string; isOpen: boolean }>,
    open: (id: number) => void,
  ) {
    super()
    this.#overlap = overlap
    this.#open = open
  }

  override eq(other: OverlapTag): boolean {
    const [one, two] = [this.#overlap, other.#overlap]
    return one.id === two.id && one.label === two.label && one.isOpen === two.isOpen
  }

  override toDOM(): HTMLElement {
    const { id, label, isOpen } = this.#overlap
    const tag = document.createElement('button')
    tag.type = 'button'
    tag.className = 'omne-code-overlap'
    tag.dataset['control'] = 'button'
    tag.setAttribute('aria-expanded', String(isOpen))
    tag.textContent = label
    tag.addEventListener('mousedown', event => event.preventDefault())
    tag.addEventListener('click', () => this.#open(id))
    return tag
  }

  override ignoreEvent(): boolean {
    return true
  }
}

class CardPlace extends WidgetType {
  readonly #card: HTMLElement

  constructor(card: HTMLElement) {
    super()
    this.#card = card
  }

  override eq(other: CardPlace): boolean {
    return other.#card === this.#card
  }

  override toDOM(): HTMLElement {
    return this.#card
  }

  override ignoreEvent(): boolean {
    return true
  }
}

const setMarks = StateEffect.define<CodeMarks>()
const lightUp = StateEffect.define<readonly number[]>()
const letFade = StateEffect.define<null>()

export const markLines = (marks: CodeMarks) => setMarks.of(marks)

export function freshLines(changes: ChangeSet) {
  const places: number[] = []
  changes.iterChanges((_from, _to, start, end) => places.push(start, end))
  return lightUp.of(places)
}

export const lightUpLines = (from: number, to: number) => lightUp.of([from, to])

type Drawn = Readonly<{ lines: DecorationSet; signs: RangeSet<GutterMarker> }>

const NOTHING: Drawn = { lines: Decoration.none, signs: RangeSet.empty }

function beginnings({ doc }: EditorState, { first, last }: MarkedLines): readonly number[] {
  const [from, to] = [first, last].map(at => doc.lineAt(Math.min(at, doc.length)).number)
  if (from === undefined || to === undefined) return []
  return Array.from({ length: to - from + 1 }, (_, at) => doc.line(from + at).from)
}

const lineOf = (kind: 'mine' | 'others', by: string | null, isFirst: boolean) =>
  Decoration.line({
    class: `omne-code-${kind}`,
    ...(isFirst && by !== null && { attributes: { 'data-by': by } }),
  })

function drawn(state: EditorState, marks: CodeMarks, open: (id: number) => void): Drawn {
  const [lines, signs]: [Range<Decoration>[], Range<GutterMarker>[]] = [[], []]
  const own = marks.mine.map(each => ({ ...each, by: '你', side: 'mine' as const }))
  const others = marks.others.map(each => ({ ...each, side: 'others' as const }))
  for (const { side, by, ...span } of [...own, ...others])
    beginnings(state, span).forEach((at, order) => {
      lines.push(lineOf(side, by, order === 0).range(at))
      signs.push(SIGNS[side].range(at))
    })
  for (const at of marks.takenOut)
    signs.push(...beginnings(state, { first: at, last: at }).map(line => SIGNS.gone.range(line)))
  for (const { id, label, card, ...span } of marks.overlaps) {
    const starts = beginnings(state, span)
    signs.push(...starts.map(at => SIGNS.both.range(at)))
    const end = state.doc.lineAt(starts.at(-1) ?? 0).to
    const tag = new OverlapTag({ id, label, isOpen: card !== null }, open)
    lines.push(Decoration.widget({ widget: tag, side: 1 }).range(end))
    if (card !== null)
      lines.push(
        Decoration.widget({ widget: new CardPlace(card), side: 2, block: true }).range(end),
      )
  }
  return { lines: Decoration.set(lines, true), signs: RangeSet.of(signs, true) }
}

const LIT = Decoration.line({ class: 'omne-code-lit' })

const litField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(before, { changes, effects, state }) {
    let lit = before.map(changes)
    for (const effect of effects)
      if (effect.is(letFade)) lit = Decoration.none
      else if (effect.is(lightUp)) {
        const added = new Set<number>()
        for (let at = 0; at < effect.value.length; at += 2) {
          const [first = 0, last = 0] = effect.value.slice(at, at + 2)
          const until = last > first && state.doc.lineAt(last).from === last ? last - 1 : last
          for (const start of beginnings(state, { first, last: until })) added.add(start)
        }
        lit = lit.update({ add: [...added].sort((a, b) => a - b).map(at => LIT.range(at)) })
      }
    return lit
  },
  provide: field => EditorView.decorations.from(field),
})

/** Puts the light out a while after the last change by others. */
const fading = ViewPlugin.define(view => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    update({ transactions }) {
      if (!transactions.some(({ effects }) => effects.some(effect => effect.is(lightUp)))) return
      clearTimeout(timer)
      timer = setTimeout(() => view.dispatch({ effects: letFade.of(null) }), LIT_MS)
    },
    destroy: () => clearTimeout(timer),
  }
})

/** Who changed which lines, beside them. */
export function codeMarks(open: (id: number) => void): Extension {
  const field = StateField.define<Drawn>({
    create: () => NOTHING,
    update(before, { changes, effects, state }) {
      let now = changes.empty
        ? before
        : { lines: before.lines.map(changes), signs: before.signs.map(changes) }
      for (const effect of effects) if (effect.is(setMarks)) now = drawn(state, effect.value, open)
      return now
    },
    provide: self => EditorView.decorations.from(self, ({ lines }) => lines),
  })
  return [
    field,
    litField,
    fading,
    gutter({ class: 'omne-code-signs', markers: view => view.state.field(field).signs }),
  ]
}
