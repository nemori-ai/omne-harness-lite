import {
  AS_TEXT,
  contentOf,
  sameView,
  viewKeysOf,
  type FileSource,
  type SourceRead,
  type ViewName,
} from '@omne-harness/file-view-contract'
import { InlineNotice, LoadingState, RetryIcon, useSizeFactor } from '@omne-harness/ui-kit'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { FileViewHost } from '../host.ts'
import { compareWay } from '../model/compare-way.ts'
import { FileDesk } from '../model/file-desk.ts'
import { sizeWords } from '../model/size-words.ts'
import { offeredOf, type ViewOffer, type WayToDraw } from '../model/view-offer.ts'
import type { FileViewGiven, SeenFile } from '../view-point.ts'
import { CompareText } from './compare-text.tsx'
import { VIEW_MAX_BYTES } from './file-view.tsx'
import { knownByName, UNKNOWN_TYPE } from './given-to-view.ts'
import { officialOffer } from './official-views.tsx'
import { OpenWith, type WayOffered } from './open-with.tsx'
import { PreviewBarContext, PreviewTools } from './preview-tools.tsx'

/** Two versions of one file. Null is a side that has no such file. */
export type ComparedFiles = Readonly<{
  name: string
  before: FileSource | null
  after: FileSource | null
}>

export type FileCompareProps = ComparedFiles &
  Readonly<{ host?: FileViewHost; desk?: FileDesk; offer?: ViewOffer; maxBytes?: number }>

type Side = Readonly<{ source: FileSource; bytes: Uint8Array }> | null
type Both =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'failed'; reason: string }>
  | Readonly<{ kind: 'read'; before: Side; after: Side }>

const BESIDE_FROM = 768
const NOTHING = new Uint8Array()
const NO_HOST: FileViewHost = {}
const keyOf = ({ by, id }: ViewName): string => `${by} ${id}`
const ignore = (): void => undefined
const FAILED: Readonly<Record<Exclude<SourceRead['kind'], 'read' | 'unreadable'>, string>> = {
  changed: '它刚刚又变了',
  gone: '那一版的内容已经清掉了',
}

function useBoth({ before, after }: ComparedFiles, isWanted: boolean): readonly [Both, () => void] {
  const [both, setBoth] = useState<Both>({ kind: 'reading' })
  const [turn, again] = useState(0)
  useEffect(() => {
    if (!isWanted) return undefined
    let isLive = true
    setBoth({ kind: 'reading' })
    const read = async (source: FileSource | null): Promise<Side> => {
      if (source === null) return null
      const answer = await source.read()
      if (answer.kind === 'read') return { source, bytes: answer.bytes }
      throw new Error(answer.kind === 'unreadable' ? answer.reason : FAILED[answer.kind])
    }
    void Promise.all([read(before), read(after)]).then(
      ([one, other]) => isLive && setBoth({ kind: 'read', before: one, after: other }),
      (failed: unknown) =>
        isLive &&
        setBoth({ kind: 'failed', reason: failed instanceof Error ? failed.message : '' }),
    )
    return () => void (isLive = false)
  }, [before, after, isWanted, turn])
  return [both, () => again(count => count + 1)]
}

function useIsWide(): readonly [React.RefObject<HTMLDivElement | null>, boolean] {
  const place = useRef<HTMLDivElement>(null)
  const [isWide, setWide] = useState(false)
  const factor = useSizeFactor()
  useEffect(() => {
    if (place.current === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width > 0) setWide(width >= BESIDE_FROM * factor)
    })
    observer.observe(place.current)
    return () => observer.disconnect()
  }, [factor])
  return [place, isWide]
}

function seenOf(source: FileSource): SeenFile {
  const { name, origin, bytes, version, scriptsOpen, mediaType } = source.facts()
  const type = knownByName(name) ?? mediaType ?? UNKNOWN_TYPE
  return { identity: source.identity, name, origin, bytes, version, scriptsOpen, mediaType: type }
}

function Apart({
  sides,
  view,
  offer,
  host,
}: Readonly<{
  sides: readonly Readonly<{ label: string; absent: string; side: Side }>[]
  view: WayToDraw
  offer: ViewOffer
  host: FileViewHost
}>) {
  return sides.map(({ label, absent, side }) => (
    <Pane key={label} label={label}>
      {side === null ? (
        <p role="status">{absent}</p>
      ) : (
        <Drawn view={view} offer={offer} host={host} side={side} before={null} />
      )}
    </Pane>
  ))
}

