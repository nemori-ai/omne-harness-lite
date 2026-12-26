import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  ToolFileTouch,
  ToolFileTouches,
  ToolStartRecord,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import {
  readToolInvocationRef,
  decodeToolRevision,
  type FactBatch,
  type ToolFinalEnvelope,
  type ToolLiveExecution,
} from '@omne-harness/tool-contract/provider'
import { completedFinalEnvelope as completedFinal } from '@omne-harness/tool-contract/testing'
import type { LedgerCommitInput } from '@omne-harness/tool'
import { startHarness, losingCommits, type StartOptions } from './start-values.ts'
import {
  evidence,
  ok,
  operationId,
  principalA,
  request,
  tenantA,
  text,
  type Block,
  callId as readCall,
} from './runtime-values.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => {
    resolve = yes
  })
  return { promise, resolve }
}
const flush = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve()
}
afterEach(() => vi.useRealTimers())

function fixture(
  options: StartOptions & {
    channel?: 'end' | 'throw'
    returning?: Promise<void>
    pendingFinal?: { seen: ReturnType<typeof deferred<FactBatch>>; resume: Promise<void> }
  } = {},
) {
  const lives = new Map<string, ToolLiveExecution>()
  const controllers = new Map<string, AbortController>()
  const stats = {
    returns: 0,
    readers: 0,
    next: 0,
    pendingNext: 0,
    recoveries: 0,
    acknowledgements: 0,
    loads: 0,
  }
  let ackOffline = false
  let recoveryOffline = false
  const key = (start: ToolStartRecord) =>
    JSON.stringify([start.execution.tenant, start.execution.call, start.operation])
  const h = startHarness({
    ...options,
    commands: base => {
      const commands = options.commands?.(base) ?? base
      return {
        ...commands,
        loadRecovery: input => {
          stats.loads += 1
          return commands.loadRecovery(input)
        },
      }
    },
    bindingPort: base => ({
      ...base,
      start: async (...args) => {
        const started = await base.start(...args)
        if ('failure' in started) return started
        const original = started.ok
        const live: ToolLiveExecution = {
          ...original,
          acknowledge: receipt => {
            stats.acknowledgements += 1
            return ackOffline
              ? Promise.resolve(
                  fail({ kind: 'unavailable', dependency: 'source', diagnostic: 'offline' }),
                )
              : original.acknowledge(receipt)
          },
          facts: input => ({
            [Symbol.asyncIterator]: () => {
              stats.readers += 1
              const iterator = original.facts(input)[Symbol.asyncIterator]()
              let final = false
              return {
                next: async () => {
                  stats.next += 1
                  stats.pendingNext += 1
                  try {
                    if (final && options.channel === 'end') return { done: true, value: undefined }
                    if (final && options.channel === 'throw') throw new Error('secret-source-error')
                    const result = await iterator.next()
                    if (
                      !result.done &&
                      result.value.events.some(event => event.fact.kind === 'final')
                    ) {
                      final = true
                      options.pendingFinal?.seen.resolve(result.value)
                      await options.pendingFinal?.resume
                    }
                    return result
                  } finally {
                    stats.pendingNext -= 1
                  }
                },
                return: async () => {
                  stats.returns += 1
                  await iterator.return?.()
                  await options.returning
                  stats.readers -= 1
                  return { done: true, value: undefined }
                },
              }
            },
          }),
        }
        lives.set(key(args[0].start), live)
        return succeed(live)
      },
    }),
    bindingsPort: base => ({
      ...base,
      recover: async input => {
        stats.recoveries += 1
        const live = lives.get(key(input.start))
        if (live === undefined || recoveryOffline)
          return fail({
            kind: 'unavailable',
            dependency: 'source',
            diagnostic: 'secret-recovery-error',
          })
        return succeed({
          acknowledge: live.acknowledge,
          inspectStart: () => Promise.resolve(succeed({ kind: 'live', execution: live })),
          inspectSuspension: () => Promise.reject(new Error('unused')),
          stop: live.stop,
          inspectControl: live.inspectControl,
        })
      },
    }),
  })
  const invoke = async (position: string) => {
    const payload = request({ consumer: { ...request().consumer, position } })
    const invoked = await h.runtime.invoke({
      principal: principalA,
      tenant: tenantA,
      request: payload,
    })
    if (invoked.kind !== 'accepted') throw new Error(JSON.stringify(invoked))
    const call = readToolInvocationRef(invoked.reference).call
    const controller = new AbortController()
    controllers.set(call, controller)
    await h.runOnce(call, controller.signal)
    const access = { principal: principalA, tenant: tenantA, call }
    return { access, call, controller, reference: invoked.reference, payload }
  }
  const load = (call: string) =>
    h.commands
      .loadRecovery({ principal: principalA, tenant: tenantA, call: readCall(call) })
      .then(ok)
  const start = async (call: string) => {
    const recovery = await load(call)
    if (recovery.start?.kind !== 'start') throw new Error('not started')
    return recovery.start
  }
  const final = async (
    call: string,
    terminal: ToolTerminal = { kind: 'completed' },
  ): Promise<ToolFinalEnvelope<Block>> => ({
    kind: 'final',
    result: {
      ...completedFinal().result,
      content: [text('answer', 'done')],
      original: { kind: 'none' },
    },
    terminal,
    effect: completedFinal().effect,
  })
  const pump = async () => {
    for (let i = 0; i < 100; i += 1) {
      await flush()
      const scheduled = h.host.scheduled.shift()
      if (scheduled === undefined) return
      await h.runOnce(scheduled.call, controllers.get(scheduled.call)?.signal)
    }
    throw new Error('driver did not become quiet')
  }
  const close = async () => {
    for (const controller of controllers.values()) controller.abort()
    await flush()
  }
  return {
    h,
    stats,
    invoke,
    load,
    start,
    final,
    pump,
    close,
    controllers,
    ackOffline: (value: boolean) => {
      ackOffline = value
    },
    recoveryOffline: () => {
      recoveryOffline = true
    },
  }
}

