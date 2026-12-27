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
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { isIn, movedTo, type Move } from '../model/change-names.ts'
import { tooManyWords, unreadableWords } from '../model/convention-words.ts'
import type { ConventionHere, DirectoryConventions } from '../model/directory-conventions.ts'
import type { DirectoryOpener } from '../model/open-directory.ts'
import type { DraftKeeping } from '../model/draft-keeping.ts'
import { directoryOf, ROOT } from '../model/file-identity.ts'
import type { DraftMarks } from '../model/file-drafts.ts'
import type { FileReads } from '../model/file-reads.ts'
import { asideText } from '../model/file-saving.ts'
import { FileSearch } from '../model/file-search.ts'
import { FileTree, rootsOf, type FileRoot } from '../model/file-tree.ts'
import type { FileTrails } from '../model/file-trails.ts'
import type { FreshMarks } from '../model/fresh-marks.ts'
import type { FileOpener, OpenedFile } from '../model/open-file.ts'
import type { ShownInTree } from '../model/shown-in-tree.ts'
import type { WatchInstance } from '../model/shared-watch.ts'
import { actedBy, TreeActs, type Acted, type Asked } from '../model/tree-acts.ts'
import { isSameInstance, type Doubt, type TreeDoubts } from '../model/tree-doubts.ts'
import type { TreeMemory } from '../model/tree-memory.ts'
import type { TreeWrites } from '../model/tree-writes.ts'
import type { WatchedInstance } from '../model/file-watch.ts'
import { NO_RECORD, notOpenedWords } from '../model/words.ts'
import { workspaceFiles } from '../parts.ts'
import type { Attached, AttachedReader } from '../ports.ts'
import { WithChanges, type ChangesKit } from './changes-view.tsx'
import { FileFoundView, foundRows, nextRow, rowId, type FoundRow } from './file-found-view.tsx'
import { FileTreeView, type OpenedAt, type Revealed } from './file-tree-view.tsx'
import { MovePanel } from './move-panel.tsx'
import { ConventionContext, ConventionMark, useConvention } from './convention-mark.tsx'
import { MakeButton, SAID_ID, ConventionMenu, type RowDoing } from './row-acts.tsx'
import { StaleNotice } from './stale-notice.tsx'
import { useSeen } from './use-seen.ts'

const SEARCH_AFTER_MS = 200

export type FilesKit = Readonly<{
  reads: FileReads
  changes: TreeWrites
  doubts: TreeDoubts
  watch: WatchInstance
  trails: FileTrails
  open: FileOpener
  drafts: DraftMarks
  keeping: DraftKeeping
  fresh: FreshMarks
  memory: TreeMemory
  shown: ShownInTree
  conventions: DirectoryConventions
  openDirectory: DirectoryOpener
  changed: ChangesKit | null
}>

type Kit = Omit<FilesKit, 'open' | 'openDirectory'> &
  Readonly<{
    scope: string
    session: string
    open: (
      root: FileRoot,
      path: string,
      several: boolean,
      apart: string | null,
    ) => Promise<OpenedFile>
    openDirectory: (root: FileRoot, here: ConventionHere, several: boolean) => boolean
  }>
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
      scope,
      session,
      open: (root: FileRoot, path: string, several: boolean, apart: string | null) =>
        kit.open(root, path, several, { scope, session }, apart),
      openDirectory: (root: FileRoot, here: ConventionHere, several: boolean) =>
        kit.openDirectory(root, here, several, { scope, session }),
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
    <WithChanges kit={kit.changed} roots={roots} scope={kit.scope} session={kit.session}>
      <Files
        key={JSON.stringify(roots.map(({ key, shut, writable }) => [key, shut, writable]))}
        kit={kit}
        roots={roots}
        through={title}
      />
    </WithChanges>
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
  const convention = useConvention(
    several || only.shut !== null ? null : { root: only, path: only.path },
  )
  if (name === null) return null
  const said = several
    ? ['DRB']
    : [through === null ? '工作区' : `在 ${through} 里`, ...(only.writable ? [] : ['只读'])]
  return (
    <div className="workspace-files-of">
      <FolderIcon aria-hidden />
      <strong>{name}</strong>
      <span className="workspace-file-aside">{said.join(' · ')}</span>
      {convention === null ? null : <ConventionMark convention={convention} />}
      <span className="workspace-files-of-acts">
        <ConventionMenu convention={convention} name={name} />
        {!several && doing.acts.isOffered(only) ? (
          <MakeButton root={only} path={only.path} doing={doing} />
        ) : null}
      </span>
    </div>
  )
}

