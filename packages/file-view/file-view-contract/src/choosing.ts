/** Which drawing, whoever put it on however many keys: `by` tells one party from another. */
export type ViewName = Readonly<{ by: string; id: string }>

export type OfferedView = ViewName &
  Readonly<{
    key: string
    official: boolean
    /** One that is there to be picked, and is not what a file opens in. */
    spare: boolean
  }>

export const sameView = (one: ViewName, other: ViewName): boolean =>
  one.by === other.by && one.id === other.id

/** What a file may be opened in: in the order of its keys, then of the ids; one party's id counts once. */
export function candidatesOf<V extends OfferedView>(
  offered: readonly V[],
  keys: readonly string[],
): readonly V[] {
  const byName = (left: V, right: V): number =>
    left.id === right.id ? order(left.by, right.by) : order(left.id, right.id)
  const inOrder = keys.flatMap(key => offered.filter(view => view.key === key).toSorted(byName))
  return inOrder.filter((view, at) => inOrder.findIndex(each => sameView(each, view)) === at)
}

const order = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

export type Choosing<V extends OfferedView> =
  | Readonly<{ kind: 'view'; view: V }>
  /** `isPicked`: the person asked for the text. Otherwise nothing else can draw the file. */
  | Readonly<{ kind: 'text'; isPicked: boolean }>
  | Readonly<{ kind: 'ask'; among: readonly V[] }>
  | Readonly<{ kind: 'none' }>

/** The text is always one way to open what is text. It is no candidate: it stands in only where there is none. */
export const AS_TEXT: ViewName = { by: 'official', id: 'text' }

/** What a file opens in when nothing is open yet. `isText`: it may be opened as text, on a key or not. */
export function chooseView<V extends OfferedView>(
  candidates: readonly V[],
  { picked, isText }: Readonly<{ picked: ViewName | null; isText: boolean }>,
): Choosing<V> {
  const known = picked === null ? undefined : candidates.find(view => sameView(view, picked))
  if (known !== undefined) return { kind: 'view', view: known }
  if (isText && picked !== null && sameView(picked, AS_TEXT))
    return { kind: 'text', isPicked: true }
  const [first] = candidates
  if (first === undefined) return isText ? { kind: 'text', isPicked: false } : { kind: 'none' }
  const tier = candidates.filter(({ key }) => key === first.key)
  const own = tier.filter(({ official }) => official)
  const view = own.find(({ spare }) => !spare) ?? own[0]
  if (view !== undefined) return { kind: 'view', view }
  return tier.length === 1 ? { kind: 'view', view: first } : { kind: 'ask', among: tier }
}

/** What an open file goes on in once what is offered changed, and what else it could now be drawn as. */
export type Going<V extends OfferedView> = Readonly<{ now: Choosing<V>; offer: V | null }>

/** Nobody's file changes under their hands: what is still there stays, and so does the text with a draft in it. */
export function goOn<V extends OfferedView>(
  before: Choosing<V> | null,
  candidates: readonly V[],
  given: Readonly<{ picked: ViewName | null; isText: boolean; isDrafted: boolean }>,
): Going<V> {
  const fresh = chooseView(candidates, given)
  if (before?.kind === 'view') {
    const { view } = before
    const still = candidates.find(each => sameView(each, view))
    return { now: still === undefined ? fresh : { kind: 'view', view: still }, offer: null }
  }
  if (before?.kind !== 'text' || !given.isText) return { now: fresh, offer: null }
  if (before.isPicked) return { now: before, offer: null }
  if (!given.isDrafted || fresh.kind === 'text' || fresh.kind === 'none')
    return { now: fresh, offer: null }
  const offer = fresh.kind === 'view' ? fresh.view : fresh.among[0]!
  return { now: before, offer }
}

const BY_KEY = 'omne/file-views@1'

export type PickedViews = Readonly<Record<string, ViewName>>

/** The picks kept on this device. What cannot be read counts as none. */
export function readPicks(text: string | null): PickedViews {
  try {
    const read = JSON.parse(text ?? '') as Readonly<{ format?: unknown; picked?: unknown }>
    if (read.format !== BY_KEY || typeof read.picked !== 'object' || read.picked === null) return {}
    return Object.fromEntries(
      Object.entries(read.picked as Readonly<Record<string, Partial<ViewName> | null>>).flatMap(
        ([key, view]) =>
          typeof view?.by === 'string' && typeof view.id === 'string'
            ? [[key, { by: view.by, id: view.id }]]
            : [],
      ),
    )
  } catch {
    return {}
  }
}

export const writtenPicks = (picked: PickedViews): string =>
  JSON.stringify({ format: BY_KEY, picked })

export const pickFor = (picked: PickedViews, sought: readonly string[]): ViewName | null => {
  const key = sought.find(each => Object.hasOwn(picked, each))
  return key === undefined ? null : (picked[key] ?? null)
}
