import { Cells } from './offered-choices.ts'
import { keptPlace, placeKey, type PlaceMemory } from './place-memory.ts'
import type { SelectedResource, WorkspaceSelectionStore } from './workspace-selection.ts'

export type PlaceTarget =
  | Readonly<{ kind: 'place'; resource: SelectedResource | null; name: string }>
  | Readonly<{ kind: 'directory'; directory: string }>

type Place = Extract<PlaceTarget, { kind: 'place' }>

/** What a person reads after a pick that did not simply work; `again` is what can be done about it from here. */
export type PlaceTold = Readonly<{
  text: string
  tone: 'danger' | 'neutral' | 'unknown'
  again: Readonly<{ label: string; run: () => void }> | null
  awaited?: Place
}>
export type PlaceAttempt =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'going'; id: string; name: string }>
  | (Readonly<{ kind: 'told' }> & PlaceTold)

const IDLE = { kind: 'idle' } as const
const DIRECTORY = 'directory'

export const targetId = (target: PlaceTarget): string =>
  target.kind === 'directory' ? DIRECTORY : placeKey(target.resource)

const goingName = (target: PlaceTarget): string =>
  target.kind === 'place'
    ? target.name
    : (target.directory.split(/[\\/]/u).findLast(part => part !== '') ?? target.directory)

const told = (
  text: string,
  tone: PlaceTold['tone'] = 'danger',
  again: PlaceTold['again'] = null,
): PlaceAttempt => ({ kind: 'told', text, tone, again })

type Where = Readonly<{ tenant: string; session: string | null }>

/** Changes the place a session works in, or with no session the one new sessions start in, one change of each at a time. */
export class PlaceChanges {
  private readonly attempts = new Cells<PlaceAttempt>(IDLE)
  private readonly store: WorkspaceSelectionStore
  private readonly memory: PlaceMemory
  private readonly newId: () => string

  private readonly moved: (tenant: string) => void

  constructor(
    store: WorkspaceSelectionStore,
    memory: PlaceMemory,
    moved: (tenant: string) => void = () => undefined,
    newId: () => string = () => crypto.randomUUID(),
  ) {
    this.store = store
    this.memory = memory
    this.moved = moved
    this.newId = newId
  }

  read(where: Where): PlaceAttempt {
    return this.attempts.read(keyOf(where))
  }

  subscribe(where: Where, listener: () => void): () => void {
    return this.attempts.subscribe(keyOf(where), listener)
  }

  dismiss(where: Where): void {
    const now = this.read(where)
    if (now.kind === 'told' && now.again === null) this.show(where, IDLE)
  }

  /** Told whenever the session was read again: a change nobody knew the end of is done once it stands there. */
  settle(where: Readonly<{ tenant: string; session: string }>): void {
    const now = this.read(where)
    const view = this.store.read(where.tenant, where.session)
    if (now.kind !== 'told' || now.awaited === undefined || view.kind !== 'read') return
    const { resource } = now.awaited
    if (placeKey(view.resource) !== placeKey(resource) || view.emptied === true) return
    this.moved(where.tenant)
    this.show(where, this.used(where.tenant, now.awaited))
  }

  /** True once the place is the one picked. */
  pick(where: Where, target: PlaceTarget): Promise<boolean> {
    return this.run(where, target, this.newId(), false)
  }

  private async run(
    where: Where,
    target: PlaceTarget,
    request: string,
    registered: boolean,
  ): Promise<boolean> {
    if (this.read(where).kind === 'going') return false
    this.show(where, { kind: 'going', id: targetId(target), name: goingName(target) })
    const next =
      target.kind === 'directory'
        ? await this.claimed(where, target, request, registered)
        : await this.change(where, target, request, registered)
    this.show(where, next)
    return next.kind === 'idle'
  }

  private async claimed(
    where: Where,
    target: Extract<PlaceTarget, { kind: 'directory' }>,
    request: string,
    asked: boolean,
  ): Promise<PlaceAttempt> {
    const claim = this.store.claimer()
    if (claim === null) return told('现在选不了目录')
    const claimed = await claim(where.tenant, target.directory, request)
    if (claimed.kind === 'refused') return told(`没有选成：${claimed.reason}`)
    if (claimed.kind === 'unknown')
      return told('不知道这个目录登记成没有', 'unknown', {
        label: '再查一次',
        run: () => void this.run(where, target, request, true),
      })
    const { workspace, instance, label } = claimed
    const resource = { kind: 'workspace', workspace, instance } as const
    const place = { kind: 'place', resource, name: label } as const
    // One known only when asked again is registered, by the lost request or before it.
    return this.change(where, place, request, asked || claimed.registered)
  }

  private async change(
    where: Where,
    place: Place,
    request: string,
    registered: boolean,
  ): Promise<PlaceAttempt> {
    const { tenant, session } = where
    if (session === null) return this.used(tenant, place)
    const answer = await this.store.select(tenant, session, place.resource, request)
    switch (answer.kind) {
      case 'done':
        this.moved(tenant)
        return this.used(tenant, place)
      case 'changed':
        return told('刚才别处改过，再看一眼', 'neutral')
      case 'unknown':
        return {
          kind: 'told',
          text: '不知道换成没有，以现在显示的为准',
          tone: 'unknown',
          again: { label: '再查一次', run: () => void this.store.load(tenant, session) },
          awaited: place,
        }
      case 'refused':
        return registered
          ? told(`已登记「${place.name}」，还没挂上：${answer.text}`, 'danger', {
              label: '再挂一次',
              run: () => void this.run(where, place, request, true),
            })
          : told(`没有换：${answer.text}`)
    }
  }

  private used(tenant: string, { resource, name }: Place): PlaceAttempt {
    this.memory.use(tenant, keptPlace(resource, name))
    return IDLE
  }

  private show(where: Where, attempt: PlaceAttempt): void {
    this.attempts.show(keyOf(where), attempt)
  }
}

const keyOf = ({ tenant, session }: Where): string => JSON.stringify([tenant, session])
