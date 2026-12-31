import { describe, expect, it } from 'vitest'
import {
  createAgentToolReceiver,
  createToolReceiverState,
  decodeAgentToolDeliveryMaterial,
  readToolDeliveryMaterial,
  type ToolReceiverDependencies,
  type ToolReceptionTarget,
} from '@omne-harness/agent'
import { createMemoryAgentJournal } from '@omne-harness/agent/testing'
import {
  decodeActionId,
  decodeAgentExecutionId,
  type Access,
  type ConsumerRef,
  type Material,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
  type ToolDelivery,
} from '@omne-harness/tool-contract'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import {
  runConformanceCase,
  toolResultReceiverConformance,
} from '@omne-harness/tool-contract/testing'
import { toolDeliveryMaterial, toolReceivedDraft } from '../src/tool-receiving-material.ts'
import { json, plain, object } from '../src/receiving-values.ts'
import {
  access,
  adoption,
  otherTenant,
  consumption,
  entriesOf,
  evidence,
  execution,
  instance,
  ok,
  operation,
  seedInput,
  viewWithEntries,
} from './journal-support.ts'

const consumer: ConsumerRef = {
  owner: 'agent',
  work: 'opaque-work',
  position: 'first',
  purpose: 'result',
}
const otherConsumer = { ...consumer, position: 'second' }
const signal = () => new AbortController().signal
const reference = (who: Access<string>, call: string) =>
  ok(
    encodeToolInvocationRef({
      tenant: who.tenant,
      call: ok(decodeToolCallId(call)),
      admission: ok(decodeToolOperationId(`${call}/admission`)),
    }),
  )

async function setup() {
  const journal = createMemoryAgentJournal<string>({ coordination: 'standalone' })
  const targets = new Map<string, ToolReceptionTarget>()
  for (const who of [access, otherTenant]) {
    const calls = ['call-0', 'call-1', 'call-over'].map(name => {
      const pending: ToolReceptionTarget['pending'] = {
        kind: 'tool',
        association: 'associated',
        purpose: 'action',
        reference: reference(who, name),
        acceptance: 'accepted',
        position: consumer,
        action: ok(decodeActionId(name)),
        consumption: consumption(name),
        fixed: evidence(name),
      }
      targets.set(pending.reference, {
        execution: execution(),
        instance: instance(),
        definition: adoption('definition'),
        pending,
      })
      return pending
    })
    journal.seed(seedInput({ ...who, execution: execution(), operation: operation('open'), calls }))
  }
  let allowed = true
  const qualifies = (who: Access<string>) =>
    allowed &&
    [access, otherTenant].some(
      item => item.principal === who.principal && item.tenant === who.tenant,
    )
  const dependencies: ToolReceiverDependencies<string> = {
    provider: journal.provider,
    access: {
      async check(input) {
        return qualifies(input.access)
          ? { kind: 'allowed', evidence: evidence('allowed') }
          : { kind: 'denied' }
      },
    },
    targets: {
      async resolve(input) {
        if (!qualifies(input.access))
          return { failure: { kind: 'denied', action: 'receive-result' } }
        const registered = [consumer, otherConsumer].some(
          item =>
            item.owner === input.consumer.owner &&
            item.work === input.consumer.work &&
            item.position === input.consumer.position &&
            item.purpose === input.consumer.purpose,
        )
        return { ok: registered ? (targets.get(input.reference) ?? null) : null }
      },
      async forExecution(input) {
        if (!qualifies(input.access) || input.execution !== execution())
          return { failure: { kind: 'denied', action: 'receive-result' } }
        return {
          ok: [...targets.values()].filter(
            target =>
              target.pending.reference === reference(input.access, 'call-0') ||
              target.pending.reference === reference(input.access, 'call-1') ||
              target.pending.reference === reference(input.access, 'call-over'),
          ),
        }
      },
    },
    capacity: () => ({ records: 2, bytes: 1000000, attachments: 10, inFlight: 2 }),
  }
  const state = createToolReceiverState<string>()
  const receiver = ok(createAgentToolReceiver(dependencies, state))
  const delivery: ToolDelivery<ContentBlock> = {
    kind: 'result',
    key: {
      kind: 'result',
      producer: 'tool',
      reference: reference(access, 'call-1'),
      result: ok(decodeToolResultVersion('result-1')),
    },
    consumer,
    delivery: ok(decodeToolDeliveryId('delivery-1')),
    relation: 'original',
    terminal: { kind: 'completed' },
    actualTerminal: null,
    effect: { kind: 'occurred', evidence: evidence('effect') },
    source: evidence('result'),
    value: { content: [], data: { kind: 'none' }, original: { kind: 'none' }, attachments: [] },
    account: null,
  }
  return {
    journal,
    targets,
    dependencies,
    state,
    receiver,
    delivery,
    access,
    otherAccess: otherTenant,
    strangerAccess: { ...access, principal: 'stranger' },
    consumer,
    otherConsumer,
    revoke() {
      allowed = false
    },
    push: (value: ToolDelivery<ContentBlock> = delivery, stop = signal()) =>
      receiver.push({ access, delivery: value, signal: stop }),
  }
}

