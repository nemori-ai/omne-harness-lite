import {
  AddIcon,
  DoneIcon,
  FolderIcon,
  GlideMenu,
  IconButton,
  InlineNotice,
  Input,
  LoadingIndicator,
  LoadingState,
  MatterIcon,
  Popover,
  PopoverAnchor,
  PopoverContent,
  RetryIcon,
  SwapIcon,
  type Icon,
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { ChoicesView } from '../model/offered-choices.ts'
import type { PickedRow, PickStanding } from '../model/place-actions.ts'
import {
  type PickHow,
  type PlaceAttempt,
  type PlaceChanges,
  type PlaceTarget,
} from '../model/place-change.ts'
import { placeKey, type PlaceMemory } from '../model/place-memory.ts'
import {
  placeGroups,
  placeOptions,
  writtenDirectory,
  type PlaceOption,
} from '../model/place-options.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { sessionWorkspacePicker } from '../parts.ts'
import { MAC } from './mac.ts'
import { useOffered } from './use-offered.ts'

export type PlacePicking = Readonly<{
  store: WorkspaceSelectionStore
  memory: PlaceMemory
  changes: PlaceChanges
  /** Lets the person point at a directory of the server's machine; null when they pointed at none. Without it they write its path. */
  pickDirectory?: () => Promise<string | null>
}>

type Row = Readonly<{
  id: string
  icon: Icon
  name: string
  note: string | null
  why: string | null
  at: PickedRow['at']
  kind: PickedRow['kind']
  take: (how: PickHow) => void
}>
type Section = Readonly<{ label: string | null; rows: readonly Row[] }>

const NONE = '不选工作区'
const WITHOUT = '不限目录，比选了一个能碰到的还多'
const DIRECTORY_ROW = 'directory'
const WRITE_PATH = '/'

const ICONS = { workspace: FolderIcon, drb: MatterIcon } as const
const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 }

const ENTER = '回车'
const MOD_ENTER = `${MAC ? '⌘' : 'Ctrl'} 回车`
const OTHER: Readonly<Record<PickHow, PickHow>> = { replace: 'attach', attach: 'replace' }
const HOW_ICONS = { replace: SwapIcon, attach: AddIcon } as const
const NO_CHANGE = '已经挂着，不变'

const reasonOf = (view: ChoicesView<unknown>): string | null =>
  view.kind === 'unavailable' ? view.reason : null

function usePlaceMemory(memory: PlaceMemory, tenant: string) {
  const subscribe = useCallback(
    (listener: () => void) => memory.subscribe(tenant, listener),
    [memory, tenant],
  )
  return useSyncExternalStore(subscribe, () => memory.read(tenant))
}

export const useLastPlace = (memory: PlaceMemory, tenant: string) =>
  usePlaceMemory(memory, tenant).last

