import { createHash } from 'node:crypto'
import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import type { JsonValue } from '@omne-harness/json-text'
import { afterEach, describe, expect, it } from 'vitest'
import { LOOP_ADOPTION, ok, operation } from './fixtures/common-journal.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'
import { evidence } from '@omne-harness/session-contract/testing'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { readKeptValue } from '../src/cordis/kept-blobs.ts'
import { canonical } from '../src/testing/canonical.ts'

const plainOf = (tree: JsonValue): unknown => {
  switch (tree.kind) {
    case 'null':
      return null
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plainOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(({ key, value }) => [key, plainOf(value)]))
    default:
      return tree.value
  }
}
import { toolCall } from './fixtures/tool-call.ts'
import { decodeActionId, type LoopJournalCommit } from '@omne-harness/agent-contract'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const s of scenes.splice(0)) await s.close()
})

async function opened(name: string, options: Parameters<typeof sqlScene>[1] = { storage: 'real' }) {
  const s = await sqlScene(name, options)
  scenes.push(s)
  const receipt = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), receipt.receipt.evidence))
  return { s, authority: receipt.authority }
}

describe('a loop execution on SQL storage', () => {
  it('keeps the slot an intent names through its commit, another writer generation, its acceptance and its taking back', async () => {
    const { s, authority } = await opened('loop-sql-slot')
    const at = { ...s.access, execution: s.execution }
    const tool = toolCall(s.access.tenant)
    const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
    const intent = { ...rest, association: 'intent' as const, slot: 'worker-2' }
    const issued = { pending: intent, action: tool.pending.action, authority }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    const commit = async (
      name: string,
      change: Pick<LoopJournalCommit<string>, 'append' | 'effects'> &
        Partial<Pick<LoopJournalCommit<string>, 'events'>>,
    ) =>
      ok(
        await s.view.loopJournal.appendLoop({
          ...at,
          operation: operation(name),
          authority,
          expected: ok(await s.view.loopJournal.loadLoop(at)).revision,
          events: [],
          caller: { kind: 'none' },
          ...change,
        }),
      )
    const pendings = async (view = s.view) =>
      ok(await view.loopJournal.loadLoop(at)).effects.map(effect => effect.pending)
    const before = ok(await s.view.loopJournal.loadLoop(at))
    const { batch } = ok(await s.view.journal.inputs({ ...at, watermark: before.inputWatermark }))
    await commit('take', {
      append: [
        { kind: 'taken', call: 1, batch: batch.id },
        { kind: 'fed', call: 1, answer: { kind: 'inline', value: { said: ['hello'] } } },
      ],
      effects: [],
      events: [{ kind: 'input-taken', batch }],
    })
    const request = { name: 'tool', arguments: { role: 'note' } }
    const passed = [
      { kind: 'agent-pass', call: 2, point: 'before_action', action: null, chain: [] },
      {
        kind: 'agent-passed',
        call: 2,
        point: 'before_action',
        action: null,
        outcome: 'go',
        effect: null,
      },
    ] as const
    await commit('ask', {
      append: [{ kind: 'asked', call: 2, target, request }, ...passed],
      effects: [],
    })
    await commit('issue', { append: [{ kind: 'issued', call: 2, target }], effects: [issued] })
    expect(await pendings()).toEqual([intent])
    expect(await pendings({ ...s.view, loopJournal: s.fresh().loopJournal })).toEqual([intent])
    const accepted = { ...tool.pending, slot: 'worker-2' }
    await commit('accepted', { append: [], effects: [{ ...issued, pending: accepted }] })
    expect(await pendings()).toEqual([accepted])
    await commit('unbound', { append: [], effects: [issued] })
    expect(await pendings({ ...s.view, loopJournal: s.fresh().loopJournal })).toEqual([intent])
  })

  it.each([
    ['the writer that took it back', false],
    ['another writer generation', true],
  ])(
    'a call Tool never took is bound again under the reference it had, by %s, and taken back and bound once more',
    async (_name, cold) => {
      const { s, authority } = await opened(`loop-sql-rebound-${String(cold)}`, {})
      const at = { ...s.access, execution: s.execution }
      const { pending } = toolCall(s.access.tenant)
      const { reference: _reference, acceptance: _acceptance, ...rest } = pending
      const intent = { ...rest, association: 'intent' as const }
      const issued = { pending: intent, action: pending.action, authority }
      const target = { kind: 'tool' as const, tool: 'tool', action: pending.action }
      const commit = async (
        name: string,
        change: Partial<Pick<LoopJournalCommit<string>, 'append' | 'effects' | 'events'>>,
      ) => {
        const { loopJournal } = cold ? s.fresh() : s.view
        const { revision } = ok(await loopJournal.loadLoop(at))
        const rest = { append: [], effects: [], events: [], ...change }
        return ok(
          await loopJournal.appendLoop({
            ...at,
            operation: operation(name),
            authority,
            expected: revision,
            caller: { kind: 'none' },
            ...rest,
          }),
        )
      }
      const { inputWatermark } = ok(await s.view.loopJournal.loadLoop(at))
      const { batch } = ok(await s.view.journal.inputs({ ...at, watermark: inputWatermark }))
      await commit('take', {
        append: [
          { kind: 'taken', call: 1, batch: batch.id },
          { kind: 'fed', call: 1, answer: { kind: 'inline', value: null } },
          { kind: 'asked', call: 2, target, request: { name: 'tool', arguments: {} } },
          { kind: 'agent-pass', call: 2, point: 'before_action', action: null, chain: [] },
          {
            kind: 'agent-passed',
            call: 2,
            point: 'before_action',
            action: null,
            outcome: 'go',
            effect: null,
          },
          { kind: 'issued', call: 2, target },
        ],
        effects: [issued],
        events: [{ kind: 'input-taken', batch }],
      })
      const waiting = { kind: 'waiting' as const, waits: [{ kind: 'producer' as const, pending }] }
      let calls = 2
      for (const time of ['first', 'second', 'third']) {
        if (time !== 'first') await commit(`unbound-${time}`, { effects: [issued] })
        await commit(`accepted-${time}`, { effects: [{ ...issued, pending }], events: [waiting] })
        const action = ok(decodeActionId(`action-meanwhile-${time}`))
        const asked = { kind: 'tool' as const, tool: 'tool', action }
        const request = { name: 'tool', arguments: {} }
        await commit(`still-waiting-${time}`, {
          append: [{ kind: 'asked', call: (calls += 1), target: asked, request }],
          events: [waiting],
        })
      }
      const read = ok(await s.fresh().loopJournal.loadLoop(at))
      expect(read.effects.map(effect => effect.pending)).toEqual([pending])
      const told = s.controls!.select(
        `SELECT kinds FROM er_fact WHERE execution = '${s.execution}' AND eseq IS NOT NULL ORDER BY eseq`,
      ).rows
      const still = ['registered-waiting']
      const bound = ['call-association', ...still]
      expect(told.map(([kinds]) => JSON.parse(String(kinds)) as unknown).slice(-8)).toEqual([
        ['call-registration', ...still],
        still,
        ['call-unassociated'],
        bound,
        still,
        ['call-unassociated'],
        bound,
        still,
      ])
    },
  )

  it('what stood before a step is on record with the step, for whoever reads the log later', async () => {
    const { s, authority } = await opened('loop-sql-before-step')
    const at = { ...s.access, execution: s.execution }
    const known = ok(await s.view.loopJournal.loadLoop(at))
    const { batch } = ok(await s.view.journal.inputs({ ...at, watermark: known.inputWatermark }))
    const before = { copies: [{ copy: 'c1', checkpoint: 'p1' }] }
    ok(
      await s.view.loopJournal.appendLoop({
        ...at,
        operation: operation('take'),
        authority,
        expected: known.revision,
        append: [
          { kind: 'taken', call: 1, batch: batch.id },
          { kind: 'fed', call: 1, answer: { kind: 'inline', value: null } },
        ],
        events: [{ kind: 'input-taken', batch, before }],
        effects: [],
        caller: { kind: 'none' },
      }),
    )
    const page = ok(await s.fresh().journal.output.read({ ...at, after: null, limit: 100 }))
    if (page.kind !== 'page') throw new Error('no page of events')
    const taken = page.events.find(({ body }) => body.kind === 'input-taken')
    expect(taken?.body).toMatchObject({ kind: 'input-taken', before })
  })

  it('a later writer generation reads the same record, revision and output positions, values of any size and keys included', async () => {
    const { s, authority } = await opened('loop-sql-restart')
    const at = { ...s.access, execution: s.execution }
    const before = ok(await s.view.loopJournal.loadLoop(at))
    const { batch } = ok(await s.view.journal.inputs({ ...at, watermark: before.inputWatermark }))
    ok(
      await s.view.loopJournal.appendLoop({
        ...at,
        operation: operation('take'),
        authority,
        expected: before.revision,
        append: [
          { kind: 'taken', call: 1, batch: batch.id },
          {
            kind: 'fed',
            call: 1,
            answer: { kind: 'inline', value: { said: ['hello'], messages: 'y'.repeat(4500) } },
          },
        ],
        events: [{ kind: 'input-taken', batch }],
        effects: [],
        caller: { kind: 'none' },
      }),
    )
    const tool = toolCall(s.access.tenant)
    const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
    const issued = {
      pending: { ...rest, association: 'intent' as const },
      action: tool.pending.action,
      authority,
    }
    const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
    const commit = async (
      name: string,
      change: Pick<LoopJournalCommit<string>, 'append' | 'effects'>,
    ) =>
      ok(
        await s.view.loopJournal.appendLoop({
          ...at,
          operation: operation(name),
          authority,
          expected: ok(await s.view.loopJournal.loadLoop(at)).revision,
          events: [],
          caller: { kind: 'none' },
          ...change,
        }),
      )
    const request = { name: 'tool', arguments: { content: 'x'.repeat(5000), role: 'note' } }
    const member = JSON.stringify({ source: 'tenant', system: 'z'.repeat(200) })
    const passed = [
      { kind: 'agent-pass', call: 2, point: 'before_action', action: null, chain: [member] },
      {
        kind: 'agent-member',
        call: 2,
        point: 'before_action',
        action: null,
        index: 0,
        conclusion: { output: { kind: 'observed' } },
      },
      {
        kind: 'agent-passed',
        call: 2,
        point: 'before_action',
        action: null,
        outcome: 'go',
        effect: null,
      },
    ] as const
    await commit('ask', {
      append: [{ kind: 'asked', call: 2, target, request }, ...passed],
      effects: [],
    })
    await commit('issue', { append: [{ kind: 'issued', call: 2, target }], effects: [issued] })
    await commit('accepted', { append: [], effects: [{ ...issued, pending: tool.pending }] })
    const written = ok(await s.view.loopJournal.loadLoop(at))
    expect(written.effects.map(effect => effect.pending)).toEqual([tool.pending])
    const status = ok(await s.view.status(at))

    const next = s.fresh()
    expect(ok(await next.loopJournal.loadLoop(at))).toEqual(written)
    expect(ok(await next.status(at))).toEqual(status)
    expect(written.entries.map(entry => entry.kind)).toEqual([
      'adopted',
      'taken',
      'fed',
      'asked',
      'agent-pass',
      'agent-member',
      'agent-passed',
      'issued',
    ])
    expect(written.entries[3]).toEqual({ kind: 'asked', call: 2, target, request })
    expect(written.entries[4]).toMatchObject({ chain: [member] })
    expect(status.output.emittedThrough).not.toBeNull()
  })

  it('reads back what a call of the loop left for a person through a later generation, what it was asked and what the graph heard, each by its digest (C311, C408)', async () => {
    const { s, authority } = await opened('loop-sql-recorded')
    const at = { ...s.access, execution: s.execution }
    const before = ok(await s.view.loopJournal.loadLoop(at))
    const { batch } = ok(await s.view.journal.inputs({ ...at, watermark: before.inputWatermark }))
    const request = { name: 'read_file', arguments: { path: 'NOTES.md' } }
    const target = {
      kind: 'tool' as const,
      tool: 'read_file',
      action: toolCall(s.access.tenant).pending.action,
    }
    const event = {
      kind: 'call-recorded',
      call: 2,
      node: 'fan/read',
      request,
      answer: { kind: 'heard', value: { text: 'z'.repeat(4500) } },
    } as const
    const write = async (
      name: string,
      change: Pick<LoopJournalCommit<string>, 'append' | 'events'>,
    ) =>
      ok(
        await s.view.loopJournal.appendLoop({
          ...at,
          operation: operation(name),
          authority,
          expected: ok(await s.view.loopJournal.loadLoop(at)).revision,
          effects: [],
          caller: { kind: 'none' },
          ...change,
        }),
      )
    // The call is asked first, as a loop asks it: what it was asked is kept with the execution before any record names it.
    await write('take', {
      append: [
        { kind: 'taken', call: 1, batch: batch.id },
        { kind: 'fed', call: 1, answer: { kind: 'inline', value: null } },
        { kind: 'asked', call: 2, target, request },
      ],
      events: [{ kind: 'input-taken', batch }],
    })
    const pass = { call: 2, point: 'before_action', action: null } as const
    await write('record', {
      append: [
        { kind: 'agent-pass', ...pass, chain: [JSON.stringify({ source: 'tenant' })] },
        { kind: 'agent-member', ...pass, index: 0, conclusion: { output: { kind: 'observed' } } },
        { kind: 'agent-passed', ...pass, outcome: 'go', effect: null },
      ],
      events: [event],
    })
    const page = ok(await s.fresh().journal.output.read({ ...at, after: null, limit: 10 }))
    if (page.kind !== 'page') throw new Error('the events are unavailable')
    expect(page.events.map(each => each.body)).toContainEqual(event)
    const lookup = { lookup: async () => ({ kind: 'ready' as const, domain: s.domain }) }
    const kept = (digest: string) =>
      readKeptValue({ storage: s.storage, tenantDomainLookup: lookup }, { ...s.access, digest })
    const digestOf = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')
    for (const value of [event.request, event.answer]) {
      const read = ok(await kept(digestOf(value)))
      expect(plainOf(read)).toEqual(value)
    }
    const none = digestOf({ never: 'kept' })
    expect(await kept(none)).toEqual({
      failure: {
        kind: 'unavailable',
        owner: '@omne-harness/session-adapters/kept-values',
        diagnostic: `no value is kept as sha256:${none}`,
      },
    })
  })

  it('opens only with an adoption the record can keep, and a refused open leaves no execution', async () => {
    const s = await sqlScene('loop-sql-adoption', { storage: 'real' })
    scenes.push(s)
    const at = { ...s.access, execution: s.execution }
    expect(
      await s.view.loopJournal.openLoop({
        ...s.openInput,
        adoption: { ...LOOP_ADOPTION, version: '' },
      }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'adoption' } })
    expect(await s.view.loopJournal.loadLoop(at)).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('admits its initial inputs in the commit that opens it, as the current loop does', async () => {
    const { s } = await opened('loop-sql-admission')
    const work = ok(await s.port.readWork(s.sessionAccess))
    const directory = work.historyIndex?.inputs.find(item => item.input === String(s.initial.id))
    expect(directory?.members.map(member => member.execution)).toEqual([String(s.execution)])
  })

  it('settles an execution whose end has observers only once they concluded', async () => {
    const s = await sqlScene('loop-sql-observed')
    scenes.push(s)
    const receipt = ok(await s.view.loopJournal.openLoop(s.openInput))
    ok(await handed(s, String(s.initial.id), receipt.receipt.evidence))
    const at = { ...s.access, execution: s.execution }
    const failure = {
      kind: 'node-failed' as const,
      category: 'rejected' as const,
      failureKind: 'invalid' as const,
      diagnostic: 'the loop gave up',
      at: '2026-11-28T09:00:00.000Z',
      cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:x' },
    }
    const outcome = { kind: 'fail' as const, failure }
    const end: LoopJournalCommit<string> = {
      ...at,
      operation: operation('fail'),
      authority: receipt.authority,
      expected: ok(await s.view.loopJournal.loadLoop(at)).revision,
      events: [],
      effects: [],
      caller: { kind: 'none' },
      append: [
        { kind: 'issued', call: 1, target: { kind: 'finish', outcome } },
        { kind: 'agent-pass', call: 1, point: 'after_terminal', action: null, chain: ['witness'] },
        { kind: 'finished', standing: NO_STANDING, outcome },
      ],
    }
    ok(await s.view.loopJournal.appendLoop(end))
    const head = () =>
      s.controls?.select(
        `SELECT settled, emitted_through FROM er_execution WHERE execution = '${s.execution}'`,
      ).rows[0]
    ok(
      await s.view.journal.acknowledge({
        ...at,
        operation: operation('acknowledge'),
        through: String(head()?.[1]),
        receipt: null,
      }),
    )
    expect(head()?.[0]).toBeNull()
    ok(
      await s.view.loopJournal.appendLoop({
        ...end,
        operation: operation('observed'),
        append: [
          {
            kind: 'agent-member',
            call: 1,
            point: 'after_terminal',
            action: null,
            index: 0,
            conclusion: { output: { kind: 'observed' } },
          },
          {
            kind: 'agent-passed',
            call: 1,
            point: 'after_terminal',
            action: null,
            outcome: 'go',
            effect: null,
          },
        ],
      }),
    )
    expect(head()?.[0]).not.toBeNull()
  })
})

describe('what the journal on SQL storage answers from the session log (AG-61, SE-46)', () => {
  it('a batch names the source each input was admitted by, read from the log', async () => {
    const { s } = await opened('loop-sql-provenance')
    const at = { ...s.access, execution: s.execution }
    const { inputWatermark } = ok(await s.view.loopJournal.loadLoop(at))
    const page = ok(await s.view.journal.inputs({ ...at, watermark: inputWatermark }))
    expect(page.batch.ordered).toEqual([s.initial.id])
    expect(page.provenance).toEqual([{ source: 'test.person' }])
  })

  it('a batch takes at most as many inputs as asked, from the head; a count that is none is refused (AG-62)', async () => {
    const { s } = await opened('loop-sql-most')
    const at = { ...s.access, execution: s.execution }
    const { inputWatermark: watermark } = ok(await s.view.loopJournal.loadLoop(at))
    const none = ok(await s.view.journal.inputs({ ...at, watermark, most: 0 }))
    expect([none.batch.ordered, none.provenance]).toEqual([[], []])
    const one = ok(await s.view.journal.inputs({ ...at, watermark, most: 1 }))
    expect(one.batch.ordered).toEqual([s.initial.id])
    expect(await s.view.journal.inputs({ ...at, watermark, most: -1 })).toMatchObject({
      failure: { kind: 'invalid', field: 'most' },
    })
  })

  it('only the outcomes of background calls are judged: none is on its way, another source may still come', async () => {
    const { s } = await opened('loop-sql-reach')
    const at = { ...s.access, execution: s.execution }
    const reach = (sources: readonly string[]) => s.view.journal.reach({ ...at, sources })
    expect(ok(await reach(['test.background-outcome']))).toBe('unreachable')
    expect(ok(await reach(['test.background-outcome', 'test.person']))).toBe('waiting')
  })

  it('cannot tell without a registered source of background outcomes: it answers unavailable, not unreachable', async () => {
    const { s } = await opened('loop-sql-reach-unregistered')
    const unregistered = createSessionLogJournal<string>({
      storage: s.storage,
      tenantDomainLookup: {
        lookup: () => Promise.resolve({ kind: 'ready' as const, domain: s.domain }),
      },
      sessionAccessCheck: {
        check: () => Promise.resolve({ kind: 'allowed' as const, evidence: evidence('access') }),
      },
      combination: s.combination,
    }).forSession(s.access)
    const sources = ['test.background-outcome']
    expect(
      await unregistered.journal.reach({ ...s.access, execution: s.execution, sources }),
    ).toEqual({
      failure: { kind: 'unavailable', owner: 'session-log', diagnostic: expect.any(String) },
    })
  })
})
