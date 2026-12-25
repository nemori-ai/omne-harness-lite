import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FolderIcon,
  IconButton,
  LockIcon,
  MatterIcon,
  RetryIcon,
} from '@omne-harness/ui-kit'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { outcomeSentence } from '../model/notices.ts'
import { placeKey } from '../model/place-memory.ts'
import {
  resourceOf,
  type AttachedPlace,
  type AttachedThrough,
  type ResourceChoice,
  type SessionResource,
} from '../model/session-resources.ts'
import type { SessionWorkStore } from '../model/session-work.ts'
import type { InLine } from '../model/waiting-words.ts'
import type {
  WorkspaceSelectionStore,
  WorkspaceSelectionView,
} from '../model/workspace-selection.ts'
import { sessionComposerWorkspace } from '../parts.ts'
import { ComposerKeysContext } from './composer.tsx'
import { REREAD_EVERY_MS, usePaced } from './paced.ts'
import { PlaceNotice, PlacePopover, usePlaceAttempt, type PlacePicking } from './place-picker.tsx'
import { useOffered } from './use-offered.ts'

const NOT_CHOSEN = '不选工作区'
const NOT_CHOSEN_HINT = '不选时 agent 的文件工具不限在哪个目录，比选了一个能碰到的还多'
const EMPTIED = '没有工作区'
const EMPTIED_WORDS = `读写都不许；要不限目录，选「${NOT_CHOSEN}」`
const NO_CHOICES = '现在没有能选的工作区'
const GOING = '正在换过去'

const EFFECTS = ['目录、文件范围和 AGENTS.md 从下一步起', 'Skill 等能力从下一轮起']
const RUNNING = '已经发出的动作在原来的目录做完'

type Chip = Readonly<{ key: string; words: string; hint: string; icon?: 'drb' | 'read-only' }>
export type ChipAction = Readonly<{ label: string; run: () => void }>

const CHIP_ICONS = { drb: MatterIcon, 'read-only': LockIcon } as const

function placeWords(place: AttachedPlace, places: readonly AttachedPlace[]): string {
  const { standing, name } = place
  const twin = places.some(other => other !== place && other.name === name)
  return twin && standing.kind === 'usable' ? standing.directory : name
}

function placeChip(place: AttachedPlace, places: readonly AttachedPlace[]): Chip {
  const { standing } = place
  const words = placeWords(place, places)
  const key = JSON.stringify([place.workspace, place.instance, place.subdirectory])
  if (standing.kind !== 'usable')
    return {
      key,
      words: `${words} · ${standing.kind === 'unread' ? '暂时读不出' : '用不了'}`,
      hint: standing.reason,
    }
  const hint = standing.directory
  return place.writable
    ? { key, words, hint }
    : { key, words, hint: `只读：${hint}`, icon: 'read-only' }
}

function drbWords({ drb, title, unusable, silent }: AttachedThrough) {
  const name = title ?? `DRB ${drb}`
  if (unusable !== null) return { words: `${name} · 用不了`, hint: unusable }
  if (silent.length === 0) return { words: name, hint: '这份 DRB 带来下面这几个工作区' }
  const missing = silent.map(each => `「${each}」`).join('')
  return { words: `${name} · 少了${missing}`, hint: `${missing}没有答出来，暂时读不出` }
}

export function chipsOf(resource: SessionResource): readonly Chip[] {
  switch (resource.kind) {
    case 'unread':
    case 'unreadable':
      return []
    case 'none':
      return [{ key: 'none', words: NOT_CHOSEN, hint: NOT_CHOSEN_HINT }]
    case 'emptied':
      return [{ key: 'emptied', words: EMPTIED, hint: EMPTIED_WORDS }]
    case 'attached': {
      const { through, places } = resource
      const each = places.map(place => placeChip(place, places))
      if (through === null) return each
      return [{ key: through.drb, icon: 'drb', ...drbWords(through) }, ...each]
    }
  }
}

