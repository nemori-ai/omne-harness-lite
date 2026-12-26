import type { AttachedHere } from './attached-here.ts'
import type { ChoicesView } from './offered-choices.ts'
import { reasonText } from './resource-reasons.ts'
import type {
  WorkspaceChoice,
  AttachedHereView,
  WorkspaceSelectionStore,
  WorkspaceSelectionView,
} from './workspace-selection.ts'

/** One workspace attached to a session. `subdirectory`: only that directory of the instance is. A reason is words for a person; `path`: where it was, null when that is not known. */
export type AttachedPlace = Readonly<{
  workspace: string
  instance: string
  subdirectory: string | null
  name: string
  writable: boolean
  standing:
    | Readonly<{ kind: 'usable'; directory: string }>
    | Readonly<{ kind: 'unusable' | 'unread'; reason: string; path?: string | null }>
}>

/** The DRB the attached workspaces come from. `unusable`: why nothing of it can be used now; its title is null while it is not known. `silent`: what else of it did not answer, by role. */
export type AttachedThrough = Readonly<{
  drb: string
  title: string | null
  unusable: string | null
  silent: readonly string[]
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
  read(tenant: string, session: string): SessionResource
  subscribe(tenant: string, session: string, listener: () => void): () => void
  /** Opens the choice of what the session works in; or why it cannot be opened now, in words for a person. */
  choose(tenant: string, session: string): true | string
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
  const silent = (view.silent ?? []).map(({ name }) => name)
  return { kind: 'attached', through: { drb: resource.drb, title, unusable, silent }, places }
}

type At = Readonly<{ workspace: string; instance: string; subdirectory: string | null }>
export type PathOf = (at: At) => string | null

export function pathIn(choices: ChoicesView<WorkspaceChoice>): PathOf {
  const listed = choices.kind === 'listed' ? choices.choices : []
  return ({ workspace, instance, subdirectory }) => {
    const path = listed.find(
      choice => choice.workspace === workspace && choice.instance === instance,
    )?.path
    if (path == null) return null
    return subdirectory === null ? path : `${path}/${subdirectory}`
  }
}

/** Each that cannot be used with why, as its keeper tells it more closely than Session, and where it was. */
export function toldCloser(
  resource: SessionResource,
  here: AttachedHere | null,
  pathOf: PathOf,
): SessionResource {
  if (resource.kind !== 'attached') return resource
  const places = resource.places.map((place): AttachedPlace => {
    const { workspace, instance, subdirectory, standing } = place
    if (standing.kind === 'usable') return place
    const kept = here?.places.find(
      ({ at }) =>
        at?.workspace === workspace && at.instance === instance && at.subdirectory === subdirectory,
    )
    const said = kept === undefined || kept.standing.kind === 'usable' ? standing : kept.standing
    return { ...place, standing: { ...said, path: pathOf(place) } }
  })
  return { ...resource, places }
}

type Shown = Readonly<{
  tenant: string
  session: string | null
  why: string | null
  open: (words: string) => void
}>

const NOT_SHOWN = '对话页上现在没有这个控件'

/** The places on show where a person chooses what a session works in; for the null session, where new ones start. */
export class ResourceChoice {
  private shown: readonly Shown[] = []

  show(shown: Shown): () => void {
    this.shown = [...this.shown, shown]
    return () => {
      this.shown = this.shown.filter(each => each !== shown)
    }
  }

  can(tenant: string, session: string | null): true | string {
    const shown = this.at(tenant, session)
    return shown === undefined ? NOT_SHOWN : (shown.why ?? true)
  }

  ask(tenant: string, session: string | null, words = ''): true | string {
    const can = this.can(tenant, session)
    if (can === true) this.at(tenant, session)?.open(words)
    return can
  }

  private at(tenant: string, session: string | null): Shown | undefined {
    return this.shown.findLast(each => each.tenant === tenant && each.session === session)
  }
}

function withoutOwn(resource: SessionResource, here: AttachedHereView): SessionResource {
  const isOwn = here.kind === 'read' && here.here.drb?.named === false
  return isOwn && resource.kind === 'attached' ? { ...resource, through: null } : resource
}

type Told = Readonly<{
  view: WorkspaceSelectionView
  here: AttachedHereView
  title: string | null
  choices: ChoicesView<WorkspaceChoice>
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
      const here = store.here(tenant, session)
      const choices = store.choices(tenant)
      const isSame = last?.view === view && last.title === title && last.here === here
      if (isSame && last.choices === choices) return last.resource
      const kept = here.kind === 'read' ? here.here : null
      const resource = toldCloser(withoutOwn(resourceOf(view, title), here), kept, pathIn(choices))
      told.set(key, { view, title, here, choices, resource })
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
      const stopHere = store.subscribeHere(tenant, session, listener)
      const stopChoices = store.subscribeChoices(tenant, listener)
      followTitle()
      if (store.read(tenant, session).kind === 'unread') void store.load(tenant, session)
      return () => {
        stop()
        stopHere()
        stopChoices()
        titled?.stop()
        titled = null
      }
    },
    choose: (tenant, session) => choice.ask(tenant, session),
  }
}