describe('Tool result receiver conformance', () => {
  const noShare = 'one tenant at its capacity is backpressured without blocking another'
  for (const entry of toolResultReceiverConformance<string>())
    it(entry.name, async () => {
      expect(await runConformanceCase(entry, await setup())).toEqual(
        entry.name === noShare
          ? { kind: 'not-applicable', handle: 'tenantCapacity' }
          : { kind: 'passed' },
      )
    })
})

it('receives a late result after detach and receiver reassembly with the original host state', async () => {
  const s = await setup()
  ok(await s.push())
  const opened = await viewWithEntries(s.journal, { ...access, execution: execution() })
  if (!opened.executionAttachment) throw new Error('attachment expected')
  ok(
    await s.journal.port.detach({
      ...access,
      execution: execution(),
      operation: operation('detach'),
      authority: opened.executionAttachment,
      reason: evidence('detach'),
    }),
  )
  const rebuilt = ok(createAgentToolReceiver(s.dependencies, s.state))
  expect(s.state.receptions.size).toBe(0)
  const late = {
    ...s.delivery,
    relation: 'late' as const,
    key: { ...s.delivery.key, result: ok(decodeToolResultVersion('result-2')) },
    delivery: ok(decodeToolDeliveryId('delivery-2')),
  }
  const saved = ok(await rebuilt.push({ access, delivery: late, signal: signal() }))
  const loaded = await viewWithEntries(s.journal, { ...access, execution: execution() })
  expect(loaded.entries).toHaveLength(2)
  const entry = loaded.entries?.[1]
  if (!entry || entry.kind !== 'received') throw new Error('received entry expected')
  const material = ok(
    await s.journal.provider.materials.read({ ...access, source: entry.material }),
  )
  expect(readToolDeliveryMaterial(access, material, entry)).toEqual(late)
  expect(saved.key).toEqual(late.key)
})

it.each(['applied', 'pending', 'dropped'] as const)(
  'retains the original operation through %s unknown and reassembly',
  async outcome => {
    const s = await setup()
    const received = s.dependencies.provider.received
    if (!received) throw new Error('joint provider expected')
    let commits = 0
    const dependencies = {
      ...s.dependencies,
      provider: {
        ...s.dependencies.provider,
        received: {
          ...received,
          async commit(input: Parameters<typeof received.commit>[0]) {
            commits++
            return received.commit(input)
          },
        },
      },
    }
    const receiver = ok(createAgentToolReceiver(dependencies, s.state))
    s.journal.failNext('received', { kind: 'commit-unknown', outcome })
    expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
      failure: { kind: 'outcome-unknown' },
    })
    const before = await viewWithEntries(s.journal, { ...access, execution: execution() })
    expect(before.entries).toHaveLength(outcome === 'applied' ? 1 : 0)
    if (outcome === 'pending') {
      const original = before.unresolved[0]
      if (!original) throw new Error('unresolved original operation expected')
      expect(s.journal.settle(execution(), original, 'applied', access.tenant)).toBe(true)
    }
    const rebuilt = ok(createAgentToolReceiver(dependencies, s.state))
    const replay = await rebuilt.push({ access, delivery: s.delivery, signal: signal() })
    expect(replay).toHaveProperty('ok')
    // What is known to have written nothing, for good, is written under another operation.
    expect(commits).toBe(outcome === 'dropped' ? 2 : 1)
    expect(await rebuilt.push({ access, delivery: s.delivery, signal: signal() })).toEqual(replay)
    expect(
      await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
    ).toHaveLength(1)
  },
)

