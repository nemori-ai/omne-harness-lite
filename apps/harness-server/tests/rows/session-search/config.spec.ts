import { describe, expect, it } from 'vitest'
import { LOCAL_HISTORY_SEARCH } from '../../../src/local/operator-defaults.ts'
import { historySearchConfig, sessionSearchRow } from '../../../src/rows/session-search/index.ts'

const { Config } = sessionSearchRow as unknown as {
  Config: Readonly<{
    safeParse(given: unknown): Readonly<{ success: boolean; data?: unknown; error?: unknown }>
  }>
}
const configured = (given: unknown) => {
  const { success, data, error } = Config.safeParse(given)
  if (!success) throw new Error(String(error))
  return historySearchConfig(data as never)
}

/** Every number of a configuration by the path to it. */
const numbersIn = (value: unknown, path = ''): [string, number][] =>
  typeof value === 'number'
    ? [[path, value]]
    : Object.entries(value as object).flatMap(([name, each]) => numbersIn(each, `${path}/${name}`))

const PLACES: Readonly<Record<string, string>> = {
  query: '/policy/query/',
  closest: '/policy/query/closest/',
  ranking: '/policy/query/closest/ranking/',
  pieces: '/policy/query/closest/pieces/',
  languages: '/policy/languages/',
  search: '/policy/search/',
  gates: '/policy/',
  follow: '/follow/',
}

describe('the history search a deployment configures', () => {
  it('is what the release ships where the deployment names nothing', () => {
    expect(configured({})).toEqual(LOCAL_HISTORY_SEARCH)
  })

  it('takes each number by itself and leaves the others as they are', () => {
    const shipped = numbersIn(LOCAL_HISTORY_SEARCH)
    for (const [path, value] of shipped) {
      const [group, place] = Object.entries(PLACES)
        .filter(([, at]) => path.startsWith(at) && !path.slice(at.length).includes('/'))
        .at(-1)!
      const other = value < 1 ? 0.5 : value + 1
      const now = numbersIn(configured({ [group]: { [path.slice(place.length)]: other } }))
      expect(Object.fromEntries(now)).toEqual({ ...Object.fromEntries(shipped), [path]: other })
    }
  })

  it('is refused for a name it does not know and a number out of its range', () => {
    for (const given of [
      { ranking: { k2: 1 } },
      { closest: { judged: 0 } },
      { ranking: { b: 1.5 } },
      { languages: { share: 2 } },
      { pieces: { own: 0 } },
      { query: { closest: {} } },
      { other: {} },
    ])
      expect(Config.safeParse(given).success, JSON.stringify(given)).toBe(false)
  })
})
