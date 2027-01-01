import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '@omne-harness/operation-result'
import {
  deriveDriveOperation,
  expectedRevision,
  type AgentDrivePort,
  type HistoryEntry,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  adoption,
  evidence,
  operationId,
  ordinaryInput,
  sessionId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { sessionSlotReference } from '../src/slot-reference.ts'
import { interceptReads, turn } from './fixtures/control-fixture.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness, type HarnessOptions } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

async function service(options: Partial<HarnessOptions> = {}): Promise<Harness> {
  const h = await harness({ backend: memoryBackend, advance: true, ...options })
  open.push(h)
  return h
}

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

const plainOf = (tree: HistoryEntry['payload']): unknown => {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plainOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(item => [item.key, plainOf(item.value)]))
  }
}

async function historyOf(
  h: Harness,
  kinds: readonly string[],
): Promise<readonly Readonly<{ kind: string; value: unknown }>[]> {
  const page = succeeded(
    await h.faces('reader').history.begin({
      ...h.access(),
      kinds,
      from: null,
      direction: 'forward',
      pageBytes: 1_000_000,
    }),
    'history.begin',
  )
  return page.entries.map(entry => ({ kind: entry.kind, value: plainOf(entry.payload) }))
}

async function acceptDirectly(h: Harness, input: string): Promise<void> {
  succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'accept',
        input: {
          tenant: h.access().tenant,
          session: h.access().session,
          operation: operationId(`accept-${input}`),
          value: ordinaryInput(input),
        },
      },
      guards: [],
    }),
    `accept ${input} directly`,
  )
}

describe('the session slot reference', () => {
  const samples: readonly (readonly [string, SessionId, ReturnType<typeof adoption>, string])[] = [
    [
      'plain texts',
      sessionId('session-1'),
      { owner: 'conformance', name: 'assistant@1', revision: '1', digest: 'sha256:assistant@1' },
      '["slot1","session-1","conformance","assistant@1","1","sha256:assistant@1"]',
    ],
    [
      'texts that JSON must escape, and non-ASCII text that it keeps',
      sessionId('sess-"引号"\\终'),
      { owner: 'assets/agents', name: '定义 A', revision: '42', digest: 'sha256:00ff' },
      '["slot1","sess-\\"引号\\"\\\\终","assets/agents","定义 A","42","sha256:00ff"]',
    ],
  ]
  for (const [name, session, adopted, text] of samples)
    it(`${name}: the reference text equals the sample, and the AgentDrivePort parse rule accepts it`, () => {
      const reference = sessionSlotReference(session, adopted)
      expect(reference).toEqual({ owner: 'agent', id: text })
      const parsed: unknown = JSON.parse(text)
      expect(Array.isArray(parsed) && parsed.length === 6).toBe(true)
      expect((parsed as unknown[]).every(item => typeof item === 'string')).toBe(true)
      expect((parsed as string[])[0]).toBe('slot1')
      expect(JSON.stringify(parsed)).toBe(text)
      expect((parsed as string[])[1]).toBe(session)
    })
})

