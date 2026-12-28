import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  codeFolding,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Transaction,
  type ChangeSet,
  type Extension,
} from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  scrollPastEnd,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { indentOf, type Splice } from '../model/file-text.ts'
import type { Chosen } from '../view-point.ts'
import { drawNow, heldPlace, hold } from './held-place.ts'
import { codeMarks, freshLines, lightUpLines, markLines, type CodeMarks } from './code-marks.ts'

const KEYWORD = 'var(--omne-code-keyword)'
const LITERAL = 'var(--omne-code-literal)'
const COMMENT = 'var(--omne-code-comment)'

const INKS = HighlightStyle.define([
  { tag: [tags.comment, tags.meta], color: COMMENT },
  {
    tag: [tags.string, tags.number, tags.bool, tags.null, tags.atom, tags.regexp, tags.escape],
    color: LITERAL,
  },
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.tagName, tags.propertyName],
    color: KEYWORD,
  },
])

const LOOK = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--omne-code-ink)',
    backgroundColor: 'transparent',
    fontSize: 'var(--omne-text-caption)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--omne-font-mono)',
    lineHeight: 'var(--omne-leading-wrapped)',
    overflow: 'auto',
  },
  '.cm-line': { padding: '0 var(--spacing)' },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: 'calc(2ch + 2 * var(--spacing))',
    padding: '0 var(--spacing)',
  },
  '.cm-foldGutter': { width: '1em' },
  '.cm-gutters': {
    color: 'var(--omne-ink-faint)',
    backgroundColor: 'transparent',
    border: 'none',
  },
  '.cm-selectionBackground': { backgroundColor: 'var(--omne-hover)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'var(--omne-selection)',
  },
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--omne-hover)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--omne-selection)' },
  '.cm-panels': {
    color: 'var(--omne-ink-primary)',
    backgroundColor: 'var(--omne-surface-overlay)',
    borderColor: 'var(--omne-line-subtle)',
  },
  '.cm-activeLine:not(.omne-code-lit)': { backgroundColor: 'transparent' },
  '.cm-activeLine.omne-code-lit': { backgroundColor: 'var(--omne-good-fill)' },
  '&.cm-focused:not(.omne-code-chosen) .cm-activeLine:not(.omne-code-lit)': {
    backgroundColor: 'var(--omne-surface-panel-soft)',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--omne-accent)',
    borderLeftWidth: 'var(--omne-rule-width)',
  },
  '.cm-foldPlaceholder': {
    color: 'var(--omne-ink-muted)',
    backgroundColor: 'var(--omne-hover)',
    border: 'none',
  },
})

const WORDS = EditorState.phrases.of({
  Find: '查找',
  next: '下一个',
  previous: '上一个',
  all: '全部',
  'match case': '区分大小写',
  regexp: '正则',
  'by word': '整词',
  close: '关闭',
  Replace: '换成',
  replace: '换这一处',
  'replace all': '全部换掉',
  'replaced $ matches': '换掉了 $ 处',
  'replaced match on line $': '换掉了第 $ 行的这一处',
  'on line': '在第几行：',
  'Fold line': '折起这一段',
  'Unfold line': '展开这一段',
  'folded code': '折起的代码',
  'current match': '当前这一处',
})

const FOUND = new Set(['Mod-f', 'F3', 'Mod-g', 'Escape'])
export const FINDING = searchKeymap.filter(binding => FOUND.has(binding.key ?? ''))
/** The whole text, not the lines drawn: only those are in the page for the browser to select. */
export const WHOLE = {
  key: 'Mod-a',
  run: (view: EditorView): boolean => {
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
    return true
  },
}

/** Where the person was in a text. `eye`: the text at `at` stood with its middle at `y` of the window. */
export type PersonAt = Readonly<{
  selection: Readonly<{ from: number; to: number }> | null
  eye: Readonly<{ at: number; y: number }> | null
}>

export type EditorHands = Readonly<{
  typed: (splices: readonly Splice[], was: string) => void
  composing: (isComposing: boolean) => void
  openOverlap: (id: number) => void
}>

export type ChooseLines = (chosen: Chosen | null) => void

export type TextPlace = Readonly<{
  text: () => string
  /** Puts in what others did. The person's caret stays with its text, and the line they look at stays where it is. */
  apply: (splices: readonly Splice[], how: Readonly<{ isOwn: boolean }>) => void
}>

