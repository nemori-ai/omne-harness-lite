// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { agentJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { AgentJournal } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { appendedTo, cancelRun, openLoop, recordUntilSettled, silent } from './loop-world.ts'
import { hostService, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const talker = straightLoop(['take', 'model'], { finish: 'never said' })
const AWAY = {
  failure: {
    kind: 'unavailable',
    owner: 'session-adapters/guidance',
    diagnostic: 'workspace guidance: unreadable',
  },
} as const

/** A Run whose request never gets ready: each preparation answers that the guidance is away. No check is due in an hour. */
async function waiting(name: string) {
  const w = await openLoop(worlds, talker, {
    model: silent,
    tool: () => ({ content: [] }),
    reconciliationDelaysMs: [3_600_000],
  })
  const requests = hostService(w, 'requests')
  const during: { asked: () => Promise<void> } = { asked: async () => undefined }
  let asked = 0
  requests.prepare = async () => {
    asked += 1
    await during.asked()
    return AWAY
  }
  const landed = appendedTo(w)
  await w.createSession(name)
  return { w, during, landed, asked: () => asked }
}

const waits = (w: W2World) =>
  w.warnings.some(line => line.startsWith('agent run waits for a dependency'))

async function settledCancelled({ w, landed }: Awaited<ReturnType<typeof waiting>>) {
  const execution = await w.execution()
  await w.until(async () => (await w.lastOutcome()) === 'cancelled')
  await w.until(() => landed.some(entry => entry.kind === 'finished'))
  expect(landed.filter(entry => entry.kind === 'finished')).toMatchObject([
    { outcome: { kind: 'cancelled' } },
  ])
  return recordUntilSettled(w, execution)
}

describe('a cancel that lands around the moment a drive goes to wait for a dependency (#2870 N1-38)', () => {
  it('before the dependency answers: the record ends and settles, with no check due', async () => {
    const s = await waiting('cancel-before-answer')
    let cancelled = false
    s.during.asked = async () => {
      if (cancelled) return
      cancelled = true
      await cancelRun(s.w, 'cancel-1')
    }
    await s.w.accept('in-1', 'say something')
    await s.w.until(() => cancelled)
    expect((await settledCancelled(s)).settled).toBe(true)
  })

  it('as the wait opens its stream: the same', async () => {
    const s = await waiting('cancel-as-wait-opens')
    const journal = s.w.ctx.get(agentJournalKey) as unknown as AgentJournal<unknown>
    const output = journal.output as { events: typeof journal.output.events }
    const events = output.events.bind(output)
    let cancelled = false
    output.events = async function* (input) {
      if (s.asked() > 0 && !cancelled) {
        cancelled = true
        await cancelRun(s.w, 'cancel-1')
      }
      yield* events(input)
    }
    await s.w.accept('in-1', 'say something')
    await s.w.until(() => cancelled)
    expect((await settledCancelled(s)).settled).toBe(true)
  })

  it('once it waits: the same', async () => {
    const s = await waiting('cancel-while-waiting')
    await s.w.accept('in-1', 'say something')
    await s.w.until(() => waits(s.w))
    await cancelRun(s.w, 'cancel-1')
    expect((await settledCancelled(s)).settled).toBe(true)
  })

  it('and the Session cannot acknowledge the end it read for a while: the record settles all the same', async () => {
    const s = await waiting('cancel-acknowledged-late')
    const journal = s.w.ctx.get(agentJournalKey) as unknown as {
      acknowledge: AgentJournal<unknown>['acknowledge']
    }
    const acknowledge = journal.acknowledge.bind(journal)
    let refused = 0
    journal.acknowledge = async input => {
      if (refused === 3) return acknowledge(input)
      refused += 1
      return { failure: { kind: 'unavailable', owner: 'storage', diagnostic: 'queue_full' } }
    }
    await s.w.accept('in-1', 'say something')
    await s.w.until(() => waits(s.w))
    await cancelRun(s.w, 'cancel-1')
    expect((await settledCancelled(s)).settled).toBe(true)
    expect(refused).toBe(3)
  })
})
