import { Button } from '@omne-harness/ui-kit'
import type { AttachedEntry } from '@omne-harness/shell-contract'
import {
  createContext,
  useContext,
  useMemo,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import type { HistoryEntry } from '../model/content.ts'
import type { BlockSource } from '../model/conversation.ts'
import {
  deliveredFiles,
  requestedPreviews,
  visibleFile,
  previewLink,
  type DeliveredFile,
  type PreviewTarget,
} from '../model/file-preview.ts'
import { SideFrameContext } from './side-frame.tsx'

export const PREVIEW_TAB = 'session.preview'
export type WebPreviewProps = Readonly<{ url: string; scope: string }>
export type PreviewActions = Readonly<{
  openFile: (source: BlockSource) => void
  openLink: (href: string) => boolean
}>
export const PreviewContext = createContext<PreviewActions | null>(null)

export function PreviewBoundary({
  scope,
  session,
  entries,
  openedThrough,
  readThrough,
  renderFile,
  webPreview,
  children,
}: Readonly<{
  scope: string | undefined
  session: string | null
  entries: readonly HistoryEntry[]
  openedThrough: string | null
  readThrough: string | null
  renderFile: (source: BlockSource, openWeb: (url: string) => void) => ReactNode
  webPreview?: (props: WebPreviewProps) => ReactNode
  children: (entry: AttachedEntry | undefined) => ReactNode
}>) {
  const frame = useContext(SideFrameContext)
  const [target, setTarget] = useState<PreviewTarget | null>(null)
  const [lastFile, setLastFile] = useState<DeliveredFile | null>(null)
  const files = useMemo(() => deliveredFiles(entries), [entries])
  const select = (target: PreviewTarget): void => {
    setTarget(target)
    if (target.kind === 'file') setLastFile(target.file)
    frame?.reveal(PREVIEW_TAB, false)
  }
  const consumed = useRef<string | null>(null)
  useEffect(() => {
    if (openedThrough == null || readThrough == null) return
    const next = requestedPreviews(entries, consumed.current ?? openedThrough, readThrough).at(-1)
    consumed.current = readThrough
    if (next !== undefined) {
      setTarget({ kind: 'file', file: next })
      setLastFile(next)
      frame?.reveal(PREVIEW_TAB, false)
    }
  }, [entries, openedThrough, readThrough, frame])
  const actions: PreviewActions = {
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
  }
  const render = (): ReactNode => {
    if (target === null) return null
    switch (target.kind) {
      case 'file':
        return renderFile(target.file.source, url => {
          actions.openLink(url)
        })
      case 'web':
        return (
          <>
            {lastFile === null ? null : (
              <Button variant="ghost" onClick={() => select({ kind: 'file', file: lastFile })}>
                返回报告
              </Button>
            )}
            {webPreview === undefined || scope === undefined || session === null ? (
              <p role="status">当前客户端没有网页预览入口。</p>
            ) : (
              webPreview({ url: target.url, scope: JSON.stringify([scope, session]) })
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
    target === null
      ? undefined
      : {
          id: PREVIEW_TAB,
          label: target.kind === 'web' ? '网页' : '文件',
          node: render(),
        }
  return <PreviewContext.Provider value={actions}>{children(entry)}</PreviewContext.Provider>
}
