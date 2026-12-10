import { BackIcon, Button } from '@omne-harness/ui-kit'
import type { AttachedEntry } from '@omne-harness/shell-contract'
import {
  createContext,
  useContext,
  useMemo,
  useState,
  useEffect,
  useRef,
  useId,
  type ReactNode,
  type RefObject,
} from 'react'
import type { HistoryEntry } from '../model/content.ts'
import type { BlockSource } from '../model/conversation.ts'
import {
  deliveredFiles,
  requestedPreviews,
  visibleFile,
  previewLink,
  type PreviewTarget,
  type DeliveredFile,
} from '../model/file-preview.ts'
import {
  EMPTY_PREVIEWS,
  closePreview,
  navigatePreview,
  openPreview,
  previewTitle,
  type PreviewTab,
} from '../model/preview-tabs.ts'
import { PreviewTabStrip } from './preview-tab-strip.tsx'
import { SideFrameContext, type SideFrame } from './side-frame.tsx'

export const PREVIEW_TAB = 'session.preview'
export type WebPreviewProps = Readonly<{
  url: string
  scope: string
  onNavigate?: (url: string) => void
}>
export type PreviewActions = Readonly<{
  files: readonly DeliveredFile[]
  openWeb: (url: string) => boolean
  openFile: (source: BlockSource) => void
  openLink: (href: string) => boolean
  opener: RefObject<HTMLButtonElement | null>
}>
export const PreviewContext = createContext<PreviewActions | null>(null)

/** Whether the agent delivered this file: it is among the files of its messages. */
const has = (files: readonly DeliveredFile[], { file }: { file: DeliveredFile }): boolean =>
  files.some(
    one => one.source.message === file.source.message && one.source.block === file.source.block,
  )

export function PreviewBoundary({
  scope,
  session,
  entries,
  openedThrough,
  readThrough,
  renderFile,
  renderTitle,
  webPreview,
  children,
}: Readonly<{
  scope: string | undefined
  session: string | null
  entries: readonly HistoryEntry[]
  openedThrough: string | null
  readThrough: string | null
  renderFile: (source: BlockSource, openWeb: (url: string) => void, delivered: boolean) => ReactNode
  renderTitle?: (source: BlockSource, fallback: string) => ReactNode
  webPreview?: (props: WebPreviewProps) => ReactNode
  children: (entry: AttachedEntry | undefined) => ReactNode
}>) {
  const tabId = useId()
  const frame = useContext(SideFrameContext)
  const [previews, setPreviews] = useState(EMPTY_PREVIEWS)
  const files = useMemo(() => deliveredFiles(entries), [entries])
  const opener = useRef<HTMLButtonElement>(null)
  const before = useRef<Parameters<SideFrame['restore']>[0] | null>(null)
  const show = (): void => {
    if (frame === null) return
    before.current ??= { shown: frame.shown, chosen: frame.chosen }
    frame.reveal(PREVIEW_TAB, false)
  }
  const shut = (key: string): void => {
    const next = closePreview(previews, key)
    setPreviews(next)
    if (next.active === null && before.current !== null) frame?.restore(before.current)
    if (next.active === null) before.current = null
  }
  const select = (target: PreviewTarget, from: string | null = null): void => {
    setPreviews(state => openPreview(state, target, from))
    show()
  }
  const consumed = useRef<string | null>(null)
  useEffect(() => {
    if (openedThrough == null || readThrough == null) return
    const next = requestedPreviews(entries, consumed.current ?? openedThrough, readThrough).at(-1)
    consumed.current = readThrough
    if (next !== undefined) {
      setPreviews(state => openPreview(state, { kind: 'file', file: next }))
      show()
    }
  }, [entries, openedThrough, readThrough, frame])
  const actions: PreviewActions = {
    files,
    openWeb: url => {
      const target = previewLink(url, [])
      if (target?.kind !== 'web' || scope === undefined || session === null) return false
      select(target)
      return true
    },
    openFile: source => {
      const file = visibleFile(entries, source)
      if (file !== undefined) select({ kind: 'file', file })
    },
    openLink: href => {
      const next = previewLink(href, files)
      if (next === null || scope === undefined || session === null) return false
      select(next)
      return true
    },
    opener,
  }
  const openFrom = (from: string, href: string): void => {
    const next = previewLink(href, files)
    if (next !== null && scope !== undefined && session !== null) select(next, from)
  }
  const titleOf = (tab: PreviewTab): ReactNode =>
    tab.target.kind === 'file' && renderTitle !== undefined
      ? renderTitle(tab.target.file.source, previewTitle(tab))
      : previewTitle(tab)
  const render = (tab: PreviewTab): ReactNode => {
    const target = tab.target
    const lastFile = previews.tabs.find(item => item.key === tab.from)
    switch (target.kind) {
      case 'file':
        return renderFile(target.file.source, url => openFrom(tab.key, url), has(files, target))
      case 'web':
        return (
          <>
            {lastFile === undefined ? null : (
              <Button
                variant="ghost"
                className="omne-preview-back"
                onClick={() => setPreviews(state => ({ ...state, active: lastFile.key }))}
              >
                <BackIcon aria-hidden="true" />
                回到 {titleOf(lastFile)}
              </Button>
            )}
            {webPreview === undefined || scope === undefined || session === null ? (
              <p role="status">这里打不开网页预览。</p>
            ) : (
              webPreview({
                url: target.url,
                scope: JSON.stringify([scope, session]),
                onNavigate: url => setPreviews(state => navigatePreview(state, tab.key, url)),
              })
            )}
          </>
        )
      case 'missing':
        return (
          <p role="status">当前会话没有已交付的「{target.label}」。文件地址不能授予读取权限。</p>
        )
    }
  }
  const entry: AttachedEntry | undefined =
    previews.active === null
      ? undefined
      : {
          id: PREVIEW_TAB,
          label: '预览',
          node: (
            <div className="omne-preview-tabs">
              <PreviewTabStrip
                id={tabId}
                state={previews}
                title={titleOf}
                choose={key => setPreviews(state => ({ ...state, active: key }))}
                close={shut}
                opener={opener}
              />
              {previews.tabs.map((tab, index) => (
                <div
                  key={tab.key}
                  id={`${tabId}-pane-${index}`}
                  role="tabpanel"
                  aria-labelledby={`${tabId}-tab-${index}`}
                  hidden={tab.key !== previews.active}
                  className="omne-preview-pane"
                  data-preview-kind={tab.target.kind}
                >
                  {tab.target.kind !== 'web' || tab.key === previews.active ? render(tab) : null}
                </div>
              ))}
            </div>
          ),
        }
  return <PreviewContext.Provider value={actions}>{children(entry)}</PreviewContext.Provider>
}
