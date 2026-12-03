import type { Context } from '@deepseek-ai/cordis'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { nextRetry, type JournalInterpretationRetry, type Retry } from './retry-policy.ts'

const PUBLISHED = 'session-adapters/agent-published'
const INTERPRETED = 'session-adapters/journal-interpreted'
const CONSUMED = 'session-adapters/entries-consumed'

export type PublishedTarget = Readonly<{
  tenant: TenantId
  session: SessionId
  execution: AgentExecutionId
}>

// What else wakes a subscriber besides a write of the Agent records.
export type Wake = 'interpreted' | 'consumed'
const WAKES = { interpreted: INTERPRETED, consumed: CONSUMED } as const

// A round ends done, or on a failure that may pass: then it is the queue's to run again.
export type Round = 'done' | Readonly<{ again: string }>

export type RoundRetry = Readonly<{
  policy: JournalInterpretationRetry
  what: string
  warn(line: string): void
}>

// `work` answers its own failures and must not reject. A round of `work` takes what was published
// before it began, so a notice for an execution whose round waits in the queue adds no round.
// A round that ends on a failure that may pass runs again after the backoff, until one ends done:
// the next notice may never come.
export function subscribePublished(
  ctx: Context,
  stopped: () => boolean,
  work: (target: PublishedTarget) => Promise<Round>,
  retry: RoundRetry,
  also: readonly Wake[] = [],
): (target: PublishedTarget) => void {
  const queues = new Map<string, Promise<void>>()
  const waiting = new Set<string>()
  const retries = new Map<string, Retry>()
  const later = new Map<string, ReturnType<typeof setTimeout>>()
  ctx.effect(() => () => {
    for (const timer of later.values()) clearTimeout(timer)
    later.clear()
  })
  const again = (round: string, target: PublishedTarget, reason: string): void => {
    if (stopped() || later.has(round)) return
    const next = nextRetry(retry.policy, retries.get(round) ?? null)
    retries.set(round, next)
    retry.warn(
      `call ${next.calls} of ${retry.what} of ${target.execution} answered ${reason}; again in ${next.wait} ms`,
    )
    const timer = setTimeout(() => {
      later.delete(round)
      enqueue(target)
    }, next.wait)
    later.set(round, timer)
  }
  const enqueue = (target: PublishedTarget): void => {
    if (stopped()) return
    const text = tenantCodec.encode(target.tenant)
    if (!text.ok) return
    const key = JSON.stringify([text.value, target.session])
    const round = JSON.stringify([key, target.execution])
    if (waiting.has(round)) return
    waiting.add(round)
    const next = (queues.get(key) ?? Promise.resolve()).then(async () => {
      waiting.delete(round)
      if (stopped()) return
      const ended = await work(target)
      if (ended === 'done') retries.delete(round)
      else again(round, target, ended.again)
    })
    queues.set(key, next)
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key)
    })
  }
  const listen = (tenant: TenantId, session: SessionId, execution: AgentExecutionId) =>
    enqueue({ tenant, session, execution })
  ctx.on(PUBLISHED, listen)
  for (const wake of also) ctx.on(WAKES[wake], listen)
  return enqueue
}

function dispatch(
  ctx: Context,
  warn: (line: string) => void,
  name: typeof PUBLISHED | typeof INTERPRETED | typeof CONSUMED,
  { tenant, session, execution }: PublishedTarget,
): void {
  try {
    ctx.parallel(name, tenant, session, execution).catch((error: unknown) => {
      warn(`a listener of ${name} failed: ${String(error)}`)
    })
  } catch (error) {
    warn(`dispatching ${name} failed: ${String(error)}`)
  }
}

export function announcePublished(
  ctx: Context,
  warn: (line: string) => void,
  target: PublishedTarget,
): void {
  dispatch(ctx, warn, PUBLISHED, target)
}

export function announce(
  ctx: Context,
  warn: (line: string) => void,
  wake: Wake,
  target: PublishedTarget,
): void {
  dispatch(ctx, warn, WAKES[wake], target)
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The journal interpretation committed for an execution. A wake-up only: the tool log
     * consumption reads again, and finds what the commit made readable (a call it bound).
     *
     * @mode parallel
     */
    'session-adapters/journal-interpreted'(
      tenant: TenantId,
      session: SessionId,
      execution: AgentExecutionId,
    ): void
    /**
     * A consumption of a received-entries channel committed for an execution. A wake-up only: the
     * journal interpretation reads again, and goes on past an event that waited for a delivery.
     *
     * @mode parallel
     */
    'session-adapters/entries-consumed'(
      tenant: TenantId,
      session: SessionId,
      execution: AgentExecutionId,
    ): void
  }
}