it('never reports saved for a definite failure before the common publication', async () => {
  const s = await setup()
  const received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              s.journal.receiving.fault(input, 'before-publish')
              return received.commit(input)
            },
          },
        },
      },
      s.state,
    ),
  )
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    failure: { kind: 'unavailable', dependency: 'material' },
  })
  expect(await s.journal.receiving.inspect(access, execution())).toMatchObject({
    entries: 0,
    materials: 0,
  })
})

it('retains actual in-flight work after wait cancellation and saves once', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    released = Promise.withResolvers<void>()
  const received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        capacity: () => ({ records: 10, bytes: 1000000, attachments: 10, inFlight: 1 }),
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              entered.resolve()
              await released.promise
              return received.commit(input)
            },
          },
        },
      },
      s.state,
    ),
  )
  const stop = new AbortController()
  const pending = receiver.push({ access, delivery: s.delivery, signal: stop.signal })
  await entered.promise
  stop.abort()
  expect(await pending).toEqual({ failure: { kind: 'outcome-unknown' } })
  expect(s.state.tasks.size).toBe(1)
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    failure: { kind: 'backpressured', resource: 'in-flight' },
  })
  released.resolve()
  await Promise.all(s.state.tasks)
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toHaveProperty(
    'ok',
  )
  expect(
    await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
  ).toHaveLength(1)
})

it('rechecks current qualification even for a saved key and preserves facts on refusal', async () => {
  const s = await setup()
  ok(await s.push())
  s.revoke()
  expect(await s.push()).toEqual({ failure: { kind: 'denied' } })
  expect(
    await s.receiver.retry({ access, execution: execution(), signal: signal() }),
  ).toHaveProperty('failure.kind', 'denied')
  expect(s.state.receptions.size).toBe(0)
})

it('recovers saved results from the same journal by query, and a repeated push is recognised', async () => {
  const s = await setup()
  const saved = ok(await s.push()),
    received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  let commits = 0
  const state = createToolReceiverState<string>()
  const rebuilt = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              commits++
              return received.commit(input)
            },
          },
        },
      },
      state,
    ),
  )
  expect(await rebuilt.recover({ access, execution: execution(), signal: signal() })).toEqual({
    ok: { pending: 0, diagnostics: [] },
  })
  expect(commits).toBe(0)
  expect(state.receptions.size).toBe(0)
  expect(await rebuilt.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    ok: saved,
  })
  expect(
    await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
  ).toHaveLength(1)
})

it('checks the complete saved payload before returning the provider receipt', async () => {
  const s = await setup()
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          materials: {
            ...s.dependencies.provider.materials,
            async read() {
              return {
                ok: {
                  kind: 'facts',
                  schema: { owner: 'wrong', name: 'wrong', revision: '1', digest: 'wrong' },
                  value: { kind: 'null' },
                },
              }
            },
          },
        },
      },
      s.state,
    ),
  )
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    failure: { kind: 'outcome-unknown' },
  })
  expect(s.state.receptions.size).toBe(1)
  expect(
    await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
  ).toHaveLength(1)
})

it('cannot name another tenant in a delivery reference', () => {
  expect(reference(otherTenant, 'call-1')).toBe(reference(access, 'call-1'))
})

it('checks current receive-result authorization even when the binding provider returned a target', async () => {
  const s = await setup()
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        access: {
          async check() {
            return { kind: 'denied' }
          },
        },
      },
      s.state,
    ),
  )
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    failure: { kind: 'denied' },
  })
  expect(s.state.receptions.size).toBe(0)
})

it('keeps an independent copy before asynchronous authorization', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        access: {
          async check() {
            entered.resolve()
            await release.promise
            return { kind: 'allowed', evidence: evidence('allowed') }
          },
        },
      },
      s.state,
    ),
  )
  const value = structuredClone(s.delivery)
  const pending = receiver.push({ access, delivery: value, signal: signal() })
  await entered.promise
  Object.assign(value.effect, { kind: 'unknown', diagnostic: 'caller changed' })
  release.resolve()
  const saved = ok(await pending)
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    ok: saved,
  })
})

