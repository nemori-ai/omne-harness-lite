import { expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { toolsCapabilityOf, type ToolInvokeOutcome } from '@omne-harness/tool-contract'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { createLocalToolForwarding } from '@omne-harness/tool-host-local'
import { SUSPENDED_NOTE } from '../src/tool-forwarding.ts'
import { forwardingConsumer } from '../src/invocation-forwarding.ts'
import { forwardingFixture } from './forwarding-values.ts'

const scope = (signal = new AbortController().signal): ToolExecutionScope => ({
  limits: {
    authorBufferBytes: 1024,
    authorBufferItems: 4,
    authorWaitHistoryBytes: 1024,
    authorWaitHistoryItems: 4,
  },
  context: {
    mode: 'managed',
    signal,
    body: {
      begin: async () => fail({ kind: 'unavailable', operation: 'begin', reason: 'unused' }),
      append: async () => fail({ kind: 'unavailable', operation: 'append', reason: 'unused' }),
      seal: async () => fail({ kind: 'unavailable', operation: 'seal', reason: 'unused' }),
      inspect: async () => fail({ kind: 'unavailable', operation: 'inspect', reason: 'unused' }),
    },
    emit: async () => fail({ kind: 'closed', reason: 'unused' }),
    wait: async () => fail({ kind: 'closed', reason: 'unused' }),
  },
  finish: async () => succeed(undefined),
})
it('returns within the attempt budget, closes its attachment, and drains a late admission without stopping it', async () => {
  const f = await forwardingFixture()
  const delayed = Promise.withResolvers<ToolInvokeOutcome>()
  let invoked = 0
  const provider = createLocalToolForwarding({
    attemptMs: 10,
    runtime: () => undefined,
    catalog: () => undefined,
    reader: () => undefined,
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async () => {
        invoked++
        return delayed.promise
      },
    }),
  })
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.execute(f.intent)).toEqual({
    kind: 'association-unknown',
    parent: f.reference,
  })
  expect(invoked).toBe(1)
  await attached.finish('returned')
  expect(toolsCapabilityOf(attached.context)).toBeUndefined()
  expect(await capability.execute(f.intent)).toMatchObject({ kind: 'rejected' })
  let drained = false
  const closing = provider.close().then(result => {
    drained = true
    return result
  })
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(drained).toBe(false)
  delayed.resolve({ kind: 'commit-unknown', reference: f.reference })
  await expect(closing).resolves.toEqual({ pending: 0, unknown: 1 })
  expect(invoked).toBe(1)
})
it('aborting during accepted target preparation ends only the author wait and drains the original work', async () => {
  const f = await forwardingFixture()
  const gate = Promise.withResolvers<void>(),
    entered = Promise.withResolvers<void>()
  let invoked = 0
  const abort = new AbortController()
  const provider = createLocalToolForwarding({
    attemptMs: 250,
    runtime: () => undefined,
    catalog: () => undefined,
    reader: () => undefined,
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => {
      entered.resolve()
      await gate.promise
      return succeed(f.target)
    },
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async input => {
        expect(input.intent).toEqual(f.intent)
        invoked++
        return { kind: 'association-unknown' }
      },
    }),
  })
  const attached = provider.bind(f.parent, scope(abort.signal))
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  const supplied = { ...f.intent }
  const answer = capability.execute(supplied)
  await entered.promise
  supplied.name = 'retargeted-after-acceptance'
  abort.abort()
  await expect(answer).resolves.toEqual({ kind: 'association-unknown', parent: f.reference })
  await attached.finish('returned')
  let drained = false
  const closing = provider.close().then(value => {
    drained = true
    return value
  })
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(drained).toBe(false)
  gate.resolve()
  expect(await closing).toEqual({ pending: 0, unknown: 1 })
  expect(invoked).toBe(1)
})
it('reads the current catalog and returns a command-tool overview without asking for command usage', async () => {
  const f = await forwardingFixture()
  let usages = 0,
    profiles = 0
  const known = f.parent.request.availability
  const profile = {
    capabilities: { owner: 'consumer', record: 'profile', revision: '1', digest: 'sha256:profile' },
    conversion: null,
    attachmentAccess: {
      owner: 'consumer',
      record: 'attachments',
      revision: '1',
      digest: 'sha256:attachments',
    },
  }
  const asked: string[] = []
  const provider = createLocalToolForwarding({
    attemptMs: 20,
    runtime: () => undefined,
    forwarding: () => undefined,
    reader: () => undefined,
    consumer: async () => {
      profiles++
      return succeed(profile)
    },
    prepareTarget: async () => succeed(f.target),
    catalog: () => ({
      search: async input => {
        expect(input.consumer).toEqual(profile)
        asked.push(input.invocation)
        expect(input).not.toHaveProperty('programmable')
        return succeed({ entries: [{ ...known, resident: true }], next: null })
      },
      inspect: async () => succeed(known),
      inspectEach: async () => succeed([succeed(known)]),
      usage: async () => {
        usages++
        return fail({ kind: 'denied', action: 'usage' })
      },
    }),
  })
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.inspect({ name: 'Tools', command: null })).toEqual(
    succeed({ ...known, usage: null }),
  )
  expect(usages).toBe(0)
  expect(await capability.search({ query: 'tools', after: null, limit: 5 })).toMatchObject({
    ok: { entries: [{ resident: true }] },
  })
  expect(profiles).toBe(2)
  // TL-75: the condition of a search becomes the catalog's own filter for what a program can call.
  await capability.search({ query: 'tools', after: null, limit: 5, programmable: true })
  expect(asked).toEqual([f.parent.request.invocation.kind, 'programmatic'])
  expect(profiles).toBe(3)
  await attached.finish('returned')
  expect(await capability.search({ query: '', after: null, limit: 5 })).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  expect(profiles).toBe(3)
  await provider.close()
})
it('clears unknown responsibility using the original parent when another Tools call resumes it', async () => {
  const f = await forwardingFixture()
  let recovered = false
  const provider = createLocalToolForwarding({
    attemptMs: 100,
    runtime: () => undefined,
    catalog: () => undefined,
    reader: () => undefined,
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () =>
        recovered
          ? { kind: 'accepted', reference: f.reference, state: f.call.state, recovered: true }
          : { kind: 'association-unknown' },
      invoke: async () => ({ kind: 'commit-unknown', reference: f.reference }),
    }),
  })
  const first = provider.bind(f.parent, scope())
  const executing = toolsCapabilityOf(first.context)
  if (executing === undefined) throw new Error('missing attachment')
  expect(await executing.execute(f.intent)).toMatchObject({
    kind: 'pending',
    reason: 'commit-unknown',
  })
  await first.finish('returned')
  recovered = true
  const reading = provider.bind(
    {
      ...f.parent,
      request: {
        ...f.parent.request,
        consumer: { ...f.parent.request.consumer, position: 'reader-call' },
      },
    },
    scope(),
  )
  const reader = toolsCapabilityOf(reading.context)
  if (reader === undefined) throw new Error('missing attachment')
  const result = await reader.readResult({
    kind: 'forwarding',
    reference: f.reference,
    after: null,
  })
  expect(result).toMatchObject({
    content: [
      {
        kind: 'text',
        text: JSON.stringify({
          kind: 'pending',
          reference: f.reference,
          parent: f.reference,
          reason: 'waiting',
        }),
      },
    ],
  })
  await reading.finish('returned')
  expect(await provider.close()).toEqual({ pending: 0, unknown: 0 })
})