describe('original final settlement in one shared driver', () => {
  it('settles a saved final with current minted access and releases its queue and delivery', async () => {
    const seen = deferred<FactBatch>()
    const resumed = deferred<void>()
    const f = fixture({
      minted: new Set([tenantA]),
      pendingFinal: { seen, resume: resumed.promise },
    })
    try {
      const first = await f.invoke('first')
      const second = await f.invoke('second')
      const start = await f.start(first.call)
      const final = await f.final(first.call)
      await f.h.binding.controls.finish(start, final)
      const batch = await seen.promise
      ok(await f.h.commands.receiveFacts({ ...first.access, start, batch }))
      const pending = await f.load(first.call)
      expect(pending.execution?.tenant).toEqual(tenantA)
      expect(pending.execution?.tenant).not.toBe(tenantA)
      expect(
        await f.h.commands.loadRecovery({ ...first.access, tenant: structuredClone(tenantA) }),
      ).toMatchObject({ failure: { kind: 'denied' } })
      const settle = pending.tasks.find(task => task.kind === 'settle')
      if (settle?.kind !== 'settle') throw new Error('saved final has no settlement task')
      expect(
        ok(await f.h.ledger.facts.read({ ...first.access, basis: settle.basis })).fact,
      ).toEqual(final)

      resumed.resolve()
      await flush()
      await f.h.runOnce(first.call, first.controller.signal)
      await f.pump()
      const saved = await f.load(first.call)
      expect(saved.state).toMatchObject({
        phase: 'settled',
        terminal: final.terminal,
        execution: { kind: 'ended' },
        queue: { kind: 'released' },
        delivery: { kind: 'pending', consumer: first.payload.consumer },
      })
      expect(saved.result).not.toBeNull()
      if (saved.result === null) throw new Error('missing result reference')
      expect(
        ok(
          await f.h.ledger.reads.result({
            ...first.access,
            result: saved.result.version,
            after: null,
          }),
        ).value,
      ).toEqual(final.result)
      expect(saved.tasks.some(task => task.kind === 'settle' || task.kind === 'queue')).toBe(false)
      expect(saved.tasks.some(task => task.kind === 'deliver')).toBe(true)
      expect(await f.h.released(first.call)).toBe(true)
      expect(f.h.binding.executions).toEqual([first.call, second.call])
      expect(
        ok(await f.h.ledger.reads.operation({ ...first.access, operation: settle.operation })),
      ).toMatchObject({ kind: 'committed' })
      if (saved.state.phase !== 'settled' || saved.state.delivery?.kind !== 'pending')
        throw new Error('original result has no pending delivery')
      const read = { ...first.access, reference: first.reference, result: saved.state.result }
      const original = ok(await f.h.runtime.queries.readResult({ ...read, after: null }))
      expect(original.value).toEqual(final.result)
      expect(
        await f.h.runtime.commands.releaseDelivery({
          ...read,
          delivery: saved.state.delivery.delivery,
          consumer: first.payload.consumer,
          evidence: {
            kind: 'processed',
            completion: evidence('consumer-processed', first.payload.consumer.owner),
          },
        }),
      ).toMatchObject({ kind: 'released' })
      expect((await f.load(first.call)).tasks.some(task => task.kind === 'deliver')).toBe(false)
      expect(await f.h.runtime.queries.readResult({ ...read, after: null })).toMatchObject({
        failure: { kind: 'not-found', target: 'result', reason: 'released' },
      })
      expect(f.h.binding.executions.filter(call => call === first.call)).toHaveLength(1)
    } finally {
      resumed.resolve()
      await f.close()
    }
  })

  it('lets go of what was prepared for a call once the call is settled', async () => {
    const prepared: WeakRef<object>[] = []
    const f = fixture({
      environmentsPort: base => ({
        ...base,
        prepare: async input => {
          const read = await base.prepare(input)
          if ('ok' in read && read.ok.kind === 'prepared')
            prepared.push(new WeakRef(read.ok.environment.value))
          return read
        },
      }),
    })
    try {
      const { call } = await f.invoke('first')
      await f.h.binding.controls.finish(await f.start(call), await f.final(call))
      await f.pump()
      expect((await f.load(call)).state.phase).toBe('settled')
      // The binding of the test keeps what it was started with; nobody else may.
      f.h.binding.environments.splice(0)
      setFlagsFromString('--expose_gc')
      const collect = runInNewContext('gc') as () => void
      await new Promise(done => setTimeout(done))
      collect()
      expect(prepared).toHaveLength(1)
      expect(prepared[0]!.deref()).toBeUndefined()
    } finally {
      await f.close()
    }
  })

  it('stops a queue repair with a recalled success but no original physical-end proof', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let offline = true
    const f = fixture({
      store: memory => ({
        ...memory,
        commit: input =>
          offline &&
          input.domain.kind === 'queue' &&
          input.writes.some(write => write.kind === 'delete' && write.key.startsWith('entry:'))
            ? Promise.resolve({ kind: 'unavailable', diagnostic: 'queue offline' })
            : memory.commit(input),
      }),
    })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
    await flush()
    await f.h.runOnce(first.call, first.controller.signal)
    const domain = { kind: 'call', tenant: tenantA, call: first.call } as const
    const before = await f.h.memory.read(domain)
    if (before.kind !== 'complete') throw new Error('unreadable fixture')
    const call = before.records.find(record => record.kind === 'call')
    if (call?.kind !== 'call') throw new Error('missing call')
    expect(
      await f.h.memory.commit({
        domain,
        expected: before.revision,
        revision: ok(decodeToolRevision(String(BigInt(before.revision) + 1n))),
        writes: [
          {
            kind: 'put',
            record: {
              kind: 'call',
              call: {
                ...call.call,
                state: {
                  ...call.call.state,
                  execution: { kind: 'ended', evidence: evidence('arbitrary-terminal') },
                },
              },
            },
          },
        ],
      }),
    ).toEqual({ kind: 'committed' })
    offline = false
    f.h.host.scheduled.splice(0)
    const loads = f.stats.loads
    await f.h.runOnce(first.call, first.controller.signal)
    expect(f.stats.loads - loads).toBeLessThanOrEqual(3)
    expect(f.h.host.scheduled).toEqual([])
    expect((await f.load(first.call)).tasks.some(task => task.kind === 'queue')).toBe(true)
    expect(await f.h.released(first.call)).toBe(false)
    expect(f.h.binding.executions).toEqual([first.call])
    expect((await f.load(second.call)).state.phase).toBe('queued')
    await f.close()
  })

  it('keeps the second call queued after retention until the original call commit lands', async () => {
    const committing = deferred<void>()
    const release = deferred<void>()
    const f = fixture({
      store: memory => ({
        ...memory,
        commit: async input => {
          if (
            input.writes.some(
              write =>
                write.kind === 'put' &&
                write.record.kind === 'operation' &&
                write.record.operation.receipt.kind === 'preserve-result',
            )
          ) {
            committing.resolve()
            await release.promise
          }
          return memory.commit(input)
        },
      }),
    })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
    await flush()
    const running = f.h.runOnce(first.call, first.controller.signal)
    await committing.promise
    expect((await f.load(first.call)).state.phase).toBe('running')
    await f.h.runOnce(second.call, second.controller.signal)
    expect(f.h.binding.executions).toEqual([first.call])
    release.resolve()
    await running
    await f.pump()
    expect(f.h.binding.executions).toEqual([first.call, second.call])
    await f.close()
  })

  it('releases the shared slot after retention and keeps an offline ACK recoverable', async () => {
    const retained = deferred<void>()
    const retaining = deferred<void>()
    const f = fixture({
      store: memory => ({
        ...memory,
        commit: async input => {
          if (
            input.writes.some(
              write =>
                write.kind === 'put' &&
                write.record.kind === 'operation' &&
                write.record.operation.receipt.kind === 'preserve-result',
            )
          ) {
            retaining.resolve()
            await retained.promise
          }
          return memory.commit(input)
        },
      }),
    })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    expect(f.h.binding.executions).toEqual([first.call])
    const final = await f.final(first.call)
    f.ackOffline(true)
    await f.h.binding.controls.finish(await f.start(first.call), final)
    await flush()
    const settling = f.h.runOnce(first.call, first.controller.signal)
    await retaining.promise
    expect((await f.load(first.call)).state.phase).toBe('running')
    await f.h.runOnce(second.call, second.controller.signal)
    expect(f.h.binding.executions).toEqual([first.call])
    retained.resolve()
    await settling
    await f.pump()
    const saved = await f.load(first.call)
    expect(saved.state).toMatchObject({
      phase: 'settled',
      terminal: final.terminal,
      execution: { kind: 'ended' },
      timing: { kind: 'unknown', diagnostic: 'execution-end-clock-marker-unavailable' },
    })
    expect(saved.tasks.some(task => task.kind === 'fact-ack')).toBe(true)
    expect(saved.tasks.some(task => task.kind === 'facts')).toBe(false)
    expect(saved.tasks.some(task => task.kind === 'clock' && task.state === 'blocked')).toBe(true)
    expect(f.h.binding.executions).toEqual([first.call, second.call])
    expect(f.stats.returns).toBe(1)
    expect(
      ok(await f.h.runtime.queries.lookup({ ...first.access, reference: first.reference })),
    ).toMatchObject({ kind: 'found', state: { phase: 'settled' } })
    first.controller.abort()
    f.h.rebuildRuntime()
    f.ackOffline(false)
    await f.h.runOnce(first.call, new AbortController().signal)
    expect((await f.load(first.call)).streams[0]?.pendingAcknowledgements).toEqual([])
    expect(f.stats.recoveries).toBeGreaterThan(0)
    const repeated = await f.h.runtime.invoke({ ...first.access, request: first.payload })
    expect(repeated).toMatchObject({
      kind: 'accepted',
      reference: first.reference,
      recovered: true,
    })
    expect(
      await f.h.runtime.invoke({
        ...first.access,
        request: {
          ...first.payload,
          arguments: {
            ...first.payload.arguments,
            original: '{"changed":true}',
            effective: '{"changed":true}',
          },
        },
      }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'conflict' } })
    expect(f.h.binding.executions.filter(call => call === first.call)).toHaveLength(1)
    await f.close()
  })

  it.each(['dropped', 'applied'] as const)(
    'repairs an %s unknown queue commit without reading a released final envelope',
    async mode => {
      const operations: string[] = []
      let releasedReads = 0
      const f = fixture({
        store: memory =>
          losingCommits(
            memory,
            input => {
              if (
                input.domain.kind !== 'queue' ||
                !input.writes.some(
                  write => write.kind === 'delete' && write.key.startsWith('entry:'),
                )
              )
                return false
              return true
            },
            mode,
          ),
        commands: base => ({
          ...base,
          preserveResult: input => {
            operations.push(input.operation)
            return base.preserveResult(input)
          },
        }),
      })
      const first = await f.invoke('first')
      const second = await f.invoke('second')
      await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
      await f.pump()
      const pending = await f.load(first.call)
      expect(pending.state.phase).toBe('settled')
      await f.h.runOnce(first.call, first.controller.signal)
      await f.h.runOnce(second.call, second.controller.signal)
      await f.pump()
      expect((await f.load(first.call)).tasks.some(task => task.kind === 'queue')).toBe(false)
      expect(f.h.binding.executions).toEqual([first.call, second.call])
      expect(new Set(operations).size).toBe(1)
      expect(operations.length).toBeGreaterThanOrEqual(2)
      expect(await f.h.released(first.call)).toBe(true)
      expect(releasedReads).toBe(0)
      await f.close()
    },
  )

  it('reconciles a predecessor after the release notification is lost, then closes its original queue task', async () => {
    let allowRelease = false
    const f = fixture({
      store: memory => ({
        ...memory,
        commit: input => {
          if (
            !allowRelease &&
            input.domain.kind === 'queue' &&
            input.writes.some(write => write.kind === 'delete' && write.key.startsWith('entry:'))
          )
            return Promise.resolve({ kind: 'unavailable', diagnostic: 'queue offline' })
          return memory.commit(input)
        },
      }),
    })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
    await flush()
    await f.h.runOnce(first.call, first.controller.signal)
    const pending = await f.load(first.call)
    expect(pending.state.phase).toBe('settled')
    expect(pending.tasks.some(task => task.kind === 'queue')).toBe(true)
    expect(pending.streams[0]?.pendingAcknowledgements).toEqual([])
    expect(f.h.binding.executions).toEqual([first.call])
    f.h.host.scheduled.splice(0)
    allowRelease = true
    await f.h.runOnce(second.call, second.controller.signal)
    expect((await f.load(first.call)).tasks.some(task => task.kind === 'queue')).toBe(true)
    await f.pump()
    expect(f.h.binding.executions).toEqual([first.call, second.call])
    await f.h.runOnce(first.call, first.controller.signal)
    expect((await f.load(first.call)).tasks.some(task => task.kind === 'queue')).toBe(false)
    await f.close()
  })

  it('preserves the abnormal reader and accepts its late process without changing the result', async () => {
    const f = fixture()
    const first = await f.invoke('first')
    const start = await f.start(first.call)
    const final = await f.final(first.call, {
      kind: 'failed',
      cause: 'executor',
      diagnostic: 'failed',
    })
    await f.h.binding.controls.finish(start, final)
    await f.pump()
    const settled = await f.load(first.call)
    expect(settled.state.phase).toBe('settled')
    expect(settled.tasks.some(task => task.kind === 'facts' && task.state === 'pending')).toBe(true)
    expect(settled.tasks.some(task => task.kind === 'settle' && task.state === 'blocked')).toBe(
      true,
    )
    expect(f.stats.returns).toBe(0)
    await f.h.binding.controls.emit(start, {
      kind: 'process',
      blocks: [
        {
          index: 'late',
          mode: 'replace',
          state: 'closed',
          sequence: '0',
          trim: null,
          content: text('late', 'late output'),
        },
      ],
    })
    await f.pump()
    const late = await f.load(first.call)
    expect({
      ...late.state,
      revision: settled.state.revision,
      source: settled.state.source,
    }).toEqual(settled.state)
    expect(late.result).toEqual(settled.result)
    expect(late.streams[0]?.pendingAcknowledgements).toEqual([])
    expect(f.h.binding.controls.pendingAcknowledgements(start)).toBe(0)
    const records = await f.h.memory.read({ kind: 'call', tenant: tenantA, call: first.call })
    expect(
      records.kind === 'complete' &&
        records.records.some(
          record => record.kind === 'fact-event' && record.fact.fact.kind === 'process',
        ),
    ).toBe(true)
    expect(f.stats.returns).toBe(0)
    await f.close()
  })

  it.each(['end', 'throw'] as const)(
    'persistently blocks an abnormal source that reports %s without spinning',
    async channel => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const f = fixture({ channel })
      const first = await f.invoke('first')
      await f.h.binding.controls.finish(
        await f.start(first.call),
        await f.final(first.call, {
          kind: 'interrupted',
          cause: { kind: 'control', operation: operationId('stop'), withdrawn: false },
        }),
      )
      await f.pump()
      const saved = await f.load(first.call)
      expect(saved.tasks).toContainEqual(
        expect.objectContaining({
          kind: 'facts',
          state: 'blocked',
          diagnostic:
            channel === 'end' ? 'settled-facts-source-ended' : 'settled-facts-source-unavailable',
        }),
      )
      expect(f.stats.returns).toBe(1)
      f.h.host.scheduled.splice(0)
      const loads = f.stats.loads
      await vi.advanceTimersByTimeAsync(5000)
      expect(f.h.host.scheduled).toEqual([])
      expect(f.stats.loads).toBe(loads)
      f.h.rebuildRuntime()
      await f.h.runOnce(first.call)
      expect(f.stats.readers).toBe(0)
      expect(
        (await f.load(first.call)).tasks.some(
          task => task.kind === 'facts' && task.state === 'blocked',
        ),
      ).toBe(true)
      await f.close()
    },
  )

  it('aborts only coordination and lets a fresh run reconnect the abnormal reader', async () => {
    const f = fixture()
    const first = await f.invoke('first')
    await f.h.binding.controls.finish(
      await f.start(first.call),
      await f.final(first.call, { kind: 'failed', cause: 'executor', diagnostic: 'failed' }),
    )
    await f.pump()
    first.controller.abort()
    await flush()
    const fresh = new AbortController()
    f.controllers.set(first.call, fresh)
    await f.h.runOnce(first.call, fresh.signal)
    await f.pump()
    expect(
      (await f.load(first.call)).tasks.some(
        task => task.kind === 'facts' && task.state === 'pending',
      ),
    ).toBe(true)
    expect(f.stats.readers).toBe(1)
    expect(f.h.binding.executions).toEqual([first.call])
    await f.close()
  })

  it('records lost abnormal-source recovery as blocked without restarting the author', async () => {
    const f = fixture()
    const first = await f.invoke('first')
    await f.h.binding.controls.finish(
      await f.start(first.call),
      await f.final(first.call, { kind: 'failed', cause: 'executor', diagnostic: 'failed' }),
    )
    await f.pump()
    first.controller.abort()
    await flush()
    f.h.rebuildRuntime()
    f.recoveryOffline()
    await f.h.runOnce(first.call, new AbortController().signal)
    expect((await f.load(first.call)).tasks).toContainEqual(
      expect.objectContaining({
        kind: 'facts',
        state: 'blocked',
        diagnostic: 'settled-facts-source-unavailable',
      }),
    )
    expect(f.h.binding.executions).toEqual([first.call])
    await f.close()
  })

  it.each(['dropped', 'applied'] as const)(
    'retries the same blocked-source observation after an %s unknown commit',
    async mode => {
      const operations: string[] = []
      const f = fixture({
        channel: 'throw',
        store: memory =>
          losingCommits(
            memory,
            input =>
              input.writes.some(
                write =>
                  write.kind === 'put' &&
                  write.record.kind === 'operation' &&
                  write.record.operation.receipt.kind === 'record-task',
              ),
            mode,
          ),
        commands: base => ({
          ...base,
          recordTask: input => {
            operations.push(input.operation)
            return base.recordTask(input)
          },
        }),
      })
      const first = await f.invoke('first')
      await f.h.binding.controls.finish(
        await f.start(first.call),
        await f.final(first.call, { kind: 'failed', cause: 'executor', diagnostic: 'failed' }),
      )
      await f.pump()
      expect(
        (await f.load(first.call)).tasks.some(
          task => task.kind === 'facts' && task.state === 'blocked',
        ),
      ).toBe(true)
      expect(new Set(operations).size).toBe(1)
      const operation = operations[0]
      if (operation === undefined) throw new Error('missing observation')
      expect(
        ok(
          await f.h.ledger.reads.operation({ ...first.access, operation: operationId(operation) }),
        ),
      ).toMatchObject({ kind: 'committed' })
      expect(f.stats.returns).toBe(1)
      await f.close()
    },
  )

  it('repairs the queue while an original next is still unresolved', async () => {
    const seen = deferred<FactBatch>()
    const resume = deferred<void>()
    const f = fixture({ pendingFinal: { seen, resume: resume.promise } })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    const start = await f.start(first.call)
    await f.h.binding.controls.finish(start, await f.final(first.call))
    const batch = await seen.promise
    ok(await f.h.commands.receiveFacts({ ...first.access, start, batch }))
    await f.h.runOnce(first.call, first.controller.signal)
    await f.pump()
    expect(f.stats.pendingNext).toBe(2)
    expect(f.h.binding.executions).toEqual([first.call, second.call])
    expect((await f.load(first.call)).tasks.some(task => task.kind === 'queue')).toBe(false)
    resume.resolve()
    await flush()
    expect(f.stats.pendingNext).toBe(1)
    await f.close()
  })

  it('closes a completed reader without waiting for return before the next call starts', async () => {
    const returning = deferred<void>()
    const f = fixture({ returning: returning.promise })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
    await f.pump()
    expect(f.stats.returns).toBe(1)
    expect(f.stats.readers).toBe(2)
    expect(f.h.binding.executions).toEqual([first.call, second.call])
    returning.resolve()
    await flush()
    expect(f.stats.readers).toBe(1)
    await f.close()
  })
})

