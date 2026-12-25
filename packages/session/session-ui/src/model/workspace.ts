import {
  stepList,
  UNREAD,
  type ListEffect,
  type ListedWorkspace,
  type ListEvent,
  type SessionList,
} from './session-list.ts'
import { INITIAL, step, underWay, type Effect, type Event, type State } from './session-machine.ts'

/** The sessions of one workspace, as a person narrowed the list to them. */
export type Narrowed = Readonly<{ workspace: string; list: SessionList }>
/** The workspaces the listed sessions work in, none until the server said; with `more`, only the ones used last. */
export type WorkspacesInUse = Readonly<{ workspaces: readonly ListedWorkspace[]; more: boolean }>
/** `list` holds every session whatever the person narrowed to: the rest of the page finds sessions in it. `asked` is the last token of the narrowed lists let go of: an answer to one of those is of none that follows. */
export type Workspace = Readonly<{
  session: State
  list: SessionList
  narrowed: Narrowed | null
  asked: number
  inUse: WorkspacesInUse
}>
type NarrowEvent = Readonly<{ kind: 'list-narrow'; workspace: string | null }>
export type WorkspaceEvent = Event | ListEvent | NarrowEvent
export type WorkspaceEffect = Effect | ListEffect
export type WorkspaceStep = Readonly<{
  workspace: Workspace
  effects: readonly WorkspaceEffect[]
}>

export const INITIAL_WORKSPACE: Workspace = {
  session: INITIAL,
  list: UNREAD,
  narrowed: null,
  asked: 0,
  inUse: { workspaces: [], more: false },
}

function isListEvent(event: WorkspaceEvent): event is ListEvent {
  return (
    event.kind === 'list-load' ||
    event.kind === 'list-back' ||
    event.kind === 'list-changed' ||
    event.kind === 'list-more' ||
    event.kind === 'list-read'
  )
}

function stepNarrowed(workspace: Workspace, narrowed: Narrowed, event: ListEvent): WorkspaceStep {
  const next = stepList(narrowed.list, event, true)
  if (next.list === narrowed.list) return { workspace, effects: [] }
  const within = narrowed.workspace
  return {
    workspace: { ...workspace, narrowed: { ...narrowed, list: next.list } },
    effects: next.effects.map(effect => ({ ...effect, within })),
  }
}

function inUseAfter(workspace: Workspace, event: ListEvent): Workspace['inUse'] {
  if (event.kind !== 'list-read' || event.answer.outcome !== 'succeeded') return workspace.inUse
  const { workspaces, moreWorkspaces: more = false } = event.answer.body
  return workspaces === undefined ? workspace.inUse : { workspaces, more }
}

function stepMain(workspace: Workspace, event: ListEvent): WorkspaceStep {
  const next = stepList(workspace.list, event)
  return next.list === workspace.list
    ? { workspace, effects: [] }
    : {
        workspace: { ...workspace, list: next.list, inUse: inUseAfter(workspace, event) },
        effects: next.effects,
      }
}

function stepLists(workspace: Workspace, event: ListEvent): WorkspaceStep {
  const { narrowed } = workspace
  if (event.kind === 'list-more' || event.kind === 'list-read') {
    if (event.within === undefined) return stepMain(workspace, event)
    return narrowed?.workspace === event.within
      ? stepNarrowed(workspace, narrowed, event)
      : { workspace, effects: [] }
  }
  const main = stepMain(workspace, event)
  if (narrowed === null) return main
  const both = stepNarrowed(main.workspace, narrowed, event)
  return { workspace: both.workspace, effects: [...main.effects, ...both.effects] }
}

function narrow(workspace: Workspace, to: string | null): WorkspaceStep {
  if (to === (workspace.narrowed?.workspace ?? null)) return { workspace, effects: [] }
  const asked = workspace.narrowed?.list.issued ?? workspace.asked
  const left = { ...workspace, narrowed: null, asked }
  if (to === null) return { workspace: left, effects: [] }
  const unread = { kind: 'unread', issued: asked } as const
  return stepNarrowed(left, { workspace: to, list: unread }, { kind: 'list-load' })
}

export function stepWorkspace(workspace: Workspace, event: WorkspaceEvent): WorkspaceStep {
  if (event.kind === 'list-narrow') return narrow(workspace, event.workspace)
  if (isListEvent(event)) return stepLists(workspace, event)
  const next = step(workspace.session, event)
  if (next.state === workspace.session) return { workspace, effects: next.effects }
  if (!isActivity(workspace.session, next.state) && !leftList(event))
    return { workspace: { ...workspace, session: next.state }, effects: next.effects }
  const reload = stepLists({ ...workspace, session: next.state }, { kind: 'list-load' })
  return { workspace: reload.workspace, effects: [...next.effects, ...reload.effects] }
}

const leftList = (event: Event): boolean =>
  event.kind === 'send-answered' && event.answer.outcome === 'archived'

function isActivity(before: State, after: State): boolean {
  if (before.kind === 'creating') return after.kind === 'open'
  if (before.kind !== 'open' || after.kind !== 'open' || before.session !== after.session)
    return false
  if (underWay(before.run) && after.run.kind === 'idle') return true
  const accepted = new Set(
    before.inputs.filter(input => input.status === 'accepted').map(input => input.acceptId),
  )
  return after.inputs.some(input => input.status === 'accepted' && !accepted.has(input.acceptId))
}
