// Each worker keeps its own connections to the endpoints: that one of them came or went is said to the others.
import { Context } from '@deepseek-ai/cordis'
import type { EndpointChangeListener } from '@omne-harness/mcp-contract'
import { mcpEndpointStatusKey } from '@omne-harness/mcp-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MCP_CHANGED_TOPIC, changesOnSlots } from '../../../src/rows/mcp-access/slots.ts'
import { NOTICED_AFTER_MS } from '../../../src/rows/work-unit/held-outbox.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { slotPeers } from '../../support/slot-peers.ts'

const TENANT = fixtureTenant('a')
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('fixture tenant')
const TEXT = encoded.value

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function workers(names: readonly string[]) {
  const peers = slotPeers(names)
  return names.map(name => {
    const ctx = new Context()
    const own = new Set<EndpointChangeListener>()
    peers.seat(ctx, name)
    ctx.provide(mcpEndpointStatusKey)
    ctx.set(mcpEndpointStatusKey, {
      subscribe: (listener: EndpointChangeListener) => {
        own.add(listener)
        return () => void own.delete(listener)
      },
    } as never)
    const heard: string[] = []
    const stop = changesOnSlots(ctx)(({ tenant, about }) => void heard.push(`${about} ${tenant}`))
    return {
      heard,
      stop,
      sent: peers.sent,
      answer: (raw: unknown) => peers.answerOf(name, MCP_CHANGED_TOPIC)!(raw),
      changed: (about: 'endpoints' | 'events') => own.forEach(each => each.changed(TENANT, about)),
    }
  })
}

it('a change of a connection is heard in every other worker, once for a burst of them, and is not said on', async () => {
  const [one, two, three] = workers(['worker-1', 'worker-2', 'worker-3'])
  await vi.advanceTimersByTimeAsync(0)
  for (let times = 0; times < 5; times += 1) one!.changed('endpoints')
  one!.changed('events')
  await vi.advanceTimersByTimeAsync(NOTICED_AFTER_MS * 5)
  const both = [`endpoints ${TEXT}`, `events ${TEXT}`]
  expect([one!.heard, two!.heard, three!.heard]).toEqual([[], both, both])
  expect(one!.sent).toHaveLength(4)
  one!.changed('endpoints')
  two!.stop()
  await vi.advanceTimersByTimeAsync(NOTICED_AFTER_MS)
  expect([two!.heard.length, three!.heard.length]).toEqual([2, 3])
})

it('what is not such a word is refused, and tells nobody', async () => {
  const [one] = workers(['worker-1', 'worker-2'])
  await vi.advanceTimersByTimeAsync(0)
  const answer = one!.answer
  for (const raw of [
    null,
    { word: { tenant: TEXT, about: 'endpoints' } },
    { slot: 'worker-1', word: null },
    { slot: 'worker-1', word: { tenant: 7, about: 'endpoints' } },
    { slot: 'worker-1', word: { tenant: TEXT, about: 'weather' } },
  ])
    await expect(Promise.resolve().then(() => answer(raw))).rejects.toThrow('malformed')
  expect(one!.heard).toEqual([])
})
