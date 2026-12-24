import {
  codeFolding,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type ChangeSpec, type Text } from '@codemirror/state'
import { drawSelection, EditorView, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { textEdits, type TextPosition } from '@omne-harness/file-view-contract'
import { heldPlace, hold } from './held-place.ts'

const KEYWORD = 'var(--omne-code-keyword)'
const LITERAL = 'var(--omne-code-literal)'
const COMMENT = 'var(--omne-code-comment)'

/** The three inks of a code block in a reply, on the same tokens: what is reserved, what is a value, what is said aside. */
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
  '.cm-gutters': {
    color: 'var(--omne-ink-faint)',
    backgroundColor: 'transparent',
    border: 'none',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--omne-selection)',
  },
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--omne-hover)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--omne-selection)' },
  '.cm-panels': {
    color: 'var(--omne-ink-primary)',
    backgroundColor: 'var(--omne-surface-overlay)',
    borderColor: 'var(--omne-line-subtle)',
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
  'Fold line': '折起这一段',
  'Unfold line': '展开这一段',
  'folded code': '折起的代码',
  'current match': '当前这一处',
})

const FOUND = new Set(['Mod-f', 'F3', 'Mod-g', 'Escape'])
/** Finding only: going to a line and the many-cursor keys have no place in a reader. */
const FINDING = searchKeymap.filter(binding => FOUND.has(binding.key ?? ''))
/** The whole text, not the lines drawn: only those are in the page for the browser to select. */
const WHOLE = {
  key: 'Mod-a',
  run: (view: EditorView): boolean => {
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
    return true
  },
}

export type CodeEditor = Readonly<{
  wrap: (on: boolean) => void
  turnInto: (text: string) => void
  destroy: () => void
}>

const newDocument = (text: string): Text => EditorState.create({ doc: text }).doc

/** The lines that stay are not touched, so the ones looked at keep their place however many others change. */
export function changesInto(before: Text, after: Text): readonly ChangeSpec[] {
  const at = ({ line, column }: TextPosition): number =>
    line < before.lines ? before.line(line + 1).from + column : before.length
  return textEdits(before.toString(), after.toString()).map(({ from, to, insert }) => ({
    from: at(from),
    to: at(to),
    insert,
  }))
}

/** A read-only reader of one text: line numbers, find, folding, and the inks of its language once that has loaded.
 * The language is the one the name tells, else the one named; a text of no known language is drawn plain. */
export function openCode(
  parent: HTMLElement,
  code: Readonly<{ text: string; name: string; language: string; wrapped: boolean }>,
): CodeEditor {
  const language = new Compartment()
  const wrapping = new Compartment()
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: code.text,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': code.name }),
        lineNumbers(),
        drawSelection(),
        codeFolding(),
        foldGutter(),
        search({ top: true }),
        highlightSelectionMatches(),
        keymap.of([WHOLE, ...FINDING, ...foldKeymap]),
        syntaxHighlighting(INKS),
        LOOK,
        WORDS,
        language.of([]),
        wrapping.of(code.wrapped ? EditorView.lineWrapping : []),
      ],
    }),
  })
  let live = true
  const found =
    LanguageDescription.matchFilename(languages, code.name) ??
    (code.language === ''
      ? null
      : LanguageDescription.matchLanguageName(languages, code.language, false))
  void found?.load().then(
    support => {
      if (live) view.dispatch({ effects: language.reconfigure(support) })
    },
    () => undefined,
  )
  return {
    wrap: on => view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) }),
    turnInto: text => {
      const changes = view.state.changes(changesInto(view.state.doc, newDocument(text)))
      const held = view.scrollDOM.scrollTop === 0 ? null : heldPlace(view)
      view.dispatch({ changes })
      if (held !== null) hold(view, { ...held, at: changes.mapPos(held.at, 1) })
    },
    destroy: () => {
      live = false
      view.destroy()
    },
  }
}
