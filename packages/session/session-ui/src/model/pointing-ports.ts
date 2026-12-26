import type { Reader } from '@omne-harness/shell-contract'
import type { MentionQuery, Unattached } from './mention-list.ts'
import type { PlaceChanges, PlaceTarget } from './place-change.ts'
import type { PlaceMemory } from './place-memory.ts'
import type { FileCopy, MentionOpened } from '../points.ts'
import type { SaidMention } from './said-mentions.ts'
import type { PointingDesk } from './pointing-desk.ts'
import type { Pointed } from './words.ts'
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
  desk: PointingDesk
  /** Points at it, and tells the person when it could not be. */
  point: (things: readonly Pointed[]) => void
  /** As pointing does, for what says itself what it is. */
  drop: (things: readonly Pointed[]) => void
  open: OpenMention
  copy: (mention: SaidMention) => Promise<FileCopy | null>
  passages?: string | undefined
}>

/** `nobody`: there is none who opens this kind now. */
export type OpenMention = (mention: SaidMention) => Promise<MentionOpened | 'nobody'>

const MOST_USED = 5

function workspaceIn(key: string): MentionQuery['used'] {
  const read: unknown = JSON.parse(key.startsWith('[') ? key : '[]')
  const [workspace, instance] = read as readonly unknown[]
  return typeof workspace === 'string' && typeof instance === 'string'
    ? [{ workspace, instance }]
    : []
}

const placesOf = (store: WorkspaceSelectionStore, { tenant, session }: At): number => {
  const now = store.here(tenant, session)
  return now.kind === 'read' ? now.here.places.length : 0
}

/** Resolves once the person has said which way, when others work with the same DRB. */
async function attached(
  changes: PlaceChanges,
  store: WorkspaceSelectionStore,
  at: At,
  target: PlaceTarget,
): Promise<boolean> {
  const before = placesOf(store, at)
  if (await changes.pick(at, target, 'attach')) return true
  if (changes.read(at).kind !== 'asking') return false
  await new Promise<void>(resolve => {
    const stop = changes.subscribe(at, () => {
      const { kind } = changes.read(at)
      if (kind === 'asking' || kind === 'going') return
      stop()
      resolve()
    })
  })
  return placesOf(store, at) > before
}

export const attachDirectory =
  (changes: PlaceChanges, store: WorkspaceSelectionStore) =>
  (at: At, directory: string): Promise<boolean> =>
    attached(changes, store, at, { kind: 'directory', directory })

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
  desk: PointingDesk,
  tell: (why: string) => void,
  mentions: Pick<PointingPorts, 'open' | 'copy'>,
  passages?: string,
): PointingPorts => ({
  ...mentions,
  passages,
  desk,
  point: things => {
    const done = desk.point(things)
    if (done !== true) tell(done)
  },
  drop: things => {
    const done = desk.drop(things)
    if (done !== true) tell(done)
  },
  attach: (at, target, name) => {
    const resource = { kind: 'workspace', ...target } as const
    return attached(changes, store, at, { kind: 'place', resource, name })
  },
  used: tenant => memory.read(tenant).recent.flatMap(workspaceIn).slice(0, MOST_USED),
  changed: at => files.get()?.recent(at) ?? [],
})