export function usePlaceAttempt(
  changes: PlaceChanges,
  tenant: string,
  session: string | null,
): PlaceAttempt {
  const subscribe = useCallback(
    (listener: () => void) => changes.subscribe({ tenant, session }, listener),
    [changes, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => changes.read({ tenant, session }))
}

export function PlaceNotice({
  attempt,
  shut = false,
  onDismiss,
  onAgain = () => undefined,
}: {
  readonly attempt: PlaceAttempt
  readonly shut?: boolean
  readonly onDismiss: () => void
  readonly onAgain?: () => void
}) {
  if (attempt.kind !== 'told') return null
  const { text, tone, again } = attempt
  const onClick = (): void => {
    again?.run()
    onAgain()
  }
  return (
    <InlineNotice
      tone={tone}
      role="status"
      onDismiss={onDismiss}
      {...(again === null || shut
        ? {}
        : { action: { label: again.label, onClick, icon: RetryIcon } })}
    >
      {text}
    </InlineNotice>
  )
}

/** The list never gets shorter while it is open: it hangs over the line it was opened from, so the field above it would move away under the hand. */
function useKeptHeight() {
  const list = useRef<HTMLDivElement>(null)
  const [least, setLeast] = useState(0)
  useLayoutEffect(() => {
    const now = list.current?.offsetHeight ?? 0
    if (now > least) setLeast(now)
  })
  return { list, style: least === 0 ? undefined : { minHeight: least } }
}

function firstRow(rows: readonly Row[], searching: boolean): string | undefined {
  const usable = rows.filter(row => row.why === null)
  // Opened without words, Enter goes back to the place used before this one.
  const first = searching ? usable[0] : (usable.find(row => row.at === null) ?? usable[0])
  return first?.id
}

type PickerProps = PlacePicking &
  Readonly<{
    label: string
    tenant: string
    session: string | null
    standing: PickStanding
    how: PickHow
    words: string
    notes: readonly string[]
    onDone: () => void
  }>
function useSections(
  { store, memory, tenant, standing, pickDirectory }: PickerProps,
  query: string,
  setQuery: (query: string) => void,
  pick: (target: PlaceTarget, how: PickHow) => void,
) {
  const workspaces = useOffered(store, tenant)
  const drbs = useOffered(store.drbs, tenant)
  const recent = usePlaceMemory(memory, tenant).recent
  const options = useMemo(() => placeOptions(workspaces, drbs), [workspaces, drbs])
  const groups = useMemo(() => placeGroups(options, recent, query), [options, recent, query])
  const rowOf = ({ id, kind, name, path, resource, why }: PlaceOption): Row => ({
    id,
    icon: ICONS[kind],
    name,
    note: path,
    why,
    kind,
    at: resource === null ? null : standing.at(resource),
    take: how => pick({ kind: 'place', resource, name }, how),
  })
  const written = writtenDirectory(query)
  const directory: Row = {
    id: DIRECTORY_ROW,
    icon: AddIcon,
    name: written === null ? '选一个目录…' : '用这个目录',
    note: written ?? '没登记过的也行',
    why: null,
    kind: 'directory',
    at: null,
    take: how => {
      if (written !== null) return pick({ kind: 'directory', directory: written }, how)
      if (pickDirectory === undefined) return setQuery(WRITE_PATH)
      void pickDirectory().then(chosen => {
        if (chosen !== null) pick({ kind: 'directory', directory: chosen }, how)
      })
    },
  }
  const none: Row = {
    id: placeKey(null),
    icon: FolderIcon,
    name: NONE,
    note: WITHOUT,
    why: null,
    kind: 'none',
    at: standing.at(null),
    take: () => pick({ kind: 'place', resource: null, name: NONE }, 'replace'),
  }
  const others = [
    ...(NONE.includes(query.trim()) ? [none] : []),
    ...(store.claimer() === null ? [] : [directory]),
  ]
  const sections: readonly Section[] = [
    ...groups.map(({ label, options: each }) => ({ label, rows: each.map(rowOf) })),
    { label: null, rows: others },
  ]
  return { sections, workspaces, drbs, found: groups.some(group => group.options.length > 0) }
}

const AT_WORDS = { main: '现在就在这里', beside: '已经挂着' } as const

function PickerRow({
  row,
  id,
  selected,
  going,
  how,
  other,
  onTake,
  onOver,
}: {
  readonly row: Row
  readonly id: string
  readonly selected: boolean
  readonly going: boolean
  readonly how: PickHow
  readonly other: string | null
  readonly onTake: (how: PickHow) => void
  readonly onOver: () => void
}) {
  const RowIcon = row.icon
  const OtherIcon = HOW_ICONS[OTHER[how]]
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={row.why !== null}
      aria-busy={going || undefined}
      data-glide-row=""
      data-selected={selected}
      title={row.note ?? undefined}
      onMouseMove={onOver}
      onMouseDown={event => event.preventDefault()}
      onClick={() => row.why === null && onTake(how)}
    >
      {going ? <LoadingIndicator size="sm" /> : <RowIcon aria-hidden="true" />}
      <span className="omne-place-name">{row.name}</span>
      {row.why !== null ? (
        <span className="omne-place-why">{row.why}</span>
      ) : row.note === null ? null : (
        <span className="omne-place-path">
          <bdi>{row.note}</bdi>
        </span>
      )}
      {row.at === null ? null : <DoneIcon aria-label={AT_WORDS[row.at]} />}
      {other === null || row.why !== null ? null : (
        <IconButton
          label={other}
          size="icon-compact"
          tabIndex={-1}
          onMouseDown={event => event.preventDefault()}
          onClick={event => {
            event.stopPropagation()
            onTake(OTHER[how])
          }}
        >
          <OtherIcon aria-hidden="true" />
        </IconButton>
      )}
    </li>
  )
}

