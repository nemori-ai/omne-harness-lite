import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  SessionSearchService,
  sessionAccessCheckKey,
  sessionHistoryIndexKey,
  sessionHistoryLogKey,
  sessionHistoryMeaningKey,
  sessionSearchCursorsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  createHistoryFollower,
  createHistorySearch,
  type FollowLimits,
  type HistorySearch,
  type SearchPolicy,
} from '@omne-harness/session-search'
import { diagnoser } from './diagnostics.ts'

export type SessionSearchConfig = Readonly<{
  policy: SearchPolicy
  /** `restRatio`: after a read of the log, how many times as long the follower stays off it. */
  follow: Pick<FollowLimits, 'pageBytes' | 'maxSteps'> &
    Readonly<{ settleMs: number; compactPages: number; restRatio: number }>
}>

class SessionSearchImpl extends SessionSearchService<unknown> {
  readonly search: HistorySearch<unknown>['search']
  override readonly languages: HistorySearch<unknown>['languages']
  constructor(ctx: Context, search: HistorySearch<unknown>) {
    super(ctx)
    this.search = input => search.search(input)
    this.languages = input => search.languages(input)
  }
}

/** `at`: what the assembly puts before the search of this process; absent, it is its own. */
export type SessionSearchPlacement = Readonly<{
  at?(local: HistorySearch<unknown>, ctx: Context): HistorySearch<unknown>
}>

// The history search and the follower that keeps the index behind the logs. A commit only wakes
// the follower: nothing on the way of an intake or a Run reads the index, writes it or waits.
export function createSessionSearchPlugin(
  config: SessionSearchConfig,
  placement: SessionSearchPlacement = {},
): Plugin.Object {
  return {
    name: 'session-search',
    inject: [
      sessionAccessCheckKey,
      sessionHistoryIndexKey,
      sessionHistoryLogKey,
      sessionSearchCursorsKey,
    ],
    apply(ctx: Context) {
      const { index } = ctx[sessionHistoryIndexKey]
      const { log } = ctx[sessionHistoryLogKey]
      const { settleMs, compactPages, restRatio: ratio, ...pages } = config.follow
      const sleep = (ms: number) => new Promise<void>(resume => setTimeout(resume, ms))
      const now = () =>
        /* wall-clock: operation-timing -- How long one read of the log took; compared with itself only. */ performance.now()
      const rest = { ratio, now, sleep }
      const follower = createHistoryFollower({
        index,
        log,
        limits: ratio > 0 ? { ...pages, rest } : pages,
        settleMs,
        compactPages,
        report: diagnoser(ctx, 'session-search'),
      })
      ctx.on('session-cordis-contract/committed', (tenant: TenantId) => follower.nudge(tenant))
      const ungained = index.writer?.gained(tenant => follower.poke(tenant))
      ctx.effect(() => () => {
        ungained?.()
        follower.stop()
      })
      const search = createHistorySearch<unknown>({
        access: ctx[sessionAccessCheckKey],
        index,
        log,
        seal: ctx[sessionSearchCursorsKey].seal,
        policy: config.policy,
        now: Date.now,
        // Taken at each search: it comes and goes while the search stands.
        meaning: async tenant =>
          (await ctx.get(sessionHistoryMeaningKey, false)?.standing(tenant)) ?? { kind: 'off' },
        searched: tenant => follower.poke(tenant),
      })
      new SessionSearchImpl(ctx, placement.at?.(search, ctx) ?? search)
    },
  }
}
