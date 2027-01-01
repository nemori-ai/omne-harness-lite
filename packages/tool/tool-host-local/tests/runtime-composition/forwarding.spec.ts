import { describe, expect, it, vi } from 'vitest'
import {
  encodeToolInvocationRef,
  resolveToolInvocationRef,
  toolsCapabilityOf,
  type ToolCallId,
  type ToolInvocationRef,
  type ToolOperationId,
} from '@omne-harness/tool-contract'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { forwardingConsumer, sourceDomain } from '../../src/invocation-forwarding.ts'
import { createLocalTextResults } from '../../src/text-results.ts'
import { accepted, fixture, unbox } from './fixture.ts'

it('forwards through the real executor binding at resource concurrency one and retires both calls', async () => {
  const world = await fixture(async () => 'retained-payload', undefined, 2, true)
  try {
    for (let i = 0; i < 4; i++) {
      const parent = accepted(await world.api.invoke(world.forwardInvocation(`parent-${i}`)))
      await world.settledState(parent)
      const answer = world.forwarded[i]
      expect(answer).toMatchObject({ kind: 'pending', parent })
      if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
      await world.settledState(answer.reference)
      expect(world.launches()).toBe(i + 1)
      await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
      expect(world.plugins.diagnostics().executor?.pacedDeliveries).toBe(0)
      const resumed = await world.plugins.forwarding()?.resume(world.query(parent))
      expect(resumed?.kind).toBe('accepted')
      expect(world.launches()).toBe(i + 1)
      const found = unbox(await world.api.queries.lookup(world.query(answer.reference)))
      expect(found).toMatchObject({ kind: 'found', state: { delivery: { kind: 'released' } } })
      if (found.kind !== 'found' || found.state.phase !== 'settled')
        throw new Error('settled target required')
      const page = await world.plugins.forwardedResult({
        ...world.query(answer.reference),
        result: found.state.result,
        after: null,
      })
      expect(page).toMatchObject({ ok: { result: found.state.result, next: null } })
      expect(page).toMatchObject({
        ok: { value: { content: [{ kind: 'text', text: 'retained-payload' }] } },
      })
      await expect(
        world.api.queries.readResult({
          ...world.query(answer.reference),
          result: found.state.result,
          after: null,
        }),
      ).resolves.toMatchObject({ failure: { kind: 'not-found', reason: 'released' } })
    }
  } finally {
    await world.close()
  }
})

it('a target that ends after its parent answered is told once, and only then the delivery of its result is over', async () => {
  const world = await fixture(async () => 'came later', undefined, 2, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('late')))
    await world.settledState(parent)
    const [answer] = world.forwarded
    if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
    expect(answer.told).toBe(true)
    await world.settledState(answer.reference)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    expect(world.outcomes).toHaveLength(1)
    expect(world.outcomes[0]).toMatchObject({
      principal: 'alice',
      wake: true,
      content: [{ text: 'came later' }],
    })
  } finally {
    await world.close()
  }
})

it('reports unavailable at host capacity one without running a target effect', async () => {
  const world = await fixture(undefined, undefined, 1, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('capacity-one')))
    await world.settledState(parent)
    expect(world.forwarded).toMatchObject([
      { kind: 'rejected', failure: { kind: 'unavailable', dependency: 'tool-executor' } },
    ])
    expect(world.launches()).toBe(0)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
  } finally {
    await world.close()
  }
})

it('does not run a forwarded target that leaves the current view after preparation', async () => {
  let targetChecks = 0
  const world = await fixture(undefined, undefined, 2, true, {
    qualify: async ({ request }) => {
      if (request.availability.definition.name === 'Tools') return { kind: 'allowed' }
      targetChecks++
      return targetChecks < 3
        ? { kind: 'allowed' }
        : { kind: 'denied', reason: 'target-not-included' }
    },
  })
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('policy-target')))
    await world.settledState(parent)
    const answer = world.forwarded[0]
    if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
    await world.settledState(answer.reference)
    expect(targetChecks).toBeGreaterThanOrEqual(3)
    expect(world.launches()).toBe(0)
    expect(unbox(await world.api.queries.lookup(world.query(answer.reference)))).toMatchObject({
      kind: 'found',
      state: { execution: { kind: 'not-started' } },
    })
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
  } finally {
    await world.close()
  }
})