it.each(['end', 'throw'] as const)(
  'closes the abnormal %s reader as soon as blocked responsibility is saved',
  async channel => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let blocked = false
    const f = fixture({
      channel,
      commands: base => ({
        ...base,
        recordTask: async input => {
          const recorded = await base.recordTask(input)
          if ('ok' in recorded) blocked = true
          return recorded
        },
        loadRecovery: input =>
          blocked
            ? Promise.resolve(
                fail({
                  kind: 'unavailable',
                  dependency: 'recovery',
                  diagnostic: 'recovery offline after blocked commit',
                }),
              )
            : base.loadRecovery(input),
      }),
    })
    const first = await f.invoke('first')
    const final = await f.final(first.call, {
      kind: 'failed',
      cause: 'executor',
      diagnostic: 'failed',
    })
    await f.h.binding.controls.finish(await f.start(first.call), final)
    await f.pump()
    expect(blocked).toBe(true)
    expect(f.stats.returns).toBe(1)
    expect(f.stats.readers).toBe(0)
    const saved = ok(await f.h.ledger.commands.loadRecovery(first.access))
    expect(saved.result).not.toBeNull()
    if (saved.result === null) throw new Error('missing result reference')
    expect(
      ok(
        await f.h.ledger.reads.result({
          ...first.access,
          result: saved.result.version,
          after: null,
        }),
      ).value,
    ).toEqual(final.result)
    expect(saved.state).toMatchObject({
      phase: 'settled',
      terminal: final.terminal,
      execution: { kind: 'ended' },
    })
    expect(saved.tasks).toContainEqual(expect.objectContaining({ kind: 'facts', state: 'blocked' }))
    expect(f.h.binding.executions).toEqual([first.call])
    await f.close()
  },
)