it('keeps a timed-out invocation lookup pending at the same target reference without forwarding', async () => {
  const f = await forwardingFixture()
  const lookup = Promise.withResolvers<void>()
  let resumed = 0
  const provider = createLocalToolForwarding({
    attemptMs: 10,
    runtime: () => ({
      queries: {
        lookup: async () => {
          await lookup.promise
          return fail({ kind: 'unavailable', dependency: 'test-lookup', diagnostic: 'offline' })
        },
      },
    }),
    catalog: () => undefined,
    reader: () => undefined,
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => {
        resumed++
        return { kind: 'association-unknown' }
      },
      invoke: async () => ({ kind: 'association-unknown' }),
    }),
  })
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  try {
    expect(
      await capability.readResult({ kind: 'invocation', reference: f.reference, after: null }),
    ).toMatchObject({
      content: [
        {
          kind: 'text',
          text: JSON.stringify({ kind: 'pending', reference: f.reference, reason: 'waiting' }),
        },
      ],
    })
    expect(resumed).toBe(0)
  } finally {
    lookup.resolve()
    await attached.finish('returned')
    await provider.close()
  }
})

it.each(['execute', 'forwarding-read'] as const)(
  'drains a late definite failure from %s and leaves nothing unknown: no target was handed over',
  async operation => {
    const f = await forwardingFixture()
    const gate = Promise.withResolvers<void>()
    let invoked = 0
    const provider = createLocalToolForwarding({
      attemptMs: 10,
      runtime: () => undefined,
      catalog: () => undefined,
      reader: () => undefined,
      consumer: async () => fail({ kind: 'denied', action: 'unused' }),
      prepareTarget: async () => {
        await gate.promise
        return fail({ kind: 'denied', action: 'admit' })
      },
      forwarding: () => ({
        received: async () => true,
        resume: async () => {
          if (operation === 'forwarding-read') {
            await gate.promise
            return { kind: 'rejected', failure: { kind: 'denied', action: 'admit' } }
          }
          return { kind: 'association-unknown' }
        },
        invoke: async () => {
          invoked++
          return { kind: 'association-unknown' }
        },
      }),
    })
    const attached = provider.bind(f.parent, scope())
    const capability = toolsCapabilityOf(attached.context)
    if (capability === undefined) throw new Error('missing attachment')
    try {
      if (operation === 'execute')
        expect(await capability.execute(f.intent)).toEqual({
          kind: 'association-unknown',
          parent: f.reference,
        })
      else
        expect(
          await capability.readResult({ kind: 'forwarding', reference: f.reference, after: null }),
        ).toMatchObject({
          content: [
            {
              kind: 'text',
              text: JSON.stringify({
                kind: 'association-unknown',
                parent: f.reference,
                note: 'Whether the target was taken cannot be told now. Read this slot again before you call it again.',
              }),
            },
          ],
        })
      await attached.finish('returned')
      let drained = false
      const closing = provider.close().then(value => {
        drained = true
        return value
      })
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(drained).toBe(false)
      gate.resolve()
      expect(await closing).toEqual({ pending: 0, unknown: 0 })
      expect(invoked).toBe(0)
      expect(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })).toEqual({
        ok: { kind: 'unresolved', ended: true },
      })
    } finally {
      gate.resolve()
      await attached.finish('returned')
      await provider.close()
    }
  },
)