it('a target that was taken while its answer was late goes on: the parent says it runs, and its outcome is told', async () => {
  const ends = Promise.withResolvers<string>()
  const gate = Promise.withResolvers<void>()
  const world = await fixture(() => ends.promise, undefined, 2, true)
  world.answering.held = () => gate.promise
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('late-answer')))
    await world.settledState(parent)
    const [answer] = world.forwarded
    expect(answer).toMatchObject({ kind: 'pending', parent, told: true })
    if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
    ends.resolve('came later')
    await world.settledState(answer.reference)
    await expect.poll(() => world.outcomes.length).toBe(1)
    expect(world.outcomes[0]).toMatchObject({ wake: true })
    gate.resolve()
    expect(await world.forwarding.close()).toEqual({ pending: 0, unknown: 0 })
    expect(world.launches()).toBe(1)
  } finally {
    ends.resolve('')
    gate.resolve()
    await world.close()
  }
})

it.each([
  ['once', 1],
  ['at all', Number.POSITIVE_INFINITY],
] as const)(
  'a target that was taken and cannot be looked at %s is not refused: the parent says it runs, and its outcome is told',
  async (_, away) => {
    const ends = Promise.withResolvers<string>()
    const world = await fixture(() => ends.promise, undefined, 2, true)
    world.looking.away = away
    try {
      const parent = accepted(await world.api.invoke(world.forwardInvocation('unseen')))
      await world.settledState(parent)
      const [answer] = world.forwarded
      expect(answer).toMatchObject({ kind: 'pending', parent, reason: 'waiting', told: true })
      if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
      ends.resolve('came later')
      await world.settledState(answer.reference)
      await expect.poll(() => world.outcomes.length).toBe(1)
      expect(world.launches()).toBe(1)
    } finally {
      ends.resolve('')
      await world.close()
    }
  },
)

it('a target that was not taken within the attempt never runs: the parent says so, and so does every later read', async () => {
  const entered = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const world = await fixture(undefined, undefined, 2, true, undefined, async () => {
    entered.resolve()
    await gate.promise
  })
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('slow-preparation')))
    await entered.promise
    await world.settledState(parent)
    expect(world.forwarded).toEqual([{ kind: 'not-executed', parent }])
    let drained = false
    const closing = world.forwarding.close().then(value => {
      drained = true
      return value
    })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(drained).toBe(false)
    gate.resolve()
    expect(await closing).toEqual({ pending: 0, unknown: 0 })
    for (let read = 0; read < 2; read++)
      expect(await world.plugins.forwarding()?.resume(world.query(parent))).toEqual({
        kind: 'not-executed',
      })
    expect(world.launches()).toBe(0)
  } finally {
    gate.resolve()
    await world.close()
  }
})

const slotOf = (domain: { kind: string; key?: string }, parent: string) =>
  domain.kind === 'host' &&
  domain.key?.startsWith('source@') === true &&
  !domain.key.includes(parent)

it('a source that cannot be read at first is asked again with the same intent: the target runs once', async () => {
  const world = await fixture(undefined, undefined, 2, true)
  const { readRecord } = world.store
  let away = 2
  try {
    const invoked = await world.api.invoke(world.forwardInvocation('source-away'))
    const parent = accepted(invoked)
    const { call } = unbox(resolveToolInvocationRef(parent, world.tenantA))
    world.store.readRecord = async (domain, key) =>
      slotOf(domain, call) && away-- > 0
        ? { kind: 'unavailable', diagnostic: 'offline' }
        : readRecord(domain, key)
    await world.settledState(parent)
    const [answer] = world.forwarded
    expect(answer).toMatchObject({ kind: 'pending', parent, told: true })
    if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
    await world.settledState(answer.reference)
    expect(world.launches()).toBe(1)
  } finally {
    world.store.readRecord = readRecord
    await world.close()
  }
})

