import { expect, it } from 'vitest'
import { judgeMessage } from '@omne-harness/message'
import { sqlScene, takeInputs } from './fixtures/sql-scene.ts'
import { retainedCompaction, compactionFixtureGeneration } from './fixtures/compaction.ts'
import { ok, operation, operationId } from './fixtures/common-journal.ts'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { resultKey } from '../src/journal/index.ts'
import { askedOf, nextCall } from './fixtures/loop-writes.ts'

it.each([
  ['compaction-adoption-sql', 'real', null],
  ['compaction-adoption-%0a', 'real', null],
  ['compaction-adoption-narrow', 'double', null],
  ['compaction-adoption-unknown-applied', 'real', 'applied'],
  ['compaction-adoption-unknown-dropped', 'real', 'dropped'],
  ['compaction-adoption-forked', 'real', null],
  ['compaction-adoption-forked-narrow', 'double', null],
] as const)(
  'adopts and cold-recovers one result and consumption for %s',
  async (name, storage, fault) => {
    const forked = name.includes('forked')
    const s = await sqlScene(name, { storage, ...(forked ? { forked: true as const } : {}) })
    try {
      ok(await s.view.loopJournal.openLoop(s.openInput))
      await takeInputs(s, s.view, 'compaction-take')
      // A person asked for a compaction: the adoption below is the compaction that consumes it.
      const asked = name === 'compaction-adoption-sql' || name === 'compaction-adoption-narrow'
      if (asked) {
        const ask = operationId(`ask-${name}`)
        const input = { tenant: s.access.tenant, session: s.access.session, operation: ask }
        ok(
          await s.port.commit({
            access: s.access,
            command: { kind: 'requestCompaction', input },
            guards: [],
          }),
        )
        expect(ok(await s.port.readWork(s.access)).compactionRequest).toBe(ask)
      }
      const page = ok(
        await s.port.history.readModelView({
          ...s.access,
          basis: null,
          after: null,
          pageBytes: 100000,
        }),
      )
      if (page.kind !== 'page') throw new Error('model view expected')
      const history = ok(
        await s.port.history.begin({
          ...s.access,
          kinds: [],
          from: null,
          direction: 'forward',
          pageBytes: 100000,
        }),
      )
      const message = judgeMessage({
        id: 'msg_abcdefghijklmnopqrstuv',
        role: 'compaction',
        blocks: [
          {
            kind: 'text',
            id: 'summary',
            text: 'summary',
            visibility: { toModel: true, toHuman: true },
          },
        ],
        covers: { from: s.source?.origin ?? history.entries[0]!.id, to: page.rows.at(-1)!.entry },
        retained: page.rows.map(row => row.entry),
        derivation: compactionFixtureGeneration,
      })
      if (!('ok' in message)) throw new Error('compaction expected')
      const view = { ...s.view, received: s.view.received! }
      const retained = await retainedCompaction({ ...s, view, history: s.port.history }, message.ok)
      // The result the compaction kept, open while it waits to be adopted; the double store shows it.
      const resultOpen = () =>
        s.controls
          ?.select(
            `SELECT open FROM er_item WHERE family = 'result' AND item = '${resultKey(retained.value.consumption, retained.value.result.version)}'`,
          )
          .rows.map(row => Number(row[0]))
      let armed = false
      let injected = false
      const intercepted: SqlStorage = {
        ...s.storage,
        async commit(input, options) {
          if (
            armed &&
            input.commands.some(
              command =>
                command.participant === 'execution-record' && command.facts['intent'] === 'publish',
            )
          ) {
            armed = false
            injected = true
            if (fault === 'applied')
              expect((await s.storage.commit(input, options)).kind).toBe('committed')
            return {
              kind: 'unknown',
              identity: input.identity,
              diagnostic: 'lost joint adoption response',
            }
          }
          return s.storage.commit(input, options)
        },
      }
      const journal =
        fault === null
          ? s.fresh().loopJournal
          : createSessionLogJournal<string>({
              storage: intercepted,
              tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: s.domain }) },
              sessionAccessCheck: {
                check: async () => ({ kind: 'allowed', evidence: retained.receipt.evidence }),
              },
              combination: s.combination,
            }).forSession(s.access).loopJournal
      if (storage === 'double') expect(resultOpen()).toEqual([1])
      const request = retained.write
      const transition = request.caller
      if (transition.kind !== 'context-transition') throw new Error('a context transition expected')
      const stale = await journal.appendLoop({
        ...request,
        operation: operation('stale'),
        caller: { ...transition, value: { ...retained.value, epoch: 'stale' } },
      })
      // The adoption is the transition its hand-off prepared: another epoch is refused before Session.
      expect(stale, JSON.stringify(stale)).toMatchObject({
        failure: { kind: 'invalid', field: 'caller' },
      })
      armed = fault !== null
      const first = await journal.appendLoop(request)
      if (fault !== null) {
        expect(injected).toBe(true)
        expect(first).toHaveProperty('failure.kind', 'commit-unknown')
      }
      const adopted =
        fault === null ? ok(first) : ok(await s.fresh().loopJournal.appendLoop(request))
      const recovered = s.fresh().loopJournal
      expect(ok(await recovered.appendLoop(request))).toEqual(adopted)
      const state = ok(await recovered.loadLoop({ ...s.access, execution: s.execution }))
      // The adopted result is processed and released: nothing of it stays open.
      if (storage === 'double') expect(resultOpen()).toEqual([0])
      const sessionState = ok(await s.port.readWork(s.access))
      expect(sessionState.compactionRequest).toBeUndefined()
      expect(sessionState.run).toMatchObject({
        kind: 'active',
        execution: {
          execution: s.execution,
          revision: adopted.revision,
        },
      })
      expect(sessionState.executions?.at(-1)?.execution).toMatchObject({
        execution: s.execution,
        revision: adopted.revision,
      })
      expect(
        await recovered.appendLoop({
          ...request,
          expected: state.revision,
          operation: operation('again'),
        }),
      ).toHaveProperty('failure.kind', 'invalid')
      const after = ok(
        await s.port.history.readModelView({
          ...s.access,
          basis: null,
          after: null,
          pageBytes: 100000,
        }),
      )
      if (after.kind !== 'page') throw new Error('new model view expected')
      expect(after.basis.epoch).not.toBe(page.basis.epoch)
      expect(after.rows.map(row => row.message)).toEqual([
        ...page.rows.map(row => row.message),
        message.ok,
      ])
      if (s.source !== null) {
        // The prefix was covered and retained: the new epoch holds it under the forked session,
        // and the source shows the same rows of the same epoch as before.
        expect(page.rows.slice(0, s.source.rows.length)).toEqual(s.source.rows)
        expect(after.rows[0]?.message).toEqual(s.source.rows[0]?.message)
        const source = await s.source.view()
        expect(source.rows).toEqual(s.source.rows)
        expect(source.basis.epoch).toBe(s.source.standing.fork.point.epoch)
      }
      if (name === 'compaction-adoption-sql') {
        const entries = ok(
          await s
            .fresh()
            .entries.read({ ...s.access, execution: s.execution, after: null, limit: 10 }),
        )
        expect(entries.items).not.toHaveLength(0)
        const source = entries.items.find(item => item.entry.kind === 'received')?.entry
        if (source?.kind !== 'received') throw new Error('a received entry is required')
        const material = ok(
          await s.fresh().materials.read({ ...s.access, source: source.material }),
        )
        const current = ok(await recovered.loadLoop({ ...s.access, execution: s.execution }))
        const { handoff: _handoff, ...plain } = request
        ok(
          await recovered.appendLoop({
            ...plain,
            operation: operation('continue-after-compaction'),
            expected: current.revision,
            append: [askedOf(nextCall(current), 'after-compaction')],
            events: [],
            caller: { kind: 'none' },
          }),
        )
        expect(
          ok(
            await s
              .fresh()
              .entries.read({ ...s.access, execution: s.execution, after: null, limit: 10 }),
          ),
        ).toEqual(entries)
        expect(
          ok(await s.fresh().materials.read({ ...s.access, source: source.material })),
        ).toEqual(material)
      }
    } finally {
      await s.close()
    }
  },
)