// C102: an accepted target that settles within the attempt bound comes back as its result; one that does not stays pending.
it.each([
  ['settles after two looks', 2, 'completed'],
  ['never settles', Number.POSITIVE_INFINITY, 'pending'],
] as const)(
  'execute waits within attemptMs for a target that %s (SPEC execute, C102)',
  async (_label, running, kind) => {
    const f = await forwardingFixture()
    let looks = 0
    let presented = 0
    const provider = createLocalToolForwarding({
      attemptMs: 60,
      runtime: () => ({
        queries: {
          lookup: async () => {
            looks += 1
            const state = looks > running ? f.call.state : { ...f.call.state, phase: 'running' }
            return succeed({ kind: 'found', state })
          },
        },
      }),
      catalog: () => undefined,
      reader: () => ({
        present: async () => 'presented',
        read: async () => fail({ kind: 'unused' }),
      }),
      consumer: async () => fail({ kind: 'denied', action: 'unused' }),
      prepareTarget: async () => succeed(f.target),
      forwarding: () => ({
        received: async () => true,
        resume: async () => ({ kind: 'association-unknown' }),
        invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
        presented: () => {
          presented += 1
        },
      }),
    } as never)
    const attached = provider.bind(f.parent, scope())
    const capability = toolsCapabilityOf(attached.context)
    if (capability === undefined) throw new Error('missing attachment')
    const answer = await capability.execute(f.intent)
    expect(answer.kind).toBe(kind)
    if (kind === 'completed')
      expect(answer).toMatchObject({ reference: f.reference, value: 'presented' })
    else expect(answer).toMatchObject({ reference: f.reference, reason: 'waiting' })
    expect(looks).toBeGreaterThan(kind === 'completed' ? 2 : 1)
    // Only a result brought back lets the parent release its copy; a pending one keeps it for read_result.
    expect(presented).toBe(kind === 'completed' ? 1 : 0)
    await attached.finish('returned')
    await provider.close()
  },
)

