import type { Reader } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { InlineNotice } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CONVENTION_VIEW, conventionView, type ConventionViewSubject } from '../convention-point.ts'
import { conventionFiles, placeIn, readsInTurn } from '../model/convention-files.ts'
import type { ConventionPlaces } from '../model/convention-places.ts'
import { watchDirectory } from '../model/convention-watch.ts'
import { titleOf, troubleWords, unreadableWords } from '../model/convention-words.ts'
import type { DirectoryConventions, KeptAside } from '../model/directory-conventions.ts'
import { NO_DRAFTS } from '../model/file-drafts.ts'
import { ROOT } from '../model/file-identity.ts'
import type { FileReads } from '../model/file-reads.ts'
import { asideText } from '../model/file-saving.ts'
import type { FileMarks } from '../model/file-marks.ts'
import type { FileSeeking } from '../model/file-seeking.ts'
import type { FileTrails } from '../model/file-trails.ts'
import { FileTree, type FileRoot } from '../model/file-tree.ts'
import type { FileWrites } from '../model/file-writes.ts'
import type { FreshMarks } from '../model/fresh-marks.ts'
import type { ConventionPlace } from '../model/open-directory.ts'
import type { FileOpener } from '../model/open-file.ts'
import type { WatchInstance } from '../model/shared-watch.ts'
import { ShownFile } from '../model/shown-file.ts'
import type { SurfaceSight } from '../model/surface-sight.ts'
import { TreeActs } from '../model/tree-acts.ts'
import type { TreeDoubts } from '../model/tree-doubts.ts'
import type { TreeMemory } from '../model/tree-memory.ts'
import type { TreeWrites } from '../model/tree-writes.ts'
import { notOpenedWords } from '../model/words.ts'
import type { Attached, AttachedReader } from '../ports.ts'
import { FileTreeView, type OpenedAt } from './file-tree-view.tsx'
import type { RowDoing } from './row-acts.tsx'
import { KeptAsides } from './kept-aside.tsx'
import { StaleNotice } from './stale-notice.tsx'
import { StillAttached } from './still-attached.tsx'
import { useSeen } from './use-seen.ts'

const ONLY_READ = '这个会话只能读它'
const TOO_OLD = '服务的版本还不能改这里的文件'
const UNREAD = { kind: 'unread' } as const

export type ConventionKit = Readonly<{
  shell: Pick<ShellService, 'drawnAt' | 'drawingItem' | 'registry'>
  conventions: DirectoryConventions
  places: ConventionPlaces
  reads: FileReads
  writes: FileWrites
  changes: TreeWrites
  doubts: TreeDoubts
  watch: WatchInstance
  trails: FileTrails
  marks: FileMarks
  seeking: FileSeeking
  fresh: FreshMarks
  memory: TreeMemory
  open: FileOpener
  attached: Reader<AttachedReader>
}>

const writableIn = (attached: Attached, { at, directory }: ConventionPlace): boolean | null => {
  if (attached.kind !== 'attached') return null
  const holds = attached.places.filter(
    ({ workspace, instance, subdirectory }) =>
      workspace === at.workspace &&
      instance === at.instance &&
      (subdirectory === null ||
        subdirectory === directory ||
        directory.startsWith(`${subdirectory}/`)),
  )
  return holds.length === 0 ? null : holds.some(({ writable }) => writable)
}

/** Whether the person can write there, or why not; what it was last stays when the workspace is taken away. */
function useWritable(kit: ConventionKit, place: ConventionPlace): true | string {
  const { attached, changes } = kit
  const reader = useSyncExternalStore(attached.subscribe, attached.get)
  const { scope, session } = place.from
  const subscribe = useCallback(
    (listener: () => void) => reader?.subscribe(scope, session, listener) ?? (() => undefined),
    [reader, scope, session],
  )
  const now = useSyncExternalStore(subscribe, () => reader?.read(scope, session) ?? UNREAD)
  const last = useRef(true)
  last.current = writableIn(now, place) ?? last.current
  if (!changes.isOffered()) return TOO_OLD
  return last.current ? true : ONLY_READ
}

function useHere({ conventions, watch }: ConventionKit, { at, directory, first }: ConventionPlace) {
  const [behind, setBehind] = useState<string | null>(null)
  useEffect(() => {
    const looking = conventions.look(at)
    const stop = watch(at, {
      heard: () => void conventions.readAgain(at),
      behind: setBehind,
    })
    return () => {
      stop()
      looking.stop()
    }
  }, [conventions, watch, at])
  useSyncExternalStore(conventions.told.subscribe, conventions.told.count)
  const read = conventions.of(at)
  const here = read.isRead ? (read.directories.get(directory) ?? null) : first
  return { here, behind, unreadable: read.unreadable }
}

function useSubject(
  kit: ConventionKit,
  place: ConventionPlace,
  sight: SurfaceSight,
  { convention, title }: Readonly<{ convention: string; title: string }>,
  setAside: (aside: readonly KeptAside[]) => void,
): ConventionViewSubject {
  const canWrite = useWritable(kit, place)
  return useMemo(() => {
    const { at, directory, workspace, isNamed, from } = place
    const { places, trails, open } = kit
    const files = conventionFiles({
      ...kit,
      reads: readsInTurn(kit.reads),
      at,
      directory,
      canWrite,
      moved: move => void trails.said(at, move),
      setAside,
    })
    const shown = new ShownFile(kit)
    return Object.freeze({
      convention,
      title,
      workspace,
      directory,
      files,
      canWrite,
      watch: listener =>
        watchDirectory({ ...kit, settled: () => shown.settle() }, at, directory, listener),
      place: {
        get was() {
          return places.read(at, directory)
        },
        keep: words => places.keep(at, directory, words),
      },
      showing(what) {
        sight.show(what)
        const path = what === null ? null : placeIn(directory, what.path)
        shown.show(path === null ? null : { at, path })
      },
      async open(path) {
        const there = placeIn(directory, path)
        if (there === null) return notOpenedWords(path, '这个路径不在这个目录里')
        const opened = await open({ at, name: workspace }, there, isNamed, from)
        return opened.kind === 'not-opened' ? notOpenedWords(path, opened.reason) : true
      },
    } satisfies ConventionViewSubject)
  }, [kit, place, sight, convention, title, canWrite, setAside])
}

