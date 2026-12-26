import { languageOf } from '@omne-harness/file-kind'
import { shownContent, type FileDraft } from '@omne-harness/file-view-contract'
import { CopyButton, DeleteIcon, IconButton, LoadingState, WrapIcon } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { drawnEdits, drawnText, hasLongLine, splicesAfter, typedInto } from '../model/file-text.ts'
import type { GoTo } from '../view-point.ts'
import type { OpenFile } from '../model/open-file.ts'
import { tooLargeNow } from '../model/way-words.ts'
import type { ChooseLines, CodeEditor, EditorHands, TextPlace } from './code-editor.ts'
import { drawnOf, linesIn, marksOf, readable, redraw } from './draft-marks.ts'
import { usePlainField, type Code, type PlainField } from './plain-field.tsx'
import { PreviewTools } from './preview-tools.tsx'
import { TwoVersions } from './two-versions.tsx'

const isJson = (text: string): boolean => {
  if (!/^\s*[[{]/u.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

const drawnNow = (file: OpenFile): string => {
  const { content } = file.read()
  return content.kind === 'open' ? drawnOf(shownContent(content.state)) : ''
}

/** What is typed goes into the draft, and only by what the draft says: a place that shows something else is set right. */
function handsOn(
  file: OpenFile,
  { place, openOverlap }: Readonly<{ place: () => TextPlace; openOverlap: (id: number) => void }>,
): EditorHands {
  return {
    typed: (splices, was) => {
      const { content } = file.read()
      if (content.kind !== 'open') return
      const before = shownContent(content.state)
      if (typeof before !== 'string') return
      const { text } = drawnText(before)
      const isSame = was === text
      const typed = typedInto(
        before,
        isSame ? splices : splicesAfter(drawnEdits(was, text), splices),
      )
      file.type(typed)
      const { content: after } = file.read()
      const isTaken = after.kind === 'open' && shownContent(after.state) === typed
      if (isSame && isTaken) return
      if (after.kind === 'open') redraw(place(), shownContent(after.state), false)
    },
    composing: file.compose,
    openOverlap,
  }
}

/** The editor, once it has loaded. It takes over from the plain field in one go, where the person is in it: whatever
 * comes next finds the editor in its place. */
function useEditor(
  file: OpenFile,
  {
    plain,
    hands,
    code,
    choose,
  }: Readonly<{ plain: PlainField; hands: EditorHands; code: Code; choose: ChooseLines }>,
): Readonly<{
  place: RefObject<HTMLDivElement | null>
  editor: CodeEditor | null
  isMissing: boolean
}> {
  const place = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<CodeEditor | null>(null)
  const [isMissing, miss] = useState(false)
  const latest = useRef({ plain, hands, code, choose })
  useLayoutEffect(() => {
    latest.current = { plain, hands, code, choose }
  })
  useEffect(() => {
    let live = true
    let opened: CodeEditor | undefined
    const without = (): void => {
      if (live) miss(true)
    }
    void import('./code-editor.ts').then(
      ({ openCode }) =>
        latest.current.plain.whenSettled(() => {
          const { current: at } = place
          if (!live || at === null) return
          const now = latest.current
          const person = now.plain.person()
          let code: CodeEditor
          try {
            code = openCode(at, { ...now.code, text: drawnNow(file) }, now.hands, chosen =>
              latest.current.choose(chosen),
            )
          } catch {
            at.replaceChildren()
            return without()
          }
          opened = code
          flushSync(() => setEditor(code))
          code.settle(person)
        }),
      without,
    )
    return () => {
      live = false
      opened?.destroy()
      setEditor(null)
      latest.current.choose(null)
    }
  }, [file])
  const { name, language, isEditable, wrapped } = code
  useLayoutEffect(() => editor?.speak(name, language), [editor, name, language])
  useLayoutEffect(() => editor?.allow(isEditable), [editor, isEditable])
  useLayoutEffect(() => editor?.wrap(wrapped), [editor, wrapped])
  return { place, editor, isMissing }
}

/** What the person asked for opens over the text and pushes it down: nothing is held in its place for that. */
const askedHeight = (sheet: Element): number =>
  sheet
    .closest('.omne-file-body')
    ?.parentElement?.querySelector<HTMLElement>(':scope > .omne-file-asked')?.offsetHeight ?? 0

const newCard = (): HTMLElement => {
  const card = document.createElement('div')
  card.className = 'omne-code-card'
  return card
}

export function OpenOverlap({
  file,
  state,
  open,
  chosen,
}: Readonly<{ file: OpenFile; state: FileDraft; open: number | null; chosen: () => void }>) {
  if (state.kind !== 'overlapping' || open === null) return null
  const { overlaps, draft, read } = state
  const choose = (side: 'draft' | 'now') => () => {
    file.choose(open, side)
    chosen()
  }
  const acts = [
    { label: '用我的', run: choose('draft') },
    { label: '用现在的', run: choose('now') },
  ]
  if (overlaps.kind === 'whole')
    return overlaps.id === open ? (
      <TwoVersions
        mine={readable(draft)}
        now={
          read.isTooLarge === true
            ? tooLargeNow(file.read().source.facts().bytes)
            : readable(read.content)
        }
        by={overlaps.by}
        acts={acts}
      />
    ) : null
  const place = overlaps.places.find(({ id }) => id === open)
  if (place === undefined) return null
  return (
    <TwoVersions
      mine={linesIn(readable(draft), place.draft)}
      now={linesIn(readable(read.content), place.now)}
      by={place.by}
      acts={acts}
    />
  )
}

function Sheet({
  file,
  state,
  code,
  choose,
  goTo,
}: Readonly<{
  file: OpenFile
  state: FileDraft
  code: Code
  choose: ChooseLines
  goTo: GoTo | null
}>) {
  const [open, setOpen] = useState<number | null>(null)
  const [sought, seek] = useState<Readonly<{ overlap: number }> | null>(null)
  const typedIn = useRef<TextPlace>(null)
  const hands = useMemo(
    () =>
      handsOn(file, {
        place: () => typedIn.current ?? plain,
        openOverlap: id => setOpen(now => (now === id ? null : id)),
      }),
    [file],
  )
  const plain = usePlainField(hands)
  const { place, editor, isMissing } = useEditor(file, { plain, hands, code, choose })
  useLayoutEffect(() => {
    typedIn.current = editor
  }, [editor])
  const text = useMemo(() => drawnNow(file), [file, editor])
  const isAwaited = useMemo(() => hasLongLine(text), [text]) && !isMissing
  const card = useMemo(newCard, [open])
  useLayoutEffect(
    () =>
      file.attach({
        show: (to, isOwn) => redraw(editor ?? plain, to, isOwn),
        pointTo: overlap => {
          setOpen(overlap)
          seek({ overlap })
        },
      }),
    [file, editor],
  )
  const marks = useMemo(() => marksOf(state, open, card), [state, open, card])
  useLayoutEffect(() => editor?.mark(marks), [editor, marks])
  useLayoutEffect(() => {
    if (goTo !== null) editor?.stopAt(goTo)
  }, [editor, goTo])
  useLayoutEffect(() => {
    const found = marks.overlaps.find(({ id }) => id === sought?.overlap)
    if (editor === null || found === undefined) return
    editor.bringIntoSight(found.last)
    seek(null)
  }, [editor, marks, sought])
  const above = useRef<number | null>(null)
  useLayoutEffect(() => {
    const sheet = place.current?.parentElement
    // Put away in a tab it stands nowhere, and is where it was once it is back.
    if (sheet?.offsetParent == null) return
    const offsetTop = sheet.offsetTop - askedHeight(sheet)
    const by = editor === null ? 0 : offsetTop - (above.current ?? offsetTop)
    above.current = offsetTop
    if (by !== 0) editor?.lowered(by)
  })
  const hasNoLines = state.kind === 'overlapping' && state.overlaps.kind === 'whole'
  const sides = <OpenOverlap file={file} state={state} open={open} chosen={() => editor?.focus()} />
  return (
    <>
      {hasNoLines || editor === null ? sides : createPortal(sides, card)}
      <div ref={place} className="omne-media-code-reader" />
      {editor !== null ? null : isAwaited ? (
        <LoadingState label="正在打开文字…" />
      ) : (
        plain.draw(text, code)
      )}
    </>
  )
}

/** A text in the code editor: read only where its source does not take it, and typed in at once where it does. */
export function EditedText({
  file,
  state,
  name,
  isEditable,
  choose,
  goTo,
}: Readonly<{
  file: OpenFile
  state: FileDraft
  name: string
  isEditable: boolean
  choose: ChooseLines
  goTo: GoTo | null
}>) {
  const [wrapped, setWrapped] = useState(true)
  const language = useMemo(() => {
    const told = languageOf(name)
    return told === '' && isJson(drawnNow(file)) ? 'json' : told
  }, [file, name])
  return (
    <article aria-label={name} className="omne-media-code" data-language={language || 'text'}>
      <PreviewTools>
        {state.kind === 'clean' ? null : (
          <IconButton label="不要没存的改动" size="icon-compact" onClick={file.discard}>
            <DeleteIcon aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label="自动换行"
          size="icon-compact"
          aria-pressed={wrapped}
          onClick={() => setWrapped(!wrapped)}
        >
          <WrapIcon aria-hidden="true" />
        </IconButton>
        <CopyButton
          value={() => readable(shownContent(state))}
          label="复制全文"
          copiedLabel="已复制"
          failedLabel="没有复制成"
          size="icon-compact"
        />
      </PreviewTools>
      <Sheet
        file={file}
        state={state}
        code={{ name, language, isEditable, wrapped }}
        choose={choose}
        goTo={goTo}
      />
    </article>
  )
}
