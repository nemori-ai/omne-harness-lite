import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { UsageProtocol } from '@omne-harness/usage-protocol'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { useEffect, useState } from 'react'
import type { RangeWindow } from '../model/range.ts'
import type { Occupancy, QueryBody, QueryResult } from '../model/shapes.ts'

export type UsageClient = ClientOf<UsageProtocol>

export type Loaded<T> =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'ready'; value: T }>
  | Readonly<{ kind: 'refused'; outcome: string; text: string }>

/** The outcome the shell's tenant gets when it cannot be read; not one of the protocol's. */
export const TENANT_UNREADABLE = 'tenant-unreadable'

const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  [TENANT_UNREADABLE]: '读不出当前账户，这一页打不开。重新登录再试。',
  denied: '没有权限，或登录已失效。',
  'basis-unavailable': '用量暂时读不出，稍后再试。',
  'not-found': '没有这个会话。',
  invalid: '这次查询的条件不对。',
  limited: '这段时间的数据太多，换一个短一些的时间段。',
  unsupported: '不支持这个范围。',
  unavailable: '连不上服务，稍后再试。',
  uncertain: '结果不确定，稍后刷新。',
}

export const refusalOf = (outcome: string): string => REFUSALS[outcome] ?? '读取没有成功。'

export const refused = (outcome: string): Loaded<never> => ({
  kind: 'refused',
  outcome,
  text: refusalOf(outcome),
})

const instantOf = (at: Date): Instant => {
  const parsed = parseInstant(at.toISOString())
  if (!parsed.ok) throw new TypeError('usage-ui: a Date that is not an instant')
  return parsed.value
}

export type QueryShape = Readonly<{
  session: string | null
  window: RangeWindow
  groupBy: QueryBody['groupBy']
  /** The stretch is over: what it holds changes no more but for a bill that comes late. */
  settled?: boolean
}>

/** One read of the usage protocol per distinct question within one refresh; answers are shared. */
export type UsageReads = Readonly<{
  query: (tenant: string, shape: QueryShape) => Promise<Loaded<QueryResult>>
  occupancy: (tenant: string, session: string) => Promise<Loaded<Occupancy>>
  refresh: () => void
  /** The clock asked: what is still running is read again, unless it was within this many milliseconds. */
  refreshOlderThan: (ms: number) => void
  generation: () => number
  subscribe: (listener: () => void) => () => void
}>

const ticks = (): number =>
  /* wall-clock: operation-timing -- how long ago the panel was read; compared only with itself */ performance.now()

export function createUsageReads(client: UsageClient, zone: () => string): UsageReads {
  let generation = 0
  let running = new Map<string, Promise<Loaded<unknown>>>()
  let settled = new Map<string, Promise<Loaded<unknown>>>()
  let refreshed = ticks()
  const listeners = new Set<() => void>()
  const again = (): void => {
    generation += 1
    refreshed = ticks()
    running = new Map()
    for (const listener of listeners) listener()
  }
  const once = <T>(
    key: string,
    read: () => Promise<Loaded<T>>,
    cache: Map<string, Promise<Loaded<unknown>>> = running,
  ): Promise<Loaded<T>> => {
    const known = cache.get(key) as Promise<Loaded<T>> | undefined
    if (known !== undefined) return known
    const pending = read().catch((): Loaded<T> => refused('unavailable'))
    cache.set(key, pending)
    return pending
  }
  const answered = <T>(answer: { outcome: string; body?: unknown }): Loaded<T> =>
    answer.outcome === 'succeeded'
      ? { kind: 'ready', value: answer.body as T }
      : refused(answer.outcome)
  return {
    query: (tenantText, shape) =>
      once(
        JSON.stringify(['query', tenantText, shape]),
        async () => {
          const tenant = readTenantText(tenantText)
          if (tenant === undefined) return refused(TENANT_UNREADABLE)
          const body: QueryBody = {
            tenant,
            scope:
              shape.session === null
                ? { kind: 'tenant' }
                : { kind: 'session', session: shape.session },
            range: { from: instantOf(shape.window.since), to: instantOf(shape.window.before) },
            zone: zone(),
            bucket: shape.window.bucket,
            groupBy: shape.groupBy,
          }
          return answered<QueryResult>(await client['query-usage'](body))
        },
        shape.settled === true ? settled : running,
      ),
    occupancy: (tenantText, session) =>
      once(JSON.stringify(['occupancy', tenantText, session]), async () => {
        const tenant = readTenantText(tenantText)
        if (tenant === undefined) return refused(TENANT_UNREADABLE)
        return answered<Occupancy>(await client['read-context-occupancy']({ tenant, session }))
      }),
    refresh: () => {
      settled = new Map()
      again()
    },
    refreshOlderThan: ms => {
      if (ticks() - refreshed >= ms) again()
    },
    generation: () => generation,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** The answer to one read, read again on refresh; the last answer to a question of the same `family` stays until the
 * new one is in, so a refresh or another range only settles what changed. */
export function useLoaded<T>(
  reads: UsageReads,
  key: string,
  read: () => Promise<Loaded<T>>,
  family: string = key,
): Loaded<T> {
  const [generation, setGeneration] = useState(reads.generation)
  const [state, setState] = useState<Readonly<{ family: string; loaded: Loaded<T> }>>({
    family: '',
    loaded: { kind: 'loading' },
  })
  useEffect(() => reads.subscribe(() => setGeneration(reads.generation())), [reads])
  const token = `${generation}:${key}`
  useEffect(() => {
    let live = true
    void read().then(loaded => {
      if (live) setState({ family, loaded })
    })
    return () => {
      live = false
    }
  }, [token])
  return state.family === family ? state.loaded : { kind: 'loading' }
}
