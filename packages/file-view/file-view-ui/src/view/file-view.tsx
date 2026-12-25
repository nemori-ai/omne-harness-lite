import {
  bytesOf,
  shownContent,
  wayToKeep,
  type FileContent,
  type FileSource,
  type SourceFacts,
} from '@omne-harness/file-view-contract'
import { LoadingState } from '@omne-harness/ui-kit'
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import type { FileViewHost } from '../host.ts'
import { FileDesk } from '../model/file-desk.ts'
import { noteOf, NOT_UTF8, statusOf } from '../model/file-words.ts'
import type { DraftShelf } from '../model/draft-shelf.ts'
import { OpenFile, type OpenedFile } from '../model/open-file.ts'
import { isFileLink } from '../model/preview-document.ts'
import { sizeWords } from '../model/size-words.ts'
import { EditedText } from './edited-text.tsx'
import { FileBar, KeepButton, ReadOnlyWord, type Keeping } from './file-bar.tsx'
import { FileNotice } from './file-notice.tsx'
import { KEEP, NoPreview } from './fallback-preview.tsx'
import { HeldReading } from './held-reading.tsx'
import { OriginalKeptContext, PreviewBarContext, PreviewOwnsSaveContext } from './preview-tools.tsx'
import { previewerOf, type Chosen, type PreviewerProps } from './previewers.ts'

export const VIEW_MAX_BYTES = 64 * 1024 * 1024
const UNKNOWN_TYPE = 'application/octet-stream'

export type ShownFile = Readonly<{
  source: FileSource
  openWeb?: ((url: string) => void) | undefined
  /** Told that the file is at another source from now on; it stays open as it was. */
  moved?: ((to: FileSource) => void) | undefined
  actions?: ReactNode
  /** What its owner asks the person about it, under the head. */
  ask?: ReactNode
}>

export type FileViewProps = ShownFile &
  Readonly<{ host?: FileViewHost; maxBytes?: number; desk?: FileDesk }>

const NO_HOST: FileViewHost = {}

/** Follows a link found in a file: another file beside it, or a page of the web. Says why when it leads nowhere.
 * `follow` stays one function while the place around it draws again, so that what is read is not laid out anew. */
function useFollow(source: FileSource, openWeb: ShownFile['openWeb']) {
  const [said, setSaid] = useState<string | null>(null)
  const web = useRef(openWeb)
  useLayoutEffect(() => {
    web.current = openWeb
  })
  const follow = useCallback(
    (href: string): void => {
      setSaid(null)
      if (!isFileLink(href)) return web.current?.(href)
      void source.openBeside?.(href).then(answer => {
        if (answer.kind === 'missing') setSaid(answer.reason)
      })
    },
    [source],
  )
  return { said, follow }
}

type Held = Readonly<{ asked: FileSource; shelf: DraftShelf; file: OpenFile; id: number }>

/** The open file of a source. It stays the same one when the file moved, and never when another person signed in. */
function useOpenFile(source: FileSource, desk: FileDesk, moved: ShownFile['moved']): Held {
  const tell = useRef(moved)
  useLayoutEffect(() => {
    tell.current = moved
  })
  const shelf = useSyncExternalStore(desk.watchShelf, desk.shelf)
  const opened = (id: number): Held => ({
    asked: source,
    shelf,
    id,
    file: new OpenFile({
      source,
      shelf,
      mostWrites: desk.mostWrites,
      moved: to => tell.current?.(to),
    }),
  })
  const [held, hold] = useState(() => opened(0))
  let now = held
  if (source !== held.asked || shelf !== held.shelf) {
    const known = [held.asked.identity, held.file.read().source.identity]
    const isSame = shelf === held.shelf && known.includes(source.identity)
    now = isSame ? { ...held, asked: source } : opened(held.id + 1)
    hold(now)
  }
  const { file } = now
  useEffect(() => file.start(), [file])
  return now
}

/** Whether the person can type here, and why they cannot save what they typed. */
function accessOf({ state, isTypedElsewhere }: OpenedFile, { access }: SourceFacts) {
  const isText = typeof shownContent(state) === 'string'
  const reason = !isText
    ? NOT_UTF8
    : access.kind === 'read-only'
      ? access.reason
      : isTypedElsewhere
        ? '正在另一处改着'
        : null
  const isEditable = isText && !isTypedElsewhere && (reason === null || state.kind !== 'clean')
  return { reason, isEditable }
}

function keepingOf(file: OpenFile, opened: OpenedFile): Keeping | null {
  const { state, elsewhere, isTypedElsewhere } = opened
  const { source } = file.read()
  if (isTypedElsewhere) return null
  const way = wayToKeep(state, source)
  if (way === 'elsewhere')
    return { kind: way, isAsking: elsewhere.isAsking, run: () => void file.saveElsewhere() }
  if (way === 'copy') return { kind: way, text: () => String(shownContent(state)) }
  if (source.facts().access.kind === 'read-only') return null
  return {
    kind: 'save',
    isDrafted: way === 'save',
    isSaving: state.kind === 'saving',
    run: file.save,
  }
}