it.each(['cancelled', 'unavailable'] as const)(
  'retains settlement responsibility when its entered command is %s without another driver wake',
  async mode => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const entered = deferred<void>()
    const resumed = deferred<void>()
    let readingFinal = false
    let armed = true
    let preserves = 0
    const f = fixture({
      store: memory => ({
        ...memory,
        read: async domain => {
          if (readingFinal && domain.kind === 'call') {
            readingFinal = false
            entered.resolve()
            await resumed.promise
            if (mode === 'unavailable')
              return { kind: 'unavailable', diagnostic: 'original-final-read-unavailable' }
          }
          return memory.read(domain)
        },
      }),
      commands: base => ({
        ...base,
        loadRecovery: async input => {
          const loaded = await base.loadRecovery(input)
          if (armed && 'ok' in loaded && loaded.ok.tasks.some(task => task.kind === 'settle')) {
            armed = false
            readingFinal = true
          }
          return loaded
        },
        preserveResult: input => {
          preserves += 1
          return base.preserveResult(input)
        },
      }),
    })
    const first = await f.invoke('first')
    const second = await f.invoke('second')
    await f.h.binding.controls.finish(await f.start(first.call), await f.final(first.call))
    await flush()
    const driver = f.h.host.driver()
    if (!('advance' in driver) || typeof driver.advance !== 'function')
      throw new Error('fixture driver handle')
    const running: Promise<unknown> = driver.advance({
      ...first.access,
      instance: await f.h.host.instanceOf(first.call),
      signal: first.controller.signal,
    })
    await entered.promise
    const schedules = f.h.host.scheduleAttempts.length
    if (mode === 'cancelled') first.controller.abort()
    resumed.resolve()
    if (mode === 'unavailable')
      await expect(running).resolves.toEqual({
        kind: 'failed',
        failure: {
          kind: 'unavailable',
          dependency: 'ledger-store',
          diagnostic: 'original-final-read-unavailable',
        },
      })
    else await expect(running).resolves.toMatchObject({ kind: 'blocked' })
    expect(preserves).toBe(1)
    expect(f.h.host.scheduleAttempts).toHaveLength(schedules)
    const saved = await f.load(first.call)
    if (mode === 'unavailable') {
      expect(saved.state.phase).toBe('running')
      expect(saved.result).toBeNull()
      expect(saved.tasks).toContainEqual(
        expect.objectContaining({ kind: 'settle', state: 'pending' }),
      )
      expect(await f.h.released(first.call)).toBe(false)
    } else {
      expect(saved.state.phase).toBe('settled')
      expect(saved.result).not.toBeNull()
      expect(await f.h.released(first.call)).toBe(true)
    }
    expect((await f.load(second.call)).state.phase).toBe('queued')
    expect(f.h.binding.executions).toEqual([first.call])
    await f.close()
  },
)

