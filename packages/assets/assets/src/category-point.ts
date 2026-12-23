import type { CategoryEffect } from './effect.ts'
import type { BodyContract, JsonValue } from './identity.ts'
import type { CategoryPortrait } from './portrait.ts'
import { copyTree } from './read-body.ts'
import type { AssetSummary } from './summary.ts'

export type CategoryDisplay = Readonly<{
  title: string
  summary: string
  creation?: string
  when?: string
  trial?: string
  /** For whoever writes one by hand: the layout, whole, with one to copy. Text of several lines. */
  authoring?: string
  places?: Readonly<Record<string, string>>
}>

/** How the general entry creates an asset of a category: not at all, from a body, or from a directory. */
export type CreationMode = 'none' | 'data' | 'directory'

export type CategoryContribution = Readonly<{
  contract: BodyContract
  display: CategoryDisplay
  generalCreation?: 'closed'
  point: string
  /** What a change of one of this category does, told by its owner; without it the assets tell from the holding. */
  effect?: CategoryEffect
  portrait?: CategoryPortrait
  brings?: CategoryBrings
  elsewhere?: CategoryElsewhere
}>

/** One of a category that no holding keeps, such as one the code of another asset gives: `from` names the held asset that brought it, as `<category>:<name>`; it comes and goes, is on and off, with that one. */
export type ElsewhereEntry = Readonly<{
  name: string
  from: string
  /** The place of what brought it that gives it, such as the member of a plugin on a point. */
  via?: Readonly<{ point: string; key: string }>
  summary: AssetSummary | null
  body: JsonValue
}>

/** Where a category has more of its own than the holdings: listed for a tenant by its owner, which knows where they come from. */
export type CategoryElsewhere = Readonly<{
  list(tenant: string): Promise<readonly ElsewhereEntry[]>
}>

export type CategoryBrings = 'source' | 'code' | 'data'

export type CategoryListing = Readonly<{
  category: string
  display: CategoryDisplay
  creation: CreationMode
  point: string
  brings?: CategoryBrings
}>

export type CategoryUnusable = Readonly<{
  category: string
  unusable: 'conflict' | 'unread'
  detail: string
}>

/** Who reads the categories: the text of a tenant, who sees the deployment's and its own; null, the deployment, which sees its own alone. */
export type CategoryAsker = string | null

export type CategoryView = Readonly<{
  lookup(category: string, asker: CategoryAsker): BodyContract | undefined
  describe(category: string, asker: CategoryAsker): CategoryListing | CategoryUnusable | undefined
  atPoint(point: string, asker: CategoryAsker): CategoryListing | CategoryUnusable | undefined
  effectOf(category: string, asker: CategoryAsker): CategoryEffect | undefined
  portraitOf(category: string, asker: CategoryAsker): CategoryPortrait | undefined
  elsewhereOf(category: string, asker: CategoryAsker): CategoryElsewhere | undefined
  list(asker: CategoryAsker): readonly CategoryListing[]
}>

export type AskedCategories = Readonly<{
  lookup(category: string): BodyContract | undefined
  describe(category: string): CategoryListing | CategoryUnusable | undefined
  atPoint(point: string): CategoryListing | CategoryUnusable | undefined
  effectOf(category: string): CategoryEffect | undefined
  portraitOf(category: string): CategoryPortrait | undefined
  elsewhereOf(category: string): CategoryElsewhere | undefined
  list(): readonly CategoryListing[]
}>

export type CategoryContracts = Pick<AskedCategories, 'lookup'>

export const contractsFor = (
  view: Pick<CategoryView, 'lookup'>,
  asker: CategoryAsker,
): CategoryContracts => Object.freeze({ lookup: category => view.lookup(category, asker) })

export const askedBy = (view: CategoryView, asker: CategoryAsker): AskedCategories =>
  Object.freeze({
    lookup: category => view.lookup(category, asker),
    describe: category => view.describe(category, asker),
    atPoint: point => view.atPoint(point, asker),
    effectOf: category => view.effectOf(category, asker),
    portraitOf: category => view.portraitOf(category, asker),
    elsewhereOf: category => view.elsewhereOf(category, asker),
    list: () => view.list(asker),
  })

