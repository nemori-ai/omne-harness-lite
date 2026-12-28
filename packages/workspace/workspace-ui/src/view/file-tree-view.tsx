import {
  hotkeysCoreFeature,
  syncDataLoaderFeature,
  type FeatureImplementation,
  type HotkeyConfig,
  type ItemInstance,
} from '@headless-tree/core'
import { useTree } from '@headless-tree/react'
import {
  DisclosureIcon,
  DropdownMenuItem,
  FileIcon,
  FolderIcon,
  LoadingIndicator,
  LoadingState,
  RetryIcon,
  menuPointOf,
  StatusPill,
  type MenuPoint,
} from '@omne-harness/ui-kit'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { DraftMarks } from '../model/file-drafts.ts'
import { identityOf } from '../model/file-identity.ts'
import {
  nameOf,
  type FileRoot,
  type FileTree,
  type FreshMark,
  type TreeRow,
} from '../model/file-tree.ts'
import type { TreeMemory } from '../model/tree-memory.ts'
import { workspaceFile } from '../parts.ts'
import { choosingKeys, useChosenRows, type ChosenRows } from './chosen-rows.ts'
import { ConventionMark, conventionItems, useConvention } from './convention-mark.tsx'
import { useKeptPlace, type TopRow } from './kept-place.ts'
import {
  actedOf,
  isAsked,
  MenuAt,
  NameField,
  RowActs,
  type AskedAt,
  type RowDoing,
} from './row-acts.tsx'
import { PointAt, usePointAt } from './point-at.tsx'
import { useRowHeight } from './row-height.ts'

const OVERSCAN = 8

export type OpenedAt = Readonly<{ root: string; path: string; apart: string | null }>

export type Revealed = Readonly<{
  id: string | null
  near?: boolean
  takesFocus?: boolean | 'always'
}>

const isFolder = (row: TreeRow): boolean =>
  row.kind === 'root'
    ? row.root.shut === null
    : row.kind === 'entry' && row.entry.kind === 'directory'

const NOTES = { reading: '还没读到', empty: '空的', more: '还有没读到的' } as const

function textOf(row: TreeRow): string {
  switch (row.kind) {
    case 'root':
      return row.root.name
    case 'entry':
      return nameOf(row.path)
    case 'left':
      return row.name
    case 'making':
      return '新目录'
    case 'note':
      return row.note.kind === 'not-read'
        ? `没有读到：${row.note.reason}。点一下再读`
        : NOTES[row.note.kind]
    case 'gone':
      return ''
  }
}

function Mark({ row, expanded }: Readonly<{ row: TreeRow; expanded: boolean }>) {
  if (row.kind === 'note') return row.note.kind === 'not-read' ? <RetryIcon aria-hidden /> : null
  if (row.kind === 'left' || (row.kind === 'entry' && row.entry.kind !== 'directory'))
    return (
      <>
        <span className="workspace-file-turn" />
        <FileIcon aria-hidden />
      </>
    )
  return (
    <>
      <span className="workspace-file-turn">
        {isFolder(row) ? <DisclosureIcon aria-hidden data-open={expanded} /> : null}
      </span>
      <FolderIcon aria-hidden />
    </>
  )
}

/** The mark of a file that has a draft here: the same one its tab has. */
function DraftDot() {
  return <span className="workspace-file-draft" role="img" aria-label="有没存的改动" />
}

function FreshPill({ tree, mark }: Readonly<{ tree: FileTree; mark: FreshMark }>) {
  const [isNew] = useState(() => tree.isNew(mark))
  useEffect(() => tree.drawn(mark), [tree, mark])
  return (
    <StatusPill tone="good" className="workspace-file-fresh" data-new={isNew}>
      刚改
    </StatusPill>
  )
}