it('while neither can be written the parent is not sure, and what it owes is done with its last step', async () => {
  const gate = Promise.withResolvers<void>()
  const world = await fixture(undefined, undefined, 2, true, undefined, () => gate.promise)
  const { commit } = world.store
  let isAway = true
  const written: string[] = []
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('store-away')))
    const { call } = unbox(resolveToolInvocationRef(parent, world.tenantA))
    world.store.commit = async input => {
      if (!slotOf(input.domain, call)) return commit(input)
      if (isAway) return { kind: 'unavailable', diagnostic: 'offline' }
      const outcome = await commit(input)
      written.push(outcome.kind)
      return outcome
    }
    await world.settledState(parent)
    expect(world.forwarded).toEqual([{ kind: 'association-unknown', parent }])
    isAway = false
    // The slot is closed before the target gets to it: the first to write holds.
    await expect.poll(() => written, { timeout: 4_000 }).toHaveLength(1)
    gate.resolve()
    expect(await world.forwarding.close()).toEqual({ pending: 0, unknown: 0 })
    expect(world.launches()).toBe(0)
    expect(await world.plugins.forwarding()?.resume(world.query(parent))).toEqual({
      kind: 'not-executed',
    })
  } finally {
    gate.resolve()
    world.store.commit = commit
    await world.close()
  }
})

it.each([
  ['answers unknown', 'reads', async () => ({ kind: 'unknown', diagnostic: 'offline' }) as const],
  [
    'answers unknown',
    'reads nothing',
    async () => ({ kind: 'unknown', diagnostic: 'offline' }) as const,
  ],
  ['throws', 'reads nothing', async () => Promise.reject(new Error('offline'))],
] as const)(
  'a registration that %s and was never written is no debt of the host once its place is sealed, whoever %s',
  async (_, then, away) => {
    const world = await fixture(undefined, undefined, 2, true)
    const { commit } = world.store
    let isAway = true
    try {
      const parent = accepted(await world.api.invoke(world.forwardInvocation('not-written')))
      const { call } = unbox(resolveToolInvocationRef(parent, world.tenantA))
      world.store.commit = async input =>
        isAway && slotOf(input.domain, call) ? away() : commit(input)
      await world.settledState(parent)
      expect(world.forwarded).toMatchObject([{ kind: 'pending', reason: 'commit-unknown' }])
      isAway = false
      if (then === 'reads')
        expect(await world.plugins.forwarding()?.resume(world.query(parent))).toEqual({
          kind: 'not-executed',
        })
      else await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
      expect(await world.forwarding.close()).toEqual({ pending: 0, unknown: 0 })
      expect(world.launches()).toBe(0)
    } finally {
      world.store.commit = commit
      await world.close()
    }
  },
)

it('a registration whose place cannot be asked for stays a debt of the host', async () => {
  const world = await fixture(undefined, undefined, 2, true)
  const { commit } = world.store
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('never-known')))
    const { call } = unbox(resolveToolInvocationRef(parent, world.tenantA))
    world.store.commit = async input =>
      slotOf(input.domain, call) ? { kind: 'unknown', diagnostic: 'offline' } : commit(input)
    await world.settledState(parent)
    expect(await world.forwarding.close()).toEqual({ pending: 0, unknown: 1 })
  } finally {
    world.store.commit = commit
    await world.close()
  }
})

it('what a parent brought back is still read by its reference once the parent is over: its answer may carry only a part of it', async () => {
  const world = await fixture(async () => 'brought back', undefined, 2, true)
  world.reading.reader = {
    present: async () => unbox(createLocalTextResults().text('the first page')),
    read: async () => unbox(createLocalTextResults().text('unused')),
  }
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('brought')))
    await world.settledState(parent)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    const [answer] = world.forwarded
    if (answer?.kind !== 'completed') throw new Error(JSON.stringify(answer))
    const { reference, result } = answer
    expect(
      await world.plugins.forwardedResult({ ...world.query(reference), result, after: null }),
    ).toMatchObject({ ok: { value: { content: [{ text: 'brought back' }] } } })
    expect(world.outcomes).toEqual([])
  } finally {
    await world.close()
  }
})

it('reads the saved forwarded result after rebuilding the runtime and refuses revoked access', async () => {
  const world = await fixture(async () => 'saved-across-rebuild', undefined, 2, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('retained')))
    await world.settledState(parent)
    const answer = world.forwarded[0]
    if (answer?.kind !== 'pending') throw new Error('pending target required')
    const state = await world.settledState(answer.reference)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    const request = { ...world.query(answer.reference), result: state.result, after: null }
    const reopened = await world.newExecutor()
    try {
      await expect(reopened.plugins.forwardedResult(request)).resolves.toMatchObject({
        ok: { value: { content: [{ text: 'saved-across-rebuild' }] } },
      })
      await expect(
        reopened.plugins.forwardedResult({ ...request, principal: 'mallory' }),
      ).resolves.toMatchObject({ failure: { kind: 'denied' } })
      world.revoke()
      await expect(reopened.plugins.forwardedResult(request)).resolves.toMatchObject({
        failure: { kind: 'denied' },
      })
    } finally {
      await reopened.close()
    }
  } finally {
    await world.close()
  }
})

