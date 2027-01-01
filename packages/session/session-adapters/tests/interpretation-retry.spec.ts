import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { operationId } from '@omne-harness/session-contract/testing'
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
const LOST = fail({ kind: 'commit-unknown', operation: operationId('commit') } as const)
const FOUND = succeed({ committed: false })
const WROTE = succeed({ committed: true })
const WAIT = 150

const stops: AbortController[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop.abort()
})

/** Reads that answer what the script says, one after the other, and count how often they were asked. */
function reading(...script: Answered<{ committed: boolean }>[]) {
  const ctx = new Context()
  const stop = new AbortController()
  stops.push(stop)
  const lines: string[] = []
  let asked = 0
  let woken = 0
  subscribeRetried<{ committed: boolean }>(ctx, {
    policy: { initialMs: WAIT, multiplier: 1, maxMs: WAIT },
    stopping: stop.signal,
    also: [],
    async work() {
      asked += 1
      return script.shift() ?? FOUND
    },
    wake: () => void (woken += 1),
    ...consumptionReport(line => lines.push(line)),
  })
  return {
    asked: () => asked,
    woken: () => woken,
    lines,
    notice: () => announcePublished(ctx, () => {}, TARGET),
  }
}

const past = () => new Promise(resolve => setTimeout(resolve, WAIT * 3))

describe('a notice that comes while a retry waits', () => {
  it.each([
    ['refused for good', REFUSED],
    ['done', FOUND],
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

describe('a commit whose outcome was unknown', () => {
  it.each([
    ['is found to stand: the other side is woken once', [LOST, FOUND], 1],
    ['and then the store is away for a while: woken once all the same', [LOST, AWAY, FOUND], 1],
    ['is made again and stands: that round woke it by itself', [LOST, WROTE], 0],
    ['is refused for good after all: nothing was written', [LOST, REFUSED], 0],
  ])('%s', async (_, script, woken) => {
    const r = reading(...script)
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(script.length), { interval: 5, timeout: 5000 })
    await past()
    expect(r.asked()).toBe(script.length)
    expect(r.woken()).toBe(woken)
  })

  it('and a notice that fails otherwise meanwhile does not hide it', async () => {
    const r = reading(AWAY, LOST, FOUND)
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(1), { interval: 5 })
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(3), { interval: 5, timeout: 5000 })
    expect(r.woken()).toBe(1)
  })

  it('wakes nobody after a failure that was known to write nothing', async () => {
    const r = reading(AWAY, FOUND)
    r.notice()
    await vi.waitFor(() => expect(r.asked()).toBe(2), { interval: 5, timeout: 5000 })
    await past()
    expect(r.woken()).toBe(0)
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
