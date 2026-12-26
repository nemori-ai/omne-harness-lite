import type { Reader } from '@omne-harness/shell-contract'
import type { MentionQuery, Unattached } from './mention-list.ts'
import type { PlaceChanges } from './place-change.ts'
import type { PlaceMemory } from './place-memory.ts'
import type { WorkspaceSelectionStore } from './workspace-selection.ts'

type At = Readonly<{ tenant: string; session: string }>
type Named = Readonly<{ source: string; identity: string }>

/** Whoever knows which files were changed for a person, and that they have not looked at: the latest first. */
export type ChangedFiles = Readonly<{ recent: (at: At) => readonly Named[] }>

/** What the finder is told of a session by whoever knows workspaces; without them it finds all the same. */
export type PointingPorts = Readonly<{
  attach: (at: At, target: Unattached['attach'], name: string) => Promise<boolean>
  used: (tenant: string) => MentionQuery['used']
  changed: (at: At) => readonly Named[]
}>

const MOST_USED = 5

function workspaceIn(key: string): MentionQuery['used'] {
  const read: unknown = JSON.parse(key.startsWith('[') ? key : '[]')
  const [workspace, instance] = read as readonly unknown[]
  return typeof workspace === 'string' && typeof instance === 'string'
    ? [{ workspace, instance }]
    : []
}

/** Resolves once the person has said which way, when others work with the same DRB. */
async function attached(
  changes: PlaceChanges,
  store: WorkspaceSelectionStore,
  at: At,
  target: Unattached['attach'],
  name: string,
): Promise<boolean> {
  const resource = { kind: 'workspace', ...target } as const
  if (await changes.pick(at, { kind: 'place', resource, name }, 'attach')) return true
  if (changes.read(at).kind !== 'asking') return false
  await new Promise<void>(resolve => {
    const stop = changes.subscribe(at, () => {
      const { kind } = changes.read(at)
      if (kind === 'asking' || kind === 'going') return
      stop()
      resolve()
    })
  })
  const now = store.here(at.tenant, at.session)
  return (
    now.kind === 'read' &&
    now.here.places.some(
      place => place.at?.workspace === target.workspace && place.at.instance === target.instance,
    )
  )
}

export const pointingPorts = (
  {
    changes,
    store,
    memory,
  }: Readonly<{
    changes: PlaceChanges
    store: WorkspaceSelectionStore
    memory: PlaceMemory
  }>,
  files: Reader<ChangedFiles>,
): PointingPorts => ({
  attach: (at, target, name) => attached(changes, store, at, target, name),
  used: tenant => memory.read(tenant).recent.flatMap(workspaceIn).slice(0, MOST_USED),
  changed: at => files.get()?.recent(at) ?? [],
})
