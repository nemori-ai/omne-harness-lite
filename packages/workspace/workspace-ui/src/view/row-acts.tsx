import {
  AddIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  InlineConfirm,
  Input,
  MoreIcon,
  PointMenu,
  type MenuPoint,
} from '@omne-harness/ui-kit'
import { useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { turnedDownItems, type ConventionAt } from './convention-mark.tsx'
import { nameOf, type FileRoot, type TreeRow } from '../model/file-tree.ts'
import type { ActedEntry, ActKind, Asked, TreeActs } from '../model/tree-acts.ts'

/** What was said of the last thing asked; the field that it is about names it. */
export const SAID_ID = 'workspace-files-said'

/** What the rows ask and do, as the tab beside the session settles it. */
export type RowDoing = Readonly<{
  acts: TreeActs
  ask: (kind: ActKind, root: FileRoot, path: string, entry: ActedEntry | null) => void
  go: () => Promise<void>
  cancel: () => void
}>

type Acted = Readonly<{ root: FileRoot; path: string; entry: ActedEntry | null }>

/** What can be done to a row; null when nothing can: a link is not followed, and a file that is gone is not there. */
export function actedOf(row: TreeRow, { acts }: RowDoing): Acted | null {
  if (row.kind !== 'root' && row.kind !== 'entry') return null
  if (!acts.isOffered(row.root)) return null
  if (row.kind === 'root') return { root: row.root, path: row.root.path, entry: null }
  const { root, path, entry } = row
  return entry.kind === 'link' ? null : { root, path, entry }
}

export const isAsked = (row: TreeRow, asked: Asked | null): boolean =>
  asked !== null &&
  ((asked.kind === 'rename' && row.kind === 'entry') ||
    (asked.kind === 'make' && row.kind === 'making')) &&
  row.root === asked.root &&
  row.path === asked.path

/** The name in the row itself: Enter and leaving it take it, Escape does not, nor leaving one that was refused. */
export function NameField({
  asked,
  isFile,
  doing: { acts, go, cancel },
}: Readonly<{ asked: Asked; isFile: boolean; doing: RowDoing }>) {
  const { kind, path, text, isBusy } = asked
  const isRefused = acts.said !== null
  const pickName = ({ target }: FocusEvent<HTMLInputElement>): void => {
    const end = isFile ? target.value.lastIndexOf('.') : -1
    target.setSelectionRange(0, end > 0 ? end : target.value.length)
  }
  return (
    <span className="workspace-file-field">
      <Input
        autoFocus
        aria-label={kind === 'make' ? '新目录的名字' : `「${nameOf(path)}」的新名字`}
        aria-invalid={isRefused}
        aria-describedby={isRefused ? SAID_ID : undefined}
        spellCheck={false}
        readOnly={isBusy}
        value={text}
        onFocus={pickName}
        onChange={event => acts.type(event.target.value)}
        onBlur={event => {
          // The window went away, and the field still has the focus in it.
          if (isBusy || document.activeElement === event.target) return
          if (isRefused) cancel()
          else void go()
        }}
        onKeyDown={event => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') cancel()
          if (event.key !== 'Enter') return
          event.preventDefault()
          void go()
        }}
      />
    </span>
  )
}

export function MakeButton({
  root,
  path,
  tabIndex,
  doing: { acts, ask },
}: Readonly<{ root: FileRoot; path: string; tabIndex?: number; doing: RowDoing }>) {
  return (
    <IconButton
      label="新建目录"
      size="icon-compact"
      tabIndex={tabIndex}
      disabled={acts.asked?.isBusy === true}
      onClick={() => ask('make', root, path, null)}
    >
      <AddIcon aria-hidden="true" />
    </IconButton>
  )
}

