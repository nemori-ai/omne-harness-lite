import { describe, expect, it, vi } from 'vitest'
import { assistantMessage, evidence } from '@omne-harness/session-contract/testing'
import type { AgentCheckpoint, EventPage } from '@omne-harness/agent-contract'
import type { ContextTarget, ContinuationPrefix } from '@omne-harness/request-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { m0Checkpoint, samplePrefix } from './fixtures/adopted-request.ts'
import { ok, operation } from './fixtures/common-journal.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const PAGE = 5

async function withEvents(name: string, events: number) {
  const s = await sqlScene(name)
  const open = ok(await s.view.journal.open(s.openInput))
  for (let index = 0; index < events; index += 1) {
    const loaded = ok(await s.view.journal.load({ ...s.access, execution: s.execution }))
    ok(
      await s.view.journal.commit({
        ...s.access,
        execution: s.execution,
        operation: operation(`event-${index}`),
        authority: open.authority,
        expected: loaded.revision,
        checkpoint: { ...loaded.checkpoint, position: `E${index}` },
        state: { kind: 'advancing' },
        events: [
          {
            kind: 'message',
            message: assistantMessage(`m${index}`),
            source: evidence(`m${index}`),
          },
        ],
        effects: [],
        caller: { kind: 'none' },
        replyAdmission: null,
        handoff: null,
        finish: null,
      }),
    )
  }
  return s
}

async function page(s: SqlScene, after: string | null) {
  const reads = s.controls?.reads ?? []
  const start = reads.length
  const result = ok(
    await s.view.journal.output.read({ ...s.access, execution: s.execution, after, limit: PAGE }),
  )
  if (result.kind !== 'page') throw new Error('a page is expected')
  return { reads: reads.length - start, events: result.events.length }
}

const scope = ok(decodeScopeRef({ ref: 'scope:complexity' }))

function prefixOf(s: SqlScene, messages: number): ContinuationPrefix {
  const target: ContextTarget = { tenant: s.access.tenant, scope }
  const value = {
    ...samplePrefix(target),
    messagePrefix: Array.from(
      { length: messages },
      (_, index) => `msg_${String(index).padStart(22, '0')}`,
    ),
  }
  return value as unknown as ContinuationPrefix
}

type Commit = Parameters<SqlScene['view']['journal']['commit']>[0]
type Step = Readonly<{ checkpoint: AgentCheckpoint; revision: Commit['expected'] }>

// The Agent's side of an execution: it sends a checkpoint and keeps the one it sent.
async function agentOf(name: string) {
  const s = await sqlScene(name)
  const { authority } = ok(await s.view.journal.open(s.openInput))
  const journal = s.view.journal
  const send = async (
    at: Step,
    operationName: string,
    change: Partial<AgentCheckpoint>,
  ): Promise<Step> => {
    const checkpoint: AgentCheckpoint = { ...at.checkpoint, ...change }
    const receipt = ok(
      await journal.commit({
        ...s.access,
        execution: s.execution,
        operation: operation(operationName),
        authority,
        expected: at.revision,
        checkpoint,
        state: { kind: 'advancing' },
        events: [],
        effects: [],
        caller: { kind: 'none' },
        replyAdmission: null,
        handoff: null,
        finish: null,
      }),
    )
    return { checkpoint, revision: receipt.revision }
  }
  const load = async () => ok(await journal.load({ ...s.access, execution: s.execution }))
  // A request built on `messages` messages, as the step that adopts it sends it.
  const adopting = (messages: number): Partial<AgentCheckpoint> => {
    const { adoptedRequest, adoptedContext } = m0Checkpoint(
      { tenant: s.access.tenant, scope },
      '1',
      { continuation: prefixOf(s, messages) },
    )
    return { adoptedRequest, adoptedContext, position: 'M0' }
  }
  const opened = await load()
  return {
    send,
    load,
    adopting,
    start: { checkpoint: opened.checkpoint, revision: opened.revision },
  }
}

