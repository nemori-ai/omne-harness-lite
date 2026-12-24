import type { FileSource } from '@omne-harness/file-view-contract'
import { InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { FileViewHost } from '../host.ts'
import { isFileLink } from '../model/preview-document.ts'
import { sizeWords } from '../model/size-words.ts'
import { readVersion, type WholeFile } from '../model/whole-file.ts'
import { KEEP, NoPreview } from './fallback-preview.tsx'
import { HeldReading } from './held-reading.tsx'
import { OriginalKeptContext, PreviewBarContext, PreviewOwnsSaveContext } from './preview-tools.tsx'
import { previewerOf } from './previewers.ts'

export const VIEW_MAX_BYTES = 64 * 1024 * 1024
const UNKNOWN_TYPE = 'application/octet-stream'

/** A file to show, with what its owner offers for it whatever its kind. */
export type ShownFile = Readonly<{
  source: FileSource
  openWeb?: ((url: string) => void) | undefined
  /** Drawn at the end of the bar, such as a way to keep the original. */
  actions?: ReactNode
}>

export type FileViewProps = ShownFile & Readonly<{ host?: FileViewHost; maxBytes?: number }>

type Shown = Readonly<{ bytes: Uint8Array | null; failure: string | null }>

/** What was read last stays until the version there is now is read. A failed read is tried again at the next news. */
function useVersion(source: FileSource, version: string | null): Shown {
  const [shown, setShown] = useState<Shown>({ bytes: null, failure: null })
  useEffect(() => {
    if (version === null) return undefined
    let [live, failed, news] = [true, false, 0]
    const read = async (): Promise<void> => {
      const before = news
      failed = false
      const answer = await readVersion(source, version).catch((): WholeFile => ({
        kind: 'failed',
        reason: '文件无法解码。',
      }))
      if (!live) return
      failed = answer.kind === 'failed'
      if (source.facts().version !== version) return
      setShown(({ bytes }) =>
        answer.kind === 'read'
          ? { bytes: answer.bytes, failure: null }
          : { bytes, failure: answer.reason },
      )
      if (failed && news !== before) await read()
    }
    const stop = source.watch(() => {
      news += 1
      if (failed) void read()
    })
    void read()
    return () => {
      live = false
      stop()
    }
  }, [source, version])
  return shown
}

const notReadNow = (reason: string): string => `没有读到现在的内容：${reason.replace(/。$/u, '')}。`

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

/** One file, drawn by the view of its kind. Mount it anew for another source. */
export function FileView({
  source,
  openWeb,
  actions,
  host = {},
  maxBytes = VIEW_MAX_BYTES,
}: FileViewProps) {
  const facts = useSyncExternalStore(source.watch, source.facts)
  const chosen = previewerOf(facts.mediaType ?? UNKNOWN_TYPE, facts.bytes, facts.name)
  const over = facts.bytes > maxBytes
  const keeps = actions !== undefined
  const { bytes, failure } = useVersion(source, chosen === undefined || over ? null : facts.version)
  const { said, follow } = useFollow(source, openWeb)
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const [ownsSave, setOwnsSave] = useState(false)
  const doubt = facts.doubt ?? (bytes === null || failure === null ? null : notReadNow(failure))
  const body = (): ReactNode => {
    if (chosen === undefined) return <NoPreview />
    if (over)
      return (
        <p role="status">
          {`这个文件有 ${sizeWords(facts.bytes)}，超过预览的上限 ${sizeWords(maxBytes)}${keeps ? KEEP : '。'}`}
        </p>
      )
    if (bytes === null)
      return failure === null ? (
        <LoadingState label="正在读文件…" />
      ) : (
        <p role="status">{failure}</p>
      )
    const { view: View, opening } = chosen.previewer
    return (
      <Suspense fallback={<LoadingState label={opening ?? '正在读文件…'} />}>
        <View
          source={source}
          facts={facts}
          bytes={bytes}
          mediaType={chosen.mediaType}
          follow={follow}
          host={host}
        />
      </Suspense>
    )
  }
  return (
    <>
      <div className="omne-preview-bar">
        <p className="omne-preview-name" title={`${facts.name} · ${facts.origin}`}>
          <strong>{facts.name}</strong>
          <span>{facts.origin}</span>
        </p>
        <div ref={setBar} className="omne-preview-actions" />
        {ownsSave ? null : actions}
      </div>
      {doubt === null ? null : (
        <InlineNotice tone="neutral" role="status">
          <p>{doubt}</p>
        </InlineNotice>
      )}
      {said === null ? null : <p role="status">{said}</p>}
      <OriginalKeptContext.Provider value={keeps}>
        <PreviewOwnsSaveContext.Provider value={setOwnsSave}>
          <PreviewBarContext.Provider value={bar}>
            <HeldReading version={bytes}>{body()}</HeldReading>
          </PreviewBarContext.Provider>
        </PreviewOwnsSaveContext.Provider>
      </OriginalKeptContext.Provider>
    </>
  )
}
