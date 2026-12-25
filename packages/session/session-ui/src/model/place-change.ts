import {
  ahead,
  asItStands,
  isDone,
  letsWrite,
  type AttachedHere,
  type ChangeAnswer,
  type ChangeAsked,
  type ChangeWay,
  type HeldHere,
  type LinePlace,
  type PlaceChange,
} from './attached-here.ts'
import { Cells } from './offered-choices.ts'
import { keptHere, keptPlace, placeKey, withPlace, type PlaceMemory } from './place-memory.ts'
import type {
  SelectedResource,
  WorkspaceSelectionStore,
  WorkspaceSelectionView,
} from './workspace-selection.ts'

export type PlaceTarget =
  | Readonly<{ kind: 'place'; resource: SelectedResource | null; name: string }>
  | Readonly<{ kind: 'directory'; directory: string }>
export type PickHow = 'replace' | 'attach'

type Place = Extract<PlaceTarget, { kind: 'place' }>

type Wanted =
  | Readonly<{ kind: 'whole'; place: Place }>
  | Readonly<{ kind: 'let-go'; mark: string; name: string }>
  | Readonly<{ kind: 'change'; change: PlaceChange; name: string }>

type Again = Readonly<{ label: string; run: () => void }>
/** What a person reads after a change that did not simply work; `again` is what can be done about it from here. */
export type PlaceTold = Readonly<{
  text: string
  tone: 'danger' | 'neutral' | 'unknown'
  again: Again | null
  awaited?: Wanted
}>
export type PlaceAsking = Readonly<{
  name: string
  sessions: readonly string[]
  choose: (way: ChangeWay) => void
  leave: () => void
}>
/** `id`: the row it was picked by. `ahead`: what the line shows meanwhile; null when only the one place it goes to. */
export type PlaceAttempt =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{
      kind: 'going'
      id: string | null
      name: string
      ahead: readonly LinePlace[] | null
    }>
  | (Readonly<{ kind: 'asking' }> & PlaceAsking)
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

const CHANGED = told('刚才别处改过，再看一眼', 'neutral')
const ELSEWHERE_FIRST = told('现在读不出挂着的是哪几个，这次没有改')

type Did = PlaceChange['kind'] | 'whole' | 'let-go'
const NOT_DONE: Readonly<Record<Did, string>> = {
  attach: '没有挂上',
  replace: '没有换',
  whole: '没有换',
  detach: '没有拿掉',
  'make-main': '没有改',
  'set-read-only': '没有改',
  'let-go': '没有放开',
}
const NOT_KNOWN: Readonly<Record<Did, string>> = {
  attach: '不知道挂上没有',
  replace: '不知道换成没有',
  whole: '不知道换成没有',
  detach: '不知道拿掉没有',
  'make-main': '不知道改成没有',
  'set-read-only': '不知道改成没有',
  'let-go': '不知道放开没有',
}
const didOf = (wanted: Wanted): Did => (wanted.kind === 'change' ? wanted.change.kind : wanted.kind)
const nameIn = (wanted: Wanted): string =>
  wanted.kind === 'whole' ? wanted.place.name : wanted.name

export function leftOver(
  name: string,
  { unfinished, still }: Pick<Extract<ChangeAnswer, { kind: 'done' }>, 'unfinished' | 'still'>,
): string | null {
  const kept = still.map(({ place, marked, why, instead }) => {
    const by = marked === place ? '它还标着只读' : `「${marked}」还标着只读`
    return `「${place}」还是不许改：${why ?? by}${instead === null ? '' : `。${instead}`}`
  })
  const said = [...unfinished.map(each => `「${name}」${each}`), ...kept]
  return said.length === 0 ? null : said.join('；')
}

type Where = Readonly<{ tenant: string; session: string | null }>
type Session = Readonly<{ tenant: string; session: string }>
type Sent = Readonly<{
  wanted: Wanted
  registered: boolean
  asked: ChangeAsked | null
  request: string
}>