function useLooking({ conventions, watch }: Kit, tree: FileTree, isSeen: boolean): void {
  useEffect(() => {
    if (!isSeen) return undefined
    const stops = tree.roots.flatMap(root => {
      if (root.shut !== null) return []
      const looking = conventions.look(root.at)
      const look = (): void => looking.at(tree.openDirectories(root))
      look()
      const told = tree.told.subscribe(look)
      const heard = watch(root.at, {
        heard: () => void conventions.readAgain(root.at),
        behind: () => undefined,
      })
      return [told, heard, looking.stop]
    })
    return () => stops.forEach(stop => stop())
  }, [conventions, watch, tree, isSeen])
}

function Unreadable({
  conventions,
  roots,
}: Readonly<{ conventions: DirectoryConventions; roots: readonly FileRoot[] }>) {
  useSyncExternalStore(conventions.told.subscribe, conventions.told.count)
  return roots.flatMap(({ key, at, name }) => {
    const { unreadable, untold } = conventions.of(at)
    if (unreadable === null && untold === 0) return []
    const words = unreadable === null ? tooManyWords(untold) : unreadableWords(unreadable)
    const detail = unreadable?.kind === 'unreadable' ? { detail: unreadable.reason } : {}
    return [
      <InlineNotice key={key} tone="caution" {...detail}>
        <p>{`${roots.length > 1 ? `${name} 的 ` : ''}${words}`}</p>
      </InlineNotice>,
    ]
  })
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
  kit: Pick<Kit, 'changes' | 'reads' | 'drafts' | 'doubts' | 'trails'>,
  tree: FileTree,
  show: Readonly<{ reveal: (to: Revealed) => void; select: (at: OpenedAt) => void }>,
): RowDoing & Readonly<{ askAgain: (doubt: Doubt) => Promise<void> }> {
  const [acts] = useState(() => new TreeActs(kit))
  useSyncExternalStore(acts.told.subscribe, acts.told.count)
  const goTo = (id: string) =>
    show.reveal({ id: id === tree.top ? null : id, near: true, takesFocus: true })
  function leave({ root, path }: Asked): void {
    tree.makeNowhere()
    goTo(tree.idOf(root, path))
  }
  function follow({ root, move }: Acted): void {
    if (move !== null) {
      tree.follow(root, move)
      void kit.trails.said(root.at, move)
    }
    tree.readAgain(root)
  }

  async function go(): Promise<void> {
    const { asked } = acts
    const next = asked?.kind === 'remove' ? tree.nextWithout(asked.root, asked.path) : null
    const acted = await acts.go()
    if (acted === null) {
      if (asked === null) return
      tree.readAgain(asked.root)
      if (acts.asked === null) leave(asked)
      return
    }
    tree.makeNowhere()
    follow(acted)
    const { kind, root, path } = acted
    if (kind === 'remove') {
      if (next !== null) goTo(next)
    } else if (hasIn(root, path)) {
      show.select({ root: root.key, path, apart: null })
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
    go,
    cancel() {
      const { asked } = acts
      acts.cancel()
      if (asked !== null && acts.asked === null) leave(asked)
    },
    // The person may be at something else by now, and is left there.
    async askAgain({ key, doing }) {
      const isDone = await acts.doubts.askAgain(key)
      for (const root of tree.roots.filter(({ at }) => isSameInstance(at, doing.at)))
        if (isDone) follow(actedBy(root, doing))
        else tree.readAgain(root)
    },
  }
}

function Files({
  kit,
  roots,
  through,
}: Readonly<{ kit: Kit; roots: readonly FileRoot[]; through: string | null }>) {
  const { reads, watch, trails, drafts, memory } = kit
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
  const doing = useDoing(kit, tree, { reveal: setReveal, select })
  const { acts } = doing
  useEffect(() => {
    if (!seen) return undefined
    const stops = [tree.watch(watch), search.watch(watch)]
    return () => stops.forEach(stop => stop())
  }, [tree, search, watch, seen])
  useFollowing(trails, roots, follow)
  useLooking(kit, tree, seen)
  const { conventions, openDirectory } = kit
  const seenAs = useMemo(
    () => ({
      conventions,
      open: (root: FileRoot, here: ConventionHere) =>
        void openDirectory(root, here, roots.length > 1),
      readAside: (at: WatchedInstance, id: string) => asideText(reads, at, id),
    }),
    [conventions, openDirectory, reads, roots],
  )
  const behind = useSyncExternalStore(tree.told.subscribe, () => tree.behind)
  const hasGap = useSyncExternalStore(tree.told.subscribe, () => tree.hasGap)

  const { shut = null, was = null } = roots.length === 1 ? (roots[0] ?? {}) : {}
  const revealed = useCallback(() => setReveal(null), [])
  const show = (root: FileRoot, path: string): void => {
    setAsked('')
    setReveal({ id: tree.reveal(root, path) })
  }
  useShown(kit, roots, (root, path) => {
    setAsked('')
    const id = tree.reveal(root, path)
    setReveal({ id: id === tree.top ? null : id, takesFocus: 'always' })
  })
  return (
    <ConventionContext.Provider value={seenAs}>
      <div ref={element} className="workspace-files-of-session">
        <WorkspaceLine roots={roots} through={through} doing={doing} />
        {shut === null ? (
          <>
            <OnlyRead roots={roots} />
            <StaleNotice why={behind} />
            <Unreadable conventions={conventions} roots={roots} />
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
              <InlineNotice tone="caution">
                <p id={SAID_ID}>{acts.said}</p>
              </InlineNotice>
            )}
            <Doubts doubts={acts.doubts} roots={roots} doing={doing} />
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
    </ConventionContext.Provider>
  )
}

const hasIn = (root: FileRoot, path: string): boolean => root.path === ROOT || isIn(path, root.path)

function useShown(
  { shown, session }: Pick<Kit, 'shown' | 'session'>,
  roots: readonly FileRoot[],
  show: (root: FileRoot, path: string) => void,
): void {
  const latest = useRef({ roots, show })
  latest.current = { roots, show }
  useEffect(() => {
    const look = (): void => {
      const file = shown.take(session)
      if (file === null) return
      const root = latest.current.roots.find(
        each => isSameInstance(each.at, file.at) && hasIn(each, file.path),
      )
      if (root !== undefined) latest.current.show(root, file.path)
    }
    look()
    return shown.told.subscribe(look)
  }, [shown, session])
}

function Doubts({
  doubts,
  roots,
  doing,
}: Readonly<{
  doubts: TreeDoubts
  roots: readonly FileRoot[]
  doing: ReturnType<typeof useDoing>
}>) {
  const all = useSyncExternalStore(doubts.told.subscribe, doubts.all)
  return all
    .filter(doubt => roots.some(({ at }) => isSameInstance(at, doubt.doing.at)))
    .map(doubt =>
      doubt.id === null ? (
        <InlineNotice
          key={doubt.key}
          tone="caution"
          dismissLabel="收掉"
          onDismiss={() => doubts.putAway(doubt.key)}
        >
          <p>{doubt.text}</p>
        </InlineNotice>
      ) : (
        <InlineNotice
          key={doubt.key}
          tone="unknown"
          action={{ label: '再问一次', onClick: () => void doing.askAgain(doubt) }}
        >
          <p>{doubt.text}</p>
        </InlineNotice>
      ),
    )
}

function useFollowing(
  trails: FileTrails,
  roots: readonly FileRoot[],
  follow: (root: FileRoot, move: Move) => void,
): void {
  useEffect(() => {
    const counts = new Map(roots.map(root => [root, trails.count(root.at)]))
    return trails.subscribe(() => {
      for (const [root, count] of counts) {
        for (const step of trails.since(root.at, count))
          if (step.kind === 'moved' && !step.isPast) follow(root, step)
        counts.set(root, trails.count(root.at))
      }
    })
  }, [trails, roots, follow])
}

function useOpening(opener: Kit['open'], several: boolean) {
  const [opening, setOpening] = useState<OpenedAt | null>(null)
  const [selected, setSelected] = useState<OpenedAt | null>(null)
  const [said, say] = useState<string | null>(null)
  const press = useCallback(
    (root: FileRoot, path: string, apart: string | null = null): void => {
      const at = { root: root.key, path, apart }
      setOpening(at)
      say(null)
      void opener(root, path, several, apart).then(opened => {
        if (opened.kind === 'overtaken') return
        setOpening(null)
        if (opened.kind === 'opened') setSelected(at)
        else say(notOpenedWords(path, opened.reason))
      })
    },
    [opener, several],
  )
  const follow = useCallback((root: FileRoot, move: Move): void => {
    setSelected(at => {
      const isFollowed = at?.root === root.key && at.apart === null
      const to = isFollowed ? movedTo(at.path, move) : null
      return to === null ? at : { root: root.key, path: to, apart: null }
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