it('retains a later account revision independently and detects conflicting account content', async () => {
  const s = await setup()
  ok(await s.push())
  const account: Extract<ToolDelivery<ContentBlock>, { kind: 'account' }> = {
    kind: 'account',
    consumer,
    key: {
      kind: 'account',
      producer: 'tool',
      reference: s.delivery.key.reference,
      event: 'opaque-meter-event',
      revision: '2',
    },
    account: {
      subject: { kind: 'tool_execution', id: 'call-1' },
      usage: [],
      cost: [{ state: 'unknown', unit: 'USD', source: 'observation' }],
      trimmed: { state: 'known', lexeme: '0', unit: 'token' },
      place: 'fixture',
      duration: 'PT1S',
      receipt: 'late',
      revision: '2',
    },
  }
  const saved = ok(await s.push(account))
  expect(await s.push(account)).toEqual({ ok: saved })
  expect(
    await s.push({ ...account, account: { ...account.account, place: 'conflicting' } }),
  ).toEqual({ failure: { kind: 'conflict' } })
  expect(
    await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
  ).toHaveLength(2)
})

it.each(['terminal', 'actualTerminal', 'effect', 'value', 'tenant'] as const)(
  'rejects corrupted persisted %s without trusting the entry alone',
  async field => {
    const s = await setup()
    const expected = toolReceivedDraft(s.delivery, consumption('call-1'))
    const material = toolDeliveryMaterial(access, s.delivery)
    if (material.kind !== 'facts') throw new Error('facts required')
    const decoded = readToolDeliveryMaterial(access, material, expected)
    expect(decoded).toEqual(s.delivery)
    expect(decodeAgentToolDeliveryMaterial(material)?.delivery).toEqual(s.delivery)
    const original = plain(material.value)
    if (!object(original) || !object(original.delivery)) throw new Error('envelope required')
    if (field === 'tenant') Object.assign(original, { tenant: 'foreign' })
    else Object.assign(original.delivery, { [field]: { kind: 'unsupported' } })
    expect(
      readToolDeliveryMaterial(access, { ...material, value: json(original) }, expected),
    ).toBeNull()
    expect(decodeAgentToolDeliveryMaterial({ ...material, value: json(original) })).toBeNull()
  },
)

it('checks the consuming tenant separately from decoding and rejects unknown schemas', async () => {
  const s = await setup()
  const foreign = toolDeliveryMaterial(otherTenant, s.delivery)
  expect(decodeAgentToolDeliveryMaterial(foreign)?.delivery).toEqual(s.delivery)
  expect(
    readToolDeliveryMaterial(access, foreign, toolReceivedDraft(s.delivery, consumption('call-1'))),
  ).toBeNull()
  const material = toolDeliveryMaterial(access, s.delivery)
  if (material.kind !== 'facts') throw new Error('facts required')
  expect(
    decodeAgentToolDeliveryMaterial({ ...material, schema: { ...material.schema, revision: '3' } }),
  ).toBeNull()
})

it('keeps the label of a placeholder as given, and refuses a label that is not one line', async () => {
  const s = await setup()
  const placeholder: Extract<ToolDelivery<ContentBlock>, { kind: 'placeholder' }> = {
    kind: 'placeholder',
    key: { kind: 'placeholder', producer: 'tool', reference: s.delivery.key.reference },
    consumer: s.delivery.consumer,
    delivery: ok(decodeToolDeliveryId('d0')),
    source: { kind: 'launched', by: 'request' },
    label: {
      intent: 'wait for the build',
      tool: 'Shell',
      command: 'execute',
      preview: 'pnpm build',
      note: 'It goes as a normal request.',
    },
    evidence: evidence('tool-placeholder'),
  }
  expect(
    decodeAgentToolDeliveryMaterial(toolDeliveryMaterial(access, placeholder))?.delivery,
  ).toEqual(placeholder)
  const broken = { ...placeholder, label: { ...placeholder.label, intent: 'one\ntwo' } }
  expect(decodeAgentToolDeliveryMaterial(toolDeliveryMaterial(access, broken))).toBeNull()
})