describe('S1 and C2: a commit that leaves a startable input opens the Run', () => {
  it.each(['local', 'external'] as const)(
    '%s cancellation releases backoff so the next Run starts without advancing the clock',
    async source => {
      const h = await service({ policy: { advance: { retryDelaysMs: [30000] } } })
      await h.create()
      const original = h.drive.invoke.bind(h.drive)
      let oldExecution: Parameters<AgentDrivePort['invoke']>[0]['execution'] | undefined
      const invoke = vi.fn<AgentDrivePort['invoke']>(async input => {
        oldExecution ??= input.execution
        return input.execution === oldExecution ? fail({ kind: 'busy' }) : original(input)
      })
      h.drive.invoke = invoke
      await h.accept('input-1')
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
      await turn()
      await h.accept('input-2')
      const snapshot = await read(h)
      if (snapshot.run.kind !== 'active') throw new Error('no active Run')
      const oldRun = snapshot.run.run
      const cancellation = {
        ...h.access(),
        operation: operationId('cancel-wait'),
        run: oldRun,
        urgency: 'graceful' as const,
      }
      if (source === 'local')
        succeeded(await h.faces('intake').work.cancelRun(cancellation), 'cancel waiting Run')
      else {
        succeeded(
          await h.backend.transactions.commit({
            access: h.access(),
            command: { kind: 'cancelRun', input: cancellation },
            guards: [],
          }),
          'external cancellation',
        )
        const changed = await read(h)
        h.instance.committed({
          tenant: changed.tenant,
          session: h.access().session,
          revision: changed.revision,
          source: changed.source,
          kinds: ['control.requested'],
        })
      }
      await vi.waitFor(async () => {
        const next = await read(h)
        expect(next.run.kind).toBe('active')
        if (next.run.kind === 'active') expect(next.run.run).not.toBe(oldRun)
        expect(next.handed).toEqual(['input-2'])
        expect(next.pending).toEqual(['input-2'])
      })
      expect(invoke.mock.calls.filter(([input]) => input.execution === oldExecution)).toHaveLength(
        1,
      )
      expect(h.diagnostics()).toContainEqual(
        expect.objectContaining({ run: oldRun, reason: 'wait-cancelled' }),
      )
      h.clock.controls.advance(30000)
      await turn()
      expect(invoke.mock.calls.filter(([input]) => input.execution === oldExecution)).toHaveLength(
        1,
      )
      expect(invoke).toHaveBeenCalledTimes(2)
    },
  )

  it('bounded close waits after changed, then retries the original operation with a fresh read', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [100] } } })
    await h.create()
    h.drive.invoke = async input =>
      fail({
        kind: 'invalid',
        input: input.initial[0],
        reason: 'refused',
        rejection: evidence('agent/refused'),
      })
    const operations: string[] = []
    h.view.onCommit(async (input, next) => {
      if (input.command.kind === 'finishRun') {
        operations.push(input.command.input.operation)
        if (operations.length === 1)
          return fail({ kind: 'changed', revision: expectedRevision(await read(h), 'finishRun') })
      }
      return next()
    })
    await h.accept('input-1')
    await vi.waitFor(() => expect(operations.length).toBeGreaterThan(0))
    await turn()
    expect(operations).toHaveLength(1)
    expect((await read(h)).run.kind).toBe('active')
    h.clock.controls.advance(99)
    await turn()
    expect(operations).toHaveLength(1)
    h.clock.controls.advance(1)
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('terminal'))
    expect(operations).toEqual([operations[0], operations[0]])
  })

  it('repeated changed is bounded and reuses the last configured delay', async () => {
    const h = await service({
      policy: { command: { retriesOnChanged: 2 }, advance: { retryDelaysMs: [100] } },
    })
    await h.create()
    h.drive.invoke = async input =>
      fail({
        kind: 'invalid',
        input: input.initial[0],
        reason: 'refused',
        rejection: evidence('agent/refused'),
      })
    let attempts = 0
    h.view.onCommit(async (input, next) => {
      if (input.command.kind !== 'finishRun') return next()
      attempts += 1
      return fail({ kind: 'changed', revision: expectedRevision(await read(h), 'finishRun') })
    })
    await h.accept('input-1')
    for (const expected of [1, 2]) {
      await vi.waitFor(() => expect(attempts).toBe(expected))
      await turn()
      h.clock.controls.advance(99)
      await turn()
      expect(attempts).toBe(expected)
      h.clock.controls.advance(1)
    }
    await vi.waitFor(() =>
      expect(h.diagnostics()).toContainEqual(
        expect.objectContaining({ step: 'finishRun', reason: 'retries-exhausted' }),
      ),
    )
    expect(attempts).toBe(3)
    h.clock.controls.advance(1000)
    await turn()
    expect(attempts).toBe(3)
    expect((await read(h)).run.kind).toBe('active')
  })

  it('an uncertain bounded close is replayed with its original request after a successor starts', async () => {
    const h = await service({
      policy: { pendingResolution: { retryIntervalMs: 100, maxAttempts: 3 } },
    })
    await h.create()
    const original = h.drive.invoke.bind(h.drive)
    h.drive.invoke = async input =>
      input.initial[0] === 'input-1'
        ? fail({
            kind: 'invalid',
            input: input.initial[0],
            reason: 'refused',
            rejection: evidence('agent/refused'),
          })
        : original(input)
    const requests: unknown[] = []
    h.view.onCommit(async (input, next) => {
      if (input.command.kind !== 'finishRun') return next()
      requests.push(input.command.input)
      const answer = await next()
      return requests.length === 1
        ? fail({ kind: 'commit-unknown', operation: input.command.input.operation })
        : answer
    })
    await h.accept('input-1')
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('terminal'))
    await turn()
    await h.accept('input-2')
    await vi.waitFor(async () => expect((await read(h)).handed).toContain('input-2'))
    h.clock.controls.advance(100)
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1]).toEqual(requests[0])
    expect((await read(h)).handed).toContain('input-2')
  })

  for (const withdrawal of [
    'released',
    'replaced',
    'read-failed',
    'principal-denied',
    'archived',
    'closed',
  ] as const)
    it(`${withdrawal} 后原 invoke 不再发送`, async () => {
      const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
      await h.create()
      const invoke = vi.fn<AgentDrivePort['invoke']>(async () => fail({ kind: 'busy' }))
      h.drive.invoke = invoke
      await h.accept('input-1')
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
      await turn()
      const snapshot = await read(h)
      if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
        throw new Error('no attempt')
      const execution = snapshot.run.execution.execution
      if (withdrawal === 'released' || withdrawal === 'replaced') {
        succeeded(
          await h.faces('coordinator').work.release({
            ...h.access(),
            operation: operationId('release'),
            advance: snapshot.run.advance,
            expected: expectedRevision(snapshot, 'release'),
            handover: evidence('released'),
          }),
          'release',
        )
        if (withdrawal === 'replaced') {
          const released = await read(h)
          succeeded(
            await h.faces('coordinator').work.claim({
              ...h.access(),
              operation: operationId('claim'),
              run: snapshot.run.run,
              instance: { owner: 'agent', id: 'replacement' },
              continuity: evidence('continuity'),
              expected: expectedRevision(released, 'claim'),
            }),
            'claim',
          )
        }
      } else if (withdrawal === 'read-failed') {
        interceptReads(h, async () =>
          fail({ kind: 'unavailable', owner: 'test-read', diagnostic: 'read failed' }),
        )
      } else if (withdrawal === 'principal-denied') {
        h.bindings.controls.answerNext({ ok: { kind: 'not-bound' } })
      } else if (withdrawal === 'archived') {
        succeeded(
          await h.faces('intake').work.control({
            ...h.access(),
            operation: operationId('archive'),
            intent: { kind: 'archive' },
          }),
          'archive',
        )
      } else await h.instance.close()
      h.clock.controls.advance(1000)
      await turn()
      expect(invoke.mock.calls.filter(([input]) => input.execution === execution)).toHaveLength(1)
    })

  it('重新读取期间实例关闭则不发送', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    const invoke = vi.fn<AgentDrivePort['invoke']>(async () => fail({ kind: 'busy' }))
    h.drive.invoke = invoke
    await h.accept('input-1')
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    await turn()
    const original = h.backend.transactions.readWork.bind(h.backend.transactions)
    let reading: (() => void) | undefined
    let started = false
    interceptReads(h, async input => {
      started = true
      await new Promise<void>(resolve => {
        reading = resolve
      })
      return original(input)
    })
    h.clock.controls.advance(1000)
    await vi.waitFor(() => expect(started).toBe(true))
    const closing = h.instance.close()
    reading?.()
    await closing
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('commit-unknown 查询后立即重试仍重新核资格', async () => {
    const h = await service()
    await h.create()
    h.drive.query = async () => {
      const snapshot = await read(h)
      if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
        throw new Error('no attempt')
      succeeded(
        await h.faces('coordinator').work.release({
          ...h.access(),
          operation: operationId('release'),
          advance: snapshot.run.advance,
          expected: expectedRevision(snapshot, 'release'),
          handover: evidence('released'),
        }),
        'release',
      )
      return { ok: 'excluded' }
    }
    const invoke = vi.fn<AgentDrivePort['invoke']>(async () =>
      fail({ kind: 'commit-unknown', operation: 'original' }),
    )
    h.drive.invoke = invoke
    await h.accept('input-1')
    await vi.waitFor(async () => {
      const snapshot = await read(h)
      expect(snapshot.run.kind === 'active' && snapshot.run.advance === null).toBe(true)
    })
    await turn()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('busy 后取消禁止第二次 invoke', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    const invoke = vi.fn<AgentDrivePort['invoke']>(async () => fail({ kind: 'busy' as const }))
    h.drive.invoke = invoke
    await h.accept('input-1')
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    const snapshot = await read(h)
    if (snapshot.run.kind !== 'active') throw new Error('no active Run')
    const execution = snapshot.run.execution.execution
    succeeded(
      await h.faces('intake').work.cancelRun({
        ...h.access(),
        operation: operationId('cancel'),
        run: snapshot.run.run,
        urgency: 'graceful',
      }),
      'cancel',
    )
    h.clock.controls.advance(1000)
    await new Promise(resolve => setImmediate(resolve))
    expect(invoke.mock.calls.filter(([input]) => input.execution === execution)).toHaveLength(1)
  })

  it('accept wakes S1; C2 starts the Run with the slot reference, invokes with the derived identity, and records the hand-over', async () => {
    const h = await service()
    await h.create()
    const invoked: Parameters<AgentDrivePort['invoke']>[0][] = []
    const original = h.drive.invoke.bind(h.drive)
    h.drive.invoke = input => {
      invoked.push(input)
      return original(input)
    }
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    const snapshot = await read(h)
    if (snapshot.run.kind !== 'active') throw new Error('the Run is not active')
    expect(snapshot.run.advance?.instance).toEqual({
      owner: 'agent',
      id: '["slot1","session-1","conformance","assistant@1","1","sha256:assistant@1"]',
    })
    expect(invoked).toHaveLength(1)
    const call = invoked[0]
    expect(call?.initial).toEqual(['input-1'])
    expect(call?.execution).toBe(snapshot.run.execution.execution)
    expect(call?.operation).toBe(
      deriveDriveOperation({
        kind: 'invoke',
        execution: snapshot.run.execution.execution,
        initial: snapshot.run.initial,
        started: call?.source ?? evidence('none'),
      }),
    )
    const actors = h.workPrincipals.controls.asked().map(request => request.actor)
    expect(actors).toContain('maintainer')
    expect(actors).toContain('coordinator')
  })

  it('a session whose work principal is refused is not advanced; its input stays pending', async () => {
    const h = await service({ advance: false })
    await h.create()
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(h.workPrincipals.controls.asked().length).toBeGreaterThan(0)
    })
    await h.instance.close()
    const snapshot = await read(h)
    expect(snapshot.run.kind).toBe('none')
    expect(snapshot.pending).toEqual(['input-1'])
  })

  it('without an Agent drive port the Run starts but nothing is sent; the input waits for a replay', async () => {
    const h = await service({ drive: false })
    await h.create()
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).run.kind).toBe('active')
    })
    await h.instance.close()
    expect((await read(h)).handed).toEqual([])
  })

  it('a busy Agent is retried with the same identity after the first delay of advance.retryDelaysMs', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    const answers: string[] = []
    const original = h.drive.invoke.bind(h.drive)
    let first = true
    h.drive.invoke = async input => {
      if (first) {
        first = false
        answers.push(input.operation)
        return fail({ kind: 'busy' as const })
      }
      answers.push(input.operation)
      return original(input)
    }
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(answers).toHaveLength(1)
    })
    expect((await read(h)).handed).toEqual([])
    h.clock.controls.advance(1000)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    expect(answers[1]).toBe(answers[0])
  })

  it('a startRun that answers unavailable is tried again after the first delay, from a fresh read', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    let refused = 0
    h.view.onCommit(async (input, next) => {
      if (input.command.kind === 'startRun' && refused === 0) {
        refused += 1
        return fail({
          kind: 'unavailable' as const,
          owner: 'session-history',
          diagnostic: 'the predecessor execution is not read through yet',
        })
      }
      return next()
    })
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(refused).toBe(1)
    })
    expect((await read(h)).run.kind).not.toBe('active')
    h.clock.controls.advance(1000)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
  })

  it('a run adopts what the adoption source names when it starts, and the session records that adoption once', async () => {
    const h = await service()
    await h.create()
    const pinned = (await read(h)).definition.adopted
    const newer = { ...pinned, digest: 'sha256:newer' }
    const asked: string[] = []
    h.dependencies.evidence.runAdoption = async (access, input) => {
      asked.push(`${access.session}/${input.run}/${input.work.definition.adopted.digest}`)
      return { ok: { kind: 'adopt' as const, candidate: newer } }
    }
    await h.accept('input-1')
    await vi.waitFor(async () => {
      const work = await read(h)
      expect(work.run.kind).toBe('active')
      expect(work.definition.adopted).toEqual(newer)
      expect(work.run.kind === 'active' && work.run.adoption).toEqual(newer)
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(`/${pinned.digest}`)
  })

  it('a run starts on the definition the session stands at when the new one cannot be used, and notes why once', async () => {
    const h = await service()
    await h.create()
    const pinned = (await read(h)).definition.adopted
    h.dependencies.evidence.runAdoption = async () => ({
      ok: { kind: 'keep' as const, reason: 'the new version is refused' },
    })
    await h.accept('input-1')
    await vi.waitFor(async () => {
      const work = await read(h)
      expect(work.run.kind).toBe('active')
      expect(work.run.kind === 'active' && work.run.adoption).toEqual(pinned)
    })
    expect(await historyOf(h, ['session.adoption-noted'])).toEqual([
      {
        kind: 'session.adoption-noted',
        value: { note: { kind: 'kept', reason: 'the new version is refused' } },
      },
    ])
  })

  it('a run with no usable adoption does not start, keeps its input, and notes what it waits for once however often it is asked', async () => {
    const h = await service()
    await h.create()
    let asked = 0
    h.dependencies.evidence.runAdoption = async () => {
      asked += 1
      return { ok: { kind: 'none' as const, reason: 'no definition is named reviewer' } }
    }
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect(await historyOf(h, ['session.adoption-noted'])).toHaveLength(1)
    })
    await h.accept('input-2')
    await vi.waitFor(() => expect(asked).toBe(2))
    await vi.waitFor(async () => expect((await read(h)).pending).toEqual(['input-1', 'input-2']))
    await new Promise(resolve => setTimeout(resolve, 50))
    const work = await read(h)
    expect(work.run.kind).not.toBe('active')
    expect(await historyOf(h, ['session.adoption-noted'])).toEqual([
      {
        kind: 'session.adoption-noted',
        value: { note: { kind: 'waiting', reason: 'no definition is named reviewer' } },
      },
    ])
  })

  it('a run does not start while the adoption source cannot say what it adopts; the input stays pending', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    let asked = 0
    h.dependencies.evidence.runAdoption = async () => {
      asked += 1
      return fail({ kind: 'unavailable' as const, owner: 'adoption', diagnostic: 'not held' })
    }
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(asked).toBe(1)
    })
    h.clock.controls.advance(1000)
    await vi.waitFor(() => {
      expect(
        h
          .diagnostics()
          .some(item => item.step === 'startRun' && item.reason === 'retries-exhausted'),
      ).toBe(true)
    })
    expect(asked).toBe(2)
    const work = await read(h)
    expect(work.pending).toEqual(['input-1'])
    expect(work.run.kind).not.toBe('active')
  })

  it('a startRun that keeps answering unavailable stops after the configured delays and reports it', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    let refused = 0
    h.view.onCommit(async (input, next) => {
      if (input.command.kind !== 'startRun') return next()
      refused += 1
      return fail({ kind: 'unavailable' as const, owner: 'session-history', diagnostic: 'not yet' })
    })
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(refused).toBe(1)
    })
    h.clock.controls.advance(1000)
    await vi.waitFor(() => {
      expect(refused).toBe(2)
    })
    await vi.waitFor(() => {
      expect(h.diagnostics()).toContainEqual(
        expect.objectContaining({
          step: 'startRun',
          reason: 'retries-exhausted',
          failure: { kind: 'unavailable', owner: 'session-history', diagnostic: 'not yet' },
        }),
      )
    })
    h.clock.controls.advance(60_000)
    expect(refused).toBe(2)
    expect((await read(h)).pending).toEqual(['input-1'])
  })

  it('a first input that the message admission refuses closes the Run as failed (PM-02)', async () => {
    const h = await service()
    await h.create()
    h.drive.invoke = input =>
      Promise.resolve(
        fail({
          kind: 'invalid' as const,
          input: input.initial[0],
          reason: 'refused',
          rejection: evidence('agent/refused'),
        }),
      )
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).run.kind).toBe('terminal')
    })
    const snapshot = await read(h)
    if (snapshot.run.kind !== 'terminal') throw new Error('no terminal')
    expect(snapshot.run.terminal.outcome).toBe('failed')
  })

  it('a drive refusal closes the Run as failed, rejects the first input with drive-refused and does not replay it', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    let invoked = 0
    h.drive.invoke = () => {
      invoked += 1
      return Promise.resolve(
        fail({
          kind: 'refused' as const,
          failure: 'invalid' as const,
          field: 'storage',
          reason: 'command_limit',
        }),
      )
    }
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).run.kind).toBe('terminal')
    })
    const snapshot = await read(h)
    if (snapshot.run.kind !== 'terminal') throw new Error('no terminal')
    expect(snapshot.run.terminal.outcome).toBe('failed')
    expect(snapshot.pending).toEqual([])

    const entries = await historyOf(h, ['intake.handed-over', 'run.terminal'])
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'intake.handed-over',
        value: expect.objectContaining({
          input: 'input-1',
          result: expect.objectContaining({ kind: 'rejected', reason: 'drive-refused' }),
        }),
      }),
      expect.objectContaining({ kind: 'run.terminal' }),
    ])
    const terminal = entries[1]?.value as { cause: { record: string } | null } | undefined
    const cause = terminal?.cause?.record
    expect(cause).toEqual(expect.stringContaining('invalid'))
    expect(cause).toEqual(expect.stringContaining('storage'))
    expect(cause).toEqual(expect.stringContaining('command_limit'))

    h.clock.controls.advance(1000)
    await new Promise(resolve => setImmediate(resolve))
    expect(invoked).toBe(1)
  })

  it.each([
    ['unavailable', { kind: 'unavailable' as const, diagnostic: 'down' }],
    ['busy', { kind: 'busy' as const }],
  ])('an invoke answered %s is replayed and the Run is not closed', async (_name, failure) => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1000] } } })
    await h.create()
    let invoked = 0
    const original = h.drive.invoke.bind(h.drive)
    h.drive.invoke = input => {
      invoked += 1
      return invoked === 1 ? Promise.resolve(fail(failure)) : original(input)
    }
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(invoked).toBe(1)
    })
    expect((await read(h)).run.kind).toBe('active')
    h.clock.controls.advance(1000)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    expect(invoked).toBe(2)
  })

  it('a Run that began with a new set of residents and reached no drive is invoked at the next trigger', async () => {
    const h = await service({ policy: { advance: { retryDelaysMs: [1] } } })
    await h.create()
    const { adopted } = (await read(h)).definition
    h.dependencies.evidence.runAdoption = async () => ({
      ok: {
        kind: 'adopt' as const,
        candidate: adopted,
        residentAdoption: { residents: [], keys: [] },
      },
    })
    const invoke = h.drive.invoke.bind(h.drive)
    let down = true
    let invoked = 0
    h.drive.invoke = input => {
      invoked += 1
      return down
        ? Promise.resolve(fail({ kind: 'unavailable' as const, diagnostic: 'down' }))
        : invoke(input)
    }
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(invoked).toBe(1)
    })
    h.clock.controls.advance(1)
    await vi.waitFor(() => {
      expect(invoked).toBe(2)
    })
    const began = (await read(h)).run
    if (began.kind !== 'active') throw new Error('no Run began')
    down = false
    await h.accept('input-2')
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toContain('input-1')
    })
    expect((await read(h)).run).toMatchObject({ kind: 'active', run: began.run })
  })

  it('a bounded close whose read revision went stale reads again and still closes the Run (PM-02)', async () => {
    const h = await service()
    await h.create()
    h.drive.invoke = input =>
      Promise.resolve(
        fail({
          kind: 'invalid' as const,
          input: input.initial[0],
          reason: 'refused',
          rejection: evidence('agent/refused'),
        }),
      )
    let moved = false
    h.view.onCommit(async (input, next) => {
      if (input.command.kind === 'finishRun' && !moved) {
        moved = true
        await h.accept('input-2')
      }
      return next()
    })
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).run.kind).toBe('terminal')
    })
    expect(moved).toBe(true)
    const snapshot = await read(h)
    if (snapshot.run.kind !== 'terminal') throw new Error('no terminal')
    expect(snapshot.run.terminal.outcome).toBe('failed')
  })
})

