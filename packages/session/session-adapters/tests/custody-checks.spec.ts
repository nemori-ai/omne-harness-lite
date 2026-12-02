import { describe, expect, it } from 'vitest'
import { ClosedKeep } from '../src/cordis/closed-keep.ts'
import { fetchClosed } from '../src/cordis/item-read.ts'
import { SharedMap } from '../src/journal/shared-map.ts'
import { emptySessionView, type PublishedBatch } from '../src/journal/index.ts'
import { itemText, landClosed, type ItemRef } from '../src/testing/closed-items.ts'
import { evidence } from './fixtures/journal-facts.ts'

// What a landed batch keeps closed and how closed items are read back.

const EXECUTION = 'exe_custody_checks' as never

describe('landing again and reading back', () => {
  const fence = (pub: number): PublishedBatch => ({
    execution: EXECUTION,
    envelope: {
      op: `op-${String(pub)}` as never,
      digest: `d-${String(pub)}`,
      rev: 0,
      gen: '1',
      kinds: [],
    },
    facts: [
      {
        kind: 'fence.started',
        operation: 'top_a' as never,
        guard: { owner: 'agent', resource: 'attachment', revision: '1', evidence: evidence('g') },
        fence: evidence('fence'),
      },
    ],
    pub,
  })

  it('a batch landed without the check keeps the items it closed', () => {
    const table = { closed: new SharedMap<string, unknown>(), closedComplete: true }
    landClosed(table, emptySessionView(), fence(1))
    expect(
      table.closed.has(itemText({ execution: EXECUTION, family: 'fence', item: 'top_a' })),
    ).toBe(true)
  })

  it('items by key and items under a prefix are asked for apart, each by its own read', async () => {
    const lender = {
      tenantText: 'tenant',
      session: 'session',
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
      kept: new ClosedKeep(),
    }
    const asked: { handler: string; input: Record<string, unknown> }[] = []
    const read = async (handler: string, input: Record<string, unknown>) => {
      asked.push({ handler, input })
      return { kind: 'unread' as const, reason: `scripted-${String(asked.length)}` }
    }
    const refs: ItemRef[] = [
      { execution: EXECUTION, family: 'custody', item: 'h/', under: true },
      { execution: EXECUTION, family: 'handoff', item: 'h' },
    ]
    expect(await fetchClosed(read as never, lender, refs)).toContain('scripted-1')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.input).toMatchObject({ keys: [{ family: 'handoff', item: 'h' }] })
    // With nothing by key, the read under the prefix is the first one.
    asked.length = 0
    expect(await fetchClosed(read as never, lender, [refs[0]!])).toContain('scripted-1')
    expect(asked[0]?.input).not.toHaveProperty('keys')
    expect(JSON.stringify(asked[0]?.input)).toContain('h/')
  })
})
