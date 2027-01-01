import {
  Button,
  FileIcon,
  FolderIcon,
  InlineNotice,
  LoadingState,
  SearchIcon,
  EmptyState,
} from '@omne-harness/ui-kit'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import type { Skipped } from '../model/file-reads.ts'
import type { Found, FoundFile, FoundLine, NotFound } from '../model/file-search.ts'
import { nameOf } from '../model/file-tree.ts'
import { useRowHeight } from './row-height.ts'

const OVERSCAN = 8
/** So many rows before the end of what was found, the next page is asked for. */
const AHEAD = 20

export type FoundRow =
  | Readonly<{ kind: 'heading'; text: string }>
  | Readonly<{ kind: 'file'; file: FoundFile }>
  | Readonly<{ kind: 'line'; file: FoundFile; line: FoundLine }>

export function foundRows({ names, contents }: Found): readonly FoundRow[] {
  const heading = (text: string, files: readonly FoundFile[]): readonly FoundRow[] =>
    files.length === 0 ? [] : [{ kind: 'heading', text }]
  return [
    ...heading('名字', names),
    ...names.map(file => ({ kind: 'file' as const, file })),
    ...heading('内容', contents),
    ...contents.flatMap(file => [
      { kind: 'file' as const, file },
      ...file.lines.map(line => ({ kind: 'line' as const, file, line })),
    ]),
  ]
}

/** The row `by` rows on that can be pressed; the same one when there is none. */
export function nextRow(rows: readonly FoundRow[], from: number, by: 1 | -1): number {
  for (let at = from + by; at >= 0 && at < rows.length; at += by)
    if (rows[at]?.kind !== 'heading') return at
  return from
}

export const rowId = (list: string, index: number): string => `${list}-${String(index)}`

function Marked({ text, query }: Readonly<{ text: string; query: string }>) {
  const at = text.toLowerCase().indexOf(query.toLowerCase())
  if (at === -1) return text
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  )
}

function RowContent({ row, query, several }: { row: FoundRow; query: string; several: boolean }) {
  if (row.kind === 'heading') return <span className="workspace-file-name">{row.text}</span>
  if (row.kind === 'line')
    return (
      <>
        {row.line.readOut === true ? null : (
          <span className="workspace-found-number">{row.line.number}</span>
        )}
        <code className="workspace-found-excerpt">
          <Marked text={row.line.excerpt.trimStart()} query={query} />
        </code>
      </>
    )
  const { path, kind, root } = row.file
  const above = path.slice(0, -nameOf(path).length - 1)
  const Icon = kind === 'directory' ? FolderIcon : FileIcon
  return (
    <>
      <Icon aria-hidden />
      <span className="workspace-file-name">
        <Marked text={nameOf(path)} query={query} />
      </span>
      <span className="workspace-found-above">
        {[several ? root.name : '', above].filter(part => part !== '').join(' · ')}
      </span>
    </>
  )
}

const WHY: Readonly<Record<string, string>> = {
  binary: '不是文字',
  ignored: '被忽略',
  link: '是链接',
  longLine: '一行太长',
  nameNotUtf8: '名字读不出',
  notReadThisTime: '这次没来得及读',
  otherVolume: '在另一个磁盘上',
  outsideScope: '在范围之外',
  rulesUnread: '忽略规则没读到',
  shared: '有别的硬链接',
  tooLarge: '太大',
  unreadable: '没有权限读',
  unreadableInside: '里面读不出文字',
}

/** `.git` is left out for everyone alike: that is not worth a word. */
const skippedWords = (skipped: readonly Skipped[]): string =>
  skipped
    .filter(({ why }) => why !== 'excluded')
    .map(({ why, count }) => `${WHY[why] ?? '读不了'} ${String(count)} 处`)
    .join('，')

const BY: Readonly<Record<NotFound['by'], string>> = {
  both: '',
  name: '里按名字',
  text: '里按内容',
}

/** What was not looked through and why, and what else can be done about it. */
function Rest({ found, onEverything }: { found: Found; onEverything: () => void }): ReactNode {
  const words = skippedWords(found.skipped)
  const ignored = found.skipped.some(({ why }) => why === 'ignored')
  return (
    <>
      {found.failures.map(({ name, by, reason }, index) => (
        <InlineNotice key={index} tone="caution">
          <p>
            {name} {BY[by]}没有找成：{reason}。
          </p>
        </InlineNotice>
      ))}
      {words === '' ? null : <p className="workspace-found-skipped">没有找的：{words}。</p>}
      {ignored && !found.everything ? (
        <Button variant="ghost" size="compact" onClick={onEverything}>
          也找被忽略的
        </Button>
      ) : null}
    </>
  )
}

/** What was found, in the place of the tree: only the rows in sight are drawn. */
export function FileFoundView({
  list,
  found,
  rows,
  active,
  several,
  onPress,
  onMore,
  onEverything,
}: Readonly<{
  /** The id of the list, for the field that moves through it. */
  list: string
  found: Found
  rows: readonly FoundRow[]
  active: number
  several: boolean
  onPress: (row: FoundRow) => void
  onMore: () => void
  onEverything: () => void
}>) {
  const scroller = useRef<HTMLDivElement>(null)
  const rowHeight = useRowHeight()
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
  })
  useLayoutEffect(() => virtual.measure(), [virtual, rowHeight])
  useLayoutEffect(() => {
    if (active >= 0) virtual.scrollToIndex(active)
  }, [virtual, active])
  const drawn = virtual.getVirtualItems()
  const last = drawn.at(-1)?.index ?? -1
  const wants = found.more && last >= rows.length - AHEAD
  useEffect(() => {
    if (wants) onMore()
  }, [wants, onMore, rows.length])
  const nothing = rows.length === 0 && !found.looking && !found.more && found.failures.length === 0
  const selected = useMemo(() => rows[active], [rows, active])
  return (
    <>
      <div ref={scroller} className="workspace-files-rows">
        <div
          id={list}
          role="listbox"
          aria-label="找到的"
          className="workspace-files-all"
          style={{ height: virtual.getTotalSize() }}
        >
          {drawn.map(({ index, start }) => {
            const row = rows[index]
            if (row === undefined) return null
            const heading = row.kind === 'heading'
            return (
              <div
                key={index}
                id={rowId(list, index)}
                {...(heading
                  ? { role: 'presentation' }
                  : {
                      role: 'option',
                      'aria-selected': row === selected,
                      'data-control': 'row',
                      title: row.file.path,
                      onClick: () => onPress(row),
                    })}
                className="workspace-file"
                data-kind={row.kind}
                style={{ height: rowHeight, transform: `translateY(${String(start)}px)` }}
              >
                <RowContent row={row} query={found.query} several={several} />
              </div>
            )
          })}
        </div>
        {nothing ? (
          <EmptyState
            still
            icon={SearchIcon}
            title={`没有名字或内容里有「${found.query}」的文件。`}
          />
        ) : null}
      </div>
      <div className="workspace-found-rest">
        {found.looking ? <LoadingState label="还在找…" /> : null}
        {found.looking ? null : <Rest found={found} onEverything={onEverything} />}
      </div>
    </>
  )
}