function Aside({
  row,
  busy,
  drafted,
}: Readonly<{ row: TreeRow; busy: boolean; drafted: boolean }>): ReactNode {
  if (busy) return <LoadingIndicator size="sm" />
  if (row.kind === 'left')
    return (
      <>
        <span className="workspace-file-aside">
          {row.isTaken ? '原来那份的草稿' : '文件没了，草稿还在'}
        </span>
        <DraftDot />
      </>
    )
  if (drafted) return <DraftDot />
  if (row.kind === 'root') {
    const { main, writable, shut, was } = row.root
    const hint = shut === null || was === null ? undefined : `${shut}。${was}`
    return (
      <span className="workspace-file-aside" title={hint}>
        {[shut, main ? '主' : null, writable ? null : '只读'].filter(Boolean).join(' · ')}
      </span>
    )
  }
  if (row.kind === 'entry' && row.entry.kind === 'link')
    return <span className="workspace-file-aside">链接</span>
  return null
}

function useRememberedTop(tree: FileTree, memory: TreeMemory) {
  const remembered = useMemo((): TopRow | null => {
    for (const root of tree.roots) {
      const { top } = memory.read(root.key)
      if (top !== null) return { id: tree.idOf(root, top.path), below: top.below }
    }
    return null
  }, [tree, memory])
  const remember = useCallback(
    (top: TopRow | null) => {
      const at = top === null ? null : tree.placeOf(top.id)
      for (const root of tree.roots)
        memory.write(root.key, {
          top: at?.root === root && top !== null ? { path: at.path, below: top.below } : null,
        })
    },
    [tree, memory],
  )
  return { remembered, remember }
}

const isOnRow = (): boolean => document.activeElement?.closest('button, input, pre') == null

/** What stands within a row has keys of its own: the tree takes only those pressed on a row. */
const keysOnRows: FeatureImplementation<TreeRow> = {
  key: 'keys-on-rows',
  onTreeMount(tree) {
    const keys = tree.getHotkeyPresets()
    for (const [name, key] of Object.entries(keys))
      Object.assign(keys, {
        [name]: { ...key, isEnabled: () => isOnRow() && key.isEnabled?.(tree) !== false },
      })
  },
}

const enterPresses = (press: (row: TreeRow) => void): HotkeyConfig<TreeRow> => ({
  hotkey: 'Enter',
  preventDefault: true,
  isEnabled: isOnRow,
  handler: (_event, instance) => {
    const item = instance.getFocusedItem()
    if (!item.isFolder()) press(item.getItemData())
    else if (item.isExpanded()) item.collapse()
    else item.expand()
  },
})

const isPressOnRow = ({ target, currentTarget }: MouseEvent<Element>): boolean =>
  target instanceof Element &&
  currentTarget.contains(target) &&
  target.closest(
    '.workspace-file-acts, .workspace-file-field, .workspace-file-badge, .workspace-file-line',
  ) === null

const isFocusElsewhere = (tree: Element | null): boolean => {
  const { activeElement } = document
  return activeElement !== document.body && tree?.contains(activeElement) !== true
}

const takesFocus = ({ takesFocus: isTaken = false }: Revealed, tree: Element | null): boolean =>
  isTaken === 'always' || (isTaken && !isFocusElsewhere(tree))

function heightOf(element: Element, rowHeight: number): number {
  const { height } = element.getBoundingClientRect()
  return height - rowHeight < 1 ? rowHeight : height
}

function useMovedByHand(scroller: RefObject<HTMLElement | null>, onMoved: () => void): void {
  useEffect(() => {
    const view = scroller.current
    for (const move of ['wheel', 'pointerdown'])
      view?.addEventListener(move, onMoved, { passive: true })
    return () => {
      for (const move of ['wheel', 'pointerdown']) view?.removeEventListener(move, onMoved)
    }
  }, [scroller, onMoved])
}

function useReadOn(tree: FileTree, inSight: readonly TreeRow[], version: number): void {
  const next = inSight.flatMap(row =>
    row.kind === 'note' && row.note.kind === 'more' ? [row.directory] : [],
  )[0]
  useEffect(() => {
    if (next !== undefined) tree.readMore(next)
  }, [tree, next, version])
}