function Pane({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const id = useId()
  return (
    <section className="omne-compare-side" aria-labelledby={id}>
      <h5 id={id}>{label}</h5>
      {children}
    </section>
  )
}

function Drawn({
  view,
  offer,
  host,
  side,
  before,
}: Readonly<{
  view: WayToDraw
  offer: ViewOffer
  host: FileViewHost
  side: NonNullable<Side>
  before: Side
}>) {
  const place = useRef<string | null>(null)
  const given = useMemo((): FileViewGiven => {
    const { source, bytes } = side
    const isWhole = view.item.reads !== 'parts'
    return {
      file: seenOf(source),
      before: before && { file: seenOf(before.source), bytes: isWhole ? before.bytes : null },
      bytes: isWhole ? bytes : null,
      read: range => source.read(range),
      draft: null,
      Tools: PreviewTools,
      place: {
        get was() {
          return place.current
        },
        keep: at => void (place.current = at),
      },
      ownsSave: ignore,
      follow: ignore,
      choose: ignore,
      goTo: null,
      host,
    }
  }, [view, side, before, host])
  return offer.draw(view, given, () => <p role="status">这一版画不出来。</p>)
}

/** The change between two versions of a file: as one text where it is text, else in a way that can draw it. */
export function FileCompare({
  host = NO_HOST,
  desk: lent,
  offer = officialOffer,
  maxBytes = VIEW_MAX_BYTES,
  ...two
}: FileCompareProps) {
  const { name, before, after } = two
  const [desk] = useState(() => lent ?? new FileDesk())
  const [tools, setTools] = useState<HTMLElement | null>(null)
  const [place, isWide] = useIsWide()
  const bytes = Math.max(before?.facts().bytes ?? 0, after?.facts().bytes ?? 0)
  const isOver = bytes > maxBytes
  const [both, readAgain] = useBoth(two, !isOver)
  const mediaType = (after ?? before)?.facts().mediaType
  const keys = useMemo(
    () => viewKeysOf({ name, ...(mediaType !== undefined && { mediaType }) }),
    [name, mediaType],
  )
  const offered = useSyncExternalStore(offer.watch, () => offer.on(keys))
  const { ways } = useMemo(() => offeredOf(offered, keys), [offered, keys])
  const [picked, setPicked] = useState<ViewName | null>(() => desk.comparePicks.of({ name }))
  const texts = useMemo(() => {
    if (both.kind !== 'read') return null
    const [one, other] = [both.before, both.after].map(side => contentOf(side?.bytes ?? NOTHING))
    return typeof one === 'string' && typeof other === 'string' && !`${one}${other}`.includes('\0')
      ? { before: one, after: other }
      : null
  }, [both])

  const pick = (view: ViewName) => (): void => {
    desk.comparePicks.keep({ name }, new Set(ways.map(({ key }) => key)), view)
    setPicked(view)
  }
  const way = compareWay(ways, { picked, areTexts: texts !== null })
  const others: readonly WayOffered[] = [
    ...(texts === null ? [] : [{ key: 'text', title: '加的与删的', pick: pick(AS_TEXT) }]),
    ...ways
      .filter(view => !sameView(view, AS_TEXT))
      .map(view => ({ key: keyOf(view), title: view.title, pick: pick(view) })),
  ]
  const nowKey = way.kind === 'text' ? 'text' : way.kind === 'none' ? null : keyOf(way.view)

  function body(): ReactNode {
    if (isOver)
      return (
        <p role="status">{`它有 ${sizeWords(bytes)}，超过能比较的上限 ${sizeWords(maxBytes)}。`}</p>
      )
    if (both.kind === 'reading') return <LoadingState label="正在读前后两版…" />
    if (both.kind === 'failed')
      return (
        <InlineNotice
          tone="neutral"
          role="status"
          action={{ label: '再读一次', icon: RetryIcon, onClick: readAgain }}
        >
          <p>
            {both.reason === '' ? '现在读不到前后两版。' : `现在读不到前后两版：${both.reason}。`}
          </p>
        </InlineNotice>
      )
    if (way.kind === 'none') return <p role="status">这种文件看不出改了哪里，只知道它换过了。</p>
    if (way.kind === 'text')
      return texts && <CompareText {...texts} name={name} language="" isBeside={isWide} />
    if (way.kind === 'one' && both.after !== null)
      return (
        <Drawn view={way.view} offer={offer} host={host} side={both.after} before={both.before} />
      )
    return (
      <div className="omne-compare-apart" data-beside={isWide || undefined}>
        <Apart
          sides={[
            { label: '之前', absent: '之前没有', side: both.before },
            { label: '之后', absent: '已删除', side: both.after },
          ]}
          view={way.view}
          offer={offer}
          host={host}
        />
      </div>
    )
  }

  return (
    <div ref={place} className="omne-compare-file">
      <div className="omne-compare-head">
        {before === null || after === null ? (
          <p>{before === null ? '之前没有这个文件，整份都是新加的。' : '这个文件整份删掉了。'}</p>
        ) : null}
        <div ref={setTools} className="omne-preview-actions" />
        <OpenWith ways={others} now={nowKey} label="换一种样子比较" />
      </div>
      <PreviewBarContext.Provider value={tools}>{body()}</PreviewBarContext.Provider>
    </div>
  )
}
