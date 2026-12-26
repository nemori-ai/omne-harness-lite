import {
  Button,
  DirectorySearch,
  EmptyState,
  FolderIcon,
  InlineNotice,
  LoadingState,
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { isIn, movedTo, type Move } from '../model/change-names.ts'
import { directoryOf, ROOT } from '../model/file-identity.ts'
import { moveDrafts, type DraftMarks } from '../model/file-drafts.ts'
import type { FileReads } from '../model/file-reads.ts'
import { FileSearch } from '../model/file-search.ts'
import { FileTree, rootsOf, type FileRoot } from '../model/file-tree.ts'
import type { FreshMarks } from '../model/fresh-marks.ts'
import type { FileOpener, OpenedFile } from '../model/open-file.ts'
import type { WatchInstance } from '../model/shared-watch.ts'
import { TreeActs, type Acted, type Asked } from '../model/tree-acts.ts'
import type { TreeMemory } from '../model/tree-memory.ts'
import type { TreeWrites } from '../model/tree-writes.ts'
import type { WatchedInstance } from '../model/file-watch.ts'
import { NO_RECORD } from '../model/words.ts'
import { workspaceFiles } from '../parts.ts'
import type { Attached, AttachedReader } from '../ports.ts'
import { FileFoundView, foundRows, nextRow, rowId, type FoundRow } from './file-found-view.tsx'
import { FileTreeView, type OpenedAt, type Revealed } from './file-tree-view.tsx'
import { MovePanel } from './move-panel.tsx'
import { MakeButton, SAID_ID, type RowDoing } from './row-acts.tsx'
import { StaleNotice } from './stale-notice.tsx'
import { useSeen } from './use-seen.ts'

const SEARCH_AFTER_MS = 200

export type FilesKit = Readonly<{
  reads: FileReads
  changes: TreeWrites
  watch: WatchInstance
  open: FileOpener
  drafts: DraftMarks
  fresh: FreshMarks
  memory: TreeMemory
}>

/** The kit beside one session. */
type Kit = Omit<FilesKit, 'open'> &
  Readonly<{ open: (root: FileRoot, path: string, several: boolean) => Promise<OpenedFile> }>
type At = Readonly<{ tenant: WatchedInstance['tenant']; session: string }>

/** The files of what a session works in: its tree, and what is looked for in it. */
export function FilesTab({
  kit,
  attached,
  scope,
  tenant,
  session,
}: At & Readonly<{ kit: FilesKit; attached: AttachedReader; scope: string }>) {
  const subscribe = useCallback(
    (listener: () => void) => attached.subscribe(scope, session, listener),
    [attached, scope, session],
  )
  const now = useSyncExternalStore(subscribe, () => attached.read(scope, session))
  const beside = useMemo(
    () => ({
      ...kit,
      open: (root: FileRoot, path: string, several: boolean) =>
        kit.open(root, path, several, { scope, session }),
    }),
    [kit, scope, session],
  )
  return (
    <section className="workspace-files" {...workspaceFiles.props} aria-label="工作区里的文件">
      <Now now={now} kit={beside} tenant={tenant} choose={() => attached.choose(scope, session)} />
    </section>
  )
}

function Now({
  now,
  kit,
  tenant,
  choose,
}: Readonly<{ now: Attached; kit: Kit; tenant: At['tenant']; choose: () => true | string }>) {
  switch (now.kind) {
    case 'unread':
      return <LoadingState label="正在读这个会话的工作区…" />
    case 'unreadable':
      return (
        <InlineNotice tone="caution" detail={now.reason}>
          <p>现在读不到这个会话挂着哪个工作区。</p>
        </InlineNotice>
      )
    case 'none':
    case 'emptied':
      return <NoWorkspace choose={choose} />
    case 'attached':
      return <AttachedFiles now={now} kit={kit} tenant={tenant} />
  }
}

function NoWorkspace({ choose }: Readonly<{ choose: () => true | string }>) {
  const [why, setWhy] = useState<string | null>(null)
  const ask = () => {
    const can = choose()
    setWhy(can === true ? null : can)
  }
  return (
    <>
      <EmptyState
        icon={FolderIcon}
        title="这个会话没有挂工作区。"
        hint="挂上一个，这里就是它的文件。"
        action={<Button onClick={ask}>选工作区</Button>}
      />
      {why !== null ? (
        <InlineNotice tone="neutral">
          <p>现在选不了：{why}。</p>
        </InlineNotice>
      ) : null}
    </>
  )
}

function AttachedFiles({
  now,
  kit,
  tenant,
}: Readonly<{
  now: Extract<Attached, { kind: 'attached' }>
  kit: Kit
  tenant: At['tenant']
}>) {
  const { through, places } = now
  const roots = useMemo(() => rootsOf(tenant, places), [tenant, places])
  const title = through === null ? null : (through.title ?? '一份 DRB')
  if (through !== null && through.unusable !== null)
    return (
      <InlineNotice tone="caution">
        <p>
          {title}用不了：{through.unusable}。
        </p>
      </InlineNotice>
    )
  if (roots.length === 0)
    return <EmptyState icon={FolderIcon} title={`${title ?? '这个会话'}里没有工作区。`} />
  return (
    <Files
      key={JSON.stringify(roots.map(({ key, shut, writable }) => [key, shut, writable]))}
      kit={kit}
      roots={roots}
      through={title}
    />
  )
}

/** The one workspace of a session has its line above the tree; several are the first rows of the tree. */
function WorkspaceLine({
  roots,
  through,
  doing,
}: Readonly<{ roots: readonly FileRoot[]; through: string | null; doing: RowDoing }>) {
  const [only, ...others] = roots
  const several = only === undefined || others.length > 0
  const name = several ? through : only.name
  if (name === null) return null
  const said = several
    ? ['DRB']
    : [through === null ? '工作区' : `在 ${through} 里`, ...(only.writable ? [] : ['只读'])]
  return (
    <p className="workspace-files-of">
      <FolderIcon aria-hidden />
      <strong>{name}</strong>
      <span className="workspace-file-aside">{said.join(' · ')}</span>
      {!several && doing.acts.isOffered(only) ? (
        <MakeButton root={only} path={only.path} doing={doing} />
      ) : null}
    </p>
  )
}

/** Why the rows of a workspace that can only be read have nothing to do on them. */
function OnlyRead({ roots }: Readonly<{ roots: readonly FileRoot[] }>) {
  const read = roots.filter(({ writable, shut }) => !writable && shut === null)
  if (read.length === 0) return null
  const which = roots.length === 1 ? '它' : ` ${read.map(({ name }) => name).join('、')}`
  return (
    <p className="workspace-file-of">
      {`这个会话只能读${which}，不能在里面新建、改名、移动和删除。`}
    </p>
  )
}

/** What a person does in the tree, and where the tree stands after it. */
function useDoing(
  { changes, reads }: Pick<Kit, 'changes' | 'reads'>,
  tree: FileTree,
  show: Readonly<{
    reveal: (to: Revealed) => void
    select: (at: OpenedAt) => void
    moved: (root: FileRoot, move: Move) => void
  }>,
): RowDoing & Readonly<{ askAgain: () => Promise<void> }> {
  const [acts] = useState(() => new TreeActs(changes, reads))
  useSyncExternalStore(acts.told.subscribe, acts.told.count)
  const goTo = (id: string) =>
    show.reveal({ id: id === tree.top ? null : id, near: true, takesFocus: true })
  function leave({ root, path }: Asked): void {
    tree.makeNowhere()
    goTo(tree.idOf(root, path))
  }

  async function settled(work: () => Promise<Acted | null>): Promise<void> {
    const { asked } = acts
    const next = asked?.kind === 'remove' ? tree.nextWithout(asked.root, asked.path) : null
    const acted = await work()
    if (acted === null) {
      if (asked === null) return
      tree.readAgain(asked.root)
      if (acts.asked === null) leave(asked)
      return
    }
    tree.makeNowhere()
    const { kind, root, path, move } = acted
    if (move !== null) {
      tree.follow(root, move)
      show.moved(root, move)
    }
    tree.readAgain(root)
    if (kind === 'remove') {
      if (next !== null) goTo(next)
    } else if (root.path === ROOT || isIn(path, root.path)) {
      show.select({ root: root.key, path })
      tree.reveal(root, directoryOf(path))
      goTo(tree.idOf(root, path))
    }
  }
  return {
    acts,
    ask(kind, root, path, entry) {
      acts.ask(kind, root, path, entry)
      if (kind === 'make') show.reveal({ id: tree.makeIn(root, path), near: true })
      else tree.makeNowhere()
    },
    go: () => settled(acts.go),
    cancel() {
      const { asked } = acts
      acts.cancel()
      if (asked !== null && acts.asked === null) leave(asked)
    },
    askAgain: () => settled(acts.askAgain),
  }
}

function Files({
  kit,
  roots,
  through,
}: Readonly<{ kit: Kit; roots: readonly FileRoot[]; through: string | null }>) {
  const { reads, watch, drafts, memory } = kit
  const [tree] = useState(() => new FileTree(kit, roots))
  const [search] = useState(() => new FileSearch(reads, roots))
  const [asked, setAsked] = useState('')
  const [reveal, setReveal] = useState<Revealed | null>(null)
  const {
    press: open,
    opening,
    selected,
    select,
    said,
    follow,
  } = useOpening(kit.open, roots.length > 1)
  const [element, seen] = useSeen()
  const moved = useCallback(
    (root: FileRoot, move: Move): void => {
      follow(root, move)
      moveDrafts(drafts, root.at, move)
    },
    [follow, drafts],
  )
  const doing = useDoing(kit, tree, { reveal: setReveal, select, moved })
  const { acts } = doing
  useEffect(() => {
    if (!seen) return undefined
    const stops = [tree.watch(watch, moved), search.watch(watch)]
    return () => stops.forEach(stop => stop())
  }, [tree, search, watch, seen, moved])
  const behind = useSyncExternalStore(tree.told.subscribe, () => tree.behind)
  const hasGap = useSyncExternalStore(tree.told.subscribe, () => tree.hasGap)

  const { shut = null, was = null } = roots.length === 1 ? (roots[0] ?? {}) : {}
  const revealed = useCallback(() => setReveal(null), [])
  const show = (root: FileRoot, path: string): void => {
    setAsked('')
    setReveal({ id: tree.reveal(root, path) })
  }
  return (
    <div ref={element} className="workspace-files-of-session">
      <WorkspaceLine roots={roots} through={through} doing={doing} />
      {shut === null ? (
        <>
          <OnlyRead roots={roots} />
          <StaleNotice why={behind} />
          {hasGap ? (
            <InlineNotice tone="neutral" dismissLabel="收掉" onDismiss={() => tree.putGapAway()}>
              <p>{NO_RECORD}</p>
            </InlineNotice>
          ) : null}
          {said === null ? null : (
            <InlineNotice tone="caution">
              <p>{said}</p>
            </InlineNotice>
          )}
          {acts.asked?.kind === 'move' ? <MovePanel asked={acts.asked} doing={doing} /> : null}
          {acts.said === null ? null : (
            <InlineNotice
              tone={acts.said.again ? 'unknown' : 'caution'}
              {...(acts.said.again && {
                action: { label: '再问一次', onClick: () => void doing.askAgain() },
              })}
            >
              <p id={SAID_ID}>{acts.said.text}</p>
            </InlineNotice>
          )}
          <Finding
            search={search}
            asked={asked}
            several={roots.length > 1}
            onAsk={setAsked}
            onOpen={open}
            onShow={show}
          />
          {asked.trim() === '' ? (
            <FileTreeView
              tree={tree}
              drafts={drafts}
              memory={memory}
              selected={selected}
              opening={opening}
              reveal={reveal}
              onRevealed={revealed}
              onOpen={open}
              doing={doing}
            />
          ) : null}
        </>
      ) : (
        <InlineNotice tone="caution">
          <p>{`现在看不了它的文件：${shut}。${was === null ? '' : `它在 ${was}。`}`}</p>
        </InlineNotice>
      )}
    </div>
  )
}

function useOpening(opener: Kit['open'], several: boolean) {
  const [opening, setOpening] = useState<OpenedAt | null>(null)
  const [selected, setSelected] = useState<OpenedAt | null>(null)
  const [said, say] = useState<string | null>(null)
  const press = useCallback(
    (root: FileRoot, path: string): void => {
      const at = { root: root.key, path }
      setOpening(at)
      say(null)
      void opener(root, path, several).then(opened => {
        if (opened.kind === 'overtaken') return
        setOpening(null)
        if (opened.kind === 'opened') setSelected(at)
        else say(`打不开 ${path}：${opened.reason}。`)
      })
    },
    [opener, several],
  )
  const follow = useCallback((root: FileRoot, move: Move): void => {
    setSelected(at => {
      const to = at === null || at.root !== root.key ? null : movedTo(at.path, move)
      return to === null ? at : { root: root.key, path: to }
    })
  }, [])
  return { press, opening, selected, select: setSelected, said, follow }
}

/** The field above the tree. The focus stays in it: the arrows move through what was found, Enter opens it. */
function Finding({
  search,
  asked,
  several,
  onAsk,
  onOpen,
  onShow,
}: Readonly<{
  search: FileSearch
  asked: string
  several: boolean
  onAsk: (asked: string) => void
  onOpen: (root: FileRoot, path: string) => void
  onShow: (root: FileRoot, path: string) => void
}>) {
  const list = useId()
  const found = useSyncExternalStore(search.told.subscribe, () => search.found)
  const rows = useMemo(() => foundRows(found), [found])
  const [active, setActive] = useState(-1)
  const standing = asked.trim() !== ''
  useEffect(() => {
    setActive(-1)
    if (!standing) return search.ask('')
    const timer = setTimeout(() => search.ask(asked), SEARCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [search, asked, standing])
  useEffect(() => () => search.ask(''), [search])

  const press = (row: FoundRow | undefined): void => {
    if (row === undefined || row.kind === 'heading') return
    const { root, path, kind } = row.file
    if (kind === 'directory') onShow(root, path)
    else onOpen(root, path)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || !standing) return
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : null
    if (by !== null) setActive(nextRow(rows, active, by))
    else if (event.key === 'Enter') press(rows[active === -1 ? nextRow(rows, -1, 1) : active])
    else if (event.key === 'Escape') onAsk('')
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const more = useCallback(() => search.readMore(), [search])
  return (
    <>
      <DirectorySearch
        label="按名字或内容找"
        clearLabel="不找了"
        value={asked}
        onChange={onAsk}
        input={{
          role: 'combobox',
          'aria-expanded': standing,
          'aria-controls': list,
          'aria-autocomplete': 'list',
          'aria-activedescendant': active === -1 ? undefined : rowId(list, active),
          onKeyDown,
        }}
      />
      {standing ? (
        <FileFoundView
          list={list}
          found={found}
          rows={rows}
          active={active}
          several={several}
          onPress={press}
          onMore={more}
          onEverything={() => search.ask(asked, true)}
        />
      ) : null}
    </>
  )
}