/** The tree: only the rows in sight are drawn. */
export function FileTreeView({
  tree,
  drafts,
  memory,
  selected,
  opening,
  reveal,
  onRevealed,
  onOpen,
  doing,
}: Readonly<{
  tree: FileTree
  drafts: DraftMarks
  memory: TreeMemory
  /** The file opened last, and the one on its way. */
  selected: OpenedAt | null
  opening: OpenedAt | null
  reveal: Revealed | null
  onRevealed: () => void
  onOpen: (root: FileRoot, path: string, apart: string | null) => void
  doing: RowDoing
}>) {
  const version = useSyncExternalStore(tree.told.subscribe, tree.told.count)
  const fresh = useMemo(() => tree.freshRows(), [tree, version])
  const drafted = useSyncExternalStore(drafts.watch, drafts.read)
  useSyncExternalStore(doing.acts.told.subscribe, doing.acts.told.count)
  const scroller = useRef<HTMLDivElement>(null)
  const rowHeight = useRowHeight()
  const [focused, setFocused] = useState<string | null>(null)
  const toRow = useRef<(index: number) => void>(() => undefined)

  const press = (row: TreeRow): void => {
    if (row.kind === 'left' || (row.kind === 'entry' && row.entry.kind === 'file'))
      onOpen(row.root, row.path, apartOf(row))
    if (row.kind === 'note' && row.note.kind === 'not-read') tree.retry(row.directory)
  }
  const choosing = useRef<ChosenRows | null>(null)
  const instance = useTree<TreeRow>({
    rootItemId: tree.top,
    dataLoader: { getItem: id => tree.row(id), getChildren: id => [...tree.below(id)] },
    isItemFolder: item => isFolder(item.getItemData()),
    getItemName: item => textOf(item.getItemData()),
    onPrimaryAction: item => press(item.getItemData()),
    scrollToItem: item => toRow.current(item.getItemMeta().index),
    state: { expandedItems: tree.expanded, focusedItem: focused },
    setExpandedItems: next => tree.expand(typeof next === 'function' ? next(tree.expanded) : next),
    setFocusedItem: setFocused,
    hotkeys: { customOpen: enterPresses(press), ...choosingKeys(() => choosing.current, isOnRow) },
    features: [syncDataLoaderFeature, hotkeysCoreFeature, keysOnRows],
  })
  useLayoutEffect(() => instance.rebuildTree(), [instance, version])

  const items = instance.getItems()
  const ids = useMemo(() => items.map(item => item.getId()), [items])
  const open = items.find(item => isAt(item.getItemData(), selected))?.getId() ?? null
  const chosen = useChosenRows(items, open, focused)
  choosing.current = chosen
  const focusedAt = focused === null ? 0 : ids.indexOf(focused)
  useLayoutEffect(() => {
    if (focusedAt === -1 && ids.length > 0) setFocused(null)
  }, [focusedAt, ids.length])

  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    getItemKey: index => ids[index] ?? index,
    measureElement: element => heightOf(element, rowHeight),
    overscan: OVERSCAN,
    // The row that has the focus stays drawn, so the keyboard finds its way back to it.
    rangeExtractor: range => {
      const drawn = defaultRangeExtractor(range)
      return focusedAt < 0 || focusedAt >= range.count || drawn.includes(focusedAt)
        ? drawn
        : [...drawn, focusedAt].sort((a, b) => a - b)
    },
  })
  useLayoutEffect(() => virtual.measure(), [virtual, rowHeight])
  useLayoutEffect(() => {
    toRow.current = index => virtual.scrollToIndex(index)
  }, [virtual])

  const { remembered, remember } = useRememberedTop(tree, memory)
  const start = reveal === null ? remembered : null
  const onScroll = useKeptPlace({
    scroller,
    ids,
    rowHeight,
    startOf: index => virtual.measurementsCache[index]?.start ?? index * rowHeight,
    rowAt: offset => virtual.getVirtualItemForOffset(offset) ?? { index: 0, start: 0 },
    remembered: start,
    remember,
  })
  useLayoutEffect(() => {
    if (reveal === null) return
    const at = reveal.id === null ? 0 : ids.indexOf(reveal.id)
    if (at === -1) {
      if (reveal.id !== null) tree.readTowards(reveal.id)
      return
    }
    setFocused(reveal.id)
    virtual.scrollToIndex(at, { align: reveal.near === true ? 'auto' : 'center' })
    if (takesFocus(reveal, scroller.current)) instance.updateDomFocus()
    onRevealed()
  }, [reveal, ids, version, tree, virtual, instance, onRevealed])

  useMovedByHand(scroller, onRevealed)

  const drawn = virtual.getVirtualItems()
  useReadOn(
    tree,
    drawn.flatMap(({ index }) => items[index]?.getItemData() ?? []),
    version,
  )

  return (
    <div ref={scroller} className="workspace-files-rows" onScroll={onScroll}>
      <div
        {...instance.getContainerProps('工作区里的文件')}
        aria-multiselectable={chosen.canPoint || undefined}
        className="workspace-files-all"
        style={{ height: virtual.getTotalSize() }}
      >
        {drawn.map(({ index, start }) => {
          const item = items[index]
          return item === undefined ? null : (
            <Row
              key={item.getKey()}
              index={index}
              measure={virtual.measureElement}
              item={item}
              style={{ minHeight: rowHeight, transform: `translateY(${String(start)}px)` }}
              chosen={chosen}
              busy={isAt(item.getItemData(), opening)}
              drafted={hasDraft(item.getItemData(), drafted)}
              tree={tree}
              fresh={fresh.get(item.getId())}
              doing={doing}
            />
          )
        })}
      </div>
    </div>
  )
}