describe('an unknown commit is resolved with the same identity', () => {
  it('a startRun whose answer was lost is found committed, recalled, and the Run is invoked', async () => {
    const h = await service({
      policy: { pendingResolution: { retryIntervalMs: 500, maxAttempts: 3 } },
    })
    await h.create()
    let lost = false
    h.view.onCommit(async (input, next) => {
      const answer = await next()
      if (input.command.kind === 'startRun' && !lost) {
        lost = true
        return fail({ kind: 'commit-unknown' as const, operation: input.command.input.operation })
      }
      return answer
    })
    await h.accept('input-1')
    await vi.waitFor(async () => {
      expect((await read(h)).run.kind).toBe('active')
    })
    expect((await read(h)).handed).toEqual([])
    h.clock.controls.advance(500)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    const starts = h.view
      .calls()
      .filter(call => call.method === 'commit' && call.bound === 'startRun')
    expect(starts).toHaveLength(2)
  })

  it('an operation that stays unknown is said once when the asking stops, not again on a later round', async () => {
    const h = await service({
      policy: { pendingResolution: { retryIntervalMs: 100, maxAttempts: 3 } },
    })
    await h.create()
    h.view.onCommit(async (input, next) =>
      input.command.kind === 'startRun'
        ? fail({ kind: 'commit-unknown' as const, operation: input.command.input.operation })
        : next(),
    )
    const said = () => h.diagnostics().filter(item => item.step === 'resolve')
    const asked = () => h.view.calls().filter(call => call.method === 'queryOperation').length
    const askedThrice = async () => {
      const before = asked()
      for (let made = 1; made <= 3; made += 1) {
        await turn()
        h.clock.controls.advance(100)
        await vi.waitFor(() => expect(asked()).toBe(before + made))
      }
      await turn()
    }
    await h.accept('input-1')
    await turn()
    expect(said()).toEqual([])
    await askedThrice()
    expect(said()).toMatchObject([{ owner: 'C2', run: null, reason: 'still-owed' }])

    await succeeded(await h.instance.maintain(TENANT_A), 'maintain').release()
    await askedThrice()
    expect(said()).toHaveLength(1)
  })
})

