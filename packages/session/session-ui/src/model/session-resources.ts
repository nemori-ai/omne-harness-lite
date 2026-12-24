import { reasonText, type WorkspaceSelectionView } from './workspace-selection.ts'
import type { WorkspaceSelectionStore } from './workspace-selection.ts'

/** One workspace attached to a session. `subdirectory`: only that directory of the instance is. A reason is words for a person. */
export type AttachedPlace = Readonly<{
  workspace: string
  instance: string
  subdirectory: string | null
  name: string
  writable: boolean
  standing:
    | Readonly<{ kind: 'usable'; directory: string }>
    | Readonly<{ kind: 'unusable' | 'unread'; reason: string }>
}>

/** The DRB the attached workspaces come from. `unusable`: why nothing of it can be used now; its title is null while it is not known. */
export type AttachedThrough = Readonly<{
  drb: string
  title: string | null
  unusable: string | null
}>

/** What a session works in now. `emptied`: all it had was taken away, so its agent reaches no file; with `none` files are not limited. In `places` the main workspace is first, and one that cannot be used now keeps its place. */
export type SessionResource =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'emptied' }>
  | Readonly<{
      kind: 'attached'
      through: AttachedThrough | null
      places: readonly AttachedPlace[]
    }>

export interface SessionResources {
  /** The same value until something of it changed. */
  read(tenant: string, session: string): SessionResource
  subscribe(tenant: string, session: string, listener: () => void): () => void
  /** Opens the choice of what the session works in; false when that session is not on show, or cannot be changed. */
  choose(tenant: string, session: string): boolean
}

type Selected = Extract<WorkspaceSelectionView, { kind: 'read' }>
type Attached = NonNullable<Selected['attached']>[number]

function standingOf({ state, directory, reason }: Attached): AttachedPlace['standing'] {
  if (state === 'usable' && directory !== null) return { kind: 'usable', directory }
  if (state === 'unread') return { kind: 'unread', reason: '现在读不出它在哪' }
  return { kind: 'unusable', reason: reasonText(reason ?? '') }
}

const placeOf = (attached: Attached): AttachedPlace => {
  const { workspace, instance, subdirectory, name, writable } = attached
  return { workspace, instance, subdirectory, name, writable, standing: standingOf(attached) }
}

export function resourceOf(view: WorkspaceSelectionView, title: string | null): SessionResource {
  if (view.kind !== 'read') return view
  const { resource, state, reason } = view
  if (resource === null) return { kind: view.emptied === true ? 'emptied' : 'none' }
  const places = (view.attached ?? []).map(placeOf)
  if (resource.kind === 'workspace') return { kind: 'attached', through: null, places }
  const unusable = state === 'unusable' ? reasonText(reason ?? '') : null
  return { kind: 'attached', through: { drb: resource.drb, title, unusable }, places }
}

type Shown = Readonly<{ tenant: string; session: string; open: () => void }>

/** The one place on show where a person chooses what a session works in. */
export class ResourceChoice {
  private shown: Shown | null = null

  show(tenant: string, session: string, open: () => void): () => void {
    const mine = { tenant, session, open }
    this.shown = mine
    return () => {
      if (this.shown === mine) this.shown = null
    }
  }

  ask(tenant: string, session: string): boolean {
    const { shown } = this
    if (shown === null || shown.tenant !== tenant || shown.session !== session) return false
    shown.open()
    return true
  }
}

type Told = Readonly<{
  view: WorkspaceSelectionView
  title: string | null
  resource: SessionResource
}>

export function sessionResourcesOf(
  store: WorkspaceSelectionStore,
  choice: ResourceChoice,
): SessionResources {
  const told = new Map<string, Told>()
  const drbOf = (view: WorkspaceSelectionView): string | null =>
    view.kind === 'read' && view.resource?.kind === 'drb' ? view.resource.drb : null
  return {
    read(tenant, session) {
      const view = store.read(tenant, session)
      const drb = drbOf(view)
      const title = drb === null ? null : store.drbTitle(tenant, drb)
      const key = JSON.stringify([tenant, session])
      const last = told.get(key)
      if (last !== undefined && last.view === view && last.title === title) return last.resource
      const resource = resourceOf(view, title)
      told.set(key, { view, title, resource })
      return resource
    },
    subscribe(tenant, session, listener) {
      let titled: Readonly<{ drb: string; stop: () => void }> | null = null
      const followTitle = (): void => {
        const drb = drbOf(store.read(tenant, session))
        if (drb === (titled?.drb ?? null)) return
        titled?.stop()
        titled = drb === null ? null : { drb, stop: store.subscribeDrbTitle(tenant, drb, listener) }
        if (drb !== null && store.drbTitle(tenant, drb) === null)
          void store.loadDrbTitle(tenant, drb)
      }
      const stop = store.subscribe(tenant, session, () => {
        followTitle()
        listener()
      })
      followTitle()
      if (store.read(tenant, session).kind === 'unread') void store.load(tenant, session)
      return () => {
        stop()
        titled?.stop()
        titled = null
      }
    },
    choose: (tenant, session) => choice.ask(tenant, session),
  }
}
