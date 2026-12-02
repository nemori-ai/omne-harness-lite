import { expect, it, vi } from 'vitest'
import { evidence, ok, operation } from './fixtures/common-journal.ts'
import { append, askedOf, callOf, issue, nextCall, read } from './fixtures/loop-writes.ts'
import { sqlScene } from './fixtures/sql-scene.ts'
import { keptToolCall } from './fixtures/tool-call.ts'

it('a live stream of events goes on across the writes after which the replica is rebuilt', async () => {
  const s = await sqlScene('events-live')
  const stop = new AbortController()
  try {
    const { journal } = s.view
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const seen: string[] = []
    const failed: unknown[] = []
    const stream = journal.output.events({
      ...s.access,
      execution: s.execution,
      after: null,
      signal: stop.signal,
    })
    const pump = (async () => {
      try {
        for await (const answer of stream) {
          const page = ok(answer)
          if (page.kind !== 'page') throw new Error(`the stream answered ${page.kind}`)
          seen.push(...page.events.map(event => event.body.kind))
        }
      } catch (error) {
        failed.push(error)
      }
    })()
    const commit = async (name: string) =>
      ok(await append(s, name, { append: [askedOf(nextCall(await read(s)), name)] }))
    const tool = await keptToolCall({ view: s.view, access: s.access, execution: s.execution })
    const waits = [{ kind: 'producer' as const, pending: tool.pending }]
    await issue(s, 'wait', [tool.pending], { events: [{ kind: 'waiting', waits }] })
    await vi.waitFor(() => expect(seen).toContain('waiting'))
    // Caught up, the stream waits: it reads nothing until the book turns.
    let reads = 0
    s.rewriteReads.current = (_request, answer) => {
      reads += 1
      return answer
    }
    await new Promise(resolve => setTimeout(resolve, 50))
    s.rewriteReads.current = null
    expect(reads).toBe(0)
    // The record hands the call over: open items close, and the provider rebuilds its replica.
    const call = await callOf(s, tool.pending.action)
    ok(
      await append(s, 'let-go', {
        append: [
          { kind: 'custody', call, action: null, why: 'background' },
          { kind: 'fed', call, answer: { kind: 'inline', value: 'backgrounded' } },
        ],
      }),
    )
    for (const step of [1, 2]) await commit(`later-${String(step)}`)
    ok(
      await journal.control({
        ...s.access,
        execution: s.execution,
        operation: operation('cancel'),
        command: { kind: 'cancel', reason: evidence('cancel') },
      }),
    )
    // The event of a write made on the rebuilt replica reaches the stream that was already open.
    await vi.waitFor(
      () => expect([failed, seen]).toEqual([[], expect.arrayContaining(['control'])]),
      {
        timeout: 5000,
      },
    )
    stop.abort()
    await pump
    expect(failed).toEqual([])
  } finally {
    stop.abort()
    await s.close()
  }
})
