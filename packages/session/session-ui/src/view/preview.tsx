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
  linkPlan,
  type DeliveredFile,
  type ListedFiles,
  type LinkTarget,
  type Missing,
  type MissingTarget,
} from '../model/file-preview.ts'
import {
  EMPTY_PREVIEWS,
  closePreview,
  movePreview,
  navigatePreview,
  openPreview,
  settlePreview,
  previewKey,
  previewTitle,
  type PreviewTab,
  type PreviewTarget,
} from '../model/preview-tabs.ts'
import {
  isSurface,
  type FileSources,
  type FileViewer,
  type PreviewDoor,
  type Previewed,
  type PreviewFile,
  type SeenFile,
} from '../model/preview-files.ts'
import { PreviewTabStrip } from './preview-tab-strip.tsx'
import { FileTitle, SurfaceTitle } from './file-title.tsx'
import { CloseQuestion, useTabDrafts, type AskedToClose } from './tab-drafts.tsx'
import { LookingDesk } from '../model/looking-at.ts'
import type { SaidMention } from '../model/said-mentions.ts'
import { useAim } from './aimed-file.tsx'
import { LookingContext } from './looking-chip.tsx'
import { PointingContext } from './mention-picker.tsx'
import { pointedFile } from '../model/pointed-file.ts'
import { SideFrameContext, type SideFrame } from './side-frame.tsx'

export const PREVIEW_TAB = 'session.preview'

const NO_FILES: readonly DeliveredFile[] = []

const MISSING: Readonly<Record<Exclude<Missing, 'reading'>, (label: string) => string>> = {
  none: label => `当前会话没有已交付的「${label}」。文件地址不能授予读取权限。`,
  several: label => `「${label}」在这个会话里交付过几个版本，从「打开文件或网页」里挑一个。`,
  'no-source': () => '此文件没有可用的预览。',
  unknown: label => `现在读不到这个会话交付了哪些文件，没法打开「${label}」。稍后再试。`,
}
const LEADS_NOWHERE = { kind: 'missing', reason: '这个链接没有指到一个文件。' } as const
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
  showPointed: (mention: SaidMention) => void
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
  asked,
  ...strip
}: Parameters<typeof PreviewTabStrip>[0] &
  Readonly<{ render: (tab: PreviewTab) => ReactNode; asked: AskedToClose | null }>) {
  const { id, state } = strip
  return (
    <div className="omne-preview-tabs">
      <PreviewTabStrip {...strip} />
      {asked === null ? null : <CloseQuestion {...asked} />}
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

type Acts = Pick<PreviewActions, 'openWeb' | 'openFile' | 'openLink' | 'refresh' | 'showPointed'>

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
      showPointed: mention => latest.current.showPointed(mention),
      opener,
    }),
    [files, listing, opener],
  )
}

function fileTarget(
  file: DeliveredFile,
  delivered: boolean,
  { sources, scope }: Readonly<{ sources: FileSources | undefined; scope: string | undefined }>,
  follow: (href: string, from: string) => boolean,
): PreviewTarget {
  const none = { kind: 'missing', label: file.name, why: 'no-source' } as const
  if (sources === undefined || scope === undefined) return none
  const made = sources.of({
    tenant: scope,
    content: file.source.content,
    delivered,
    openBeside: async href => (follow(href, key) ? { kind: 'opened' } : LEADS_NOWHERE),
  })
  if (made === null) return none
  const target = { kind: 'file', file: made } as const
  const key = previewKey(target)
  return target
}

function BackTo({ go, children }: Readonly<{ go: () => void; children: ReactNode }>) {
  return (
    <Button variant="ghost" className="omne-preview-back" onClick={go}>
      <BackIcon aria-hidden="true" />
      回到 {children}
    </Button>
  )
}

function NotFound({ target }: Readonly<{ target: MissingTarget }>) {
  return target.why === 'reading' ? (
    <LoadingState label={`正在找「${target.label}」…`} />
  ) : (
    <p role="status">{MISSING[target.why](target.label)}</p>
  )
}

const previewEntry = (node: ReactNode): AttachedEntry => ({
  id: PREVIEW_TAB,
  label: '预览',
  fills: true,
  node,
})

function useDoor(door: PreviewDoor | undefined, open: (shown: Previewed) => void): void {
  const latest = useRef(open)
  useLayoutEffect(() => {
    latest.current = open
  })
  useEffect(() => door?.attach(shown => latest.current(shown)), [door])
}

function Looking({
  previews: { tabs, active },
  viewer,
  children,
}: Readonly<{
  previews: typeof EMPTY_PREVIEWS
  viewer: FileViewer | undefined
  children: ReactNode
}>) {
  const [desk] = useState(() => new LookingDesk())
  const target = tabs.find(({ key }) => key === active)?.target
  const shown =
    target?.kind === 'file' ? target.file : target?.kind === 'surface' ? target.surface : null
  useEffect(() => desk.show(shown, viewer), [desk, shown, viewer])
  useEffect(() => () => desk.close(), [desk])
  const pointing = useContext(PointingContext)?.desk
  useEffect(() => pointing?.follow(() => desk.pointed()), [pointing, desk])
  return <LookingContext value={desk}>{children}</LookingContext>
}

function usePointAt() {
  const pointing = useContext(PointingContext)
  return (file: PreviewFile) => {
    if (pointing === null || (file.mention?.() ?? null) === null) return undefined
    return (seen: SeenFile): void => {
      const named = file.mention?.() ?? null
      if (named !== null) pointing.point([pointedFile(named, seen)])
    }
  }
}

