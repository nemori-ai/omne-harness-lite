import { format } from 'node:util'
import { judgeMessage } from '@omne-harness/message'
import { Context, type Message } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { agentCompactionKey } from '@omne-harness/agent-cordis-contract/cordis'
import { coverablePrefix, type CompactionTaskRef } from '@omne-harness/agent-contract'
import { createContextCompactionPlugin } from '@omne-harness/context-compaction/cordis'
import type {
  CompactionProviderOptions,
  CompactionRecord,
  CompactionStore,
} from '@omne-harness/context-compaction'
import { fail, succeed } from '@omne-harness/operation-result'
import { access, adoption, ok, request } from './request-fixture.ts'
import { inputOf, readFrozen } from './frozen-inputs.ts'

function memory(): CompactionStore {
  const records = new Map<string, CompactionRecord>()
  const key = (ref: CompactionTaskRef) => JSON.stringify([ref.authority, ref.tenant, ref.task])
  return {
    read: async ref => succeed(records.get(key(ref)) ?? null),
    async change(ref, decide) {
      const result = decide(records.get(key(ref)) ?? null)
      if ('failure' in result) return result
      if (result.ok.record !== null) records.set(key(ref), result.ok.record)
      return succeed(result.ok.value)
    },
    async pending({ authority, after, limit }) {
      const all = [...records.entries()]
        .filter(
          ([k, record]) =>
            record.state.ref.authority === authority &&
            (after === null || k > after) &&
            (record.state.phase === 'pending' || record.state.physical !== 'settled'),
        )
        .sort(([a], [b]) => a.localeCompare(b))
      const page = all.slice(0, limit)
      return succeed({
        refs: page.map(([, value]) => value.state.ref),
        next: all.length > limit ? (page.at(-1)?.[0] ?? null) : null,
      })
    },
  }
}

/** An executor that completes every task with a rule summary in one advance. */
function completing(advanced: () => void): CompactionProviderOptions<unknown>['executor'] {
  return {
    async advance(request, _input, generation) {
      advanced()
      const message = judgeMessage({
        role: 'compaction',
        id: inputOf(request).outputMessageId,
        blocks: [
          {
            kind: 'text',
            id: 'summary',
            text: 'rule summary',
            visibility: { toModel: true, toHuman: true },
          },
        ],
        covers: {
          from: inputOf(request).history.origin,
          to: coverablePrefix(inputOf(request).history).at(-1),
        },
        retained: [],
        derivation: generation,
      })
      if (!('ok' in message) || message.ok.role !== 'compaction') throw new Error('fixture message')
      return succeed({
        phase: 'terminal',
        physical: 'settled',
        outcome: { kind: 'completed', message: message.ok },
      })
    },
    cancel: async () => succeed('settled'),
  }
}

it('injects the independent provider and returns its complete rule result through the Agent service', async () => {
  const ctx = new Context()
  const input = request()
  const store = memory()
  let calls = 0
  const plugin = createContextCompactionPlugin({
    inject: ['compactionFixture'],
    pollMs: 5,
    create: async () => ({
      authority: input.ref.authority,
      adoption,
      store,
      input: readFrozen,
      authorize: async () => succeed(undefined),
      custody: async () => succeed(undefined),
      executor: completing(() => calls++),
    }),
  })
  const fiber = await ctx.plugin(plugin)
  expect(ctx.get(agentCompactionKey)).toBeUndefined()
  const backend = await ctx.plugin({
    name: 'compaction-fixture',
    apply(inner: Context) {
      inner.provide('compactionFixture', true)
    },
  })
  await expect.poll(() => ctx.get(agentCompactionKey)).toBeDefined()
  const service = ctx.get(agentCompactionKey)
  if (service === undefined) throw new Error('service absent')
  expect(ok(await service.admit({ ...access, request: input })).phase).toBe('pending')
  await expect
    .poll(async () => ok(await service.inspect({ ...access, ref: input.ref })))
    .toMatchObject({
      kind: 'found',
      state: {
        phase: 'terminal',
        outcome: {
          kind: 'completed',
          message: { id: inputOf(input).outputMessageId, role: 'compaction' },
        },
      },
    })
  expect(calls).toBe(1)
  await backend.dispose()
  expect(ctx.get(agentCompactionKey)).toBeUndefined()
  expect(ok(await store.read(input.ref))?.state.phase).toBe('terminal')
  await fiber.dispose()
})

