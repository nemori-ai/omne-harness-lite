import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { consumptionReport } from '../src/cordis/entries-window.ts'
import { lasting, subscribeRetried, type Answered } from '../src/cordis/interpretation-retry.ts'
import { announcePublished, type PublishedTarget } from '../src/cordis/published-queue.ts'

const tenant = tenantCodec.parse(
  `{"organization":"org_${'0'.repeat(26)}","account":"acc_${'0'.repeat(26)}"}`,
)
if (!tenant.ok) throw new Error('fixture: the tenant parses')
const TARGET: PublishedTarget = {
  tenant: tenant.value,
  session: 'session' as SessionId,
  execution: 'e1' as AgentExecutionId,
}
const DOWN = { kind: 'unavailable', owner: 'store', diagnostic: 'down' } as const
const AWAY = fail(DOWN)
const REFUSED = fail({ kind: 'denied', action: 'read' } as const)
const WAIT = 150

const stops: AbortController[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop.abort()
})

/** Reads that answer what the script says, one after the other, and count how often they were asked. */
function reading(...script: Answered<null>[]) {
  const ctx = new Context()
  const stop = new AbortController()
  stops.push(stop)
  const lines: string[] = []
  let asked = 0
  subscribeRetried<null>(ctx, {
    policy: { initialMs: WAIT, multiplier: 1, maxMs: WAIT },
    stopping: stop.signal,
    also: [],
    async work() {
      asked += 1
      return script.shift() ?? succeed(null)
    },
    ...consumptionReport(line => lines.push(line)),
  })
  return { asked: () => asked, lines, notice: () => announcePublished(ctx, () => {}, TARGET) }
}

const past = () => new Promise(resolve => setTimeout(resolve, WAIT * 3))

describe('a notice that comes while a retry waits', () => {
  it.each([
    ['refused for good', REFUSED],
    ['done', succeed(null)],
  ])('and is %s ends the retry: nothing is asked again', async (_, answer) => {
    const r = reading(AWAY, answer)
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(1), { interval: 5 })
    r.notice()
    await past()
    expect(r.asked()).toBe(2)
  })

  it('and fails as well leaves the retry to go on', async () => {
    const r = reading(AWAY, AWAY)
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(1), { interval: 5 })
    r.notice()
    await past()
    expect(r.asked()).toBe(3)
  })
})

describe('what is said of a consumption that fails', () => {
  const warned = () => {
    const lines: string[] = []
    return { lines, report: consumptionReport(line => lines.push(line)) }
  }
  const next = { wait: 1, calls: 1 }

  it('a failure that goes on is said once; after an end it is news again, for the table kept nothing', () => {
    const { lines, report } = warned()
    report.waits(TARGET, DOWN, next)
    report.waits(TARGET, DOWN, next)
    expect(lines).toHaveLength(1)
    report.ended(TARGET, lasting(DOWN))
    expect(lines).toHaveLength(2)
    report.waits(TARGET, DOWN, next)
    expect(lines).toHaveLength(3)
  })
})