it('treats a second push of a key that is still being written as unknown without a second commit', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    released = Promise.withResolvers<void>()
  const received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  let commits = 0
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              commits++
              entered.resolve()
              await released.promise
              return received.commit(input)
            },
          },
        },
      },
      s.state,
    ),
  )
  const first = receiver.push({ access, delivery: s.delivery, signal: signal() })
  await entered.promise
  const second = receiver.push({ access, delivery: s.delivery, signal: signal() })
  const settled = await Promise.race([
    second,
    new Promise<'still-waiting'>(resolve => setTimeout(resolve, 100, 'still-waiting')),
  ])
  expect(settled).toEqual({ failure: { kind: 'outcome-unknown' } })
  released.resolve()
  const saved = ok(await first)
  expect(commits).toBe(1)
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    ok: saved,
  })
  expect(
    await entriesOf(s.journal.provider.entries, { ...access, execution: execution() }),
  ).toHaveLength(1)
})

it('answers saved in its own name, with the pushed key and a receipt that stands on the settlement, when the consuming execution has settled, without reading or writing, and still refuses an execution it never knew (#2400)', async () => {
  const s = await setup()
  const settlement = evidence('settled')
  const settledCall = reference(access, 'call-1')
  const touched: string[] = []
  const received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          materials: {
            ...s.dependencies.provider.materials,
            read: input => {
              touched.push('materials.read')
              return s.dependencies.provider.materials.read(input)
            },
          },
          received: {
            ...received,
            commit: input => {
              touched.push('received.commit')
              return received.commit(input)
            },
            query: input => {
              touched.push('received.query')
              return received.query(input)
            },
          },
        },
        targets: {
          ...s.dependencies.targets,
          resolve: async input =>
            input.reference === settledCall
              ? { ok: { kind: 'settled', evidence: settlement } }
              : { failure: { kind: 'denied', action: 'resolve' } },
        },
      },
      createToolReceiverState<string>(),
    ),
  )
  const saved = await receiver.push({ access, delivery: s.delivery, signal: signal() })
  expect(saved).toEqual({
    ok: {
      key: s.delivery.key,
      evidence: {
        owner: s.delivery.consumer.owner,
        record: expect.stringMatching(/^settled:[0-9a-f]{64}$/u),
        revision: settlement.revision,
        digest: expect.stringMatching(/^[0-9a-f]{64}$/u),
      },
    },
  })
  // The tool host keeps a saved delivery only with the evidence of the consumer it delivered to.
  expect(settlement.owner).not.toBe(s.delivery.consumer.owner)
  const never = { ...s.delivery.key, reference: reference(access, 'call-0') }
  expect(
    await receiver.push({ access, delivery: { ...s.delivery, key: never }, signal: signal() }),
  ).toEqual({ failure: { kind: 'denied' } })
  expect(touched).toEqual([])
})

it('does not report saved when the provider receipt names another execution', async () => {
  const s = await setup()
  const received = s.dependencies.provider.received
  if (!received) throw new Error('joint provider expected')
  const elsewhere = ok(decodeAgentExecutionId('another-execution'))
  const receiver = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              const reply = await received.commit(input)
              if ('failure' in reply || reply.ok.kind !== 'committed') return reply
              const { value } = reply.ok
              return {
                ok: {
                  ...reply.ok,
                  value: { ...value, receipt: { ...value.receipt, execution: elsewhere } },
                },
              }
            },
          },
        },
      },
      s.state,
    ),
  )
  expect(await receiver.push({ access, delivery: s.delivery, signal: signal() })).toEqual({
    failure: { kind: 'outcome-unknown' },
  })
  expect([...s.state.receptions.values()].map(item => item.commit.kind)).toEqual(['unknown'])
})

it('recovers only the entries of the bound targets and reads no other material', async () => {
  const s = await setup()
  ok(await s.push())
  const reads: unknown[] = []
  const first = [...s.targets.values()].find(
    target => target.pending.reference === reference(access, 'call-0'),
  )
  if (!first) throw new Error('bound target expected')
  const state = createToolReceiverState<string>()
  const rebuilt = ok(
    createAgentToolReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          materials: {
            ...s.dependencies.provider.materials,
            async read(input) {
              reads.push(input.source)
              return s.dependencies.provider.materials.read(input)
            },
          },
        },
        targets: {
          ...s.dependencies.targets,
          async forExecution() {
            return { ok: [first] }
          },
        },
      },
      state,
    ),
  )
  expect(await rebuilt.recover({ access, execution: execution(), signal: signal() })).toEqual({
    ok: { pending: 0, diagnostics: [] },
  })
  expect(reads).toEqual([])
  expect(state.receptions.size).toBe(0)
})