export type CategoryPoint = CategoryView &
  Readonly<{ contribute(contribution: CategoryContribution): () => void }>

export type CategoryReading =
  | Readonly<{ kind: 'read'; contributions: readonly CategoryContribution[] }>
  | Readonly<{ kind: 'unavailable'; detail: string }>

type Registered = Readonly<{
  contract: BodyContract
  listing: CategoryListing
  effect: CategoryEffect | undefined
  portrait: CategoryPortrait | undefined
  elsewhere: CategoryElsewhere | undefined
}>
type Standings = ReadonlyMap<string, Registered | CategoryUnusable>
type Read = Readonly<{ standings: Standings; points: ReadonlyMap<string, string> }>

const byCategory = (left: CategoryListing, right: CategoryListing): number =>
  left.category < right.category ? -1 : 1

function creationOf(contract: BodyContract, general: 'closed' | undefined): CreationMode {
  if (general === 'closed') return 'none'
  return contract.layout === undefined ? 'data' : 'directory'
}

const listings = new WeakMap<CategoryContribution, Registered>()

function registered(contribution: CategoryContribution): Registered {
  const known = listings.get(contribution)
  if (known !== undefined) return known
  const { contract, display, generalCreation, point, effect, portrait, brings, elsewhere } =
    contribution
  const creation = creationOf(contract, generalCreation)
  const listing = Object.freeze({
    category: contract.category,
    display,
    creation,
    point,
    ...(brings === undefined ? {} : { brings }),
  })
  const made = Object.freeze({ contract, listing, effect, portrait, elsewhere })
  listings.set(contribution, made)
  return made
}

function sharedWith(
  mine: CategoryContribution,
  all: readonly CategoryContribution[],
): string | null {
  const others = all.filter(other => other.contract.category !== mine.contract.category)
  const namespace = mine.contract.layout?.namespace
  const sameSpace = others.find(
    other => namespace !== undefined && other.contract.layout?.namespace === namespace,
  )
  if (sameSpace !== undefined)
    return `the namespace ${namespace} is also the namespace of ${sameSpace.contract.category}`
  const samePoint = others.find(other => other.point === mine.point)
  return samePoint === undefined
    ? null
    : `the point ${mine.point} is also the point of ${samePoint.contract.category}`
}

const standingOf = (held: Registered | CategoryUnusable): CategoryListing | CategoryUnusable =>
  'contract' in held ? held.listing : held

function readOf(contributions: readonly CategoryContribution[]): Read {
  const points = new Map(contributions.map(({ contract, point }) => [point, contract.category]))
  return { standings: standingsOf(contributions), points }
}

function standingsOf(contributions: readonly CategoryContribution[]): Standings {
  const counted = new Map<string, number>()
  for (const { contract } of contributions)
    counted.set(contract.category, (counted.get(contract.category) ?? 0) + 1)
  const standings = new Map<string, Registered | CategoryUnusable>()
  for (const contribution of contributions) {
    const category = contribution.contract.category
    const count = counted.get(category) ?? 0
    const detail = count > 1 ? `${count} contributions` : sharedWith(contribution, contributions)
    standings.set(
      category,
      detail === null ? registered(contribution) : { category, unusable: 'conflict', detail },
    )
  }
  return standings
}

