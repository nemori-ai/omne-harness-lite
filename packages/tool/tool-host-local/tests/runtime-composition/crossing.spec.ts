// What an assembly may put between this runtime and the callers and consumers that live in another process.
import { expect, it } from 'vitest'
import type { LocalToolRuntimeInput } from '../../src/runtime-cordis.ts'
import { CONVERGES_MS, accepted, fixture, unbox } from './fixture.ts'

type Crossing = NonNullable<LocalToolRuntimeInput['crossing']>
type Local = Parameters<Crossing>[0]

const world = (crossing: Crossing) =>
  fixture(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    crossing,
  )

it('hands the assembly its own runtime once, and publishes what the assembly puts before every operation that finds a call by its reference', async () => {
  const handed: Local[] = []
  const went: string[] = []
  const made = await world(local => {
    handed.push(local)
    const { tools } = local
    return {
      tools: {
        invoke: input => (went.push('invoke'), tools.invoke(input)),
        queries: {
          ...tools.queries,
          lookup: input => (went.push('lookup'), tools.queries.lookup(input)),
          contact: input => (went.push('contact'), tools.queries.contact(input)),
          queryOperation: input => (
            went.push('queryOperation'),
            tools.queries.queryOperation(input)
          ),
        },
        commands: {
          ...tools.commands,
          control: input => (went.push('control'), tools.commands.control(input)),
        },
        content: { read: input => (went.push('read'), tools.content.read(input)) },
      },
    }
  })
  try {
    const reference = accepted(await made.api.invoke(made.invocation('crossed')))
    expect(went).toEqual(['invoke'])
    await made.settled(reference)
    went.length = 0
    expect(unbox(await made.api.queries.contact(made.query(reference))).kind).toBe('settled')
    expect(unbox(await made.api.queries.lookup(made.query(reference))).kind).toBe('found')
    expect(handed).toHaveLength(1)
    expect(went).toEqual(['contact', 'lookup'])
    expect(unbox(await handed[0]!.tools.queries.contact(made.query(reference))).kind).toBe(
      'settled',
    )
    expect(went).toEqual(['contact', 'lookup'])
  } finally {
    await made.close()
  }
})

it('gives the assembly the reference a hand-over will get, worked out from its tenant and consumer before anything is handed over', async () => {
  const handed: Local[] = []
  const made = await world(local => (handed.push(local), {}))
  try {
    const invocation = made.invocation('foretold')
    const { tenant, request } = invocation as unknown as {
      tenant: Parameters<Local['referenceOf']>[0]
      request: { consumer: Parameters<Local['referenceOf']>[1] }
    }
    const foretold = handed[0]!.referenceOf(tenant, request.consumer)
    expect(typeof foretold).toBe('string')
    expect(unbox(await made.api.queries.contact(made.query(foretold as never))).kind).toBe(
      'not-accepted',
    )
    expect(accepted(await made.api.invoke(invocation))).toBe(foretold)
    const other = { ...request.consumer, position: `${request.consumer.position}-other` }
    expect(handed[0]!.referenceOf(tenant, other)).not.toBe(foretold)
    expect(handed[0]!.referenceOf(tenant, { owner: 7n } as never)).toBeUndefined()
  } finally {
    await made.close()
  }
})

it('asks the assembly which receiver a delivery goes to, with its consumer and the one registered here', async () => {
  const asked: unknown[] = []
  const through: string[] = []
  let handed: Local | undefined
  const made = await world(local => {
    handed = local
    return {
      receiver: (consumer, registered) => {
        asked.push([consumer.owner, registered !== undefined])
        if (registered === undefined) return undefined
        return {
          push: input => {
            through.push(input.delivery.kind)
            return registered.push(input)
          },
        }
      },
    }
  })
  try {
    const reference = accepted(await made.api.invoke(made.invocation('delivered')))
    await made.settled(reference)
    await expect.poll(() => made.deliveries.length, { timeout: CONVERGES_MS }).toBe(1)
    expect(asked[0]).toEqual(['consumer', true])
    expect(through).toContain('result')
    expect(handed?.receiverOf('consumer')).toBeDefined()
    expect(handed?.receiverOf('nobody')).toBeUndefined()
  } finally {
    await made.close()
  }
})

it('tells the assembly once when the runtime is taken away, so what it put between can be taken away too', async () => {
  let closed = 0
  const made = await world(() => ({ close: () => void (closed += 1) }))
  expect(closed).toBe(0)
  await made.close()
  expect(closed).toBe(1)
})

it('publishes its own operations and receivers as they are when the assembly puts nothing between', async () => {
  const made = await world(() => ({}))
  try {
    const reference = accepted(await made.api.invoke(made.invocation('plain')))
    await made.settled(reference)
    await expect.poll(() => made.deliveries.length, { timeout: CONVERGES_MS }).toBe(1)
    expect(unbox(await made.api.queries.contact(made.query(reference))).kind).toBe('settled')
  } finally {
    await made.close()
  }
})

it('tells the assembly how full this runtime is, once its host of instances is there', async () => {
  const handed: Local[] = []
  const made = await world(local => (handed.push(local), {}))
  try {
    const standing = handed[0]!.standing()
    expect(standing).toEqual({ queued: 0, capacity: expect.any(Number) })
    expect(standing!.capacity).toBeGreaterThan(0)
  } finally {
    await made.close()
  }
})

it('publishes what the assembly says of the slot a request goes to, and says nothing of slots where the assembly says nothing', async () => {
  const placed = await world(() => ({ tools: { placing: async () => 'worker-2' } as never }))
  const plain = await world(() => ({}))
  try {
    expect(await placed.api.placing?.(placed.invocation('placed'))).toBe('worker-2')
    expect(plain.api.placing).toBeUndefined()
  } finally {
    await placed.close()
    await plain.close()
  }
})

it('answers the assembly what the tool of a request declares of where it may run: nothing for a tool that declares none', async () => {
  const handed: Local[] = []
  const made = await world(local => (handed.push(local), {}))
  try {
    expect(await handed[0]!.placementOf(made.invocation('declared'))).toBeUndefined()
  } finally {
    await made.close()
  }
})
