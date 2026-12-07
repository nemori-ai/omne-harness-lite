// @module-tag slow
import { describe, expect, it } from 'vitest'
import { createScheduleDispatchSqlStore } from '@omne-harness/schedule-local'
import { context } from '../storage/data.ts'
import { dispatchWorld, everyMinute, MINUTE } from './world.ts'

describe(
  'a dispatch commit decides again under the lock',
  { tags: ['slow'], timeout: 120_000 },
  () => {
    const storeOf = (w: Awaited<ReturnType<typeof dispatchWorld>>) =>
      createScheduleDispatchSqlStore({
        storage: w.world.storage,
        scope: w.world.scope,
        owner: context.owner,
        transactionDomain: w.world.combination.transactionDomain,
        combinationVersion: w.world.combination.combinationVersion,
        manifestDigest: w.world.combination.manifestDigest,
        guards: {
          participant: w.world.guards.participant,
          dispatch: requirement => ({
            participant: w.world.guards.participant,
            facts: { dispatch: requirement as never },
          }),
        },
      })
    async function prepared() {
      const w = await dispatchWorld()
      const id = await w.create(everyMinute(), 'store')
      const dispatcher = w.dispatcher()
      await dispatcher.round()
      await dispatcher.close()
      w.time.advance(MINUTE)
      const store = storeOf(w)
      const pending = await store.pending(new Date(w.time.source.now()).toISOString() as never, 20)
      if (pending.kind !== 'ok') throw new Error('pending unavailable')
      const [item] = pending.value.due
      if (item?.state?.next === null || item?.state === null || item === undefined)
        throw new Error('nothing due')
      const command = {
        kind: 'admit' as const,
        owner: context.owner,
        scheduleId: item.record.view.scheduleId,
        revision: item.record.view.revision,
        slot: item.state.next!,
        next: null,
        prepared: {
          hasNext: true,
          missingCarriers: [],
          reminderClosed: null,
          standing: { kind: 'eligible' as const },
        },
        decision: {
          kind: 'accept' as const,
          start: 'ready' as const,
          stopPredecessors: false,
          exhausts: false,
        },
        holding: item.record.quota,
        receiptId: '00000000-0000-8000-8000-000000000001' as never,
        jobId: '00000000-0000-8000-8000-000000000002' as never,
        at: new Date(w.time.source.now()).toISOString() as never,
      }
      return { w, id, store, command }
    }

    it('the prepared command commits once; the same command again is recalled, not done twice', async () => {
      const { w, id, store, command } = await prepared()
      try {
        expect(await store.commit(command)).toEqual({ kind: 'committed', replayed: false })
        expect(await store.commit(command)).toEqual({ kind: 'committed', replayed: true })
        expect(w.jobs(id)).toHaveLength(1)
      } finally {
        await w.close()
      }
    })

    it('a later build, under its own combination of the domain, recalls the admission the build before committed', async () => {
      const { w, id, store, command } = await prepared()
      const first = await store.commit(command)
      await w.close()
      const later = await dispatchWorld({ root: w.world.root, later: true })
      try {
        expect({
          first,
          again: await storeOf(later).commit(command),
          jobs: later.jobs(id).length,
          builds: later.rows('SELECT combination_version AS v FROM _sql_registration ORDER BY v'),
        }).toEqual({
          first: { kind: 'committed', replayed: false },
          again: { kind: 'committed', replayed: true },
          jobs: 1,
          builds: [{ v: 'fixture-schedule/1' }, { v: 'fixture-schedule/2' }],
        })
      } finally {
        await later.close()
      }
    })

    it('a decision the locked facts do not give rolls back and writes nothing', async () => {
      const { w, id, store, command } = await prepared()
      try {
        expect(
          await store.commit({
            ...command,
            decision: { kind: 'skip', reason: 'overlap', exhausts: false },
          }),
        ).toEqual({ kind: 'stale' })
        expect(await store.commit({ ...command, revision: command.revision + 1 })).toEqual({
          kind: 'stale',
        })
        expect(w.receipts(id)).toEqual([])
        expect(w.jobs(id)).toEqual([])
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 0, acceptedJobCount: 0 })
      } finally {
        await w.close()
      }
    })

    it('a slot already disposed is not disposed again by a later command for it', async () => {
      const { w, id, store, command } = await prepared()
      try {
        expect(await store.commit(command)).toMatchObject({ kind: 'committed' })
        expect(await store.commit({ ...command, next: command.slot })).toEqual({ kind: 'stale' })
        expect(w.receipts(id)).toHaveLength(1)
      } finally {
        await w.close()
      }
    })

    it('a schedule paused after the preparation: the commit decides again, rolls back, and writes nothing', async () => {
      const { w, id, store, command } = await prepared()
      try {
        await w.stamp()
        const paused = await w.app.commands.execute(context, {
          action: 'pause',
          scheduleId: id,
          reason: null,
          meta: { operationKey: 'pause-after-prepare', expectedRevision: command.revision },
        } as never)
        expect(paused.kind).toBe('committed')
        expect(await store.commit(command)).toEqual({ kind: 'stale' })
        expect(w.receipts(id)).toEqual([])
        expect(w.jobs(id)).toEqual([])
      } finally {
        await w.close()
      }
    })

    it('a slot whose source was already disposed at another time is not disposed again', async () => {
      const { w, id, store, command } = await prepared()
      try {
        expect(await store.commit(command)).toMatchObject({ kind: 'committed' })
        const moved = new Date(Date.parse(command.slot.scheduledAt) + 30_000).toISOString()
        const slot = { ...command.slot, scheduledAt: moved as never }
        expect(await store.commit({ ...command, slot, next: null })).toEqual({ kind: 'stale' })
        expect(w.receipts(id)).toHaveLength(1)
      } finally {
        await w.close()
      }
    })

    it('a later slot is not disposed while an earlier one is still due', async () => {
      const { w, id, store, command } = await prepared()
      try {
        const later = new Date(Date.parse(command.slot.scheduledAt) + MINUTE).toISOString()
        const slot = {
          ...command.slot,
          scheduledAt: later as never,
          sourceKeys: command.slot.sourceKeys.map(key => `${key}:later`),
        }
        expect(await store.commit({ ...command, slot })).toEqual({ kind: 'stale' })
        expect(w.receipts(id)).toEqual([])
      } finally {
        await w.close()
      }
    })
  },
)