function ChipFace({ chip }: { readonly chip: Chip }) {
  const ChipIcon = chip.icon === undefined ? null : CHIP_ICONS[chip.icon]
  return (
    <>
      {ChipIcon === null ? null : <ChipIcon aria-hidden="true" />}
      <span>{chip.words}</span>
    </>
  )
}

/** One workspace of the line. With one thing to do a press does it; with more it opens them as a menu. */
function PlaceChip({
  chip,
  actions,
  open,
}: {
  readonly chip: Chip
  readonly actions: readonly ChipAction[]
  readonly open: boolean
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<ChipAction | null>(null)
  const [first, ...others] = actions
  if (first === undefined)
    return (
      <span className="omne-attached-chip" title={chip.hint}>
        <ChipFace chip={chip} />
      </span>
    )
  const face = (press?: () => void): ReactNode => (
    <Button
      ref={trigger}
      variant="ghost"
      size="compact"
      className="omne-attached-chip"
      title={chip.hint}
      {...(press === undefined
        ? {}
        : { onClick: press, 'aria-haspopup': 'dialog', 'aria-expanded': open })}
    >
      <ChipFace chip={chip} />
    </Button>
  )
  if (others.length === 0) return face(first.run)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{face()}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        onCloseAutoFocus={event => {
          event.preventDefault()
          trigger.current?.focus({ preventScroll: true })
          // What it opens takes the focus from the chip, so only once the menu let go of it.
          chosen.current?.run()
          chosen.current = null
        }}
      >
        {actions.map(action => (
          <DropdownMenuItem
            key={action.label}
            onSelect={() => {
              chosen.current = action
            }}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function useDrbTitle(store: WorkspaceSelectionStore, tenant: string, drb: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      drb === null ? () => undefined : store.subscribeDrbTitle(tenant, drb, listener),
    [store, tenant, drb],
  )
  useEffect(() => {
    if (drb !== null) void store.loadDrbTitle(tenant, drb)
  }, [store, tenant, drb])
  return useSyncExternalStore(subscribe, () => (drb === null ? null : store.drbTitle(tenant, drb)))
}

/** What the line is drawn by. `shut`: why it can only be looked at, for a person; null while it can be changed. */
export type AttachedNow = Readonly<{
  revision: string | null
  shut: string | null
  running: boolean
  inLine: InLine
}>

type LineProps = PlacePicking &
  AttachedNow &
  Readonly<{
    choice: ResourceChoice
    work: SessionWorkStore
    tenant: string
    session: string
    onOpenDrb?: (drb: string) => void
  }>

function useSelection({
  store,
  changes,
  tenant,
  session,
  revision,
}: LineProps): WorkspaceSelectionView {
  const at = usePaced(revision, REREAD_EVERY_MS)
  useEffect(() => void store.load(tenant, session), [store, tenant, session, at])
  const subscribe = useCallback(
    (listener: () => void) =>
      store.subscribe(tenant, session, () => {
        changes.settle({ tenant, session })
        listener()
      }),
    [store, changes, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => store.read(tenant, session))
}

function useNotes({ work, tenant, session, running, inLine }: LineProps): readonly string[] {
  const subscribe = useCallback(
    (listener: () => void) => work.subscribe(tenant, session, listener),
    [work, tenant, session],
  )
  const { pending } = useSyncExternalStore(subscribe, () => work.read(tenant, session))
  const waiting =
    pending.kind === 'read'
      ? pending.items.filter(input => input.role === 'user' && inLine(input.position) !== undefined)
          .length
      : 0
  const count = `${pending.kind === 'read' && pending.more ? '至少 ' : ''}${String(waiting)}`
  return [
    ...EFFECTS,
    ...(running ? [RUNNING] : []),
    ...(waiting === 0 ? [] : [`排着的 ${count} 句会在新的工作区里做`]),
  ]
}

const atOf = (view: WorkspaceSelectionView): string | null =>
  view.kind === 'read' && view.emptied !== true ? placeKey(view.resource) : null

/** The last line of the composer's sheet: what the session works in, and where a person changes it. */
export function AttachedLine(props: LineProps) {
  const { store, memory, changes, pickDirectory, choice, tenant, session, shut, onOpenDrb } = props
  const view = useSelection(props)
  const drb = view.kind === 'read' && view.resource?.kind === 'drb' ? view.resource.drb : null
  const title = useDrbTitle(store, tenant, drb)
  const [opened, open] = useState<Readonly<{ words: string }> | null>(null)
  const attempt = usePlaceAttempt(changes, tenant, session)
  const notes = useNotes(props)
  const handles = useContext(ComposerKeysContext)?.handles
  const offered = [
    useOffered(store, tenant, shut === null).kind,
    useOffered(store.drbs, tenant, shut === null).kind,
  ].some(kind => kind !== 'absent')
  const going = attempt.kind === 'going'
  const why = shut ?? (offered ? (going ? GOING : null) : NO_CHOICES)
  useEffect(
    () => choice.show({ tenant, session, why, open: words => open({ words }) }),
    [choice, tenant, session, why],
  )
  useEffect(() => {
    if (why !== null) open(null)
  }, [why])
  const resource = resourceOf(view, title)
  const ask = (): void => void choice.ask(tenant, session)
  const actions: readonly ChipAction[] =
    why === null
      ? [
          { label: '换成别的…', run: ask },
          ...(drb === null || onOpenDrb === undefined
            ? []
            : [{ label: '打开这份 DRB', run: () => onOpenDrb(drb) }]),
        ]
      : []
  // With nobody to list workspaces there is none to choose: the line only says where that is.
  const plain = view.kind === 'read' && view.resource === null && !offered ? view.directory : null
  const chips = plain === null ? chipsOf(resource) : []
  // It shows where the session is going at once, and goes back to where it is when it did not get there.
  const shown = going ? [{ key: 'going', words: attempt.name, hint: GOING }] : chips
  const line = useRef<HTMLDivElement>(null)
  const sheet = useRef<Element | null>(null)
  useLayoutEffect(() => {
    sheet.current = line.current?.closest('.omne-composer') ?? line.current
  })
  const whole = title === null ? '这份 DRB' : `「${title}」`
  return (
    <PlacePopover
      store={store}
      memory={memory}
      changes={changes}
      {...(pickDirectory === undefined ? {} : { pickDirectory })}
      label="换工作区"
      tenant={tenant}
      session={session}
      at={atOf(view)}
      words={opened?.words ?? ''}
      verb={drb === null ? '回车：换成它' : `回车：换成它，${whole}整份换掉`}
      notes={notes}
      open={opened !== null}
      onClose={() => open(null)}
      focusNext={() => handles?.current()?.focus()}
      side="top"
      anchor={sheet}
    >
      <div
        ref={line}
        className="omne-attached"
        aria-busy={going || undefined}
        {...sessionComposerWorkspace.props}
      >
        {resource.kind === 'unreadable' ? (
          <span role="status">
            读不出在哪个工作区：{outcomeSentence(resource.reason)}
            <IconButton
              label="再读一次"
              size="icon-compact"
              onClick={() => void store.load(tenant, session)}
            >
              <RetryIcon aria-hidden="true" />
            </IconButton>
          </span>
        ) : (
          <>
            {resource.kind === 'unread' ? null : (
              <FolderIcon aria-hidden="true" className="omne-attached-mark" />
            )}
            {plain === null ? null : <span>工作目录：{plain}</span>}
            {shown.map(chip => (
              <PlaceChip key={chip.key} chip={chip} actions={actions} open={opened !== null} />
            ))}
            {resource.kind === 'emptied' && !going ? <span>{EMPTIED_WORDS}</span> : null}
          </>
        )}
        <PlaceNotice attempt={attempt} onDismiss={() => changes.dismiss({ tenant, session })} />
      </div>
    </PlacePopover>
  )
}