function Unread({
  what,
  view,
  again,
}: {
  readonly what: string
  readonly view: ChoicesView<unknown>
  readonly again: () => void
}) {
  const reason = reasonOf(view)
  if (reason === null) return null
  return (
    <InlineNotice
      tone="neutral"
      action={{ label: '再读一次', onClick: again, icon: RetryIcon }}
      role="status"
    >
      {`列不出${what}：${reason}`}
    </InlineNotice>
  )
}

function Picker(props: PickerProps) {
  const { store, changes, tenant, session, label, words, how, notes, onDone } = props
  const { effect, hasOther } = props.standing
  const [query, write] = useState(words)
  const [marked, mark] = useState<string | null>(null)
  const listId = useId()
  const attempt = usePlaceAttempt(changes, tenant, session)
  const going = attempt.kind === 'going' ? attempt.id : null
  const setQuery = (next: string): void => {
    write(next)
    mark(null)
  }
  const pick = (target: PlaceTarget, as: PickHow): void => {
    const picked = changes.pick({ tenant, session }, target, as)
    // The line of a session shows what comes of it, and the person writes on meanwhile. Nothing else shows it here.
    if (session !== null) onDone()
    else void picked.then(done => done && onDone())
  }
  const { sections, workspaces, drbs, found } = useSections(props, query, setQuery, pick)
  const rows = sections.flatMap(section => section.rows)
  const take = (row: Row, as: PickHow): void => {
    if (effect(as, row) === null) onDone()
    else row.take(as)
  }
  const active =
    rows.find(row => row.id === marked)?.id ?? firstRow(rows, query.trim() !== '') ?? rows[0]?.id
  const optionId = (id: string): string => `${listId}-${String(rows.findIndex(r => r.id === id))}`
  const activeId = active === undefined ? undefined : optionId(active)
  const { list, style } = useKeptHeight()
  const byKey = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (byKey.current && activeId !== undefined)
      document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    const by = STEPS[event.key]
    if (by !== undefined && rows.length > 0) {
      event.preventDefault()
      byKey.current = true
      const from = rows.findIndex(row => row.id === active)
      mark(rows[(from + by + rows.length) % rows.length]?.id ?? null)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows.find(each => each.id === active)
      const isOther = MAC ? event.metaKey : event.ctrlKey
      if (row?.why === null)
        take(row, isOther && hasOther && row.kind !== 'none' ? OTHER[how] : how)
    }
  }
  const otherOf = (row: Row): string | null =>
    hasOther && row.kind !== 'none' ? effect(OTHER[how], row) : null
  const current = rows.find(row => row.id === active)
  const otherVerb = current === undefined ? null : otherOf(current)
  const reading = workspaces.kind === 'unread' || (workspaces.kind === 'absent' && !found)
  return (
    <div className="omne-place-picker" {...sessionWorkspacePicker.props}>
      <Input
        ref={input}
        role="combobox"
        aria-expanded="true"
        aria-label={label}
        aria-controls={listId}
        aria-activedescendant={activeId}
        placeholder="找一个工作区，或者写一个目录的完整路径"
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <Unread what="工作区" view={workspaces} again={() => void store.loadChoices(tenant)} />
      <Unread what="有名字的 DRB" view={drbs} again={() => void store.drbs.loadChoices(tenant)} />
      <div ref={list} style={style} className="omne-place-list">
        {reading && workspaces.kind === 'unread' ? <LoadingState label="正在读工作区……" /> : null}
        {!found && query.trim() !== '' && writtenDirectory(query) === null ? (
          <p className="omne-place-none">{`没有对得上「${query.trim()}」的工作区`}</p>
        ) : null}
        <GlideMenu activeId={activeId}>
          <div id={listId} role="listbox" aria-label={label}>
            {sections.map((section, at) => (
              <ul
                key={section.label ?? `#${String(at)}`}
                role="group"
                aria-label={section.label ?? undefined}
              >
                {section.label === null ? null : (
                  <li role="presentation" className="omne-place-group">
                    {section.label}
                  </li>
                )}
                {section.rows.map(row => (
                  <PickerRow
                    key={row.id}
                    row={row}
                    id={optionId(row.id)}
                    selected={row.id === active}
                    going={row.id === going}
                    how={how}
                    other={otherOf(row)}
                    onTake={as => take(row, as)}
                    onOver={() => {
                      byKey.current = false
                      if (row.id !== active) mark(row.id)
                    }}
                  />
                ))}
              </ul>
            ))}
          </div>
        </GlideMenu>
      </div>
      {session === null ? (
        <PlaceNotice
          attempt={attempt}
          onDismiss={() => {
            changes.dismiss({ tenant, session })
            input.current?.focus()
          }}
          onAgain={() => input.current?.focus()}
        />
      ) : null}
      <footer className="omne-place-foot">
        <p>
          {current === undefined ? null : (
            <>
              <span>{`${ENTER}：${effect(how, current) ?? NO_CHANGE}`}</span>
              {otherVerb === null ? null : <span>{`${MOD_ENTER}：${otherVerb}`}</span>}
            </>
          )}
        </p>
        {notes.map(note => (
          <p key={note}>{note}</p>
        ))}
      </footer>
    </div>
  )
}