describe('a call that ran and whose record the store rejects for good', () => {
  const LIMIT = 6_000
  const big = 'x'.repeat(LIMIT)
  type Commit = LedgerCommitInput
  const over = (input: Commit) => JSON.stringify(input.writes).includes(big)
  const settling = (input: Commit) =>
    over(input) ||
    input.writes.some(write => write.kind === 'put' && write.record.kind === 'result')
  const rejectionOf = (reason: string) => ({
    phase: 'settled',
    terminal: { kind: 'failed', cause: 'result', diagnostic: `ledger-store rejected: ${reason}` },
    effect: { kind: 'occurred' },
    execution: { kind: 'ended' },
    delivery: { kind: 'pending' },
  })

  async function finished(
    store: NonNullable<StartOptions['store']>,
    content: string,
    fileTouches?: ToolFileTouches,
  ) {
    const f = fixture({ store })
    const run = await f.invoke('first')
    const final = await f.final(run.call)
    const result = {
      ...final.result,
      content: [text('answer', content)],
      ...(fileTouches === undefined ? {} : { fileTouches }),
    }
    await f.h.binding.controls.finish(await f.start(run.call), { ...final, result })
    await flush()
    await f.pump()
    return { f, run, saved: await f.load(run.call) }
  }

  it('settles as failed with the reason of the store and the effect the tool reported, and is delivered', async () => {
    const rejected = { count: 0 }
    const { f, run, saved } = await finished(
      memory =>
        losingCommits(
          memory,
          input => over(input) && (rejected.count += 1) > 0,
          'rejected',
          Number.POSITIVE_INFINITY,
        ),
      big,
    )
    try {
      expect(saved.state).toMatchObject(rejectionOf('command_limit'))
      expect(rejected.count).toBe(1)
      expect(await f.h.released(run.call)).toBe(true)
      expect(saved.tasks.map(task => task.kind)).toContain('deliver')
    } finally {
      await f.close()
    }
  })

  it('settles the same way when only the commit of its result is rejected', async () => {
    const { f, saved } = await finished(
      memory => losingCommits(memory, settling, 'rejected'),
      'done',
    )
    try {
      expect(saved.state).toMatchObject(rejectionOf('command_limit'))
    } finally {
      await f.close()
    }
  })

  it.each([
    ['its facts', over, big],
    ['only its result', settling, 'done'],
  ])('says that files may have changed when %s went, and not when it only read', async (...of) => {
    const [, matches, content] = of
    const file = { path: 'a', atMs: 1, version: null, stamp: null }
    const inInstance = (touch: ToolFileTouch): ToolFileTouches => ({
      instances: [{ workspace: 'wsp_1', instance: 'wsi_1', files: [touch] }],
      isWhole: true,
    })
    for (const [touches, kept] of [
      [
        inInstance({ ...file, kind: 'written', before: null, lines: null }),
        { instances: [], isWhole: false },
      ],
      [inInstance({ ...file, kind: 'read' }), undefined],
    ] as const) {
      const times = matches === over ? Number.POSITIVE_INFINITY : 1
      const { f, run, saved } = await finished(
        memory => losingCommits(memory, matches, 'rejected', times),
        content,
        touches,
      )
      try {
        expect(saved.state).toMatchObject(rejectionOf('command_limit'))
        const result = saved.result!.version
        const read = ok(await f.h.ledger.delivery.read({ ...run.access, result }))
        expect(read.fileTouches).toEqual(kept)
      } finally {
        await f.close()
      }
    }
  })

  it('recognises the batch it kept without its content when the source sends it again', async () => {
    const seen = deferred<FactBatch>()
    const resumed = deferred<void>()
    const f = fixture({
      store: memory => losingCommits(memory, over, 'rejected', Number.POSITIVE_INFINITY),
      pendingFinal: { seen, resume: resumed.promise },
    })
    try {
      const run = await f.invoke('first')
      const start = await f.start(run.call)
      const final = await f.final(run.call)
      const result = { ...final.result, content: [text('answer', big)] }
      await f.h.binding.controls.finish(start, { ...final, result })
      const batch = await seen.promise
      const receipt = ok(await f.h.commands.receiveFacts({ ...run.access, start, batch }))
      expect(ok(await f.h.commands.receiveFacts({ ...run.access, start, batch }))).toEqual(receipt)
    } finally {
      resumed.resolve()
      await f.close()
    }
  })
})