it('refuses a changed forwarding payload even when its stored digest was left intact', async () => {
  const world = await fixture(async () => 'original-saved-value', undefined, 2, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('tampered')))
    await world.settledState(parent)
    const answer = world.forwarded[0]
    if (answer?.kind !== 'pending') throw new Error('pending target required')
    const state = await world.settledState(answer.reference)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    const parentCall = unbox(resolveToolInvocationRef(parent, world.tenantA)).call
    const domain = sourceDomain(world.tenantA, forwardingConsumer(parentCall))
    const read = await world.store.read(domain)
    if (read.kind !== 'complete') throw new Error('store required')
    const row = read.records.find(
      record =>
        record.kind === 'host' &&
        JSON.stringify(record.host.value).includes('original-saved-value'),
    )
    if (row?.kind !== 'host') throw new Error('saved copy required')
    const changed: unknown = JSON.parse(
      JSON.stringify(row.host.value).replace('original-saved-value', 'changed-saved-value'),
    )
    expect(
      (
        await world.store.commit({
          domain,
          expected: read.revision,
          revision: unbox(decodeToolRevision(String(BigInt(read.revision) + 1n))),
          writes: [
            { kind: 'put', record: { kind: 'host', host: { ...row.host, value: changed } } },
          ],
        })
      ).kind,
    ).toBe('committed')
    await expect(
      world.plugins.forwardedResult({
        ...world.query(answer.reference),
        result: state.result,
        after: null,
      }),
    ).resolves.toMatchObject({ failure: { kind: 'unavailable', dependency: 'forwarded-result' } })
  } finally {
    await world.close()
  }
})

it.each(['revoke', 'revoke-read', 'retire'] as const)(
  'refuses saved result disclosure when %s occurs during a store read',
  async change => {
    const world = await fixture(async () => 'private-saved-value', undefined, 2, true)
    const entered = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const read = world.store.readRecord
    const qualify = world.input.access.guard.qualify
    try {
      const parent = accepted(await world.api.invoke(world.forwardInvocation('withdrawal')))
      await world.settledState(parent)
      const answer = world.forwarded[0]
      if (answer?.kind !== 'pending') throw new Error('pending target required')
      const state = await world.settledState(answer.reference)
      await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
      world.store.readRecord = async (domain, key) => {
        const value = await read(domain, key)
        if (domain.kind === 'host' && domain.key.startsWith('source@')) {
          entered.resolve()
          await resume.promise
        }
        return value
      }
      const pending = world.plugins.forwardedResult({
        ...world.query(answer.reference),
        result: state.result,
        after: null,
      })
      await entered.promise
      if (change === 'revoke') world.revoke()
      else if (change === 'revoke-read')
        world.input.access.guard.qualify = async () => ({
          kind: 'denied',
          reason: 'read revoked',
        })
      else await world.plugins.close()
      resume.resolve()
      await expect(pending).resolves.toMatchObject({
        failure: { kind: change === 'retire' ? 'unavailable' : 'denied' },
      })
    } finally {
      resume.resolve()
      world.store.readRecord = read
      world.input.access.guard.qualify = qualify
      await world.close()
    }
  },
)

it('reads a forwarded result when unrelated source history prevents a full domain read', async () => {
  const world = await fixture(async () => 'exact-result', undefined, 2, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('keyed-read')))
    await world.settledState(parent)
    const target = world.forwarded[0]
    if (target?.kind !== 'pending') throw new Error(JSON.stringify(target))
    await world.settledState(target.reference)
    const found = unbox(await world.api.queries.lookup(world.query(target.reference)))
    if (found.kind !== 'found' || found.state.phase !== 'settled')
      throw new Error('settled target required')
    const read = world.store.read.bind(world.store)
    const fullRead = vi.spyOn(world.store, 'read').mockImplementation(domain =>
      domain.kind === 'host' && domain.key.startsWith('source@')
        ? Promise.resolve({
            kind: 'unavailable',
            diagnostic: 'full source history exceeds budget',
          })
        : read(domain),
    )
    try {
      expect(
        await world.plugins.forwardedResult({
          ...world.query(target.reference),
          result: found.state.result,
          after: null,
        }),
      ).toMatchObject({ ok: { value: { content: [{ kind: 'text', text: 'exact-result' }] } } })
      expect(await world.plugins.forwarding()?.resume(world.query(parent))).toMatchObject({
        kind: 'accepted',
      })
      expect(world.launches()).toBe(1)
      expect(
        fullRead.mock.calls.filter(
          ([domain]) => domain.kind === 'host' && domain.key.startsWith('source@'),
        ),
      ).toHaveLength(0)
    } finally {
      fullRead.mockRestore()
    }
  } finally {
    await world.close()
  }
})