function KeepingPlace({
  file,
  opened,
  facts,
}: Readonly<{ file: OpenFile; opened: OpenedFile; facts: SourceFacts }>) {
  const { reason } = accessOf(opened, facts)
  const keeping = keepingOf(file, opened)
  return (
    <>
      {reason === null ? null : <ReadOnlyWord reason={reason} />}
      {keeping === null || typeof shownContent(opened.state) !== 'string' ? null : (
        <KeepButton keeping={keeping} />
      )}
    </>
  )
}

const isBinary = (content: FileContent, mayBeBinary: boolean): boolean =>
  typeof content === 'string'
    ? mayBeBinary && content.includes('\u0000')
    : mayBeBinary || content.includes(0)

type BodyProps = Readonly<{
  chosen: Chosen
  file: OpenFile
  opened: OpenedFile
  given: Omit<PreviewerProps, 'bytes' | 'mediaType'>
}>

function OpenedBody({ chosen: { previewer, mediaType }, file, opened, given }: BodyProps) {
  const { state } = opened
  const isDrawn = previewer.view !== 'text'
  const { content } = state.read
  const bytes = useMemo(() => (isDrawn ? bytesOf(content) : null), [isDrawn, content])
  if (previewer.view === 'text') {
    if (isBinary(shownContent(state), previewer.mayBeBinary))
      return previewer.mayBeBinary ? <NoPreview /> : <p role="status">文件无法解码。</p>
    const { isEditable } = accessOf(opened, given.facts)
    return <EditedText file={file} state={state} name={given.facts.name} isEditable={isEditable} />
  }
  const { view: View, opening } = previewer
  return bytes === null ? null : (
    <Suspense fallback={<LoadingState label={opening ?? '正在读文件…'} />}>
      <View {...given} bytes={bytes} mediaType={mediaType} />
    </Suspense>
  )
}

function useSavable(
  desk: FileDesk,
  file: OpenFile,
  bar: RefObject<HTMLElement | null>,
  isTyped: boolean,
): void {
  useEffect(
    () =>
      isTyped
        ? desk.place({
            isInSight: () => (bar.current?.getClientRects().length ?? 0) > 0,
            save: file.save,
          })
        : undefined,
    [desk, file, bar, isTyped],
  )
}

export function FileView({
  source: asked,
  openWeb,
  moved,
  actions,
  ask,
  host = NO_HOST,
  maxBytes = VIEW_MAX_BYTES,
  desk: given,
}: FileViewProps) {
  const [desk] = useState(() => given ?? new FileDesk())
  const { file, id } = useOpenFile(asked, desk, moved)
  const { source, content } = useSyncExternalStore(file.watch, file.read)
  const facts = useSyncExternalStore(source.watch, source.facts)
  const places = useSyncExternalStore(desk.marks.watch, desk.marks.read)
  const chosen = previewerOf(facts.mediaType ?? UNKNOWN_TYPE, facts.bytes, facts.name)
  const isOver = facts.bytes > maxBytes
  const isWanted = chosen !== undefined && !isOver
  useEffect(() => file.want(isWanted), [file, isWanted])
  const { said, follow } = useFollow(source, openWeb)
  const bar = useRef<HTMLDivElement>(null)
  const [tools, setTools] = useState<HTMLElement | null>(null)
  const [ownsSave, setOwnsSave] = useState(false)
  const keeps = actions !== undefined
  const opened = isWanted && content.kind === 'open' ? content : null
  const view = chosen?.previewer
  const isTyped =
    opened !== null &&
    view?.view === 'text' &&
    !isBinary(shownContent(opened.state), view.mayBeBinary)
  useSavable(desk, file, bar, isTyped)
  const note =
    opened === null
      ? facts.doubt === undefined
        ? null
        : ({ text: facts.doubt, tone: 'neutral' } as const)
      : noteOf(opened, facts, isTyped)
  const body = (): ReactNode => {
    if (chosen === undefined) return <NoPreview />
    if (isOver)
      return (
        <p role="status">
          {`这个文件有 ${sizeWords(facts.bytes)}，超过预览的上限 ${sizeWords(maxBytes)}${keeps ? KEEP : '。'}`}
        </p>
      )
    if (content.kind === 'opening') return <LoadingState label="正在读文件…" />
    if (content.kind === 'failed') return <p role="status">{content.reason}</p>
    return (
      <OpenedBody
        key={id}
        chosen={chosen}
        file={file}
        opened={content}
        given={{ source, facts, follow, host }}
      />
    )
  }
  return (
    <>
      <FileBar
        bar={bar}
        facts={facts}
        status={isTyped ? statusOf(opened.state, places.get(source.identity)) : null}
        setTools={setTools}
        actions={ownsSave ? null : actions}
        keeping={isTyped ? <KeepingPlace file={file} opened={opened} facts={facts} /> : null}
      />
      {note === null ? null : <FileNotice file={file} note={note} state={opened?.state ?? null} />}
      {ask === undefined ? null : <div className="omne-file-asked">{ask}</div>}
      {said === null ? null : <p role="status">{said}</p>}
      <OriginalKeptContext.Provider value={keeps}>
        <PreviewOwnsSaveContext.Provider value={setOwnsSave}>
          <PreviewBarContext.Provider value={tools}>
            <HeldReading version={content.kind === 'open' ? content.state.read.content : null}>
              {body()}
            </HeldReading>
          </PreviewBarContext.Provider>
        </PreviewOwnsSaveContext.Provider>
      </OriginalKeptContext.Provider>
    </>
  )
}