export type CodeEditor = TextPlace &
  Readonly<{
    wrap: (on: boolean) => void
    speak: (name: string, language: string) => void
    allow: (isEditable: boolean) => void
    mark: (marks: CodeMarks) => void
    settle: (person: PersonAt) => void
    /** The editor came to stand lower by this much, or higher where that is below nothing. Its lines stay where they
     * were on the screen, with room over the first one if need be. Only the top, when just read, is pushed down. */
    lowered: (by: number) => void
    bringIntoSight: (at: number) => void
    stopAt: (lines: Readonly<{ from: number; to: number }>) => void
    focus: () => void
    destroy: () => void
  }>

export type OpenedCode = Readonly<{
  text: string
  name: string
  language: string
  wrapped: boolean
  isEditable?: boolean
}>

const isShown = Annotation.define<true>()

const NO_CARET = EditorView.theme({ '.cm-cursorLayer': { display: 'none' } })

export const editing = (isEditable: boolean): Extension => [
  EditorState.readOnly.of(!isEditable),
  EditorView.editable.of(isEditable),
  isEditable
    ? highlightActiveLine()
    : [EditorView.contentAttributes.of({ tabindex: '0' }), NO_CARET],
]

function handed({ typed, composing }: EditorHands): Extension {
  let ending: ReturnType<typeof setTimeout> | undefined
  return [
    EditorView.updateListener.of(update => {
      if (!update.docChanged || update.transactions.some(each => each.annotation(isShown))) return
      const splices: Splice[] = []
      update.changes.iterChanges((from, to, _start, _end, insert) =>
        splices.push({ from, to, insert: insert.toString() }),
      )
      typed(splices, update.startState.doc.toString())
    }),
    EditorView.domEventHandlers({
      compositionstart: () => {
        clearTimeout(ending)
        composing(true)
      },
      compositionend: () => {
        ending = setTimeout(() => composing(false))
      },
    }),
  ]
}

const choosing = (choose: ChooseLines): Extension =>
  EditorView.updateListener.of(({ docChanged, selectionSet, state, startState }) => {
    if (!docChanged && !selectionSet) return
    const { from, to, empty } = state.selection.main
    if (empty) return startState.selection.main.empty ? undefined : choose(null)
    const [first, last] = [state.doc.lineAt(from), state.doc.lineAt(to)]
    const end = to === last.from && last.number > first.number ? last.number - 1 : last.number
    choose({ text: state.sliceDoc(from, to), lines: { from: first.number, to: end } })
  })

function chooseLines(view: EditorView, from: number, to: number): void {
  const [first, last] = [view.lineBlockAt(from), view.lineBlockAt(to)]
  const isDown = first.from <= last.from
  const after = (at: number): number => Math.min(view.state.doc.length, at + 1)
  view.dispatch({
    selection: isDown
      ? { anchor: first.from, head: after(last.to) }
      : { anchor: after(first.to), head: last.from },
  })
}

const numbers = lineNumbers({
  domEventHandlers: {
    mousedown: (view, line, event) => {
      if ((event as MouseEvent).button !== 0) return false
      const { from } = line
      chooseLines(view, from, from)
      view.focus()
      const move = ({ clientY }: MouseEvent): void =>
        chooseLines(view, from, view.lineBlockAtHeight(clientY - view.documentTop).from)
      const leave = (): void => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', leave)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', leave)
      event.preventDefault()
      return true
    },
  },
})

const following =
  (changes: ChangeSet, splices: readonly Splice[]) =>
  (at: number): number =>
    changes.mapPos(
      at,
      splices.some(({ from, to, insert }) => from === at && to === at && insert.endsWith('\n'))
        ? 1
        : -1,
    )

function applied(view: EditorView, splices: readonly Splice[], isOwn: boolean): void {
  if (splices.length === 0) return
  const { state } = view
  const changes = state.changes(splices)
  const follow = following(changes, splices)
  const isReadFromTheTop = view.scrollDOM.scrollTop === 0 && !view.hasFocus
  const held = isReadFromTheTop ? null : heldPlace(view)
  const { ranges, mainIndex } = state.selection
  view.dispatch({
    changes,
    selection: EditorSelection.create(
      ranges.map(({ anchor, head }) => EditorSelection.range(follow(anchor), follow(head))),
      mainIndex,
    ),
    annotations: [isShown.of(true), Transaction.addToHistory.of(isOwn)],
    effects: isOwn ? [] : freshLines(changes),
  })
  if (held !== null) hold(view, { at: follow(held.at), y: held.y })
}

export function loadLanguage(
  view: EditorView,
  { name, language }: Pick<OpenedCode, 'name' | 'language'>,
  slot: Compartment,
): () => void {
  let live = true
  const found =
    LanguageDescription.matchFilename(languages, name) ??
    (language === '' ? null : LanguageDescription.matchLanguageName(languages, language, false))
  void found?.load().then(
    support => {
      if (live) view.dispatch({ effects: slot.reconfigure(support) })
    },
    () => undefined,
  )
  return () => {
    live = false
  }
}