it('reads a forwarded result after the records of its parent were deleted, for the same subject only (#2099)', async () => {
  const world = await fixture(async () => 'outlives-its-parent', undefined, 2, true)
  try {
    const parent = accepted(await world.api.invoke(world.forwardInvocation('outlived')))
    await world.settledState(parent)
    const answer = world.forwarded[0]
    if (answer?.kind !== 'pending') throw new Error('pending target required')
    const state = await world.settledState(answer.reference)
    const call = resolveToolInvocationRef(parent, world.tenantA)
    if ('failure' in call) throw new Error('parent reference required')
    world.deleteCall(call.ok.call)
    const request = { ...world.query(answer.reference), result: state.result, after: null }
    await expect(world.plugins.forwardedResult(request)).resolves.toMatchObject({
      ok: { value: { content: [{ text: 'outlives-its-parent' }] } },
    })
    await expect(
      world.plugins.forwardedResult({ ...request, principal: 'mallory' }),
    ).resolves.toMatchObject({ failure: { kind: 'denied' } })
  } finally {
    await world.close()
  }
})

describe('a read of a call that has no records', () => {
  type World = Awaited<ReturnType<typeof fixture>>
  const NOWHERE = {
    call: 'call-of-nobody' as ToolCallId,
    admission: 'admit-of-nobody' as ToolOperationId,
  }

  const reading = async (
    world: World,
    kind: 'invocation' | 'forwarding',
    reference: ToolInvocationRef,
    principal = 'alice',
  ): Promise<unknown> => {
    const { request } = world.forwardInvocation('reads')
    const reader = { ...world.query(reference), principal, call: NOWHERE.call, request, start: {} }
    const { signal } = new AbortController()
    const context = { mode: 'managed', signal, wait: async () => undefined }
    const attached = world.forwarding.bind(reader as never, { context } as never)
    const tools = toolsCapabilityOf(attached.context)
    if (tools === undefined) throw new Error('no capability')
    const { content } = await tools.readResult({ kind, reference, after: null })
    const [block] = content
    if (block?.kind !== 'text') throw new Error('no text')
    return JSON.parse(block.text)
  }

  it.each(['invocation', 'forwarding'] as const)(
    'by %s says so, and what may have become of it; a call of another subject is answered the same',
    async kind => {
      const world = await fixture(async () => 'ended', undefined, 2, true)
      try {
        const parent = accepted(await world.api.invoke(world.forwardInvocation('kept')))
        await world.settledState(parent)
        const [answer] = world.forwarded
        if (answer?.kind !== 'pending') throw new Error(JSON.stringify(answer))
        await world.settledState(answer.reference)
        const nobody = unbox(encodeToolInvocationRef({ tenant: world.tenantA, ...NOWHERE }))
        const gone = await reading(world, kind, nobody)
        expect(gone).toMatchObject({
          kind: 'no-record',
          reference: nobody,
          note: expect.stringContaining('Do not make it again before that'),
        })
        const held = kind === 'invocation' ? answer.reference : parent
        const others = await reading(world, kind, held, 'mallory')
        expect(others).toEqual({ ...(gone as object), reference: held })
      } finally {
        await world.close()
      }
    },
  )

  it('that cannot be made is not told as no record', async () => {
    const world = await fixture(async () => 'ended', undefined, 2, true)
    const { read } = world.store
    try {
      world.store.read = async () => ({ kind: 'unavailable', diagnostic: 'offline' })
      const nobody = unbox(encodeToolInvocationRef({ tenant: world.tenantA, ...NOWHERE }))
      for (const kind of ['invocation', 'forwarding'] as const)
        expect(await reading(world, kind, nobody)).not.toMatchObject({ kind: 'no-record' })
    } finally {
      world.store.read = read
      await world.close()
    }
  })
})