// Canonical text is made one scalar at a time: the scalars written tell how much of a value was read again.
async function scalarsWritten(run: () => Promise<unknown>): Promise<number> {
  const written = vi.spyOn(JSON, 'stringify')
  try {
    await run()
    return written.mock.calls.filter(([value]) => value === null || typeof value !== 'object')
      .length
  } finally {
    written.mockRestore()
  }
}

describe('a step whose adopted request was built on a long history', () => {
  const SHORT = 20
  const LONG = 2000

  it('commits the checkpoint it keeps, the request unchanged, for the same work at 20 messages and at 2000', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-commit-${messages}`)
      const at = await agent.send(agent.start, 'm0', agent.adopting(messages))
      const second = await agent.send(at, 'second', { position: 'A' })
      counts.push(await scalarsWritten(() => agent.send(second, 'third', { position: 'B' })))
    }
    expect(counts[1]).toBe(counts[0])
  })

  it('commits the checkpoint it loaded, the request unchanged, for the same work at 20 messages and at 2000', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-loaded-${messages}`)
      await agent.send(agent.start, 'm0', agent.adopting(messages))
      const second = await agent.send(await agent.load(), 'second', { position: 'A' })
      const loaded = await agent.load()
      expect(loaded.revision).toBe(second.revision)
      counts.push(await scalarsWritten(() => agent.send(loaded, 'third', { position: 'B' })))
    }
    expect(counts[1]).toBe(counts[0])
  })

  it('loads the request it holds without a copy: the same record at every load, one no reader can change', async () => {
    const agent = await agentOf('kept-load')
    const at = await agent.send(agent.start, 'm0', agent.adopting(LONG))
    const first = await agent.load()
    const record = first.checkpoint.adoptedRequest?.record
    expect(record).toEqual(at.checkpoint.adoptedRequest?.record)
    expect(Object.isFrozen(record)).toBe(true)
    expect((await agent.load()).checkpoint.adoptedRequest?.record).toBe(record)
  })

  it('leaves a snapshot as it was when a later commit moves the checkpoint', async () => {
    const agent = await agentOf('kept-snapshot')
    await agent.send(agent.start, 'm0', agent.adopting(SHORT))
    const first = await agent.load()
    const seen = structuredClone(first)
    await agent.send(first, 'second', { position: 'A' })
    expect((await agent.load()).checkpoint.position).toBe('A')
    expect(first).toEqual(seen)
  })

  it('negative control: the commit that adopts the request writes more for the longer history', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-adopting-${messages}`)
      counts.push(
        await scalarsWritten(() => agent.send(agent.start, 'm0', agent.adopting(messages))),
      )
    }
    expect(counts[1]! - counts[0]!).toBeGreaterThanOrEqual(LONG - SHORT)
  })
})

describe('reading the unread prefix after the progress mark', () => {
  it('takes the same reads and returns the same events at N = 10 and N = 100', async () => {
    const small = await withEvents('complexity-small', 10)
    const large = await withEvents('complexity-large', 100)
    const tailOf = (n: number) => String(n - 2)
    const counts = [await page(small, tailOf(10)), await page(large, tailOf(100))]
    expect(counts[0]).toEqual(counts[1])
    expect(counts[0]!.events).toBeLessThanOrEqual(PAGE)
    expect(counts[0]!.reads).toBe(0)
  })

  it('negative control: walking the whole log from the start grows with N', async () => {
    const small = await withEvents('complexity-walk-small', 10)
    const large = await withEvents('complexity-walk-large', 30)
    const walk = async (s: SqlScene) => {
      let after: string | null = null
      let pages = 0
      for (;;) {
        const result: EventPage = ok(
          await s.view.journal.output.read({
            ...s.access,
            execution: s.execution,
            after,
            limit: PAGE,
          }),
        )
        if (result.kind !== 'page') throw new Error('a page is expected')
        pages += 1
        if (result.caughtUp || result.events.length === 0) return pages
        after = result.next
      }
    }
    expect(await walk(large)).toBeGreaterThan(await walk(small))
  })
})
