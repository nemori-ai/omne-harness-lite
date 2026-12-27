import { foldKeymap } from '@codemirror/language'
import { getChunks, MergeView, unifiedMergeView, type MergeConfig } from '@codemirror/merge'
import { Compartment, EditorState, RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { BASE, editing, FINDING, labelled, loadLanguage, WHOLE } from './code-editor.ts'

export type TwoTexts = Readonly<{
  before: string
  after: string
  name: string
  language: string
  isBeside: boolean
}>

const WORDS = EditorState.phrases.of({
  '$ unchanged lines': '$ 行没有变，点开看',
  '$ more lines': '还有 $ 行，点开看',
})
const SHOWN: MergeConfig = {
  highlightChanges: true,
  gutter: false,
  collapseUnchanged: { margin: 3, minSize: 4 },
  diffConfig: { scanLimit: 2_000, timeout: 200 },
}

class Said extends WidgetType {
  readonly word: string
  constructor(word: string) {
    super()
    this.word = word
  }
  override eq(other: Said): boolean {
    return other.word === this.word
  }
  override toDOM(): HTMLElement {
    const said = document.createElement('span')
    said.className = 'sr-only'
    said.textContent = `${this.word}：`
    return said
  }
}

class Sign extends GutterMarker {
  readonly sign: string
  constructor(sign: string) {
    super()
    this.sign = sign
  }
  override eq(other: Sign): boolean {
    return other.sign === this.sign
  }
  override toDOM(): Text {
    return document.createTextNode(this.sign)
  }
}

type Side = Readonly<{ word: string; sign: Sign; said: Decoration }>
const sideOf = (word: string, sign: string): Side => ({
  word,
  sign: new Sign(sign),
  said: Decoration.widget({ widget: new Said(word), side: -1 }),
})
const PUT_IN = sideOf('加', '+')
const TAKEN_OUT = sideOf('删', '−')

/** The lines of this side that changed, by where each begins. */
function changedStarts(state: EditorState): ReadonlySet<number> {
  const found = getChunks(state)
  const starts = new Set<number>()
  for (const chunk of found?.chunks ?? []) {
    const [from, to] = found?.side === 'a' ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB]
    for (let at = from; at < to && at <= state.doc.length;) {
      const line = state.doc.lineAt(at)
      starts.add(line.from)
      at = line.to + 1
    }
  }
  return starts
}

const COLLAPSED = '.cm-collapsedLines'
const isKeyOf = (key: string): boolean => key === 'Enter' || key === ' '

/** What is folded away can be reached and opened with the keys alone. */
const opensByKey: Extension = [
  ViewPlugin.define(view => {
    const reach = (): void => {
      for (const each of view.dom.querySelectorAll<HTMLElement>(COLLAPSED)) each.tabIndex = 0
    }
    const measure = (): void => view.requestMeasure({ read: reach })
    measure()
    return { update: measure }
  }),
  EditorView.domEventHandlers({
    keydown: (event, view) => {
      const { target } = event
      if (!isKeyOf(event.key) || !(target instanceof HTMLElement) || !target.matches(COLLAPSED))
        return false
      target.click()
      view.focus()
      return true
    },
  }),
]

const LOOK = EditorView.theme({
  '&, .cm-scroller': { height: 'auto' },
  '.cm-changedLine, .cm-insertedLine': { backgroundColor: 'var(--omne-good-fill)' },
  '.cm-deletedChunk, &.cm-merge-a .cm-changedLine': {
    paddingInlineStart: '0',
    backgroundColor: 'var(--omne-danger-fill)',
  },
  '.cm-insertedLine, .cm-deletedLine, .cm-deletedLine del': { textDecoration: 'none' },
  '&.cm-merge-b .cm-changedText, .cm-changedText': {
    background: 'color-mix(in srgb, var(--omne-good-ink) 22%, transparent)',
  },
  '&.cm-merge-a .cm-changedText, .cm-deletedText, .cm-deletedChunk .cm-deletedText': {
    background: 'color-mix(in srgb, var(--omne-danger-ink) 20%, transparent)',
  },
  '.cm-deletedLine': { position: 'relative', padding: '0 var(--spacing)' },
  '.cm-deletedLine::before': {
    content: '"−" / "删："',
    position: 'absolute',
    insetInlineStart: '-1.2em',
  },
  '.omne-compare-signs .cm-gutterElement': { width: '1.2em', textAlign: 'center' },
  [`&.cm-editor ${COLLAPSED}`]: {
    color: 'var(--omne-ink-muted)',
    background: 'var(--omne-surface-panel-soft)',
  },
  [`${COLLAPSED}:focus-visible`]: {
    outline: 'var(--omne-ring-width) solid var(--omne-line-focus)',
    outlineOffset: 'calc(-1 * var(--omne-ring-width))',
  },
})

/** Each changed line has a sign to be seen and a word to be read out. */
function told({ sign, said }: Side): Extension {
  const words = (view: EditorView): DecorationSet => {
    const all = new RangeSetBuilder<Decoration>()
    const starts = changedStarts(view.state)
    for (const { from, to } of view.visibleRanges)
      for (let at = from; at <= to;) {
        const line = view.state.doc.lineAt(at)
        if (starts.has(line.from)) all.add(line.from, line.from, said)
        at = line.to + 1
      }
    return all.finish()
  }
  return [
    gutter({
      class: 'omne-compare-signs',
      lineMarker: (view, line) => (changedStarts(view.state).has(line.from) ? sign : null),
      lineMarkerChange: () => true,
    }),
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet
        constructor(view: EditorView) {
          this.decorations = words(view)
        }
        update({ view }: ViewUpdate): void {
          this.decorations = words(view)
        }
      },
      { decorations: plugin => plugin.decorations },
    ),
  ]
}

const reading = (label: string, language: Compartment, side: Side): Extension => [
  WORDS,
  BASE,
  labelled(label),
  keymap.of([WHOLE, ...FINDING, ...foldKeymap]),
  EditorView.lineWrapping,
  language.of([]),
  editing(false),
  told(side),
  opensByKey,
  LOOK,
]

export function openCompare(parent: HTMLElement, texts: TwoTexts): () => void {
  const { before, after, name, language: spoken, isBeside } = texts
  const language = new Compartment()
  const named = { name, language: spoken }
  if (isBeside) {
    const view = new MergeView({
      parent,
      ...SHOWN,
      a: { doc: before, extensions: reading(`${name}，之前`, language, TAKEN_OUT) },
      b: { doc: after, extensions: reading(`${name}，之后`, language, PUT_IN) },
    })
    const stops = [view.a, view.b].map(each => loadLanguage(each, named, language))
    return () => {
      for (const stop of stops) stop()
      view.destroy()
    }
  }
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: after,
      extensions: [
        reading(`${name}，加的与删的`, language, PUT_IN),
        unifiedMergeView({ ...SHOWN, original: before, mergeControls: false }),
      ],
    }),
  })
  const stop = loadLanguage(view, named, language)
  return () => {
    stop()
    view.destroy()
  }
}