describe('the advance trigger from a notice of another process, and the recovery scan after a restart', () => {
  it('a commit notice with an accepted input wakes S1', async () => {
    const h = await service()
    await h.create()
    await acceptDirectly(h, 'input-1')
    const before = await read(h)
    h.instance.committed({
      tenant: TENANT_A,
      session: h.access().session,
      revision: before.revision,
      source: before.source,
      kinds: ['intake.routed'],
    })
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
  })

  it('a notice without an advance kind wakes nothing', async () => {
    const h = await service()
    await h.create()
    await acceptDirectly(h, 'input-1')
    const before = await read(h)
    const asked = h.workPrincipals.controls.asked().length
    h.instance.committed({
      tenant: TENANT_A,
      session: h.access().session,
      revision: before.revision,
      source: before.source,
      kinds: ['session.modes-changed'],
    })
    await new Promise(resolve => setImmediate(resolve))
    expect(h.workPrincipals.controls.asked().length).toBe(asked)
  })

  it('maintain starts one scanner per tenant; its startup scan hands a session with pending inputs to S1', async () => {
    const h = await service()
    await h.create()
    await acceptDirectly(h, 'input-1')
    const handle = succeeded(await h.instance.maintain(TENANT_A), 'maintain')
    const again = succeeded(await h.instance.maintain(TENANT_A), 'maintain again')
    expect(again).toBe(handle)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    await handle.release()
  })

  it('without the public port the startup scan does not finish and is tried again after the first delay', async () => {
    const h = await service()
    await h.create()
    await acceptDirectly(h, 'input-1')
    h.setDirectory(false)
    const handle = succeeded(await h.instance.maintain(TENANT_A), 'maintain')
    await turn()
    expect((await read(h)).handed).toEqual([])
    h.setDirectory(true)
    h.clock.controls.advance(1000)
    await vi.waitFor(async () => {
      expect((await read(h)).handed).toEqual(['input-1'])
    })
    await handle.release()
  })
})

