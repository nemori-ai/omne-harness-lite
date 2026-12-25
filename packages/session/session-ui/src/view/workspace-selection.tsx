import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import {
  FOLD_RANK,
  FoldedChoice,
  HeadingChoice,
  useHeadingFolded,
  useHeadingRead,
  useSaidOnce,
} from './heading-fold.tsx'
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
import { sessionHeaderWorkspace } from '../parts.ts'
import { outcomeSentence } from '../model/notices.ts'

const NONE = '::none'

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
  readonly value: SelectedResource | null
  readonly shown: string
  readonly choices: Choices
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onValueChange: (value: SelectedResource | null) => void
}) {
  return (
    <Select
      value={valueOf(value)}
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
  onOpenDrb?: (drb: string) => void
}>

export function WorkspaceAction({ store, choice, tenant, session, onOpenDrb }: Props) {
  const inBar = useHeadingRead(store, tenant, session)
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const workspaces = useOffered(store, tenant, inBar)
  const drbs = useOffered(store.drbs, tenant, inBar)
  const [choosing, setChoosing] = useState(false)
  const folded = useHeadingFolded(FOLD_RANK.workspace)
  const offers = choicesOf(workspaces, drbs) !== null
  useEffect(
    () =>
      inBar && !folded && offers
        ? choice.show(tenant, session, () => setChoosing(true))
        : undefined,
    [inBar, folded, offers, choice, tenant, session],
  )
  const drbLabel = useDrbLabel(store, tenant, view.kind === 'read' ? drbOf(view) : null)
  const [said, say] = useState<string | null>(null)
  useSaidOnce(said, say)
  useEffect(() => {
    if (inBar) say(null)
  }, [store, tenant, session, inBar])
  const told =
    said === null ? null : (
      <span className="omne-session-receipt" role="status">
        {said}
      </span>
    )
  if (view.kind === 'unread') return null
  if (view.kind === 'unreadable') {
    const reason = `工作目录读不到：${outcomeSentence(view.reason)}`
    return (
      <HeadingChoice
        rank={FOLD_RANK.workspace}
        bar={
          <span className="omne-session-workspace" {...sessionHeaderWorkspace.props}>
            <span role="status">{reason}</span>
            {told}
          </span>
        }
        menu={() => <DropdownMenuItem disabled>{reason}</DropdownMenuItem>}
      />
    )
  }
  const offered = choicesOf(workspaces, drbs)
  const choices = offered === null ? null : withCurrent(offered, view, drbLabel)
  const at = view.resource ?? null
  const shown =
    drbLabel ??
    choices?.workspaces.find(choice => sameTarget(choice, workspaceAt(at)))?.label ??
    '不选工作区'
  const place = placeOf(view, drbLabel)
  const openedDrb = drbOf(view)
  const sentence =
    choices === null && drbLabel !== null && view.state !== 'unusable'
      ? `${drbLabel} · ${place.text}`
      : place.text
  const select = (target: SelectedResource | null, tell: (text: string) => void) =>
    void store.select(tenant, session, target).then(text => {
      if (text !== null) tell(text)
    })
  return (
    <HeadingChoice
      rank={FOLD_RANK.workspace}
      bar={
        <span className="omne-session-workspace" {...sessionHeaderWorkspace.props}>
          {choices === null ? null : (
            <ResourceSelect
              label="工作区"
              value={at}
              shown={shown}
              choices={choices}
              open={choosing}
              onOpenChange={setChoosing}
              onValueChange={target => select(target, say)}
            />
          )}
          {openedDrb === null || onOpenDrb === undefined ? null : (
            <IconButton
              label="打开这份 DRB"
              size="icon-compact"
              onClick={() => onOpenDrb(openedDrb)}
            >
              <OpenIcon aria-hidden="true" />
            </IconButton>
          )}
          <span className="omne-session-workspace-place" title={place.hint}>
            {sentence}
          </span>
          {told}
        </span>
      }
      menu={tell => (
        <>
          {choices === null ? null : (
            <FoldedChoice
              label="工作区"
              value={valueOf(at)}
              shown={shown}
              options={[
                { value: NONE, label: '不选工作区' },
                ...choices.workspaces.map(workspaceOption),
                ...choices.drbs.map(choice => ({
                  ...drbOption(choice),
                  note: choice.note ?? 'DRB',
                })),
              ]}
              onPick={picked => select(resourceOf(choices, picked), tell)}
            />
          )}
          {openedDrb === null || onOpenDrb === undefined ? null : (
            <DropdownMenuItem onSelect={() => onOpenDrb(openedDrb)}>打开这份 DRB</DropdownMenuItem>
          )}
          <DropdownMenuLabel className="omne-session-place-line">
            <span className="omne-session-workspace-place" title={place.hint}>
              {sentence}
            </span>
          </DropdownMenuLabel>
        </>
      )}
    />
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
