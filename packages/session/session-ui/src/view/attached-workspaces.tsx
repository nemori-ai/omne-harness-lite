import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  FolderIcon,
  IconButton,
  OpenIcon,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useSaidOnce } from './heading-fold.tsx'
import { REREAD_EVERY_MS, usePaced } from './paced.ts'
import { useOffered } from './use-offered.ts'
import {
  reasonText,
  sameTarget,
  workspaceAt,
  type DrbChoice,
  type SelectedResource,
  type WorkspaceChoice,
  type WorkspaceSelectionStore,
  type WorkspaceSelectionView,
} from '../model/workspace-selection.ts'
import type { ChoicesView } from '../model/offered-choices.ts'
import type { ResourceChoice } from '../model/session-resources.ts'
import { sessionComposerWorkspace } from '../parts.ts'
import { outcomeSentence } from '../model/notices.ts'

const NONE = '::none'
const EMPTIED = 'emptied'

type Choices = Readonly<{ workspaces: readonly WorkspaceChoice[]; drbs: readonly DrbChoice[] }>
type Option = Readonly<{
  value: string
  label: string
  note: string | null
  disabled: boolean
  resource: SelectedResource
}>

const valueOf = (resource: SelectedResource | null): string =>
  resource === null
    ? NONE
    : resource.kind === 'drb'
      ? JSON.stringify({ drb: resource.drb })
      : JSON.stringify([resource.workspace, resource.instance])

const workspaceOption = (choice: WorkspaceChoice): Option => {
  const resource = {
    kind: 'workspace',
    workspace: choice.workspace,
    instance: choice.instance,
  } as const
  return {
    value: valueOf(resource),
    label: choice.label,
    note: choice.note,
    disabled: !choice.selectable,
    resource,
  }
}

const drbOption = (choice: DrbChoice): Option => {
  const resource = { kind: 'drb', drb: choice.drb } as const
  return {
    value: valueOf(resource),
    label: choice.label,
    note: choice.note,
    disabled: !choice.selectable,
    resource,
  }
}

const resourceOf = (choices: Choices, picked: string): SelectedResource | null =>
  [...choices.workspaces.map(workspaceOption), ...choices.drbs.map(drbOption)].find(
    option => option.value === picked,
  )?.resource ?? null

function OptionItem({ option }: { readonly option: Option }) {
  return (
    <SelectItem value={option.value} disabled={option.disabled}>
      {option.label}
      {option.note === null ? null : (
        <span className="omne-session-workspace-note">（{option.note}）</span>
      )}
    </SelectItem>
  )
}

function PlaceItem({ option }: { readonly option: Option }) {
  return (
    <DropdownMenuRadioItem value={option.value} disabled={option.disabled}>
      {option.label}
      {option.note === null ? null : (
        <span className="omne-session-workspace-note">（{option.note}）</span>
      )}
    </DropdownMenuRadioItem>
  )
}