export function categoryViewOf(read: (asker: CategoryAsker) => CategoryReading): CategoryView {
  const readNow = (asker: CategoryAsker): Read | string => {
    const reading = read(asker)
    return reading.kind === 'read' ? readOf(reading.contributions) : reading.detail
  }
  const standings = (asker: CategoryAsker): Standings | string => {
    const now = readNow(asker)
    return typeof now === 'string' ? now : now.standings
  }
  const registeredOf = (category: string, asker: CategoryAsker): Registered | undefined => {
    const now = standings(asker)
    const held = typeof now === 'string' ? undefined : now.get(category)
    return held !== undefined && 'contract' in held ? held : undefined
  }
  return Object.freeze({
    lookup(category: string, asker: CategoryAsker): BodyContract | undefined {
      return registeredOf(category, asker)?.contract
    },
    describe(
      category: string,
      asker: CategoryAsker,
    ): CategoryListing | CategoryUnusable | undefined {
      const now = standings(asker)
      if (typeof now === 'string') return { category, unusable: 'unread', detail: now }
      const held = now.get(category)
      return held === undefined ? undefined : standingOf(held)
    },
    atPoint(point: string, asker: CategoryAsker): CategoryListing | CategoryUnusable | undefined {
      const now = readNow(asker)
      if (typeof now === 'string') return { category: '', unusable: 'unread', detail: now }
      const held = now.standings.get(now.points.get(point) ?? '')
      return held === undefined ? undefined : standingOf(held)
    },
    effectOf(category: string, asker: CategoryAsker): CategoryEffect | undefined {
      return registeredOf(category, asker)?.effect
    },
    portraitOf(category: string, asker: CategoryAsker): CategoryPortrait | undefined {
      return registeredOf(category, asker)?.portrait
    },
    elsewhereOf(category: string, asker: CategoryAsker): CategoryElsewhere | undefined {
      return registeredOf(category, asker)?.elsewhere
    },
    list(asker: CategoryAsker): readonly CategoryListing[] {
      const now = standings(asker)
      if (typeof now === 'string') return Object.freeze([])
      const listed = [...now.values()].flatMap(held => ('contract' in held ? [held.listing] : []))
      return Object.freeze(listed.sort(byCategory))
    },
  })
}

/** Checks a contribution and freezes what a reader is given. It throws on a contribution that names nothing. */
export function admitCategory(contribution: CategoryContribution): CategoryContribution {
  const { contract, display, generalCreation, point, effect, portrait, brings, elsewhere } =
    contribution
  if (contract.category === '') throw new TypeError('category name is empty')
  if (brings !== undefined && !['source', 'code', 'data'].includes(brings))
    throw new TypeError('category brings is not source, code or data')
  if (point === '') throw new TypeError('category point is empty')
  if ([display.title, display.summary, display.creation, display.authoring].includes(''))
    throw new TypeError('category display is incomplete')
  const places = display.places === undefined ? undefined : Object.entries(display.places)
  if (places?.some(([name, text]) => name === '' || typeof text !== 'string' || text === ''))
    throw new TypeError('a place of the category display is empty')
  const schema = copyTree(contract.schema, false)
  if (schema === undefined) throw new TypeError('schema could not be copied')
  const { title, summary, creation, when, trial, authoring } = display
  return Object.freeze({
    contract: Object.freeze({ ...contract, schema }),
    display: Object.freeze({
      title,
      summary,
      ...(creation === undefined ? {} : { creation }),
      ...(when === undefined ? {} : { when }),
      ...(trial === undefined ? {} : { trial }),
      ...(authoring === undefined ? {} : { authoring }),
      ...(places === undefined ? {} : { places: Object.freeze(Object.fromEntries(places)) }),
    }),
    ...(generalCreation === undefined ? {} : { generalCreation }),
    point,
    ...(effect === undefined ? {} : { effect }),
    ...(portrait === undefined ? {} : { portrait }),
    ...(brings === undefined ? {} : { brings }),
    ...(elsewhere === undefined ? {} : { elsewhere }),
  })
}

/** The categories held in memory: for a use of the assets without a registry, with the same readings; every asker sees them all. */
export function createCategoryPoint(): CategoryPoint {
  let contributions: readonly CategoryContribution[] = []
  return Object.freeze({
    contribute(contribution: CategoryContribution): () => void {
      const admitted = admitCategory(contribution)
      contributions = [...contributions, admitted]
      return () => {
        contributions = contributions.filter(held => held !== admitted)
      }
    },
    ...categoryViewOf(() => ({ kind: 'read', contributions })),
  })
}

export function unknownCategory(
  categories: CategoryContracts,
  category: string,
):
  | { readonly ok: true; readonly contract: BodyContract }
  | { readonly ok: false; readonly rejected: 'unknown-category' } {
  const contract = categories.lookup(category)
  if (contract === undefined) return { ok: false, rejected: 'unknown-category' }
  return { ok: true, contract }
}
