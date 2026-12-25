import type { KeepOutAnswer } from '@omne-harness/computer-protocol'
import type { JsonValue } from '@omne-harness/json-text'

/** One change a tenant made to the list, as its setting holds it. */
export type Change = Readonly<{ change: 'keep-out' | 'let-in'; key: string; name: string }>

export type Entry = Readonly<{
  key: string
  name: string
  /** `product`: only looked at, by a rule of the product that the person can lift. */
  by: 'you' | 'assembly' | 'product' | 'unread'
  letIn: boolean
}>

const textOf = (value: JsonValue, key: string): string | undefined => {
  if (value.kind !== 'object') return undefined
  const found = value.entries.find(entry => entry.key === key)?.value
  return found?.kind === 'string' ? found.value : undefined
}

export function changesIn(value: JsonValue | undefined): readonly Change[] {
  if (value?.kind !== 'array') return []
  return value.items.flatMap(item => {
    const [change, key, name] = ['change', 'key', 'name'].map(field => textOf(item, field))
    return (change === 'keep-out' || change === 'let-in') && key !== undefined && name !== undefined
      ? [{ change, key, name }]
      : []
  })
}

const text = (value: string): JsonValue => ({ kind: 'string', value })
export const valueOf = (changes: readonly Change[]): JsonValue => ({
  kind: 'array',
  items: changes.map(({ change, key, name }) => ({
    kind: 'object',
    entries: [
      { key: 'change', value: text(change) },
      { key: 'key', value: text(key) },
      { key: 'name', value: text(name) },
    ],
  })),
})

type Given = KeepOutAnswer['given'][number]
const nameOf = ({ key, kind, name }: Given): string =>
  kind === 'web-addresses' ? '能打开网址的应用（浏览器）' : (name ?? key.split('@')[0]!)

/** The list as the person changed it, whether or not what the assembly gave can be read now. */
export function entriesOf(
  changes: readonly Change[],
  given: readonly Given[] | undefined,
  lookOnly: NonNullable<KeepOutAnswer['lookOnly']> = [],
): readonly Entry[] {
  const letIn = new Set(changes.filter(each => each.change === 'let-in').map(({ key }) => key))
  const theirs = (given ?? []).map(each => ({
    key: each.key,
    name: nameOf(each),
    by: 'assembly' as const,
    letIn: letIn.has(each.key),
  }))
  const kept = new Set(changes.filter(each => each.change === 'keep-out').map(({ key }) => key))
  const looked = lookOnly
    .filter(({ key }) => !kept.has(key))
    .map(({ key, name }) => ({ key, name, by: 'product' as const, letIn: letIn.has(key) }))
  const told = new Set([...theirs, ...looked].map(({ key }) => key))
  const own = changes
    .filter(({ change, key }) => !told.has(key) && (change === 'keep-out' || given === undefined))
    .map(({ change, key, name }) => ({
      key,
      name,
      by: change === 'keep-out' ? ('you' as const) : ('unread' as const),
      letIn: change === 'let-in',
    }))
  return [...own, ...theirs, ...looked]
}

/** The changes once the person took this one back, or made it: one application has one change at most. */
export const without = (changes: readonly Change[], key: string): readonly Change[] =>
  changes.filter(each => each.key !== key)
export const withChange = (changes: readonly Change[], change: Change): readonly Change[] => [
  ...without(changes, change.key),
  change,
]

/** What can still be added, those the person has open first; `query` is what they typed. */
export function addable(
  apps: KeepOutAnswer['apps'],
  entries: readonly Entry[],
  query: string,
): KeepOutAnswer['apps'] {
  const listed = new Set(entries.filter(({ by }) => by !== 'product').map(({ key }) => key))
  const wanted = query.trim().toLocaleLowerCase()
  return apps
    .filter(({ key, name }) => !listed.has(key) && name.toLocaleLowerCase().includes(wanted))
    .toSorted((one, other) => Number(other.running) - Number(one.running))
}
