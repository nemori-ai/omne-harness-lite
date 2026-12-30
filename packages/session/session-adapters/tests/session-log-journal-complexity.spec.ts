import { describe, expect, it, vi } from 'vitest'
import { assistantMessage, evidence } from '@omne-harness/session-contract/testing'
import type { EventPage, LoopRecordEntry } from '@omne-harness/agent-contract'
import type { ContextTarget, ContinuationPrefix } from '@omne-harness/request-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { samplePrefix } from './fixtures/adopted-request.ts'
import { adoptedCall } from './fixtures/adopted-settled.ts'
import { ok } from './fixtures/common-journal.ts'
import { append, askedOf, commitOf, issue, nextCall, read, say } from './fixtures/loop-writes.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const PAGE = 5

async function withEvents(name: string, events: number) {
  const s = await sqlScene(name)
  ok(await s.view.loopJournal.openLoop(s.openInput))
  for (let index = 0; index < events; index += 1)
    ok(await say(s, `event-${index}`, assistantMessage(`m${index}`), evidence(`m${index}`)))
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

// The Agent's side of a loop execution: it appends entries, once adopting the main request.
async function agentOf(name: string) {
  const s = await sqlScene(name)
  ok(await s.view.loopJournal.openLoop(s.openInput))
  // A later entry that obliges nothing, the commit built from the record as loaded now.
  const later = async (operationName: string) =>
    commitOf(s, operationName, { append: [askedOf(nextCall(await read(s)), operationName)] })
  const send = async (operationName: string) =>
    ok(await s.view.loopJournal.appendLoop(await later(operationName)))
  // The main model call of a request built on `messages` messages, as the step that adopts it issues it.
  const adopting = (messages: number) => {
    const { pending, adopted } = adoptedCall(s, { tenant: s.access.tenant, scope }, '1', {
      continuation: prefixOf(s, messages),
    })
    return issue(s, 'm0', [pending], { adopted })
  }
  return { s, later, send, adopting }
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

  it('appends a later entry, the adopted request unchanged, for the same work at 20 messages and at 2000', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-commit-${messages}`)
      await agent.adopting(messages)
      await agent.send('second')
      const third = await agent.later('third')
      counts.push(await scalarsWritten(() => agent.s.view.loopJournal.appendLoop(third)))
    }
    expect(counts[1]).toBe(counts[0])
  })

  it('loads the record and appends to it, the adopted request unchanged, for the same work at 20 messages and at 2000', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-loaded-${messages}`)
      await agent.adopting(messages)
      const second = await agent.send('second')
      expect((await read(agent.s)).revision).toBe(second.revision)
      counts.push(await scalarsWritten(() => agent.send('third')))
    }
    expect(counts[1]).toBe(counts[0])
  })

  it('negative control: the commit that adopts the request writes more for the longer history', async () => {
    const counts: number[] = []
    for (const messages of [SHORT, LONG]) {
      const agent = await agentOf(`kept-adopting-${messages}`)
      counts.push(await scalarsWritten(() => agent.adopting(messages)))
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
    // Each message came with an H that closed its item, and the provider that published it kept
    // it: the page reads nothing, whatever came before the mark.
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

/** How often a table or a set was asked or written: what goes through a whole record does it once for each entry. */
async function tableUses(run: () => Promise<unknown>): Promise<number> {
  const spies = [
    vi.spyOn(Map.prototype, 'get'),
    vi.spyOn(Map.prototype, 'set'),
    vi.spyOn(Map.prototype, 'has'),
    vi.spyOn(Set.prototype, 'add'),
    vi.spyOn(Set.prototype, 'has'),
  ]
  try {
    await run()
    return spies.reduce((all, spy) => all + spy.mock.calls.length, 0)
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

describe('a loop record that grew long', () => {
  it('says one more message and takes the entry after it for the same work after 20 entries and after 200', async () => {
    const s = await sqlScene('long-loop')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    let count = 0
    // Each entry carries data of its own, so the record names a content block more with each.
    const entry = async () => {
      const name = `entry-${(count += 1)}`
      const asked = { ...askedOf(nextCall(await read(s)), name), request: { of: name } }
      ok(await append(s, name, { append: [asked as LoopRecordEntry] }))
    }
    const grow = async (to: number) => {
      while (count < to) await entry()
    }
    const next = () =>
      tableUses(async () => {
        const id = `message-${(count += 1)}`
        ok(await say(s, id, assistantMessage(id), evidence(id)))
        await entry()
      })
    await grow(20)
    await next()
    const short = await next()
    await grow(200)
    await next()
    const long = await next()
    expect(long).toBeLessThanOrEqual(short * 1.05)
  })
})