/** Why a convention that is in effect is shown as plain files all the same. */
function whyPlain({ shell }: ConventionKit, convention: string, title: string): string {
  if (shell.drawingItem(CONVENTION_VIEW, convention) !== undefined)
    return `「${title}」的样子画不出来，先按普通目录看。`
  const putters = new Set(
    shell
      .registry()
      .placed.filter(({ point, key }) => point === CONVENTION_VIEW && key === convention)
      .map(({ instance }) => instance.fiber.replace(/^plugin:/u, '')),
  )
  return putters.size > 1
    ? `${[...putters].map(name => `「${name}」`).join('和')}都带了「${title}」的样子，定不了用哪一份，先按普通目录看。`
    : `「${title}」没有带自己的样子，按普通目录看。`
}

function useKeptAside() {
  const [aside, set] = useState<readonly KeptAside[]>([])
  const setAside = useCallback(
    (more: readonly KeptAside[]) => set(before => [...before, ...more]),
    [],
  )
  return { aside, setAside, putAway: () => set([]) }
}

/** A directory as its convention has it, or as the files it holds with the reason why. */
export function ConventionTab({
  kit,
  place,
  sight,
}: Readonly<{ kit: ConventionKit; place: ConventionPlace; sight: SurfaceSight }>) {
  const [element, isSeen] = useSeen()
  const { here, behind, unreadable } = useHere(kit, place)
  const convention = here?.convention ?? place.first.convention
  const standing = here?.standing ?? null
  const title = titleOf(convention, standing ?? place.first.standing)
  const { aside, setAside, putAway } = useKeptAside()
  const subject = useSubject(kit, place, sight, { convention, title }, setAside)
  useEffect(() => sight.inSight(isSeen), [sight, isSeen])
  useEffect(() => () => sight.inSight(false), [sight])
  const plain = (why: string) => <Plain kit={kit} place={place} sight={sight} why={why} />
  const { at, workspace: name, isNamed, from, directory } = place
  return (
    <div ref={element} className="workspace-convention">
      <StaleNotice why={behind} />
      <StillAttached
        attached={kit.attached}
        now={() => ({ within: { at, name, isNamed, from }, path: `${directory}/` })}
      />
      <KeptAsides
        file="这里的文件"
        aside={aside}
        read={id => asideText(kit.reads, at, id)}
        onDismiss={putAway}
        dismissLabel="收掉"
      />
      <div className="workspace-convention-body">
        {unreadable !== null
          ? plain(unreadableWords(unreadable))
          : standing === null
            ? plain(`这里不再声明是「${title}」，按普通目录看。`)
            : standing.kind !== 'in-effect'
              ? plain(troubleWords(convention, standing))
              : conventionView.draw(kit.shell, convention, subject, () =>
                  plain(whyPlain(kit, convention, title)),
                )}
      </div>
    </div>
  )
}

const DOING_NOTHING: Omit<RowDoing, 'acts'> = {
  ask: () => undefined,
  go: async () => undefined,
  cancel: () => undefined,
}

/** The files of the directory as they are: only to look at and to open. */
function Plain({
  kit,
  place,
  sight,
  why,
}: Readonly<{ kit: ConventionKit; place: ConventionPlace; sight: SurfaceSight; why: string }>) {
  const { at, directory, workspace, isNamed, from } = place
  const [root] = useState((): FileRoot => ({
    key: JSON.stringify(['convention', at.tenant, at.workspace, at.instance, directory]),
    at,
    path: directory,
    name: directory === ROOT ? workspace : directory,
    main: false,
    writable: false,
    shut: null,
    was: null,
  }))
  const [tree] = useState(() => new FileTree(kit, [root]))
  const [doing] = useState(() => ({
    ...DOING_NOTHING,
    acts: new TreeActs({ ...kit, drafts: NO_DRAFTS }),
  }))
  const [selected, select] = useState<OpenedAt | null>(null)
  const [said, say] = useState<string | null>(null)
  useEffect(() => tree.watch(kit.watch), [tree, kit])
  useEffect(() => sight.show(null), [sight])
  const revealed = useCallback(() => undefined, [])
  const press = async (path: string): Promise<void> => {
    const opened = await kit.open({ at, name: workspace }, path, isNamed, from)
    if (opened.kind === 'opened') select({ root: root.key, path, apart: null })
    say(opened.kind === 'not-opened' ? notOpenedWords(path, opened.reason) : null)
  }
  return (
    <div className="workspace-convention-plain">
      <InlineNotice tone="neutral" role="status">
        <p>{why}</p>
      </InlineNotice>
      {said === null ? null : (
        <InlineNotice tone="caution">
          <p>{said}</p>
        </InlineNotice>
      )}
      <FileTreeView
        tree={tree}
        drafts={NO_DRAFTS}
        memory={kit.memory}
        selected={selected}
        opening={null}
        reveal={null}
        onRevealed={revealed}
        onOpen={(_root, path) => void press(path)}
        doing={doing}
      />
    </div>
  )
}