/** The picker over what it was opened from. Closed by a key it gives the focus back to where it was; after a pick `focusNext` may take it elsewhere. */
export function PlacePopover({
  open,
  onClose,
  focusNext,
  side,
  anchor,
  children,
  ...picker
}: Omit<PickerProps, 'onDone'> &
  Readonly<{
    open: boolean
    onClose: () => void
    focusNext?: () => void
    side: 'top' | 'bottom'
    anchor?: RefObject<Element | null>
    children: ReactNode
  }>) {
  const { changes, tenant, session } = picker
  const origin = useRef<HTMLElement | null>(null)
  const left = useRef<'by-key' | 'elsewhere'>('by-key')
  useLayoutEffect(() => {
    if (!open) return
    left.current = 'by-key'
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    changes.tidy({ tenant, session })
  }, [open, changes, tenant, session])
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (next) return
        changes.tidy({ tenant, session })
        onClose()
      }}
    >
      {anchor === undefined ? (
        <PopoverAnchor asChild>{children}</PopoverAnchor>
      ) : (
        <>
          <PopoverAnchor virtualRef={anchor as RefObject<Element>} />
          {children}
        </>
      )}
      {open ? (
        <PopoverContent
          side={side}
          align="start"
          sideOffset={8}
          className="omne-place-popover w-auto p-0"
          aria-label={picker.label}
          onEscapeKeyDown={event => {
            if (event.isComposing) event.preventDefault()
          }}
          onInteractOutside={() => {
            left.current = 'elsewhere'
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            if (left.current === 'by-key') origin.current?.focus({ preventScroll: true })
          }}
        >
          <Picker
            key={picker.words}
            {...picker}
            onDone={() => {
              // At once: the next key pressed belongs to where the focus goes, not to a picker on its way out.
              if (focusNext !== undefined) {
                left.current = 'elsewhere'
                focusNext()
              }
              onClose()
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
