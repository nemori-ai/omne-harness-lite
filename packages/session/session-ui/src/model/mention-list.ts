import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { Pointed } from './words.ts'

type Client = ClientOf<SessionProtocol>
export type MentionQuery = Parameters<Client['search-mentions']>[0]
type Answer = Extract<
  Awaited<ReturnType<Client['search-mentions']>>,
  { outcome: 'succeeded' }
>['body']
type Source = Answer['sources'][number]
type Found = Extract<Source['answer'], { kind: 'found' }>
export type Thing = Found['things'][number]
export type Unattached = Found['unattached'][number]
export type AtHand = MentionQuery['recent'][number]

/** One row. `attach`: what is attached first when it is chosen. */
export type Option = Readonly<{
  id: string
  thing: Thing
  attach: Unattached['attach'] | null
  /** The name of a file of it that answers the words. */
  holds?: string
}>

/** What is found so far. `on`: where each source goes on from. `gaps`: what could not be looked through, and why. */
export type Listed = Readonly<{
  options: readonly Option[]
  unattached: readonly Option[]
  on: ReadonlyMap<string, string | null>
  late: ReadonlySet<string>
  gaps: ReadonlyMap<string, readonly string[]>
}>

export const NOTHING_FOUND: Listed = {
  options: [],
  unattached: [],
  on: new Map(),
  late: new Set(),
  gaps: new Map(),
}

const MATCH = ['name-start', 'name', 'path'] as const
const WHY = ['open', 'changed', 'pointed'] as const
const rankIn = <T>(order: readonly T[], value: T | null): number =>
  value === null || !order.includes(value) ? order.length : order.indexOf(value)

const idOf = ({ source, identity }: Pick<Thing, 'source' | 'identity'>): string =>
  JSON.stringify([source, identity])

const optionOf = (thing: Thing): Option => ({ id: idOf(thing), thing, attach: null })
const unattachedOf = ({ thing, attach, holds }: Unattached): Option => ({
  id: JSON.stringify(['attach', idOf(thing)]),
  thing,
  attach,
  ...(holds !== null && { holds }),
})

/** With words, how well it answers them and then how recent it is; with none, by why it is at hand. */
function ordered(things: readonly Thing[], recent: readonly AtHand[]): readonly Option[] {
  const names = recent.map(idOf)
  const rank = (thing: Thing): readonly number[] => [
    rankIn(MATCH, thing.match),
    thing.match === null ? rankIn(WHY, thing.why) : 0,
    rankIn(names, idOf(thing)),
  ]
  return things
    .map(thing => ({ thing, rank: rank(thing) }))
    .sort((one, other) => {
      const at = one.rank.findIndex((each, index) => each !== other.rank[index])
      return at === -1 ? 0 : (one.rank[at] ?? 0) - (other.rank[at] ?? 0)
    })
    .map(({ thing }) => optionOf(thing))
}

const UNAVAILABLE = {
  late: '还没答上来',
  failed: '现在取不到',
  conflict: '有两份说法对不上，现在用不了',
} as const

const without = (options: readonly Option[], known: readonly Option[]): readonly Option[] => {
  const ids = new Set(known.map(({ id }) => id))
  return options.filter(({ id }) => !ids.has(id) && ids.add(id))
}

/** What was found with this answer after it: rows that are there stay where they are. */
export function listedWith(before: Listed, { sources }: Answer, recent: readonly AtHand[]): Listed {
  const asked = new Set(sources.map(({ source }) => source))
  const on = new Map([...before.on].filter(([source]) => !asked.has(source)))
  const late = new Set([...before.late].filter(source => !asked.has(source)))
  const gaps = new Map([...before.gaps].filter(([source]) => !asked.has(source)))
  const things: Thing[] = []
  const unattached: Unattached[] = []
  for (const { source, title, answer } of sources) {
    if (answer.kind === 'unavailable') {
      if (answer.why === 'late') late.add(source)
      gaps.set(source, [`${title}${UNAVAILABLE[answer.why]}`])
      continue
    }
    things.push(...answer.things)
    unattached.push(...answer.unattached)
    if (answer.missing.length > 0)
      gaps.set(
        source,
        answer.missing.map(({ name, reason }) => `「${name}」搜不了：${reason}`),
      )
    if (answer.end.kind === 'more') on.set(source, answer.end.after)
  }
  return {
    options: [...before.options, ...without(ordered(things, recent), before.options)],
    unattached: [...before.unattached, ...without(unattached.map(unattachedOf), before.unattached)],
    on,
    late,
    gaps,
  }
}

/** Of what was found for other words, what answers these as well: shown until they are answered. */
export function narrowed({ options }: Listed, words: string): Listed {
  const parts = words.toLowerCase().split(/\s+/u)
  const isAnswer = ({ thing: { directory, name } }: Option): boolean => {
    const path = `${directory}/${name}`.toLowerCase()
    return parts.every(part => path.includes(part))
  }
  return { ...NOTHING_FOUND, options: options.filter(isAnswer) }
}

export const pointedOfThing = (thing: Thing): Pointed => ({
  source: thing.source,
  identity: thing.identity,
  version: thing.version,
  shown: thing.shown,
  kind: thing.kind,
  icon: thing.icon,
  name: thing.name,
  within: thing.workspace,
})

const GROUP: Readonly<Record<string, string>> = {
  open: '眼前的',
  changed: '眼前的',
  pointed: '最近指过',
}
export const UNATTACHED = '没挂上的工作区'

/** The heading a row stands under; none once words are typed, but for what is not attached. */
export function groupOf({ thing, attach }: Option): string | null {
  if (attach !== null) return UNATTACHED
  if (thing.match !== null) return null
  return thing.why === null ? '挂着的工作区' : (GROUP[thing.why] ?? null)
}

const AT_HAND: Readonly<Record<string, string>> = { open: '正开着', changed: 'agent 刚改的' }

export function whyHere({ thing, attach, holds }: Option): string | null {
  if (attach !== null) return holds === undefined ? '选它会挂上' : `里面有 ${holds}，选它会挂上`
  return thing.match !== null || thing.why === null ? null : (AT_HAND[thing.why] ?? null)
}
