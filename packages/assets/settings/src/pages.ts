import { z } from 'zod'
import type { SettingsTarget } from './commands.ts'
import type { SettingsPageKey } from './ports.ts'
import { SettingsIdSchema, SettingsReferenceSchema } from './schema.ts'

/** Where a row of a list stands: the target it is of, then its item; a null item is after every item of the target. */
export type SettingsRowKey = Readonly<{ target: SettingsPageKey; item: string | null }>

const rowKeySchema = z.tuple([
  z.tuple([SettingsIdSchema, SettingsIdSchema], SettingsReferenceSchema),
  SettingsIdSchema.nullable(),
])

export const rowCursorOf = ({ target, item }: SettingsRowKey): string =>
  JSON.stringify([target, item])

export function readRowCursor(cursor: string): SettingsRowKey | undefined {
  try {
    const read = rowKeySchema.safeParse(JSON.parse(cursor))
    return read.success ? { target: read.data[0], item: read.data[1] } : undefined
  } catch {
    return undefined
  }
}

/** Where an independent target stands among its kind: two holdings may each bring one of the same name. */
export const independentPageKey = (
  target: Extract<SettingsTarget, { kind: 'independent' }>,
): SettingsPageKey => [
  target.providerId,
  target.definitionId,
  ...(target.holdingRef === undefined ? [] : [target.holdingRef]),
]

const inOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const comparePageKeys = (a: SettingsPageKey, b: SettingsPageKey): number =>
  inOrder(JSON.stringify(a), JSON.stringify(b))
export function compareRows(a: SettingsRowKey, b: SettingsRowKey): number {
  const targets = comparePageKeys(a.target, b.target)
  if (targets !== 0 || a.item === b.item) return targets
  if (a.item === null) return 1
  return b.item === null ? -1 : inOrder(a.item, b.item)
}

export type PageRead<T> = Readonly<{
  items: readonly T[]
  next: SettingsPageKey | null
  extent: string | undefined
  completeness: 'complete' | 'partial'
}>
const TRIES = 3

/** Every page as one answer, for who takes what is not there for not there: a target that came or went between two pages begins it again, and undefined where that goes on. */
export async function everyPage<T>(
  read: (after: SettingsPageKey | null) => Promise<PageRead<T> | undefined>,
): Promise<Pick<PageRead<T>, 'items' | 'completeness'> | undefined> {
  for (let tries = 0; tries < TRIES; tries += 1) {
    const items: T[] = []
    let completeness: PageRead<T>['completeness'] = 'complete'
    let page = await read(null)
    const extent = page?.extent
    while (page !== undefined && page.extent === extent) {
      items.push(...page.items)
      if (page.completeness === 'partial') completeness = 'partial'
      if (page.next === null) return { items, completeness }
      page = await read(page.next)
    }
    if (page === undefined) return undefined
  }
  return undefined
}