type BoundaryProps = Readonly<{
  scope: string | undefined
  session: string | null
  entries: readonly HistoryEntry[]
  openedThrough: string | null
  readThrough: string | null
  sources?: FileSources | undefined
  viewer?: FileViewer | undefined
  door?: PreviewDoor | undefined
  webPreview?: (props: WebPreviewProps) => ReactNode
  listFiles?: ListFiles | undefined
  children: (entry: AttachedEntry | undefined) => ReactNode
}>

export function PreviewBoundary({
  scope,
  session,
  entries,
  openedThrough,
  readThrough,
  sources,
  viewer,
  door,
  webPreview,
  listFiles,
  children,
}: BoundaryProps) {
  const tabId = useId()
  const frame = useContext(SideFrameContext)
  const [previews, setPreviews] = useState(EMPTY_PREVIEWS)
  const { files, listing, read, live } = useDeliveredFiles(entries, listFiles)
  const opener = useRef<HTMLButtonElement>(null)
  const web = webPane(webPreview, scope, session)
  const { show, giveBack } = useSidePane(frame)
  const { drafts, asked, close, ask } = useTabDrafts(viewer, previews.tabs, key => shut(key))
  const shut = (key: string): void => {
    ask(null)
    const next = closePreview(previews, key)
    setPreviews(next)
    if (next.active === null) giveBack()
  }
  const { aimAt, aimed, openedPlain } = useAim()
  const select = (target: PreviewTarget, from: string | null = null): void => {
    if (target.kind === 'file') openedPlain(target.file)
    setPreviews(state => openPreview(state, target, from))
    show()
  }
  const fileTab = (file: DeliveredFile, delivered: boolean): PreviewTarget =>
    fileTarget(file, delivered, { sources, scope }, (href, from) => latest.current(href, from))
  const tabOf = (target: LinkTarget): PreviewTarget =>
    target.kind === 'file' ? fileTab(target.file, true) : target
  const consumed = useRef<string | null>(null)
  useEffect(() => {
    if (openedThrough == null || readThrough == null) return
    const next = requestedPreviews(entries, consumed.current ?? openedThrough, readThrough).at(-1)
    consumed.current = readThrough
    if (next !== undefined) select(fileTab(next, true))
  }, [entries, openedThrough, readThrough, frame])
  const acts = {
    openWeb: (url: string): boolean => {
      const target = previewLink(url, [])
      if (target?.kind !== 'web' || scope === undefined || session === null) return false
      select(target)
      return true
    },
    openFile: (source: BlockSource): void => {
      const delivered = files.find(has(source))
      const file = delivered ?? visibleFile(entries, source)
      if (file !== undefined) select(fileTab(file, delivered !== undefined))
    },
    openLink: (href: string): boolean => follow(href, null),
    refresh: (): void => void read(),
    showPointed: aimAt,
  }
  const actions = useSteady(acts, { files, listing, opener })
  const follow = (href: string, from: string | null): boolean => {
    const plan =
      scope === undefined || session === null
        ? null
        : linkPlan(href, files, listFiles !== undefined)
    if (plan === null) return false
    if (plan.kind === 'open') {
      select(tabOf(plan.target), from)
      return true
    }
    const waiting: PreviewTarget = { kind: 'missing', label: plan.label, why: 'reading' }
    select(waiting, from)
    void read().then(whole => {
      if (!live.current) return
      const found = whole === null ? null : previewLink(href, whole)
      const target = tabOf(found ?? { kind: 'missing', label: plan.label, why: 'unknown' })
      setPreviews(state => settlePreview(state, previewKey(waiting), target))
    })
    return true
  }
  const pointAt = usePointAt()
  const latest = useRef(follow)
  useLayoutEffect(() => {
    latest.current = follow
  })
  const taking = scope !== undefined && session !== null
  useDoor(taking ? door : undefined, shown =>
    select(isSurface(shown) ? { kind: 'surface', surface: shown } : { kind: 'file', file: shown }),
  )
  const titleOf = (tab: PreviewTab): ReactNode =>
    tab.target.kind === 'file' ? (
      <FileTitle source={tab.target.file.source} tabs={previews.tabs} />
    ) : tab.target.kind === 'surface' ? (
      <SurfaceTitle surface={tab.target.surface} tabs={previews.tabs} />
    ) : (
      previewTitle(tab)
    )
  const render = (tab: PreviewTab): ReactNode => {
    const { target } = tab
    if (target.kind === 'missing') return <NotFound target={target} />
    if (target.kind === 'surface') return target.surface.draw()
    if (target.kind === 'file')
      return viewer === undefined ? (
        <p role="status">这里打不开文件预览。</p>
      ) : (
        viewer.draw({
          ...target.file,
          openWeb: url => void follow(url, tab.key),
          ...aimed(target.file),
          point: pointAt(target.file),
          moved: to => setPreviews(state => movePreview(state, tab.key, to)),
        })
      )
    const from = previews.tabs.find(item => item.key === tab.from)
    return (
      <>
        {from === undefined ? null : (
          <BackTo go={() => setPreviews(state => ({ ...state, active: from.key }))}>
            {titleOf(from)}
          </BackTo>
        )}
        {web(target.url, url => setPreviews(state => navigatePreview(state, tab.key, url)))}
      </>
    )
  }
  const entry =
    previews.active === null
      ? undefined
      : previewEntry(
          <PreviewPanes
            id={tabId}
            state={previews}
            title={titleOf}
            choose={key => setPreviews(state => ({ ...state, active: key }))}
            close={close}
            drafts={drafts}
            asked={asked}
            opener={opener}
            render={render}
          />,
        )
  return (
    <PreviewContext value={actions}>
      <Looking previews={previews} viewer={viewer} children={children(entry)} />
    </PreviewContext>
  )
}
