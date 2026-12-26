import {
  AS_TEXT,
  shownContent,
  wayToKeep,
  type FileSource,
  type SourceFacts,
} from '@omne-harness/file-view-contract'
import { InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import {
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
import type { AsleepPlugins, FileViewHost } from '../host.ts'
import type { DraftShelf } from '../model/draft-shelf.ts'
import { FileDesk } from '../model/file-desk.ts'
import { noteOf, NOT_UTF8, statusOf, type FileNote } from '../model/file-words.ts'
import { OpenFile, type FileOnShow, type OpenedFile } from '../model/open-file.ts'
import { isFileLink } from '../model/preview-document.ts'
import type { SeenNow } from '../model/sights.ts'
import { storedLines } from '../model/stored-lines.ts'
import { sizeWords } from '../model/size-words.ts'
import type { ViewOffer } from '../model/view-offer.ts'
import type { Chosen, FileDraftPort, FileViewGiven, GoTo } from '../view-point.ts'
import { PointBeside, PointButton } from './point-button.tsx'
import { DraftedText, isUndecodable } from './drafted-text.tsx'
import { useKeepWords } from './fallback-preview.tsx'
import { FileBar, KeepButton, ReadOnlyWord, type Keeping } from './file-bar.tsx'
import { FileNotice } from './file-notice.tsx'
import { editsOf, useGiven, type Drawing } from './given-to-view.ts'
import { HeldReading } from './held-reading.tsx'
import { officialOffer, TEXT } from './official-views.tsx'
import { AskWay, OpenWith } from './open-with.tsx'
import { OriginalKeptContext, PreviewBarContext, PreviewOwnsSaveContext } from './preview-tools.tsx'
import { useWay, type Way } from './use-way.ts'
import { DrawnView, NotOpened, wayNoteOf } from './way-parts.tsx'

export const VIEW_MAX_BYTES = 64 * 1024 * 1024

export type ShownFile = Readonly<{
  source: FileSource
  openWeb?: ((url: string) => void) | undefined
  /** Told that the file is at another source from now on; it stays open as it was. */
  moved?: ((to: FileSource) => void) | undefined
  actions?: ReactNode
  /** What its owner asks the person about it, under the head. */
  ask?: ReactNode
  point?: ((seen: SeenNow) => void) | undefined
  goTo?: GoTo | undefined
}>

export type FileViewProps = ShownFile &
  Readonly<{
    host?: FileViewHost
    maxBytes?: number
    desk?: FileDesk
    offer?: ViewOffer
    asleep?: AsleepPlugins | undefined
  }>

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
function useOpenFile(
  source: FileSource,
  {
    desk,
    moved,
    maxBytes,
  }: Readonly<{ desk: FileDesk; maxBytes: number }> & Pick<ShownFile, 'moved'>,
): Held {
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
      maxBytes,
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

const isUrgent = (note: FileNote): boolean =>
  note.act !== undefined || note.tone === 'caution' || note.tone === 'danger'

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

function useSight(desk: FileDesk, bar: RefObject<HTMLElement | null>, seen: SeenNow): boolean {
  const { sights } = desk
  const [self] = useState(() => ({}))
  const isResting = useSyncExternalStore(sights.watch, () => sights.isResting(self))
  useEffect(() => sights.show(self, seen), [sights, self, seen])
  useEffect(() => {
    const { current } = bar
    if (current === null) return undefined
    const look = (): void => sights.sight(self, current.getClientRects().length > 0)
    look()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look)
    observer?.observe(current)
    return () => {
      observer?.disconnect()
      sights.leave(self)
    }
  }, [sights, self, bar])
  return isResting
}

function useReading(
  { file, facts, opened }: Pick<Drawing, 'file' | 'facts' | 'opened'>,
  way: Way,
  {
    isResting,
    maxBytes,
    isUndrawn,
  }: Readonly<{ isResting: boolean; maxBytes: number; isUndrawn: boolean }>,
): Readonly<{ isReadWhole: boolean; isOver: boolean }> {
  const { now, isHeldBack, isDrafted, toldAsText } = way
  const isOver = facts.bytes > maxBytes && !(isDrafted && drawsText(way))
  const isReadWhole =
    now.kind === 'text' ? !isHeldBack : now.kind === 'view' && now.view.item.reads !== 'parts'
  const isWanted = (isReadWhole || (isUndrawn && toldAsText === 'yes')) && !isOver && !isResting
  useEffect(() => file.want(isWanted), [file, isWanted])
  useEffect(() => {
    if (isResting) file.rest()
  }, [file, isResting])
  const mergesByLines = now.kind !== 'view' || now.view.item.mergesByLines !== false
  const isOpen = opened !== null
  useEffect(() => file.mergeByLines(mergesByLines), [file, isOpen, mergesByLines])
  return { isReadWhole, isOver }
}

type Of = Readonly<{ id: number; drawing: object | null }>

function useSaidByView(id: number, { now }: Way) {
  const drawing = now.kind === 'view' ? now.view.item : null
  const of = useMemo((): Of => ({ id, drawing }), [id, drawing])
  const [owner, own] = useState<Of | null>(null)
  const [undrawn, setUndrawn] = useState<Of | null>(null)
  const setOwnsSave = useCallback(
    (owns: boolean): void => own(before => (owns ? of : before === of ? null : before)),
    [of],
  )
  const needText = useCallback((): void => setUndrawn(of), [of])
  return { ownsSave: owner === of, setOwnsSave, isUndrawn: undrawn === of, needText }
}

function useSeenNow(
  { source, facts, opened }: Pick<Drawing, 'source' | 'facts' | 'opened'>,
  isDrafted: boolean,
  told: Chosen | null,
): SeenNow {
  const { identity } = source
  const { name, origin } = facts
  const state = opened?.state ?? null
  const version = state?.read.version ?? facts.version
  const chosen = useMemo(() => chosenOf(told, state), [told, state])
  return useMemo(
    () => ({ identity, name, origin, version, isDrafted, chosen }),
    [identity, name, origin, version, isDrafted, chosen],
  )
}

function useSteadyGoTo(goTo: GoTo | undefined): GoTo | null {
  const held = useRef(goTo)
  if (held.current?.turn !== goTo?.turn) held.current = goTo
  return held.current ?? null
}

function useStandsAtLines(way: Way, goTo: GoTo | null, isOver: boolean): void {
  const seen = useRef<object | null>(null)
  const { toldAsText, turnTo } = way
  const isDrawn = !drawsText(way)
  useEffect(() => {
    if (goTo === null || seen.current === goTo.turn || toldAsText !== 'yes' || isOver) return
    seen.current = goTo.turn
    if (isDrawn) turnTo(AS_TEXT)
  }, [goTo, toldAsText, turnTo, isDrawn, isOver])
}

function chosenOf(told: Chosen | null, state: OpenedFile['state'] | null): SeenNow['chosen'] {
  if (told?.lines === undefined || state === null) return told && { ...told, isDrafted: false }
  const [stored, shown] = [state.read.content, shownContent(state)]
  if (typeof stored !== 'string' || typeof shown !== 'string') return { ...told, isDrafted: false }
  return { ...told, ...storedLines(stored, shown, told.lines) }
}

function useChoice(id: number, { nowKey }: Way) {
  const of = `${String(id)} ${nowKey ?? ''}`
  const [held, hold] = useState<Readonly<{ of: string; chosen: Chosen | null }>>({
    of,
    chosen: null,
  })
  const choose = useCallback((chosen: Chosen | null): void => hold({ of, chosen }), [of])
  return { told: held.of === of ? held.chosen : null, choose }
}

type BodyProps = Drawing &
  Readonly<{
    given: FileViewGiven
    asWritten: FileDraftPort | null
    offer: ViewOffer
    maxBytes: number
    content: FileOnShow['content']
    isOver: boolean
    needText: () => void
  }>

function Body(props: BodyProps) {
  const { way, facts, given, asWritten, offer, maxBytes, content, isReadWhole, isOver, needText } =
    props
  const { now } = way
  const keep = useKeepWords()
  if (now.kind === 'ask') return <AskWay ways={way.ways.filter(({ key }) => isAsked(now, key))} />
  if (now.kind === 'none' || way.isHeldBack)
    return <NotOpened way={way} facts={facts} maxBytes={maxBytes} />
  if (isReadWhole && isOver)
    return (
      <p role="status">
        {`这个文件有 ${sizeWords(facts.bytes)}，超过预览的上限 ${sizeWords(maxBytes)}${keep}`}
      </p>
    )
  if (isReadWhole && content.kind === 'opening') return <LoadingState label="正在读文件…" />
  if (isReadWhole && content.kind === 'failed') return <p role="status">{content.reason}</p>
  return now.kind === 'text' ? (
    <DraftedText {...given} />
  ) : (
    <DrawnView
      view={now.view}
      offer={offer}
      given={given}
      readOnly={asWritten}
      needText={needText}
    />
  )
}

function Notice({
  file,
  opened,
  facts,
  way,
  isEdited,
  isDrafted,
}: Pick<Drawing, 'file' | 'opened' | 'facts' | 'way'> &
  Readonly<{ isEdited: boolean; isDrafted: boolean }>) {
  const heard: FileNote | null =
    opened !== null
      ? noteOf(opened, facts, isEdited)
      : facts.doubt === undefined
        ? null
        : { text: facts.doubt, tone: 'neutral' }
  const ofWay = wayNoteOf(way, { name: facts.name, isDrafted, isEdited })
  if (heard !== null && (isUrgent(heard) || ofWay?.isAhead !== true))
    return (
      <FileNotice
        file={file}
        note={heard}
        state={opened?.state ?? null}
        showsOverlaps={!drawsText(way)}
      />
    )
  return ofWay === null ? null : (
    <InlineNotice tone={ofWay.tone} role="status" {...(ofWay.action && { action: ofWay.action })}>
      <p>{ofWay.text}</p>
    </InlineNotice>
  )
}

const drawsText = ({ now }: Way): boolean =>
  now.kind === 'text' || (now.kind === 'view' && now.view.item === TEXT)

const isAsked = (now: Extract<Way['now'], { kind: 'ask' }>, key: string): boolean =>
  now.among.some(({ by, id }) => `${by} ${id}` === key)

export function FileView({
  source: asked,
  openWeb,
  moved,
  actions,
  ask,
  point,
  goTo,
  host = NO_HOST,
  maxBytes = VIEW_MAX_BYTES,
  desk: lent,
  offer = officialOffer,
  asleep,
}: FileViewProps) {
  const [desk] = useState(() => lent ?? new FileDesk())
  const { file, id } = useOpenFile(asked, { desk, moved, maxBytes })
  const { source, content } = useSyncExternalStore(file.watch, file.read)
  const facts = useSyncExternalStore(source.watch, source.facts)
  const places = useSyncExternalStore(desk.marks.watch, desk.marks.read)
  const { said, follow } = useFollow(source, openWeb)
  const bar = useRef<HTMLDivElement>(null)
  const [tools, setTools] = useState<HTMLElement | null>(null)
  const opened = content.kind === 'open' ? content : null
  const shown = { source, facts, file, opened }
  const isKept = places.has(source.identity)
  const way = useWay({ id, source, facts, opened, desk, isKept, offer, maxBytes, asleep })
  const isDrafted = (opened !== null && opened.state.kind !== 'clean') || isKept
  const { ownsSave, setOwnsSave, isUndrawn, needText } = useSaidByView(id, way)
  const { told, choose } = useChoice(id, way)
  const seen = useSeenNow(shown, isDrafted, told)
  const isResting = useSight(desk, bar, seen)
  const { isReadWhole, isOver } = useReading(shown, way, {
    isResting,
    maxBytes,
    isUndrawn,
  })
  const lines = useSteadyGoTo(goTo)
  useStandsAtLines(way, lines, isOver)
  const isEdited = opened !== null && editsOf(way) && !isUndecodable(shownContent(opened.state))
  useSavable(desk, file, bar, isEdited)
  const drawing = { ...shown, id, way, isReadWhole }
  const isTypedIn = isEdited && accessOf(opened, facts).isEditable
  const lending = {
    isTypedIn,
    host,
    follow,
    ownsSave: setOwnsSave,
    choose,
    goTo: lines,
  }
  const { given, asWritten } = useGiven(drawing, lending)
  return (
    <>
      <FileBar
        bar={bar}
        facts={facts}
        status={isEdited ? statusOf(opened.state, places.get(source.identity)) : null}
        setTools={setTools}
        openWith={<OpenWith ways={way.ways} now={way.nowKey} />}
        actions={ownsSave ? null : actions}
        point={point && <PointButton onPoint={() => point({ ...seen, chosen: null })} />}
        keeping={isEdited ? <KeepingPlace file={file} opened={opened} facts={facts} /> : null}
      />
      {isResting ? null : <Notice {...shown} way={way} isEdited={isEdited} isDrafted={isDrafted} />}
      {point === undefined || seen.chosen === null || isResting ? null : (
        <PointBeside bar={bar} chosen={seen.chosen} onPoint={() => point(seen)} />
      )}
      {ask === undefined ? null : <div className="omne-file-asked">{ask}</div>}
      {said === null ? null : <p role="status">{said}</p>}
      <OriginalKeptContext.Provider value={actions !== undefined}>
        <PreviewOwnsSaveContext.Provider value={setOwnsSave}>
          <PreviewBarContext.Provider value={tools}>
            <HeldReading version={opened?.state.read.content ?? null} isResting={isResting}>
              {isResting ? null : (
                <Body
                  key={id}
                  {...drawing}
                  given={given}
                  asWritten={asWritten}
                  offer={offer}
                  maxBytes={maxBytes}
                  content={content}
                  isOver={isOver}
                  needText={needText}
                />
              )}
            </HeldReading>
          </PreviewBarContext.Provider>
        </PreviewOwnsSaveContext.Provider>
      </OriginalKeptContext.Provider>
    </>
  )
}