describe('the receipt of a hand-over is offered once (Session SPEC: an interleaving two commits are allowed, not an omission)', () => {
  it('a receipt the session cannot take for now is not offered again, and the input is not sent to the Agent a second time', async () => {
    const h = await service()
    await h.create()
    const offered: string[] = []
    const invoked: unknown[] = []
    const invoke = h.drive.invoke.bind(h.drive)
    h.drive.invoke = input => {
      invoked.push(input)
      return invoke(input)
    }
    h.view.onCommit(async (input, next) => {
      const { command } = input
      if (command.kind !== 'receive' || command.input.fact.kind !== 'input-handover') return next()
      offered.push(command.input.operation)
      return fail({
        kind: 'unavailable' as const,
        owner: 'session-history',
        diagnostic:
          'history.prefix.run/execution.committedConsequences: required original material is missing',
      })
    })
    await h.accept('input-1')
    await vi.waitFor(() => {
      expect(offered).toHaveLength(1)
    })
    const now = await read(h)
    h.instance.committed({
      tenant: TENANT_A,
      session: h.access().session,
      revision: now.revision,
      source: now.source,
      kinds: ['intake.routed'],
    })
    for (let turns = 0; turns < 10; turns += 1) await turn()
    expect(offered).toHaveLength(1)
    expect(invoked).toHaveLength(1)
  })
})
