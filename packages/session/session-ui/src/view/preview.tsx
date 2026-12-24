import { BackIcon, Button, LoadingState } from '@omne-harness/ui-kit'
import type { AttachedEntry } from '@omne-harness/shell-contract'
import {
  createContext,
  useContext,
  useLayoutEffect,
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
  mergedFiles,
  requestedPreviews,
  visibleFile,
  previewLink,
  type PreviewTarget,
  linkPlan,
  type DeliveredFile,
  type ListedFiles,
  type Missing,
} from '../model/file-preview.ts'
import {
  EMPTY_PREVIEWS,
  closePreview,
  navigatePreview,
  openPreview,
  settlePreview,
  previewKey,
  previewTitle,
  type PreviewTab,
} from '../model/preview-tabs.ts'
import { PreviewTabStrip } from './preview-tab-strip.tsx'
import { SideFrameContext, type SideFrame } from './side-frame.tsx'

export const PREVIEW_TAB = 'session.preview'

const NO_FILES: readonly DeliveredFile[] = []

const MISSING: Readonly<Record<Exclude<Missing, 'reading'>, (label: string) => string>> = {
  none: label => `当前会话没有已交付的「${label}」。文件地址不能授予读取权限。`,
  several: label => `「${label}」在这个会话里交付过几个版本，从「打开文件或网页」里挑一个。`,
  unknown: label => `现在读不到这个会话交付了哪些文件，没法打开「${label}」。稍后再试。`,
}
export type WebPreviewProps = Readonly<{
  url: string
  scope: string
  onNavigate?: (url: string) => void
}>
export type PreviewActions = Readonly<{
  files: readonly DeliveredFile[]
  listing: Listing
  openWeb: (url: string) => boolean
  openFile: (source: BlockSource) => void
  openLink: (href: string) => boolean
  /** Reads again what the session delivered; the picker asks when it opens. */
  refresh: () => void
  opener: RefObject<HTMLButtonElement | null>
}>
export const PreviewContext = createContext<PreviewActions | null>(null)

/** Whether a file is the one a message and block name. */
const has =
  (source: Readonly<{ message: string; block: string }>) =>
  (file: DeliveredFile): boolean =>
    file.source.message === source.message && file.source.block === source.block

/** How a web page is drawn in a pane: by the host's view, scoped to this session; or a line where there is none. */
function webPane(
  webPreview: ((props: WebPreviewProps) => ReactNode) | undefined,
  scope: string | undefined,
  session: string | null,
) {
  return (url: string, onNavigate: (url: string) => void): ReactNode =>
    webPreview === undefined || scope === undefined || session === null ? (
      <p role="status">这里打不开网页预览。</p>
    ) : (
      webPreview({ url, scope: JSON.stringify([scope, session]), onNavigate })
    )
}

function PreviewPanes({
  render,
  ...strip
}: Parameters<typeof PreviewTabStrip>[0] & { readonly render: (tab: PreviewTab) => ReactNode }) {
  const { id, state } = strip
  return (
    <div className="omne-preview-tabs">
      <PreviewTabStrip {...strip} />
      {state.tabs.map((tab, index) => (
        <div
          key={tab.key}
          id={`${id}-pane-${index}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${index}`}
          hidden={tab.key !== state.active}
          className="omne-preview-pane"
          data-preview-kind={tab.target.kind}
        >
          {tab.target.kind !== 'web' || tab.key === state.active ? render(tab) : null}
        </div>
      ))}
    </div>
  )
}

type ListFiles = () => Promise<ListedFiles>
export type Listing = 'local' | 'reading' | 'listed' | 'unknown'

/** What the server last listed with what has arrived since. `read` asks it, one call at a time; null: it cannot say. */
function useDeliveredFiles(entries: readonly HistoryEntry[], listFiles: ListFiles | undefined) {
  const [listed, setListed] = useState<readonly DeliveredFile[]>(NO_FILES)
  const [listing, setListing] = useState<Listing>('local')
  const files = useMemo(() => mergedFiles(listed, deliveredFiles(entries)), [listed, entries])
  const live = useRef(true)
  const asking = useRef<Promise<readonly DeliveredFile[] | null> | null>(null)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const ask = async (): Promise<readonly DeliveredFile[] | null> => {
    const got =
      listFiles === undefined ? 'refused' : await listFiles().catch(() => 'unavailable' as const)
    if (!live.current) return null
    if (got === 'refused') return deliveredFiles(entries)
    setListing(got === 'unavailable' ? 'unknown' : 'listed')
    if (got === 'unavailable') return null
    setListed(got)
    return mergedFiles(got, deliveredFiles(entries))
  }
  const read = (): Promise<readonly DeliveredFile[] | null> => {
    if (asking.current !== null) return asking.current
    setListing(was => (was === 'listed' ? was : 'reading'))
    const call = ask().finally(() => {
      asking.current = null
    })
    asking.current = call
    return call
  }
  return { files, listing, read, live }
}