it('reads the pending tasks once while there are none, and again from an admission until the task settles', async () => {
  const ctx = new Context()
  const input = request()
  const store = memory()
  let reads = 0
  const counted: CompactionStore = {
    ...store,
    pending: query => {
      reads += 1
      return store.pending(query)
    },
  }
  const plugin = createContextCompactionPlugin({
    inject: [],
    pollMs: 5,
    create: async () => ({
      authority: input.ref.authority,
      adoption,
      store: counted,
      input: readFrozen,
      authorize: async () => succeed(undefined),
      custody: async () => succeed(undefined),
      executor: completing(() => undefined),
    }),
  })
  const fiber = await ctx.plugin(plugin)
  await expect.poll(() => ctx.get(agentCompactionKey)).toBeDefined()
  const service = ctx.get(agentCompactionKey)
  if (service === undefined) throw new Error('service absent')
  await expect.poll(() => reads).toBe(1)
  await new Promise(resolve => setTimeout(resolve, 80))
  expect(reads).toBe(1)

  ok(await service.admit({ ...access, request: input }))
  await expect
    .poll(async () => ok(await service.inspect({ ...access, ref: input.ref })))
    .toMatchObject({ kind: 'found', state: { phase: 'terminal' } })
  await expect.poll(() => reads).toBeGreaterThan(1)
  await new Promise(resolve => setTimeout(resolve, 40))
  const settled = reads
  await new Promise(resolve => setTimeout(resolve, 80))
  expect(reads).toBe(settled)
  await fiber.dispose()
})

it('takes up a task admitted while a pass over no tasks is still reading', async () => {
  const ctx = new Context()
  const input = request()
  const store = memory()
  const first = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  let reads = 0
  const slowFirst: CompactionStore = {
    ...store,
    async pending(query) {
      reads += 1
      const page = await store.pending(query)
      if (reads === 1) {
        entered.resolve()
        await first.promise
      }
      return page
    },
  }
  const plugin = createContextCompactionPlugin({
    inject: [],
    pollMs: 60_000,
    create: async () => ({
      authority: input.ref.authority,
      adoption,
      store: slowFirst,
      input: readFrozen,
      authorize: async () => succeed(undefined),
      custody: async () => succeed(undefined),
      executor: completing(() => undefined),
    }),
  })
  const fiber = await ctx.plugin(plugin)
  await expect.poll(() => ctx.get(agentCompactionKey)).toBeDefined()
  const service = ctx.get(agentCompactionKey)
  if (service === undefined) throw new Error('service absent')
  await entered.promise
  ok(await service.admit({ ...access, request: input }))
  first.resolve()
  await expect
    .poll(async () => ok(await service.inspect({ ...access, ref: input.ref })))
    .toMatchObject({ kind: 'found', state: { phase: 'terminal' } })
  await fiber.dispose()
})

it('logs a failed reconciliation with its task and cause once, and again when the cause changes', async () => {
  const store = memory()
  const input = request()
  const warnings: string[] = []
  const ctx = new Context()
  ctx.logger.exporter({
    export(message: Message) {
      if (message.name === 'context-compaction' && message.type === 'warn')
        warnings.push(format(...(message.args as [string, ...unknown[]])))
    },
  })
  let cause = 'meter away'
  let advances = 0
  const fiber = await ctx.plugin(
    createContextCompactionPlugin({
      inject: [],
      pollMs: 5,
      create: async () => ({
        authority: input.ref.authority,
        adoption,
        store,
        input: readFrozen,
        authorize: async () => succeed(undefined),
        custody: async () => succeed(undefined),
        executor: {
          advance: async () => {
            advances++
            return fail({ kind: 'unavailable', dependency: 'meter', diagnostic: cause })
          },
          cancel: async () => succeed('settled'),
        },
      }),
    }),
  )
  const service = ctx.get(agentCompactionKey)
  if (service === undefined) throw new Error('service absent')
  ok(await service.admit({ ...access, request: input }))
  await expect.poll(() => advances).toBeGreaterThan(3)
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain(input.ref.task)
  expect(warnings[0]).toContain('meter away')
  cause = 'meter gone'
  const seen = advances
  await expect.poll(() => advances).toBeGreaterThan(seen + 3)
  expect(warnings).toHaveLength(2)
  expect(warnings[1]).toContain('meter gone')
  await fiber.dispose()
})

it('recovers previously admitted work from the durable store when a new plugin instance starts', async () => {
  const store = memory()
  const input = request()
  ok(
    await store.change(input.ref, () =>
      succeed({
        record: {
          request: input,
          execution: null,
          cancellation: null,
          acknowledgment: null,
          state: {
            ref: input.ref,
            revision: '1',
            phase: 'pending',
            knowledge: 'accepted',
            physical: 'pending',
          },
        },
        value: undefined,
      }),
    ),
  )
  const ctx = new Context()
  const fiber = await ctx.plugin(
    createContextCompactionPlugin({
      inject: [],
      pollMs: 5,
      create: async () => ({
        authority: input.ref.authority,
        adoption,
        store,
        input: readFrozen,
        authorize: async () => succeed(undefined),
        custody: async () => succeed(undefined),
        executor: {
          advance: async () =>
            succeed({
              phase: 'terminal',
              physical: 'settled',
              outcome: {
                kind: 'cannot-fit',
                reason: 'protected-floor',
                diagnostic: 'protected history',
              },
            }),
          cancel: async () => succeed('settled'),
        },
      }),
    }),
  )
  await expect
    .poll(async () => ok(await store.read(input.ref))?.state)
    .toMatchObject({
      phase: 'terminal',
      outcome: { kind: 'cannot-fit', reason: 'protected-floor' },
    })
  await fiber.dispose()
})