// A look that cannot be made says nothing of the target; only a definite refusal does.
it.each([
  ['cannot be made at first', { kind: 'unavailable', dependency: 'd' }, 2, 'untold', 'completed'],
  ['cannot be made at all', { kind: 'unavailable', dependency: 'd' }, 1_000, 'untold', 'pending'],
  ['cannot be made at all, saved', { kind: 'unavailable' }, 1_000, 'received', 'pending'],
  ['is refused', { kind: 'denied', action: 'lookup' }, 1_000, 'untold', 'rejected'],
] as const)(
  'a look at an accepted target that %s: the parent goes on waiting, and only a definite refusal is answered as one',
  async (_, failure, times, left, kind) => {
    const f = await forwardingFixture()
    let looks = 0
    let undecided = 0
    const provider = createLocalToolForwarding({
      attemptMs: 60,
      runtime: () => ({
        queries: {
          lookup: async () =>
            (looks += 1) > times
              ? succeed({ kind: 'found', state: f.call.state })
              : { failure: { diagnostic: 'offline', ...failure } },
        },
      }),
      catalog: () => undefined,
      reader: () => ({ present: async () => 'presented' }),
      consumer: async () => fail({ kind: 'denied', action: 'unused' }),
      prepareTarget: async () => succeed(f.target),
      forwarding: () => ({
        received: async () => true,
        resume: async () => ({ kind: 'association-unknown' }),
        invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
        leave: async () => left,
        undecided: () => {
          undecided += 1
        },
      }),
    } as never)
    const attached = provider.bind(f.parent, scope())
    const answer = await toolsCapabilityOf(attached.context)!.execute(f.intent)
    expect(answer).toMatchObject(kind === 'pending' ? { kind, reason: 'waiting' } : { kind })
    expect(undecided).toBe(kind === 'pending' ? 1 : 0)
    await attached.finish('returned')
    await provider.close()
  },
)

it.each([
  ['has what it came to, and is not answered as done before that', 3, 'completed'],
  ['does not get it, and is answered as waited for', Number.POSITIVE_INFINITY, 'pending'],
] as const)(
  'a target that settled is looked at until the place it was forwarded from %s',
  async (_, savedAt, kind) => {
    const f = await forwardingFixture()
    const target = 'the-target' as never
    const consumer = forwardingConsumer(f.parent.call)
    const asked: unknown[] = []
    let presented = 0
    const provider = createLocalToolForwarding({
      attemptMs: 60,
      runtime: () => ({
        queries: {
          lookup: async () => {
            const delivery = { kind: 'pending', delivery: 'd', consumer }
            return succeed({ kind: 'found', state: { ...f.call.state, delivery } })
          },
        },
      }),
      catalog: () => undefined,
      reader: () => ({
        present: async () => ((presented += 1), 'presented'),
        read: async () => fail({ kind: 'unused' }),
      }),
      consumer: async () => fail({ kind: 'denied', action: 'unused' }),
      prepareTarget: async () => succeed(f.target),
      forwarding: () => ({
        resume: async () => ({ kind: 'association-unknown' }),
        invoke: async () => ({ kind: 'accepted', reference: target, state: f.call.state }),
        received: async (given: unknown) => asked.push(given) >= savedAt,
      }),
    } as never)
    const attached = provider.bind(f.parent, scope())
    const capability = toolsCapabilityOf(attached.context)
    if (capability === undefined) throw new Error('missing attachment')
    expect(await capability.execute(f.intent)).toMatchObject({ kind, reference: target })
    expect(presented).toBe(kind === 'completed' ? 1 : 0)
    expect(asked.length).toBeGreaterThanOrEqual(3)
    expect(asked[0]).toMatchObject({ consumer, reference: target, result: 'parent-result' })
    const read = await capability.readResult({ kind: 'invocation', reference: target, after: null })
    if (kind === 'pending')
      expect(read.content[0]).toMatchObject({ text: expect.stringContaining('waiting') })
    else expect(read).toBe('presented')
    await attached.finish('returned')
    await provider.close()
  },
)

