import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import {
  announcePublished,
  subscribePublished,
  type PublishedTarget,
  type Round,
} from '../src/cordis/published-queue.ts'
import { DEFAULT_JOURNAL_INTERPRETATION_RETRY } from '../src/cordis/retry-policy.ts'

const tenant = tenantCodec.parse(
  `{"organization":"org_${'0'.repeat(26)}","account":"acc_${'0'.repeat(26)}"}`,
)
if (!tenant.ok) throw new Error('fixture: the tenant parses')
const target = (execution: string): PublishedTarget => ({
  tenant: tenant.value,
  session: 'session' as SessionId,
  execution: execution as AgentExecutionId,
})
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function counting() {
  const ctx = new Context()
  const runs: string[] = []
  let open = Promise.withResolvers<void>()
  subscribePublished(
    ctx,
    () => false,
    async ({ execution }) => {
      runs.push(execution)
      await open.promise
      return 'done' as const
    },
    { policy: DEFAULT_JOURNAL_INTERPRETATION_RETRY, what: 'the work', warn: () => {} },
  )
  const announce = (execution: string) => announcePublished(ctx, () => {}, target(execution))
  const release = () => {
    open.resolve()
    open = Promise.withResolvers<void>()
  }
  return { runs, announce, release }
}

it('runs once more for any number of notices that came while a round for the same execution waited', async () => {
  const q = counting()
  q.announce('e1')
  await settle()
  expect(q.runs).toEqual(['e1'])
  for (let at = 0; at < 5; at += 1) q.announce('e1')
  await settle()
  q.release()
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e1'])
})

it('keeps a round for each execution, and a notice after a round began gets a round of its own', async () => {
  const q = counting()
  q.announce('e1')
  await settle()
  q.announce('e2')
  q.announce('e1')
  q.announce('e2')
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e2'])
  q.announce('e2')
  q.release()
  await settle()
  q.release()
  await settle()
  q.release()
  await settle()
  expect(q.runs).toEqual(['e1', 'e2', 'e1', 'e2'])
})

it('runs a round that ended on a failure that may pass again after 50, 100, 200 ms, with no notice, until one ends done', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const ctx = new Context()
    const runs: number[] = []
    const lines: string[] = []
    const answers: Round[] = [
      { again: 'unavailable' },
      { again: 'unavailable' },
      { again: 'unavailable' },
      'done',
    ]
    let stopped = false
    subscribePublished(
      ctx,
      () => stopped,
      async () => {
        runs.push(Date.now())
        return answers.shift() ?? 'done'
      },
      {
        policy: DEFAULT_JOURNAL_INTERPRETATION_RETRY,
        what: 'the work',
        warn: line => void lines.push(line),
      },
    )
    announcePublished(ctx, () => {}, target('e1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(runs).toHaveLength(1)
    announcePublished(ctx, () => {}, target('e1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(runs).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(49)
    expect(runs).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(runs).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(100)
    expect(runs).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(runs).toHaveLength(4)
    expect(lines).toEqual([
      'call 1 of the work of e1 answered unavailable; again in 50 ms',
      'call 2 of the work of e1 answered unavailable; again in 100 ms',
    ])
    answers.push({ again: 'unavailable' })
    announcePublished(ctx, () => {}, target('e1'))
    await vi.advanceTimersByTimeAsync(0)
    stopped = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(runs).toHaveLength(5)
  } finally {
    vi.useRealTimers()
  }
})
