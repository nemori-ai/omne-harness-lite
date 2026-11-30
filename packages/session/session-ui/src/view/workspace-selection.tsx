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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FOLD_RANK, FoldedChoice, HeadingChoice, useHeadingRead } from './heading-fold.tsx'
import { useOffered } from './use-offered.ts'
import {
  reasonText,
  sameTarget,
  type WorkspaceChoice,
  type WorkspaceSelectionStore,
  type WorkspaceSelectionView,
  type WorkspaceTarget,
} from '../model/workspace-selection.ts'
import { sessionHeaderWorkspace } from '../parts.ts'

const NONE = '::none'
const valueOf = (target: WorkspaceTarget | null): string =>
  target === null ? NONE : JSON.stringify([target.workspace, target.instance])

function targetOf(choices: readonly WorkspaceChoice[], picked: string): WorkspaceTarget | null {
  const choice = choices.find(offered => valueOf(offered) === picked)
  return choice === undefined ? null : { workspace: choice.workspace, instance: choice.instance }
}

function WorkspaceSelect({
  label,
  value,
  shown,
  choices,
  onValueChange,
}: {
  readonly label: string
  readonly value: WorkspaceTarget | null
  readonly shown: string
  readonly choices: readonly WorkspaceChoice[]
  readonly onValueChange: (value: WorkspaceTarget | null) => void
}) {
  return (
    <Select
      value={valueOf(value)}
      onValueChange={picked => onValueChange(targetOf(choices, picked))}
    >
      <SelectTrigger aria-label={label} size="sm">
        <SelectValue>{shown}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>不选工作区</SelectItem>
        {choices.map(choice => (
          <SelectItem key={valueOf(choice)} value={valueOf(choice)} disabled={!choice.selectable}>
            {choice.label}
            {choice.note === null ? null : (
              <span className="omne-session-workspace-note">（{choice.note}）</span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

type Read = Extract<WorkspaceSelectionView, { kind: 'read' }>

// The instance a session stands at stays in the list even when nobody offers it any more.
function withCurrent(choices: readonly WorkspaceChoice[], view: Read): readonly WorkspaceChoice[] {
  const at = view.workspace
  if (at === null || choices.some(choice => sameTarget(choice, at))) return choices
  const label = view.directory ?? at.instance
  return [{ ...at, label, selectable: false, note: '不在现在的列表里' }, ...choices]
}

const placeText = (view: Read): string =>
  view.state === 'unusable'
    ? `工作区用不了：${reasonText(view.reason ?? '')}`
    : `工作目录：${view.directory ?? ''}`

type Props = Readonly<{ store: WorkspaceSelectionStore; tenant: string; session: string }>

export function WorkspaceAction({ store, tenant, session }: Props) {
  const inBar = useHeadingRead(store, tenant, session)
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const listing = useOffered(store, tenant, inBar)
  const [said, say] = useState<string | null>(null)
  useEffect(() => {
    if (inBar) say(null)
  }, [store, tenant, session, inBar])
  const told = said === null ? null : <span role="status">{said}</span>
  if (view.kind === 'unread') return null
  if (view.kind === 'unreadable') {
    const reason = `工作目录读不到：${view.reason}`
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
  const choices = listing.kind === 'listed' ? withCurrent(listing.choices, view) : null
  const shown = choices?.find(choice => sameTarget(choice, view.workspace))?.label ?? '不选工作区'
  const place = placeText(view)
  const select = (target: WorkspaceTarget | null, tell: (text: string) => void) =>
    void store.select(tenant, session, target).then(tell)
  return (
    <HeadingChoice
      rank={FOLD_RANK.workspace}
      bar={
        <span className="omne-session-workspace" {...sessionHeaderWorkspace.props}>
          {choices === null ? null : (
            <WorkspaceSelect
              label="工作区"
              value={view.workspace}
              shown={shown}
              choices={choices}
              onValueChange={target => select(target, say)}
            />
          )}
          <span className="omne-session-workspace-place" title={place}>
            {place}
          </span>
          {told}
        </span>
      }
      menu={tell => (
        <>
          {choices === null ? null : (
            <FoldedChoice
              label="工作区"
              value={valueOf(view.workspace)}
              shown={shown}
              options={[
                { value: NONE, label: '不选工作区' },
                ...choices.map(choice => ({
                  value: valueOf(choice),
                  label: choice.label,
                  note: choice.note,
                  disabled: !choice.selectable,
                })),
              ]}
              onPick={picked => select(targetOf(choices, picked), tell)}
            />
          )}
          <DropdownMenuItem disabled title={place}>
            <span className="omne-session-workspace-place">{place}</span>
          </DropdownMenuItem>
        </>
      )}
    />
  )
}

/** The instance the next new session starts in: none until a person picks one on offer. The choice is a `⋯`-like
 * menu on the row of 新建会话, so it shows up without moving the list; the picked place is said in that row. */
export function useNewSessionWorkspace(
  store: WorkspaceSelectionStore,
  tenant: string,
): Readonly<{ workspace: WorkspaceTarget | undefined; picker: ReactNode; place: string | null }> {
  const listing = useOffered(store, tenant)
  const [picked, pick] = useState<WorkspaceTarget | null>(null)
  if (listing.kind !== 'listed' || listing.choices.length === 0)
    return { workspace: undefined, picker: null, place: null }
  const { choices } = listing
  const offered = choices.find(choice => choice.selectable && sameTarget(choice, picked))
  const workspace =
    offered === undefined ? undefined : { workspace: offered.workspace, instance: offered.instance }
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
          value={valueOf(workspace ?? null)}
          onValueChange={value => pick(targetOf(choices, value))}
        >
          <DropdownMenuRadioItem value={NONE}>不选工作区</DropdownMenuRadioItem>
          {choices.map(choice => (
            <DropdownMenuRadioItem
              key={valueOf(choice)}
              value={valueOf(choice)}
              disabled={!choice.selectable}
            >
              {choice.label}
              {choice.note === null ? null : (
                <span className="omne-session-workspace-note">（{choice.note}）</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return { workspace, picker, place: offered?.label ?? null }
}
