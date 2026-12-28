import type { Context } from '@deepseek-ai/cordis'
import {
  sessionAccessCheckKey,
  sessionHistoryIndexKey,
  sessionHistoryLogKey,
  sessionSearchCursorsKey,
  sessionSearchKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  createSessionSearchPlugin,
  type SessionSearchConfig,
} from '@omne-harness/session-cordis/cordis'
import { z } from 'zod'
import { LOCAL_HISTORY_SEARCH } from '../../local/operator-defaults.ts'
import { defineRow } from '../../row.ts'
import { searchAtHolder } from './held.ts'

const INJECTS = [
  sessionAccessCheckKey,
  sessionHistoryIndexKey,
  sessionHistoryLogKey,
  sessionSearchCursorsKey,
]

const positive = z.number().positive()
const whole = z.int().positive()
/** A set of numbers a deployment changes one by one: a name that is none of them is refused. */
const some = <T extends Readonly<Record<string, z.ZodType>>>(shape: T) =>
  z.strictObject(shape).partial().optional()
const query = LOCAL_HISTORY_SEARCH.policy.query
const wholes = <T extends object>(of: T) =>
  Object.fromEntries(Object.keys(of).map(name => [name, whole])) as { [K in keyof T]: typeof whole }
const { closest: _closest, ...limits } = query
const { ranking: _ranking, ...looked } = query.closest
const { policy, follow } = LOCAL_HISTORY_SEARCH
const { query: _query, search: _search, ...gates } = policy
const { restRatio: _restRatio, ...follows } = follow

const rowConfig = z.strictObject({
  query: some(wholes(limits)),
  closest: some(wholes(looked)),
  ranking: some({ k1: positive, b: z.number().min(0).max(1), usualLength: whole }),
  search: some(wholes(policy.search)),
  gates: some(wholes(gates)),
  follow: some({ ...wholes(follows), restRatio: z.number().min(0) }),
})

type Named<T> = Readonly<{ [K in keyof T]?: number | undefined }> | undefined
type Numbers<T> = { [K in keyof T]: number }
const over = <T extends object>(shipped: T, named: Named<T>): Numbers<T> =>
  Object.assign({ ...shipped }, named) as Numbers<T>

/** What the deployment names, over what the release ships. */
export function historySearchConfig(given: z.output<typeof rowConfig>): SessionSearchConfig {
  const ranking = over(query.closest.ranking, given.ranking)
  const closest = { ...over(looked, given.closest), ranking }
  return {
    policy: {
      ...over(gates, given.gates),
      query: { ...over(limits, given.query), closest },
      search: over(policy.search, given.search),
    },
    follow: over(follow, given.follow),
  }
}

/** The history search and the follower of the logs. Without this row nothing reads the index. */
export const sessionSearchRow = defineRow({
  row: 'session-search',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionSearchKey],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'session-search',
    inject: INJECTS,
    Config: rowConfig,
    apply(ctx: Context, given: z.output<typeof rowConfig>) {
      const config = historySearchConfig(given)
      ctx.plugin(createSessionSearchPlugin(config, { at: searchAtHolder }))
    },
  },
})
