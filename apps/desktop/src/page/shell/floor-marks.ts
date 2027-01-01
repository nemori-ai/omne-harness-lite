export const FLOOR_KEY = 'omne.floor'

/** What a page leaves for as long as it is loading, under a key of its own that no other page writes: what it wants, and the marks of the pages that were gone when it came up. */
export type Mark = Readonly<{ want: readonly string[]; after: readonly string[] }>
export type Marks = ReadonlyMap<string, Mark>
export type MarkStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

const names = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(each => typeof each === 'string')

function markOf(text: string | null): Mark | undefined {
  try {
    const kept = JSON.parse(text ?? 'null') as Partial<Mark> | null
    return names(kept?.want) && names(kept.after)
      ? { want: kept.want, after: kept.after }
      : undefined
  } catch {
    return undefined
  }
}

/** The marks on this device. Where nothing can be kept there are none, and a page that cannot write its own goes on without. */
export function floorMarks(store: () => MarkStore) {
  const keyOf = (tenant: string, page: string): string => `${FLOOR_KEY}:${tenant}:${page}`
  const pagesOf = (kept: MarkStore, tenant: string): readonly string[] => {
    const start = keyOf(tenant, '')
    return Array.from({ length: kept.length }, (_, at) => kept.key(at) ?? '')
      .filter(key => key.startsWith(start))
      .map(key => key.slice(start.length))
  }
  return {
    read(tenant: string): Marks {
      try {
        const kept = store()
        const found = pagesOf(kept, tenant).flatMap(page => {
          const mark = markOf(kept.getItem(keyOf(tenant, page)))
          return mark === undefined ? [] : [[page, mark] as const]
        })
        return new Map(found)
      } catch {
        return new Map()
      }
    },
    write(tenant: string, page: string, mark: Mark): void {
      try {
        store().setItem(keyOf(tenant, page), JSON.stringify(mark))
      } catch {}
    },
    remove(tenant: string, pages: readonly string[]): void {
      try {
        for (const page of pages) store().removeItem(keyOf(tenant, page))
      } catch {}
    },
  }
}

/** How many times in a row the pages that left these marks went down, and what the last of them wanted. One went down after another only if it had come up after the other was gone: pages that went down side by side are one time. */
export function timesDown(marks: Marks): Readonly<{ strikes: number; want: readonly string[] }> {
  const times = new Map<string, number>()
  const timesOf = (page: string): number => {
    const known = times.get(page)
    if (known !== undefined) return known
    times.set(page, 0)
    const before = (marks.get(page)?.after ?? []).filter(each => marks.has(each)).map(timesOf)
    const counted = 1 + Math.max(0, ...before)
    times.set(page, counted)
    return counted
  }
  const strikes = Math.max(0, ...Array.from(marks.keys(), timesOf))
  const last = [...marks].filter(([page]) => times.get(page) === strikes)
  return { strikes, want: [...new Set(last.flatMap(([, mark]) => mark.want))] }
}