it('a target that went to the background is answered as background at once, not looked at again until the bound (C102)', async () => {
  const f = await forwardingFixture()
  let looks = 0
  const provider = createLocalToolForwarding({
    attemptMs: 60,
    runtime: () => ({
      queries: {
        lookup: async () => {
          looks += 1
          const foreground = { kind: 'background' } as never
          return succeed({
            kind: 'found',
            state: { ...f.call.state, phase: 'running', foreground },
          })
        },
      },
    }),
    catalog: () => undefined,
    reader: () => ({
      present: async () => 'presented',
      read: async () => fail({ kind: 'unused' }),
    }),
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
    }),
  } as never)
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.execute(f.intent)).toMatchObject({
    kind: 'pending',
    reference: f.reference,
    reason: 'background',
  })
  expect(looks).toBe(1)
  await attached.finish('returned')
  await provider.close()
})

it('a target that settles between the last look and the bound is still brought back: at the bound it gets one more look (C102)', async () => {
  const f = await forwardingFixture()
  let settled = false
  let presented = 0
  setTimeout(() => (settled = true), 26)
  const provider = createLocalToolForwarding({
    attemptMs: 30,
    runtime: () => ({
      queries: {
        lookup: async () =>
          succeed({
            kind: 'found',
            state: settled ? f.call.state : { ...f.call.state, phase: 'running' },
          }),
      },
    }),
    catalog: () => undefined,
    reader: () => ({
      present: async () => 'presented',
      read: async () => fail({ kind: 'unused' }),
    }),
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
      presented: () => {
        presented += 1
      },
    }),
  } as never)
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.execute(f.intent)).toMatchObject({
    kind: 'completed',
    value: 'presented',
  })
  expect(presented).toBe(1)
  await attached.finish('returned')
  await provider.close()
})

it('a target waiting at a checkpoint is looked at until the bound and answered as suspended; a read of it says what it may wait for (#2092)', async () => {
  const f = await forwardingFixture()
  let looks = 0
  const provider = createLocalToolForwarding({
    attemptMs: 60,
    runtime: () => ({
      queries: {
        lookup: async () => {
          looks += 1
          return succeed({ kind: 'found', state: { ...f.call.state, phase: 'suspended' } })
        },
      },
    }),
    catalog: () => undefined,
    reader: () => ({
      present: async () => 'presented',
      read: async () => fail({ kind: 'unused' }),
    }),
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
      invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
    }),
  } as never)
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.execute(f.intent)).toMatchObject({
    kind: 'pending',
    reference: f.reference,
    reason: 'suspended',
  })
  expect(looks).toBeGreaterThan(1)
  const read = await capability.readResult({
    kind: 'invocation',
    reference: f.reference,
    after: null,
  })
  const text = read.content[0]?.kind === 'text' ? read.content[0].text : ''
  expect(JSON.parse(text)).toEqual({
    kind: 'pending',
    reference: f.reference,
    reason: 'suspended',
    note: SUSPENDED_NOTE,
  })
  await attached.finish('returned')
  await provider.close()
})

it('a target waiting at a checkpoint that settles within the bound, such as a task of the peer, is brought back as completed (#2099)', async () => {
  const f = await forwardingFixture()
  let looks = 0
  const provider = createLocalToolForwarding({
    attemptMs: 500,
    runtime: () => ({
      queries: {
        lookup: async () => {
          looks += 1
          return succeed({
            kind: 'found',
            state: looks < 3 ? { ...f.call.state, phase: 'suspended' } : f.call.state,
          })
        },
      },
    }),
    catalog: () => undefined,
    reader: () => ({
      present: async () => 'presented',
      read: async () => fail({ kind: 'unused' }),
    }),
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    forwarding: () => ({
      received: async () => true,
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
    }),
  } as never)
  const attached = provider.bind(f.parent, scope())
  const capability = toolsCapabilityOf(attached.context)
  if (capability === undefined) throw new Error('missing attachment')
  expect(await capability.execute(f.intent)).toMatchObject({
    kind: 'completed',
    value: 'presented',
  })
  expect(looks).toBe(3)
  await attached.finish('returned')
  await provider.close()
})