/** A workspace has a menu only for what was turned down of it. */
export function TurnedDownMenu({
  convention,
  name,
  tabIndex,
}: Readonly<{ convention: ConventionAt | null; name: string; tabIndex?: number }>) {
  if (convention === null || convention.putAway.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`「${name}」还能怎么看`} size="icon-compact" tabIndex={tabIndex}>
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {turnedDownItems(convention, chosen => chosen)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function MenuAt({
  at,
  name,
  onShut,
  children,
}: Readonly<{
  at: MenuPoint
  name: string
  onShut: () => void
  children: (begin: (chosen: () => void) => () => void) => ReactNode
}>) {
  const chosen = useRef<(() => void) | null>(null)
  const [isOpen, setOpen] = useState(true)
  return (
    <PointMenu
      open={isOpen}
      at={at}
      label={`「${name}」能做的`}
      onClose={() => setOpen(false)}
      onClosed={() => {
        onShut()
        chosen.current?.()
      }}
    >
      {children(begin => () => {
        chosen.current = begin
      })}
    </PointMenu>
  )
}

function ActItems({
  acted: { root, path, entry },
  convention,
  begin,
  ask,
  arm,
}: Readonly<{
  acted: Acted
  /** Null where the menu has its offers already. */
  convention: ConventionAt | null
  begin: (chosen: () => void) => () => void
  ask: RowDoing['ask']
  arm: () => void
}>) {
  const choose = (kind: ActKind) => begin(() => ask(kind, root, path, entry))
  return (
    <>
      {turnedDownItems(convention, begin)}
      {entry === null || entry.kind === 'directory' ? (
        <DropdownMenuItem onSelect={choose('make')}>新建目录</DropdownMenuItem>
      ) : null}
      {entry === null ? null : (
        <>
          <DropdownMenuItem onSelect={choose('rename')}>改名</DropdownMenuItem>
          <DropdownMenuItem onSelect={choose('move')}>移动到…</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={begin(() => {
              ask('remove', root, path, entry)
              arm()
            })}
          >
            删除
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}

export type AskedAt = Readonly<{
  at: MenuPoint
  first: ((begin: (chosen: () => void) => () => void) => ReactNode) | null
  shut: () => void
}>

export function RowActs({
  acted,
  tabIndex,
  doing,
  askedAt,
  convention,
}: Readonly<{
  acted: Acted
  tabIndex: number
  doing: RowDoing
  askedAt: AskedAt | null
  convention: ConventionAt | null
}>) {
  const { root, path, entry } = acted
  const { acts, ask, go } = doing
  const more = useRef<HTMLButtonElement>(null)
  // The menu holds the focus until it has shut: what was chosen in it begins only then.
  const chosen = useRef<(() => void) | null>(null)
  const [round, setRound] = useState(0)
  const name = nameOf(path)
  const begin = (next: () => void) => () => {
    chosen.current = next
  }
  const { asked } = acts
  const isRemoving =
    asked?.kind === 'remove' && asked.isBusy && asked.root === root && asked.path === path
  const isBusy = asked?.isBusy === true
  const menuAt = (arm: () => void): ReactNode =>
    askedAt === null ? null : (
      <MenuAt
        key={`${String(askedAt.at.x)} ${String(askedAt.at.y)}`}
        at={askedAt.at}
        name={entry === null ? root.name : name}
        onShut={askedAt.shut}
      >
        {next => (
          <>
            {askedAt.first?.(next)}
            {isBusy ? null : (
              <ActItems acted={acted} convention={null} begin={next} ask={ask} arm={arm} />
            )}
          </>
        )}
      </MenuAt>
    )
  return (
    <span
      className="workspace-file-acts"
      role="group"
      aria-label={`「${entry === null ? root.name : name}」能做的`}
    >
      {entry === null ? (
        <>
          <TurnedDownMenu convention={convention} name={root.name} tabIndex={tabIndex} />
          <MakeButton root={root} path={path} tabIndex={tabIndex} doing={doing} />
          {menuAt(() => undefined)}
        </>
      ) : (
        <InlineConfirm
          key={round}
          tone="danger"
          size="compact"
          consequence={acts.loss}
          confirmLabel={entry.kind === 'directory' ? '整个删除' : '删除'}
          pending={isRemoving}
          onConfirm={() => void go().then(() => setRound(round + 1))}
          restFocus={more}
          rest={arm => (
            <>
              {menuAt(arm)}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    ref={more}
                    label={`${name} 能做的操作`}
                    size="icon-compact"
                    tabIndex={tabIndex}
                    disabled={isBusy}
                  >
                    <MoreIcon aria-hidden="true" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onCloseAutoFocus={event => {
                    if (chosen.current === null) return
                    event.preventDefault()
                    chosen.current()
                    chosen.current = null
                  }}
                >
                  <ActItems
                    acted={acted}
                    convention={convention}
                    begin={begin}
                    ask={ask}
                    arm={arm}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        />
      )}
    </span>
  )
}