const PADDING_PX = 4

const roomOver = (height: number): Extension =>
  EditorView.contentAttributes.of({ style: `padding-top: ${String(PADDING_PX + height)}px` })

const chosenHere = EditorView.editorAttributes.of(({ state }) =>
  state.selection.main.empty ? null : { class: 'omne-code-chosen' },
)

export const labelled = (name: string): Extension =>
  EditorView.contentAttributes.of({ 'aria-label': name })

export const BASE: Extension = [
  numbers,
  drawSelection(),
  chosenHere,
  codeFolding(),
  foldGutter(),
  search({ top: true }),
  highlightSelectionMatches(),
  syntaxHighlighting(INKS),
  LOOK,
  WORDS,
]

/** The language is the one the name tells, else the one named. Without hands to give it to, nobody can type in it. */
export function openCode(
  parent: HTMLElement,
  code: OpenedCode,
  hands: EditorHands | null = null,
  choose: ChooseLines = () => undefined,
): CodeEditor {
  const [language, label] = [new Compartment(), new Compartment()]
  const [wrapping, access] = [new Compartment(), new Compartment()]
  const { text, name, wrapped, isEditable = false } = code
  const wrap = (on: boolean) => (on ? EditorView.lineWrapping : [])
  const overFirst = new Compartment()
  let room = 0
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        BASE,
        label.of(labelled(name)),
        choosing(choose),
        ...(hands === null
          ? []
          : [
              handed(hands),
              codeMarks(hands.openOverlap),
              history(),
              indentUnit.of(indentOf(text)),
              scrollPastEnd(),
            ]),
        keymap.of([
          WHOLE,
          ...FINDING,
          ...foldKeymap,
          ...(hands === null ? [] : [...historyKeymap, ...defaultKeymap, indentWithTab]),
        ]),
        language.of([]),
        wrapping.of(wrap(wrapped)),
        access.of(editing(isEditable)),
        overFirst.of(roomOver(room)),
      ],
    }),
  })
  let spoken = { name, language: code.language }
  let forget = loadLanguage(view, spoken, language)
  return {
    text: () => view.state.doc.toString(),
    wrap: on => view.dispatch({ effects: wrapping.reconfigure(wrap(on)) }),
    speak: (called, inLanguage) => {
      if (called === spoken.name && inLanguage === spoken.language) return
      spoken = { name: called, language: inLanguage }
      forget()
      view.dispatch({ effects: label.reconfigure(labelled(called)) })
      forget = loadLanguage(view, spoken, language)
    },
    allow: is => view.dispatch({ effects: access.reconfigure(editing(is)) }),
    apply: (splices, { isOwn }) => applied(view, splices, isOwn),
    mark: marks => {
      view.dispatch({ effects: markLines(marks) })
      view.requestMeasure()
    },
    settle: ({ selection, eye }) => {
      if (selection !== null) {
        view.dispatch({ selection: { anchor: selection.from, head: selection.to } })
        view.focus()
      }
      if (eye !== null) hold(view, eye)
    },
    lowered: by => {
      const held = view.scrollDOM.scrollTop - room
      const isReadFromTheTop = held <= 0 && !view.hasFocus
      const scrolled = by > 0 && isReadFromTheTop ? Math.min(0, held + by) : held + by
      const over = Math.max(0, -scrolled)
      if (over !== room) view.dispatch({ effects: overFirst.reconfigure(roomOver(over)) })
      room = over
      drawNow(view)
      view.scrollDOM.scrollTop = Math.max(0, scrolled)
      if (!view.hasFocus) return
      const { head } = view.state.selection.main
      view.dispatch({ effects: EditorView.scrollIntoView(head) })
    },
    bringIntoSight: at => {
      const { height } = view.scrollDOM.getBoundingClientRect()
      view.dispatch({ effects: EditorView.scrollIntoView(at, { yMargin: height / 3 }) })
    },
    stopAt: ({ from, to }) => {
      const { doc } = view.state
      const [first, last] = [from, to].map(line => doc.line(Math.min(Math.max(1, line), doc.lines)))
      if (first === undefined || last === undefined) return
      view.dispatch({
        effects: [
          EditorView.scrollIntoView(first.from, { y: 'center' }),
          lightUpLines(first.from, last.to),
        ],
      })
    },
    focus: () => view.focus(),
    destroy: () => {
      forget()
      view.destroy()
    },
  }
}