/** A row that stands for what is on its way. */
const isComing = (row: TreeRow): boolean =>
  row.kind === 'note' && (row.note.kind === 'reading' || row.note.kind === 'more')

const indentOf = (level: number): string =>
  `calc(var(--omne-space-inline) + ${String(level)} * var(--omne-space-block))`

const apartOf = (row: TreeRow): string | null => (row.kind === 'left' ? row.apart : null)

const hasDraft = (row: TreeRow, drafted: ReadonlyMap<string, unknown>): boolean =>
  row.kind === 'entry' && drafted.has(identityOf({ at: row.root.at, path: row.path }))

const isAt = (row: TreeRow, at: OpenedAt | null): boolean =>
  at !== null &&
  (row.kind === 'entry' || row.kind === 'left') &&
  row.root.key === at.root &&
  row.path === at.path &&
  apartOf(row) === at.apart

const placeOf = (row: TreeRow): Readonly<{ root: FileRoot; path: string }> | null =>
  isFolder(row) && row.kind === 'root'
    ? { root: row.root, path: row.root.path }
    : isFolder(row) && row.kind === 'entry'
      ? row
      : null

function Row({
  item,
  index,
  measure,
  style,
  chosen,
  busy,
  drafted,
  tree,
  fresh,
  doing,
}: Readonly<{
  item: ItemInstance<TreeRow>
  index: number
  measure: (element: Element | null) => void
  style: CSSProperties
  chosen: ChosenRows
  busy: boolean
  drafted: boolean
  tree: FileTree
  fresh: FreshMark | undefined
  doing: RowDoing
}>) {
  const row = item.getItemData()
  const text = textOf(row)
  const { ref, ...given } = item.getProps() as Readonly<{
    onClick: (event: MouseEvent) => void
    ref: (element: HTMLElement | null) => void
  }>
  const taking = useRef(ref)
  taking.current = ref
  const [measured] = useState(() => (element: HTMLElement | null) => {
    taking.current(element)
    measure(element)
  })
  const acted = actedOf(row, doing)
  const pointed = usePointAt(chosen.thingsAt(item))
  const atHand = useRef(pointed)
  atHand.current = pointed
  const convention = useConvention(placeOf(row))
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const taken = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => taken.current?.(), [])
  const { asked } = doing.acts
  const field = asked !== null && isAsked(row, asked) ? asked : null
  const first: AskedAt['first'] = begin => (
    <>
      {pointed?.many == null ? conventionItems(convention, begin) : null}
      {pointed === null ? null : (
        <DropdownMenuItem onSelect={begin(pointed.point)}>
          {pointed.many ?? '指给 agent'}
        </DropdownMenuItem>
      )}
    </>
  )
  const askedAt = menu === null ? null : { at: menu, first, shut: () => setMenu(null) }
  const isOwnMenu = acted === null || pointed?.many != null
  const hasMenu = field === null && (acted !== null || pointed !== null)
  return (
    <div
      {...given}
      ref={measured}
      data-index={index}
      {...workspaceFile.props}
      aria-selected={chosen.has(item.getId())}
      data-control={row.kind === 'note' && row.note.kind !== 'not-read' ? undefined : 'row'}
      data-kind={row.kind}
      data-ignored={(row.kind === 'entry' && row.entry.ignored) || undefined}
      className="workspace-file"
      style={{ ...style, paddingInlineStart: indentOf(item.getItemMeta().level) }}
      title={titleOf(row, fresh !== undefined)}
      onMouseDown={chosen.keepsFocus}
      onClick={event => {
        if (isPressOnRow(event) && !chosen.press(event, item)) given.onClick(event)
      }}
      onFocus={() => {
        item.setFocused()
        if (pointed !== null)
          taken.current = pointed.pointing.offer(() => atHand.current?.things ?? [])
      }}
      onBlur={() => taken.current?.()}
      onContextMenu={event => {
        if (!hasMenu || !isPressOnRow(event)) return
        event.preventDefault()
        item.setFocused()
        if (pointed?.many == null) chosen.end()
        setMenu(menuPointOf(event))
      }}
      draggable={pointed !== null && field === null}
      onDragStart={event => {
        if (pointed === null) return
        event.dataTransfer.setData(pointed.pointing.drag, JSON.stringify(pointed.things))
        event.dataTransfer.setData('text/plain', pointed.things.map(({ shown }) => shown).join(' '))
        event.dataTransfer.effectAllowed = 'copy'
      }}
    >
      <Mark row={row} expanded={item.isFolder() && item.isExpanded()} />
      {isComing(row) ? (
        <LoadingState label="正在读…" />
      ) : field !== null ? (
        <NameField
          asked={field}
          isFile={row.kind === 'entry' && row.entry.kind === 'file'}
          doing={doing}
        />
      ) : (
        <span className="workspace-file-name">{text}</span>
      )}
      {convention === null || field !== null ? null : (
        <ConventionMark
          convention={convention}
          tabIndex={item.isFocused() ? 0 : -1}
          onExplain={() => item.expand()}
        />
      )}
      <Aside row={row} busy={busy || field?.isBusy === true} drafted={drafted} />
      {fresh === undefined ? null : <FreshPill tree={tree} mark={fresh} />}
      {pointed === null || field !== null ? null : (
        <PointAt {...pointed} tabIndex={item.isFocused() ? 0 : -1} />
      )}
      {askedAt === null || !isOwnMenu ? null : (
        <MenuAt
          at={askedAt.at}
          name={pointed?.many == null ? text : '选中的'}
          onShut={askedAt.shut}
        >
          {next => askedAt.first?.(next)}
        </MenuAt>
      )}
      {acted === null || field !== null ? null : (
        <RowActs
          acted={acted}
          tabIndex={item.isFocused() ? 0 : -1}
          doing={doing}
          askedAt={isOwnMenu ? null : askedAt}
          convention={convention}
        />
      )}
    </div>
  )
}

function titleOf(row: TreeRow, fresh: boolean): string | undefined {
  if (row.kind === 'left')
    return row.isTaken
      ? `${row.path}：原来的文件不在了，现在这里是另一个；这是给原来那份打的字，没有存`
      : `${row.path}：文件不在了，这台设备上还有它没存的改动`
  const changed = isFolder(row) ? '里面有刚改过的' : '刚改过'
  if (row.kind !== 'entry') return fresh ? `${textOf(row)}：${changed}` : undefined
  const { entry, path } = row
  if (entry.kind === 'link') return `${path}：这是一个链接，这里不跟进去`
  return `${path}${entry.ignored ? '（被忽略的）' : ''}${fresh ? `：${changed}` : ''}`
}
