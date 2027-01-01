import { describe, expect, it } from 'vitest'
import { judgeMessage } from '@omne-harness/message'
import { placeOf, segmentOf, type ResidentKey } from '@omne-harness/session-contract'
import { BATON, saveHandoff } from './fixtures/changeover.ts'
import { evidence, ok, operationId, scene } from './fixtures/common-journal.ts'
import { compactionFixtureGeneration, retainedCompaction } from './fixtures/compaction.ts'
import { accept, cancel, end, start, take, type Scene } from './fixtures/progression.ts'

const portOf = (s: Scene) => ({ access: s.access, port: s.backend.transactions })
const workOf = async (s: Scene) => ok(await s.backend.transactions.readWork(s.access))

async function viewOf(s: Scene) {
  const read = ok(
    await s.backend.transactions.history.readModelView({
      ...s.access,
      basis: null,
      after: null,
      pageBytes: 1_000_000,
    }),
  )
  if (read.kind !== 'page') throw new Error('a page is expected')
  const texts = read.rows.map(({ message }) =>
    message.blocks.map(block => ('text' in block ? block.text : '')).join(''),
  )
  return { ...read, texts }
}

/** The Run took what it began with, saved a handoff and ended complete, and Session read that end. */
async function handedOn(name: string, made = {}) {
  const s = await scene(name, undefined, { agent: true, session: true, made })
  await take(s)
  const before = await viewOf(s)
  await saveHandoff(portOf(s))
  ok(await end(s))
  const { events } = [...s.view.controls.records().values()].find(item => item.id === s.execution)!
  for (const { sequence } of events)
    ok(
      await s.backend.controls.interpret({
        ...s.access,
        execution: s.execution,
        operation: operationId(`interpret-${sequence}`),
        sequence,
      }),
    )
  return { s, before }
}

describe('a handoff in the memory journal', () => {
  it('ends the Run as handed off and opens the next session in the same commit, with a view of the baton alone', async () => {
    const { s, before } = await handedOn('memory-changeover')
    const work = await workOf(s)
    expect(work.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'handed-off' } })
    expect(segmentOf(work)).toBe(2)
    const entries = s.backend.controls.entriesOf(s.access.tenant, s.access.session)
    const at = entries.findIndex(entry => entry.kind === 'session.opened')
    const terminal = entries.findIndex(entry => entry.kind === 'run.terminal')
    expect(entries[at]?.id).toBe(work.segment?.from)
    expect(entries[at]?.revision).toBe(entries[terminal]?.revision)
    const after = await viewOf(s)
    expect(after.texts).toEqual([BATON])
    expect(after.basis.epoch).toBe(
      before.basis.epoch.replace(/epoch:\d+$/u, `epoch:${work.segment?.from}`),
    )
  })

  it('takes along that the place is sealed', async () => {
    const { s } = await handedOn('memory-sealed', { sealed: true })
    const work = await workOf(s)
    expect(segmentOf(work)).toBe(2)
    expect(placeOf(work)).toMatchObject({ sealed: true })
  })

  it('leaves the input that goes on readable, and the next Run begins with it', async () => {
    const { s } = await handedOn('memory-goes-on')
    const [input] = (await workOf(s)).pending
    expect((await workOf(s)).goingOn?.input).toBe(input)
    expect(
      ok(await s.backend.transactions.readInput({ ...s.access, input: input! })),
    ).toMatchObject({
      input,
      message: { role: 'system_reminder' },
    })
    const next = ok(await start(s))
    expect(next.initial.id).toBe(input)
    await take(next, 'take-second')
    expect((await viewOf(s)).texts).toEqual([
      BATON,
      expect.stringContaining('Go on with the work from there'),
    ])
  })

  it('opens the next session when the person stops the Run, and nothing goes on by itself', async () => {
    const s = await scene('memory-stopped')
    await take(s)
    await saveHandoff(portOf(s))
    ok(await cancel(s))
    const work = await workOf(s)
    expect(work.run).toMatchObject({ terminal: { outcome: 'cancelled' } })
    expect([segmentOf(work), work.pending]).toEqual([2, []])
    expect((await viewOf(s)).texts).toEqual([BATON])
  })

  it('compacts the next session from its own beginning', async () => {
    const { s } = await handedOn('memory-compaction')
    const next = ok(await start(s))
    await take(next, 'take-second')
    const page = await viewOf(next)
    const read = ok(
      await s.backend.transactions.history.readCompactionContext({
        ...s.access,
        basis: page.basis,
        coverTo: null,
      }),
    )
    if (read.kind !== 'context') throw new Error('a context is expected')
    const { origin, base, open } = read.value
    expect([origin, base.kind]).toEqual([(await workOf(s)).segment?.from, 'initial'])
    const block = {
      kind: 'text',
      id: 'sum',
      text: 'sum',
      visibility: { toModel: true, toHuman: true },
    }
    const judged = judgeMessage({
      id: 'msg_abcdefghijklmnopqrstuv',
      role: 'compaction',
      blocks: [block],
      covers: { from: origin, to: page.rows.at(-1)!.entry },
      retained: open,
      derivation: compactionFixtureGeneration,
    })
    if (!('ok' in judged)) throw new Error('compaction expected')
    const view = { ...next.view, received: next.view.received! }
    const compacting = { ...next, view, history: s.backend.transactions.history }
    const { write } = await retainedCompaction(compacting, judged.ok)
    ok(await next.view.loopJournal.appendLoop(write))
    expect((await viewOf(next)).rows.map(({ message }) => message.role)).toContain('compaction')
  })

  it('still answers for the residents of the session before, and the next Run writes them whole when told of no others', async () => {
    const first = await scene('memory-references')
    await take(first)
    ok(await cancel(first))
    await accept(first, 'input-2')
    const key = 'resident-key' as ResidentKey
    const tool = {
      capability: 'Files',
      version: '1',
      shape: { kind: 'null' },
      admitted: evidence('files'),
    } as const
    const adoption = { residents: [tool], keys: [{ capability: 'Files', key }] }
    const s = ok(await start(first, 'second', adoption))
    const referenced = async () => {
      const asked = { principal: 'tester', scope: 'system', key, after: null, limit: 9 } as const
      return ok(await s.backend.transactions.references(asked)).sessions.map(at => at.session)
    }
    expect(await referenced()).toEqual([s.access.session])
    await saveHandoff(portOf(s))
    ok(await cancel(s, 'cancel-second'))
    expect(await workOf(s)).toMatchObject({ residents: [tool], adoptsAnew: true })
    expect(await referenced()).toEqual([s.access.session])
    await accept(s, 'input-3')
    ok(await start(s, 'third'))
    const { residents, adoptsAnew } = await workOf(s)
    expect([residents, adoptsAnew]).toEqual([[tool], undefined])
    expect(await referenced()).toEqual([s.access.session])
  })
})