it.each([
  ['told', { kind: 'pending', reason: 'suspended', told: true }, 0],
  ['untold', { kind: 'pending', reason: 'suspended' }, 0],
  ['received', { kind: 'completed', value: 'presented' }, 1],
] as const)(
  'before it answers without the outcome a call says that it leaves; %s decides what it answers',
  async (left, answer, broughtBack) => {
    const f = await forwardingFixture()
    let saved = false
    let presented = 0
    const provider = createLocalToolForwarding({
      attemptMs: 20,
      runtime: () => ({
        queries: {
          lookup: async () =>
            succeed({
              kind: 'found',
              state: saved ? f.call.state : { ...f.call.state, phase: 'suspended' },
            }),
        },
      }),
      catalog: () => undefined,
      reader: () => ({
        present: async () => 'presented',
        read: async () => fail({ kind: 'unused' }),
      }),
      consumer: async () => fail({ kind: 'denied', action: 'unused' }),
      prepareTarget: async () => succeed(f.target),
      forwarding: () => ({
        received: async () => true,
        resume: async () => ({ kind: 'association-unknown' }),
        invoke: async () => ({ kind: 'accepted', reference: f.reference, state: f.call.state }),
        presented: () => {
          presented += 1
        },
        leave: async () => {
          saved = left === 'received'
          return left
        },
      }),
    } as never)
    const attached = provider.bind(f.parent, scope())
    const capability = toolsCapabilityOf(attached.context)
    if (capability === undefined) throw new Error('missing attachment')
    const got = await capability.execute(f.intent)
    expect(got).toMatchObject(answer)
    expect('told' in got).toBe(left === 'told')
    expect(presented).toBe(broughtBack)
    await attached.finish('returned')
    await provider.close()
  },
)

it.each([
  ['a program is waited for past the bound, until it ends', true, 'completed'],
  ['any other target goes on without it after the bound', false, 'pending'],
] as const)('%s', async (_, isProgram, kind) => {
  const f = await forwardingFixture()
  const began = Date.now()
  const {
    result: _result,
    terminal: _terminal,
    ...state
  } = f.call.state as Extract<typeof f.call.state, { phase: 'settled' }>
  const note = 'It goes the cheap way.'
  const running = {
    ...state,
    label: { ...state.label, note },
    phase: 'running',
    relation: 'foreground',
    foreground: null,
  }
  const value = { content: [], data: { kind: 'none' }, original: { kind: 'none' }, attachments: [] }
  const provider = createLocalToolForwarding({
    attemptMs: 30,
    runtime: () => ({
      queries: {
        lookup: async () =>
          succeed({
            kind: 'found',
            state: Date.now() - began > 300 ? f.call.state : running,
          } as never),
      },
    }),
    catalog: () => undefined,
    reader: () => ({ present: async () => value, read: async () => value }) as never,
    consumer: async () => fail({ kind: 'denied', action: 'unused' }),
    prepareTarget: async () => succeed(f.target),
    isProgram: intent => isProgram && intent.name === f.intent.name,
    forwarding: () => ({
      received: async () => true,
      leave: async () => 'told',
      resume: async () => ({ kind: 'association-unknown' }),
      invoke: async () => ({
        kind: 'accepted',
        reference: f.reference,
        state: running as never,
        recovered: false,
      }),
    }),
  })
  const attached = provider.bind(f.parent, scope())
  const answer = await toolsCapabilityOf(attached.context)?.execute(f.intent)
  expect(answer).toMatchObject({ kind, ...(kind === 'pending' ? { told: true, note } : {}) })
  await attached.finish('returned')
  await provider.close()
})