it('keeps the execution of retained material: another execution or other content under the same identity is refused', async () => {
  const s = await setup()
  const unbound: ConsumerRef = { ...consumer, work: 'unbound-work' }
  const value: Material<ContentBlock> = {
    kind: 'facts',
    schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
    value: { kind: 'string', value: 'retained' },
  }
  const stranger = s.strangerAccess
  const materials = s.journal.provider.materials
  s.journal.receiving.qualify(stranger, execution(), 'denied')
  expect(
    await materials.preserve({
      ...stranger,
      execution: execution(),
      identity: 'retained',
      consumer: unbound,
      value,
    }),
  ).toHaveProperty('failure.kind', 'denied')
  const source = ok(
    await materials.preserve({
      ...access,
      execution: execution(),
      identity: 'retained',
      consumer: unbound,
      value,
    }),
  )
  const changed: Material<ContentBlock> = { ...value, value: { kind: 'string', value: 'other' } }
  expect(
    await materials.preserve({
      ...access,
      execution: execution(),
      identity: 'retained',
      consumer: unbound,
      value: changed,
    }),
  ).toHaveProperty('failure.kind', 'invalid')
  expect(
    ok(
      await materials.preserve({
        ...access,
        execution: execution(),
        identity: 'retained',
        consumer: unbound,
        value,
      }),
    ),
  ).toEqual(source)
  expect(await materials.read({ ...stranger, source })).toHaveProperty('failure.kind', 'denied')
  expect(ok(await materials.read({ ...access, source }))).toEqual(value)
})

it.each(['retry', 'recover'] as const)(
  'does not touch unknown receptions outside the bound targets on %s',
  async method => {
    const s = await setup()
    s.journal.failNext('received', { kind: 'commit-unknown', outcome: 'pending' })
    expect(await s.push()).toEqual({ failure: { kind: 'outcome-unknown' } })
    const outside = [...s.state.receptions.values()]
    expect(outside.map(item => item.commit.kind)).toEqual(['unknown'])
    const received = s.dependencies.provider.received
    if (!received) throw new Error('joint provider expected')
    const touched: string[] = []
    const first = [...s.targets.values()].find(
      target => target.pending.reference === reference(access, 'call-0'),
    )
    if (!first) throw new Error('bound target expected')
    const rebuilt = ok(
      createAgentToolReceiver(
        {
          ...s.dependencies,
          provider: {
            ...s.dependencies.provider,
            received: {
              async commit(input) {
                touched.push('commit')
                return received.commit(input)
              },
              async query(input) {
                touched.push('query')
                return received.query(input)
              },
            },
            materials: {
              ...s.dependencies.provider.materials,
              async read(input) {
                touched.push('read')
                return s.dependencies.provider.materials.read(input)
              },
            },
          },
          targets: {
            ...s.dependencies.targets,
            async forExecution() {
              return { ok: [first] }
            },
          },
        },
        s.state,
      ),
    )
    expect(await rebuilt[method]({ access, execution: execution(), signal: signal() })).toEqual({
      ok: { pending: 0, diagnostics: [] },
    })
    expect(touched).toEqual([])
    expect(outside.map(item => item.commit.kind)).toEqual(['unknown'])
  },
)

it.each(['retry', 'recover'] as const)(
  '%s of an execution whose record is settled has nothing pending: nothing is owed to it any more (AG-59)',
  async method => {
    const s = await setup()
    const settled = async () => ({ failure: { kind: 'terminal' } }) as const
    const rebuilt = ok(
      createAgentToolReceiver(
        { ...s.dependencies, targets: { ...s.dependencies.targets, forExecution: settled } },
        createToolReceiverState<string>(),
      ),
    )
    expect(await rebuilt[method]({ access, execution: execution(), signal: signal() })).toEqual({
      ok: { pending: 0, diagnostics: [] },
    })
  },
)
it.each(['retry', 'recover'] as const)(
  '%s of an execution whose calls all have their results has nothing pending',
  async method => {
    const s = await setup()
    const rebuilt = ok(
      createAgentToolReceiver(
        {
          ...s.dependencies,
          targets: { ...s.dependencies.targets, forExecution: async () => ({ ok: [] }) },
        },
        createToolReceiverState<string>(),
      ),
    )
    expect(await rebuilt[method]({ access, execution: execution(), signal: signal() })).toEqual({
      ok: { pending: 0, diagnostics: [] },
    })
  },
)