/** Changes what a session works in, or with no session what new sessions start in, one change of each at a time. */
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
    if (now.kind === 'asking' || (now.kind === 'told' && now.again === null)) this.show(where, IDLE)
  }

  /** Told whenever the session was read again: a change nobody knew the end of is done once it stands there. */
  settle(where: Session): void {
    const now = this.read(where)
    if (now.kind !== 'told' || now.awaited === undefined) return
    if (this.stands(where, now.awaited)) this.show(where, this.done(where, now.awaited, null))
  }

  pick(where: Where, target: PlaceTarget, how: PickHow = 'replace'): Promise<boolean> {
    return target.kind === 'directory'
      ? this.claimed(where, target, how, this.newId(), false)
      : this.picked(where, target, how, this.newId(), false)
  }

  change(where: Session, change: PlaceChange, name: string): Promise<boolean> {
    return this.start(where, { kind: 'change', change, name })
  }

  /** Lets go of one mark that keeps this session from writing where nothing is attached any more: the session selects what it has selected, without the mark. */
  letGo(where: Session, { mark, name }: Pick<HeldHere, 'mark' | 'name'>): Promise<boolean> {
    return this.start(where, { kind: 'let-go', mark, name })
  }

  private start(
    where: Session,
    wanted: Wanted,
    request = this.newId(),
    registered = false,
    way: ChangeWay | null = null,
  ): Promise<boolean> {
    if (wanted.kind !== 'change')
      return this.send(where, { wanted, registered, asked: null, request })
    const view = this.store.here(where.tenant, where.session)
    if (view.kind !== 'read') return this.ended(where, ELSEWHERE_FIRST)
    const { change } = wanted
    const { seen, held } = view.here
    const frees = letsWrite(change) ? held.map(({ mark }) => mark) : []
    const asked = { request, seen, change, way, frees }
    return this.send(where, { wanted, registered, asked, request })
  }

  private async picked(
    where: Where,
    place: Place,
    how: PickHow,
    request: string,
    registered: boolean,
  ): Promise<boolean> {
    const { tenant, session } = where
    if (session === null) {
      const { last } = this.memory.read(tenant)
      const kept = keptPlace(place.resource, place.name)
      const next = how === 'attach' && last !== null ? withPlace(last, kept) : kept
      this.memory.use(tenant, next, place.resource)
      return this.ended(where, IDLE)
    }
    const at = { tenant, session }
    const { resource, name } = place
    const isWhole = resource === null || (resource.kind === 'drb' && how === 'replace')
    if (isWhole || this.store.here(tenant, session).kind === 'absent')
      return this.start(at, { kind: 'whole', place }, request, registered)
    return this.start(
      at,
      { kind: 'change', change: { kind: how, resource }, name },
      request,
      registered,
    )
  }

  private async claimed(
    where: Where,
    target: Extract<PlaceTarget, { kind: 'directory' }>,
    how: PickHow,
    request: string,
    asked: boolean,
  ): Promise<boolean> {
    if (this.read(where).kind === 'going') return false
    const claim = this.store.claimer()
    if (claim === null) return this.ended(where, told('现在选不了目录'))
    const coming = { kind: how, resource: null } as const
    this.show(where, {
      kind: 'going',
      id: targetId(target),
      name: goingName(target),
      ahead: this.ahead(where, here => ahead(here, coming, goingName(target))),
    })
    const claimed = await claim(where.tenant, target.directory, request)
    if (claimed.kind === 'refused') return this.ended(where, told(`没有选成：${claimed.reason}`))
    if (claimed.kind === 'unknown')
      return this.ended(
        where,
        told('不知道这个目录登记成没有', 'unknown', {
          label: '再查一次',
          run: () => void this.claimed(where, target, how, request, true),
        }),
      )
    const { workspace, instance, label } = claimed
    const resource = { kind: 'workspace', workspace, instance } as const
    this.show(where, IDLE)
    // One known only when asked again is registered, by the lost request or before it.
    const registered = asked || claimed.registered
    return this.picked(where, { kind: 'place', resource, name: label }, how, request, registered)
  }

  private async send(where: Session, sent: Sent): Promise<boolean> {
    if (this.read(where).kind === 'going') return false
    const { wanted } = sent
    const name = nameIn(wanted)
    this.show(where, {
      kind: 'going',
      id: wanted.kind === 'whole' ? placeKey(wanted.place.resource) : null,
      name,
      ahead:
        wanted.kind === 'whole'
          ? null
          : this.ahead(where, here =>
              wanted.kind === 'change' ? ahead(here, wanted.change, name) : asItStands(here),
            ),
    })
    return this.ended(where, await this.answered(where, sent))
  }

  private async answered(where: Session, sent: Sent): Promise<PlaceAttempt> {
    const { wanted, asked } = sent
    const answer =
      asked === null
        ? await this.selected(where, sent)
        : await this.store.change(where.tenant, where.session, asked)
    const did = didOf(wanted)
    switch (answer.kind) {
      case 'done':
        return this.done(where, wanted, leftOver(nameIn(wanted), answer))
      case 'changed':
        return CHANGED
      case 'shared':
        return {
          kind: 'asking',
          name: nameIn(wanted),
          sessions: answer.sessions,
          choose: way => void this.start(where, wanted, this.newId(), sent.registered, way),
          leave: () => this.dismiss(where),
        }
      case 'unknown':
        return {
          kind: 'told',
          text: `${NOT_KNOWN[did]}，以现在显示的为准`,
          tone: 'unknown',
          again: {
            label: '再查一次',
            run: () =>
              void (asked === null
                ? this.store.load(where.tenant, where.session)
                : this.send(where, sent)),
          },
          awaited: wanted,
        }
      case 'refused':
        return sent.registered
          ? told(`已登记「${nameIn(wanted)}」，还没挂上：${answer.text}`, 'danger', {
              label: '再挂一次',
              run: () => void this.start(where, wanted, sent.request, true),
            })
          : told(`${NOT_DONE[did]}：${answer.text}`)
    }
  }

  private async selected(
    { tenant, session }: Session,
    { wanted, request }: Sent,
  ): Promise<ChangeAnswer> {
    const view = this.store.read(tenant, session)
    const isLetGo = wanted.kind === 'let-go'
    if (isLetGo && view.kind !== 'read')
      return { kind: 'refused', text: '现在读不出这个会话在哪里工作' }
    const at = view.kind === 'read' ? view.resource : null
    const answer = await this.store.select(
      tenant,
      session,
      wanted.kind === 'whole' ? wanted.place.resource : at,
      request,
      isLetGo ? [wanted.mark] : this.held(tenant, session).map(({ mark }) => mark),
    )
    return answer.kind === 'done' ? { kind: 'done', unfinished: [], still: [] } : answer
  }

  private held(tenant: string, session: string): readonly Pick<HeldHere, 'mark'>[] {
    const here = this.store.here(tenant, session)
    if (here.kind === 'read') return here.here.held
    const view = this.store.read(tenant, session)
    return view.kind === 'read' ? (view.held ?? []) : []
  }

  private stands({ tenant, session }: Session, wanted: Wanted): boolean {
    const here = this.store.here(tenant, session)
    const view = this.store.read(tenant, session)
    switch (wanted.kind) {
      case 'whole':
        return isAt(view, wanted.place.resource)
      case 'let-go':
        return view.kind === 'read' && !(view.held ?? []).some(({ mark }) => mark === wanted.mark)
      case 'change':
        return here.kind === 'read' && isDone(here.here, wanted.change)
    }
  }

  private done({ tenant, session }: Session, wanted: Wanted, left: string | null): PlaceAttempt {
    this.moved(tenant)
    const here = this.store.here(tenant, session)
    const picked = pickedOf(wanted)
    const kept =
      wanted.kind === 'whole' && wanted.place.resource === null
        ? keptPlace(null, '')
        : here.kind === 'read'
          ? keptHere(here.here)
          : wanted.kind === 'whole'
            ? keptPlace(wanted.place.resource, wanted.place.name)
            : null
    if (kept !== null) this.memory.use(tenant, kept, picked)
    return left === null ? IDLE : told(left, 'neutral')
  }

  private ahead(
    { tenant, session }: Where,
    of: (here: AttachedHere) => readonly LinePlace[],
  ): readonly LinePlace[] | null {
    const view = session === null ? null : this.store.here(tenant, session)
    return view?.kind === 'read' ? of(view.here) : null
  }

  private async ended(where: Where, attempt: PlaceAttempt): Promise<boolean> {
    this.show(where, attempt)
    return attempt.kind === 'idle'
  }

  private show(where: Where, attempt: PlaceAttempt): void {
    this.attempts.show(keyOf(where), attempt)
  }
}

function isAt(view: WorkspaceSelectionView, resource: SelectedResource | null): boolean {
  return (
    view.kind === 'read' && view.emptied !== true && placeKey(view.resource) === placeKey(resource)
  )
}

function pickedOf(wanted: Wanted): SelectedResource | null {
  if (wanted.kind === 'whole') return wanted.place.resource
  return wanted.kind === 'change' && 'resource' in wanted.change ? wanted.change.resource : null
}

const keyOf = ({ tenant, session }: Where): string => JSON.stringify([tenant, session])