/** The side pane lent to the previews: shown for them, and given back as it was once the last one closes. */
function useSidePane(frame: SideFrame | null) {
  const before = useRef<Parameters<SideFrame['restore']>[0] | null>(null)
  return {
    show(): void {
      if (frame === null) return
      before.current ??= { shown: frame.shown, chosen: frame.chosen }
      frame.reveal(PREVIEW_TAB, false)
    },
    giveBack(): void {
      if (before.current !== null) frame?.restore(before.current)
      before.current = null
    },
  }
}

type Acts = Pick<PreviewActions, 'openWeb' | 'openFile' | 'openLink' | 'refresh'>

/** Every text of the transcript reads these: a new object each render would draw all of it again on each frame. */
function useSteady(
  acts: Acts,
  { files, listing, opener }: Omit<PreviewActions, keyof Acts>,
): PreviewActions {
  const latest = useRef(acts)
  useLayoutEffect(() => {
    latest.current = acts
  })
  return useMemo(
    () => ({
      files,
      listing,
      openWeb: url => latest.current.openWeb(url),
      openFile: source => latest.current.openFile(source),
      openLink: href => latest.current.openLink(href),
      refresh: () => latest.current.refresh(),
      opener,
    }),
    [files, listing, opener],
  )
}

export function PreviewBoundary({
  scope,
  session,
  entries,
  openedThrough,
  readThrough,
  renderFile,
  renderTitle,
  webPreview,
  listFiles,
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
  listFiles?: ListFiles | undefined
  children: (entry: AttachedEntry | undefined) => ReactNode
}>) {
  const tabId = useId()
  const frame = useContext(SideFrameContext)
  const [previews, setPreviews] = useState(EMPTY_PREVIEWS)
  const { files, listing, read, live } = useDeliveredFiles(entries, listFiles)
  const asks = listFiles !== undefined
  const opener = useRef<HTMLButtonElement>(null)
  const { show, giveBack } = useSidePane(frame)
  const shut = (key: string): void => {
    const next = closePreview(previews, key)
    setPreviews(next)
    if (next.active === null) giveBack()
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
  const acts = {
    openWeb: (url: string): boolean => {
      const target = previewLink(url, [])
      if (target?.kind !== 'web' || scope === undefined || session === null) return false
      select(target)
      return true
    },
    openFile: (source: BlockSource): void => {
      const file = files.find(has(source)) ?? visibleFile(entries, source)
      if (file !== undefined) select({ kind: 'file', file })
    },
    openLink: (href: string): boolean => follow(href, null),
    refresh: (): void => void read(),
  }
  const actions = useSteady(acts, { files, listing, opener })
  const follow = (href: string, from: string | null): boolean => {
    const plan = scope === undefined || session === null ? null : linkPlan(href, files, asks)
    if (plan === null) return false
    if (plan.kind === 'open') {
      select(plan.target, from)
      return true
    }
    const waiting: PreviewTarget = { kind: 'missing', label: plan.label, why: 'reading' }
    select(waiting, from)
    void read().then(whole => {
      const found = whole === null ? null : previewLink(href, whole)
      const target = found ?? { kind: 'missing', label: plan.label, why: 'unknown' }
      if (live.current) setPreviews(state => settlePreview(state, previewKey(waiting), target))
    })
    return true
  }
  const web = webPane(webPreview, scope, session)
  const titleOf = (tab: PreviewTab): ReactNode =>
    tab.target.kind === 'file' && renderTitle !== undefined
      ? renderTitle(tab.target.file.source, previewTitle(tab))
      : previewTitle(tab)
  const render = (tab: PreviewTab): ReactNode => {
    const target = tab.target
    const lastFile = previews.tabs.find(item => item.key === tab.from)
    switch (target.kind) {
      case 'file':
        return renderFile(
          target.file.source,
          url => void follow(url, tab.key),
          files.some(has(target.file.source)),
        )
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
            {web(target.url, url => setPreviews(state => navigatePreview(state, tab.key, url)))}
          </>
        )
      case 'missing':
        return target.why === 'reading' ? (
          <LoadingState label={`正在找「${target.label}」…`} />
        ) : (
          <p role="status">{MISSING[target.why](target.label)}</p>
        )
    }
  }
  const entry: AttachedEntry | undefined =
    previews.active === null
      ? undefined
      : {
          id: PREVIEW_TAB,
          label: '预览',
          fills: true,
          node: (
            <PreviewPanes
              id={tabId}
              state={previews}
              title={titleOf}
              choose={key => setPreviews(state => ({ ...state, active: key }))}
              close={shut}
              opener={opener}
              render={render}
            />
          ),
        }
  return <PreviewContext.Provider value={actions}>{children(entry)}</PreviewContext.Provider>
}