describe('the files a received tool result says were touched', () => {
  const materialWith = (base: ToolDelivery<ContentBlock>, fileTouches: unknown) => {
    if (base.kind !== 'result') throw new Error('result delivery required')
    return toolDeliveryMaterial(access, {
      ...base,
      value: { ...base.value, fileTouches } as typeof base.value,
    })
  }

  it('come through whole, and with a file that is told wrong nothing does', async () => {
    const s = await setup()
    const file = { kind: 'removed', atMs: 1, path: 'a.ts', isDirectory: false, before: null }
    const span = { start: 0, count: 1 }
    const written = {
      kind: 'written',
      atMs: 2,
      path: 'b.ts',
      before: 'absent',
      version: `sha256:${'a'.repeat(64)}`,
      stamp: { sizeBytes: 2, modifiedMs: 1.5 },
      lines: {
        places: [{ before: span, after: span, text: { removed: [], added: ['b'] } }],
        more: 0,
      },
    }
    const told = (...files: object[]) => ({
      instances: [{ workspace: 'w', instance: 'i', files }],
      isWhole: true,
    })
    const touches = told(file, written)
    expect(
      decodeAgentToolDeliveryMaterial(materialWith(s.delivery, touches))?.delivery,
    ).toMatchObject({ value: { fileTouches: touches } })
    const wrong = told({ ...file, path: '../a.ts' })
    expect(decodeAgentToolDeliveryMaterial(materialWith(s.delivery, wrong))).toBeNull()
  })
})

describe('the directories a received tool result says were entered', () => {
  it('come through for each workspace, or as the one visit an earlier result has, and not when one is told wrong', async () => {
    const { delivery } = await setup()
    if (delivery.kind !== 'result') throw new Error('result delivery required')
    const read = (more: object) =>
      decodeAgentToolDeliveryMaterial(
        toolDeliveryMaterial(access, { ...delivery, value: { ...delivery.value, ...more } }),
      )?.delivery
    const visit = { workspace: 'w', instance: 'i', generation: '0', directories: ['/a'] }
    const visits = [visit, { ...visit, instance: 'j' }]
    expect(read({ directoryVisits: visits })).toMatchObject({ value: { directoryVisits: visits } })
    expect(read({ directoryVisit: visit })).toMatchObject({ value: { directoryVisit: visit } })
    for (const wrong of [
      { directoryVisits: visit },
      { directoryVisits: [visit, { ...visit, directories: [''] }] },
      { directoryVisit: { ...visit, generation: 'x' } },
    ])
      expect(read(wrong)).toBeUndefined()
  })
})

describe('received tool result ephemeralGroup boundary', () => {
  const materialWithGroup = (base: ToolDelivery<ContentBlock>, group: unknown) => {
    if (base.kind !== 'result') throw new Error('result delivery required')
    return toolDeliveryMaterial(access, {
      ...base,
      value: { ...base.value, ephemeralGroup: group } as Extract<
        ToolDelivery<ContentBlock>,
        { kind: 'result' }
      >['value'],
    })
  }

  it('accepts the boundary table and refuses the rest', async () => {
    const s = await setup()
    const accepted = ['a', 'a'.repeat(128), '😀'.repeat(128), 'a b', 'a~b', 'a b']
    for (const group of accepted) {
      const decoded = decodeAgentToolDeliveryMaterial(materialWithGroup(s.delivery, group))
      expect(decoded?.delivery).toMatchObject({ value: { ephemeralGroup: group } })
    }
    const rejected = [
      '',
      'a'.repeat(129),
      '😀'.repeat(129),
      '\u0000',
      '\u001f',
      '\u007f',
      '\u0085',
      '\u009f',
      7,
      null,
      ['a'],
      {},
      true,
    ]
    for (const group of rejected) {
      expect(decodeAgentToolDeliveryMaterial(materialWithGroup(s.delivery, group))).toBeNull()
    }
  })

  it('accepts a result without an ephemeralGroup key', async () => {
    const s = await setup()
    expect(
      decodeAgentToolDeliveryMaterial(toolDeliveryMaterial(access, s.delivery))?.delivery,
    ).toEqual(s.delivery)
  })
})