function ResourceSelect({
  label,
  value,
  shown,
  choices,
  open,
  onOpenChange,
  onValueChange,
}: {
  readonly label: string
  readonly value: string
  readonly shown: string
  readonly choices: Choices
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onValueChange: (value: SelectedResource | null) => void
}) {
  return (
    <Select
      value={value}
      open={open}
      onOpenChange={onOpenChange}
      onValueChange={picked => onValueChange(resourceOf(choices, picked))}
    >
      <SelectTrigger aria-label={label} size="sm">
        <SelectValue>{shown}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>不选工作区</SelectItem>
        {choices.workspaces.map(choice => (
          <OptionItem
            key={valueOf(workspaceOption(choice).resource)}
            option={workspaceOption(choice)}
          />
        ))}
        {choices.drbs.length === 0 ? null : (
          <SelectGroup>
            <SelectLabel>DRB</SelectLabel>
            {choices.drbs.map(choice => (
              <OptionItem key={choice.drb} option={drbOption(choice)} />
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}

type Read = Extract<WorkspaceSelectionView, { kind: 'read' }>

const listed = <C,>(view: ChoicesView<C>): readonly C[] | null =>
  view.kind === 'listed' ? view.choices : null

/** Both lists, or null while neither kind has anything listed. */
function choicesOf(
  workspaces: ChoicesView<WorkspaceChoice>,
  drbs: ChoicesView<DrbChoice>,
): Choices | null {
  const a = listed(workspaces)
  const b = listed(drbs)
  return a === null && b === null ? null : { workspaces: a ?? [], drbs: b ?? [] }
}

const drbOf = (view: Read): string | null =>
  view.resource?.kind === 'drb' ? view.resource.drb : null

// What a session stands at stays in the list even when nobody offers it any more.
function withCurrent(choices: Choices, view: Read, drbLabel: string | null): Choices {
  const at = workspaceAt(view.resource)
  if (at !== null && !choices.workspaces.some(choice => sameTarget(choice, at))) {
    const label = view.directory ?? at.instance
    const kept = { ...at, label, selectable: false, note: '不在现在的列表里' }
    return { ...choices, workspaces: [kept, ...choices.workspaces] }
  }
  const drb = drbOf(view)
  if (drb === null || drbLabel === null || choices.drbs.some(choice => choice.drb === drb))
    return choices
  const kept = { drb, label: drbLabel, selectable: false, note: '不在现在的列表里' }
  return { ...choices, drbs: [kept, ...choices.drbs] }
}

/** The sentence of where the session works, and every root of a DRB for the hint. */
function placeOf(view: Read, drbLabel: string | null): Readonly<{ text: string; hint: string }> {
  const owner = drbLabel ?? '工作区'
  if (view.state === 'unusable') {
    const text = `${owner}用不了：${reasonText(view.reason ?? '')}`
    return { text, hint: text }
  }
  if (view.emptied === true) {
    const text = '读写都不许；要不限目录，选「不选工作区」'
    return { text, hint: text }
  }
  const first = drbLabel === null ? view.directory : (view.roots[0]?.directory ?? view.directory)
  const text = `工作目录：${first ?? ''}`
  const hint =
    view.roots.length > 1
      ? view.roots.map(root => `${root.member}：${root.directory}`).join('\n')
      : text
  return { text, hint }
}

function useDrbLabel(store: WorkspaceSelectionStore, tenant: string, drb: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      drb === null ? () => undefined : store.subscribeDrbTitle(tenant, drb, listener),
    [store, tenant, drb],
  )
  useEffect(() => {
    if (drb !== null) void store.loadDrbTitle(tenant, drb)
  }, [store, tenant, drb])
  const title = useSyncExternalStore(subscribe, () =>
    drb === null ? null : store.drbTitle(tenant, drb),
  )
  return drb === null ? null : (title ?? `DRB ${drb}`)
}

type Props = Readonly<{
  store: WorkspaceSelectionStore
  choice: ResourceChoice
  tenant: string
  session: string
  revision: string | null
  shut: boolean
  onOpenDrb?: (drb: string) => void
}>

function useSelection({ store, tenant, session, revision }: Props): WorkspaceSelectionView {
  const at = usePaced(revision, REREAD_EVERY_MS)
  useEffect(() => void store.load(tenant, session), [store, tenant, session, at])
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => store.read(tenant, session))
}

export function AttachedWorkspaces(props: Props) {
  const { store, choice, tenant, session, shut, onOpenDrb } = props
  const view = useSelection(props)
  const workspaces = useOffered(store, tenant)
  const drbs = useOffered(store.drbs, tenant)
  const drbLabel = useDrbLabel(store, tenant, view.kind === 'read' ? drbOf(view) : null)
  const [open, setOpen] = useState(false)
  const [said, say] = useState<string | null>(null)
  useSaidOnce(said, say)
  useEffect(() => say(null), [store, tenant, session])
  const offered = shut ? null : choicesOf(workspaces, drbs)
  const choosable = offered !== null && view.kind === 'read'
  useEffect(
    () => (choosable ? choice.show(tenant, session, () => setOpen(true)) : undefined),
    [choice, choosable, tenant, session],
  )
  if (view.kind === 'unread') return null
  const told = said === null ? null : <span role="status">{said}</span>
  if (view.kind === 'unreadable')
    return (
      <div className="omne-session-workspace" {...sessionComposerWorkspace.props}>
        <span role="status">工作目录读不到：{outcomeSentence(view.reason)}</span>
        {told}
      </div>
    )
  const choices = offered === null ? null : withCurrent(offered, view, drbLabel)
  const at = view.resource ?? null
  const shown =
    drbLabel ??
    choices?.workspaces.find(choice => sameTarget(choice, workspaceAt(at)))?.label ??
    (view.emptied === true ? '没有工作区' : '不选工作区')
  const place = placeOf(view, drbLabel)
  const openedDrb = drbOf(view)
  const select = (target: SelectedResource | null) =>
    void store.select(tenant, session, target).then(text => {
      if (text !== null) say(text)
    })
  return (
    <div className="omne-session-workspace" {...sessionComposerWorkspace.props}>
      {choices === null ? null : (
        <ResourceSelect
          label="工作区"
          // Standing at none because all was taken away is not the choice of working without one: that can still be picked.
          value={view.emptied === true ? EMPTIED : valueOf(at)}
          shown={shown}
          choices={choices}
          open={open}
          onOpenChange={setOpen}
          onValueChange={select}
        />
      )}
      {openedDrb === null || onOpenDrb === undefined ? null : (
        <IconButton
          type="button"
          label="打开这份 DRB"
          size="icon-compact"
          onClick={() => onOpenDrb(openedDrb)}
        >
          <OpenIcon aria-hidden="true" />
        </IconButton>
      )}
      <span className="omne-session-workspace-place" title={place.hint}>
        {choices === null && drbLabel !== null && view.state !== 'unusable'
          ? `${drbLabel} · ${place.text}`
          : place.text}
      </span>
      {told}
    </div>
  )
}

/** What the next new session starts at: none until a person picks one on offer. The choice is a menu on the row of
 * 新建会话, so it shows up without moving the list; the picked place is said in that row. */
export function useNewSessionWorkspace(
  store: WorkspaceSelectionStore,
  tenant: string,
): Readonly<{ resource: SelectedResource | undefined; picker: ReactNode; place: string | null }> {
  const choices = choicesOf(useOffered(store, tenant), useOffered(store.drbs, tenant))
  const [picked, pick] = useState<SelectedResource | null>(null)
  if (choices === null || choices.workspaces.length + choices.drbs.length === 0)
    return { resource: undefined, picker: null, place: null }
  const offered = [...choices.workspaces.map(workspaceOption), ...choices.drbs.map(drbOption)].find(
    option => !option.disabled && option.value === valueOf(picked),
  )
  const picker = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="新会话的工作区" className="omne-sessions-new-place-choice">
          <FolderIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>新会话的工作区</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={offered?.value ?? NONE}
          onValueChange={value => pick(resourceOf(choices, value))}
        >
          <DropdownMenuRadioItem value={NONE}>不选工作区</DropdownMenuRadioItem>
          {choices.workspaces.map(workspaceOption).map(option => (
            <PlaceItem key={option.value} option={option} />
          ))}
          {choices.drbs.length === 0 ? null : <DropdownMenuLabel>DRB</DropdownMenuLabel>}
          {choices.drbs.map(drbOption).map(option => (
            <PlaceItem key={option.value} option={option} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return { resource: offered?.resource, picker, place: offered?.label ?? null }
}
