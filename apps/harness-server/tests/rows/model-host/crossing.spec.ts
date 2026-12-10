// The model runtime of two processes of one daemon, each with what its row puts between it and the other.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ModelCrossingLocal } from '@omne-harness/model-host-local/cordis'
import { encodeModelInvocationRef, resolveModelInvocationRef } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'
import { modelCrossing } from '../../../src/rows/model-host/crossing.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const SESSION = 'ses_1'
const UNIT = sessionDomainOf(TENANT_TEXT, SESSION)
const MAIN = { owner: '@omne-harness/agent', work: 'exe_1/step-3', position: 'I3', purpose: 'main' }
const LOOP = { owner: '@omne-harness/agent', work: 'exe_1', position: 'a1', purpose: 'action' }
const ADMIT = { call: 'mcall_1', operation: 'mop_1', request: { model: 'm' }, consumer: MAIN }
const KEY = { kind: 'result', call: 'mcall_1', result: 'r1' }
const minted = encodeModelInvocationRef({
  tenant: TENANT,
  call: ADMIT.call as never,
  admission: ADMIT.operation as never,
})
if (!('ok' in minted)) throw new Error('reference')
const REFERENCE = minted.ok
const deliveryTo = (consumer: unknown) => ({ kind: 'result', key: KEY, consumer, parts: [] })

type Fault = 'none' | 'reply-lost' | 'twice'
type Answerer = (asking: unknown) => Promise<unknown>

/** The unit ports of the processes of one daemon: who holds what, and what goes wrong on the way. */
function daemon(holderOfSession: { owner: string; live: boolean } | null) {
  const answers = new Map<string, Map<string, Answerer>>()
  const sent: unknown[] = []
  const units: unknown[] = []
  const state = { fault: 'none' as Fault, holder: holderOfSession, before: [] as string[] }
  const peersOf = (self: string): UnitPeers => ({
    self,
    answer(topic, by) {
      const mine = answers.get(self) ?? new Map<string, Answerer>()
      mine.set(topic, by)
      answers.set(self, mine)
      return () => void (mine.get(topic) === by && mine.delete(topic))
    },
    async ask(owner, topic, asking): Promise<AskAnswer> {
      const wire = JSON.stringify(asking)
      sent.push([self, owner, topic, wire])
      const by = answers.get(owner)?.get(topic)
      if (by === undefined)
        return { kind: 'failed', diagnostic: 'storage_service_serves_no_such_ask' }
      const fault = state.fault
      state.fault = 'none'
      const first = await by(JSON.parse(wire))
      const answer = fault === 'twice' ? await by(JSON.parse(wire)) : first
      if (fault === 'reply-lost') return { kind: 'unknown', diagnostic: 'storage_service_gone' }
      return { kind: 'answered', answer: JSON.parse(JSON.stringify(answer)) }
    },
    holderOf(unit) {
      units.push(unit)
      return Promise.resolve(unit.transactionDomain === UNIT ? state.holder : null)
    },
    heldBefore: unit =>
      Promise.resolve(
        unit.transactionDomain === UNIT ? state.before.filter(name => name !== self) : [],
      ),
  })
  return {
    peersOf,
    sent,
    units,
    state,
    topicsOf: (name: string) => [...(answers.get(name)?.keys() ?? [])],
  }
}

type Index = (tenant: string, execution: string) => Promise<string | null | undefined>
const INDEX: Index = (_tenant, execution) => Promise.resolve(execution === 'exe_1' ? SESSION : null)

/** One process: model records that admit a call once by its identity, and a receiver that saves a delivery once. */
function processOf(
  name: string,
  world: ReturnType<typeof daemon>,
  holdsSession: boolean,
  index: Index = INDEX,
) {
  const admitted: unknown[] = []
  const known = new Set<string>()
  const saved: unknown[] = []
  const seenPrincipals: unknown[] = []
  const read: unknown[] = []
  const takenBy = (input: { tenant: typeof TENANT; reference: string }): boolean => {
    const named = resolveModelInvocationRef(input.reference, input.tenant)
    return 'ok' in named && known.has(named.ok.call)
  }
  const calls = {
    admit: (input: { principal: unknown; call: string }) => {
      seenPrincipals.push(input.principal)
      const recalled = known.has(input.call)
      if (!recalled) admitted.push(input.call)
      known.add(input.call)
      return Promise.resolve(succeed({ call: input.call, recalled }))
    },
    inspect: (input: { tenant: typeof TENANT; reference: string }) =>
      Promise.resolve(succeed({ kind: takenBy(input) ? 'running' : 'absent' })),
    contact: (input: { tenant: typeof TENANT; reference: string }) =>
      Promise.resolve(succeed({ kind: takenBy(input) ? 'holding' : 'not-accepted' })),
    dispatches: () => Promise.resolve(succeed({ entries: [] })),
    cancel: () => Promise.resolve(succeed({ kind: 'cancelled' })),
  }
  const receiver = {
    push: (input: { access: { principal: unknown }; delivery: { key: unknown } }) => {
      if (!holdsSession)
        return Promise.resolve(fail({ kind: 'unavailable', dependency: 'journal' }))
      seenPrincipals.push(input.access.principal)
      if (!saved.some(each => JSON.stringify(each) === JSON.stringify(input.delivery.key)))
        saved.push(input.delivery.key)
      return Promise.resolve(succeed({ key: input.delivery.key, evidence: { owner: name } }))
    },
  }
  const local = {
    calls,
    receiverOf: (owner: string) => (owner === MAIN.owner ? receiver : null),
  } as unknown as ModelCrossingLocal
  const place = { owner: undefined as string | undefined }
  const between = modelCrossing({
    peers: world.peersOf(name),
    sessionOf: principal => (principal as { work?: string } | null)?.work,
    sessionOfExecution: (tenant, execution) => {
      read.push([tenant, execution])
      return index(tenant, execution)
    },
    issue: (_tenant, session) => Promise.resolve({ issuedBy: name, work: session }),
    place: () => Promise.resolve(place.owner),
  })(local)
  return { between, local, receiver, admitted, saved, seenPrincipals, place, read }
}

const WORK = { principal: { issuedBy: 'the Session', work: SESSION }, tenant: TENANT }
const CALL = { principal: { issuedBy: 'the model host of two', call: 'mcall_1' }, tenant: TENANT }
const RECEIPT = succeed({ key: KEY, evidence: { owner: 'worker-1' } })
const NOT_HERE = fail({ kind: 'unavailable', dependency: 'journal' })

/** Process one holds the session; the call is placed on the slot of process two. */
function crossed(index: Index = INDEX) {
  const world = daemon({ owner: 'worker-1', live: true })
  const one = processOf('worker-1', world, true)
  const two = processOf('worker-2', world, false, index)
  one.place.owner = 'worker-2'
  const admit = () => one.between.calls!.admit({ ...WORK, ...ADMIT } as never)
  const deliver = (consumer: unknown = MAIN) =>
    two.between.receiver!(consumer as never, two.receiver as never)!.push({
      access: CALL,
      delivery: deliveryTo(consumer),
      signal: new AbortController().signal,
    } as never)
  return { world, one, two, admit, deliver }
}

describe('what the model-host row puts between its runtime and the other processes of a daemon', () => {
  it('is nothing in a process that has no unit port: the runtime is published as it is', () => {
    const between = modelCrossing({
      peers: undefined,
      sessionOf: () => undefined,
      sessionOfExecution: () => Promise.resolve(undefined),
      issue: () => Promise.resolve(undefined),
      place: () => Promise.resolve(undefined),
    })({} as ModelCrossingLocal)
    expect(between).toEqual({})
  })

  it('answers the two topics on the unit port of its process, and takes them away when the runtime goes', () => {
    const world = daemon(null)
    const one = processOf('worker-1', world, true)
    expect(world.topicsOf('worker-1')).toEqual(['model.call', 'model.result'])
    one.between.close?.()
    expect(world.topicsOf('worker-1')).toEqual([])
  })

  it('leaves a call that is placed nowhere else with the runtime of its process, and asks nobody', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    processOf('worker-2', world, false)
    expect(await one.between.calls!.admit({ ...WORK, ...ADMIT } as never)).toEqual(
      succeed({ call: 'mcall_1', recalled: false }),
    )
    expect([one.admitted, world.sent]).toEqual([['mcall_1'], []])
  })

  it('admits a call placed on another process there, under a principal that process issued for the session, once it knows who holds the session', async () => {
    const { world, one, two, admit } = crossed()
    expect(await admit()).toEqual(succeed({ call: 'mcall_1', recalled: false }))
    expect([one.admitted, two.admitted]).toEqual([[], ['mcall_1']])
    expect(two.seenPrincipals).toEqual([{ issuedBy: 'worker-2', work: SESSION }])
    expect(world.units).toEqual([
      { scope: { kind: 'tenant', tenant: TENANT_TEXT }, transactionDomain: UNIT },
    ])
    expect(await one.between.calls!.inspect({ ...WORK, reference: REFERENCE } as never)).toEqual(
      succeed({ kind: 'running' }),
    )
  })

  it('refuses a call from a process that does not hold the session, and admits nothing', async () => {
    const { world, two, admit } = crossed()
    world.state.holder = { owner: 'worker-3', live: true }
    expect(await admit()).toEqual(fail({ kind: 'denied', action: 'model-call-crossing' }))
    expect(two.admitted).toEqual([])
  })

  it('leaves the receiver of a consumer alone when none is registered in this process', () => {
    const { two } = crossed()
    expect(two.between.receiver!(MAIN as never, null)).toBeNull()
  })
})

describe('whose session a model result is for, when the principal it is pushed with names a call and no session', () => {
  it('is read from the execution index of the tenant: the work of the consumer, and the work above its last part when that is no execution', async () => {
    const { world, one, two, deliver } = crossed()
    expect(await deliver()).toEqual(RECEIPT)
    expect(two.read).toEqual([
      [TENANT_TEXT, 'exe_1/step-3'],
      [TENANT_TEXT, 'exe_1'],
    ])
    expect(one.saved).toEqual([KEY])
    expect(one.seenPrincipals).toEqual([{ issuedBy: 'worker-1', work: SESSION }])
    expect(world.sent.map(each => (each as unknown[]).slice(0, 3))).toEqual([
      ['worker-2', 'worker-1', 'model.result'],
    ])
  })

  it('is read once when the work of the consumer is the execution itself', async () => {
    const { two, deliver } = crossed()
    expect(await deliver(LOOP)).toEqual(RECEIPT)
    expect(two.read).toEqual([[TENANT_TEXT, 'exe_1']])
  })

  it.each([
    ['the tenant has no such execution', { ...MAIN, work: 'gen_7' }, [[TENANT_TEXT, 'gen_7']]],
    [
      'neither the work nor the work above it is an execution',
      { ...MAIN, work: 'a/b/c' },
      [
        [TENANT_TEXT, 'a/b/c'],
        [TENANT_TEXT, 'a/b'],
      ],
    ],
    ['the work starts with its only separator', { ...MAIN, work: '/x' }, [[TENANT_TEXT, '/x']]],
    ['the consumer names no work', { owner: MAIN.owner }, []],
  ])(
    'stays with the answer of its own receiver, and asks nobody, when %s',
    async (_, consumer, read) => {
      const { world, two, deliver } = crossed()
      expect(await deliver(consumer)).toEqual(NOT_HERE)
      expect(two.read).toEqual(read)
      expect(world.sent).toEqual([])
    },
  )

  it.each([
    ['the index cannot be read', () => Promise.resolve(undefined)],
    ['reading the index threw', () => Promise.reject(new Error('the storage is gone'))],
  ] as const)(
    'stays with the answer of its own receiver, and reads no further, when %s',
    async (_, index) => {
      const { world, two, deliver } = crossed(index)
      expect(await deliver()).toEqual(NOT_HERE)
      expect(two.read).toEqual([[TENANT_TEXT, 'exe_1/step-3']])
      expect(world.sent).toEqual([])
    },
  )
})

describe('a model call and its result when the way between two processes fails', () => {
  it('an admission whose answer was lost is unavailable; sent again it is the same message, and the call was admitted once', async () => {
    const { world, two, admit } = crossed()
    world.state.fault = 'reply-lost'
    expect(await admit()).toEqual(
      fail({
        kind: 'unavailable',
        dependency: 'model-call-crossing',
        diagnostic: 'storage_service_gone',
      }),
    )
    expect(await admit()).toEqual(succeed({ call: 'mcall_1', recalled: true }))
    const [first, second] = world.sent.map(each => (each as unknown[])[3])
    expect(first).toBe(second)
    expect(two.admitted).toEqual(['mcall_1'])
  })

  it('an admission the other process received twice admitted once', async () => {
    const { world, two, admit } = crossed()
    world.state.fault = 'twice'
    expect(await admit()).toEqual(succeed({ call: 'mcall_1', recalled: true }))
    expect(two.admitted).toEqual(['mcall_1'])
  })

  it('a result whose receipt was lost is unavailable to the host; pushed again it is saved once', async () => {
    const { world, one, deliver } = crossed()
    world.state.fault = 'reply-lost'
    expect(await deliver()).toEqual(
      fail({ kind: 'unavailable', dependency: 'model-result-crossing' }),
    )
    expect(await deliver()).toEqual(RECEIPT)
    expect(one.saved).toEqual([KEY])
  })

  it('a result the other process received twice is saved once', async () => {
    const { world, one, deliver } = crossed()
    world.state.fault = 'twice'
    expect(await deliver()).toEqual(RECEIPT)
    expect(one.saved).toEqual([KEY])
  })

  it('a result that arrives before the answer to its admission is saved, and the admission is still answered', async () => {
    const { one, two, admit, deliver } = crossed()
    const admitting = two.local.calls.admit
    let early: unknown
    ;(two.local.calls as { admit: unknown }).admit = async (input: never) => {
      const answer = await admitting(input)
      early = await deliver()
      return answer
    }
    expect(await admit()).toEqual(succeed({ call: 'mcall_1', recalled: false }))
    expect(early).toEqual(RECEIPT)
    expect(one.saved).toEqual([KEY])
  })
})

describe('a model call of a session that another process held before this one', () => {
  /** Process two holds the session now; process one held it before, and its slot may have admitted calls then. */
  function moved() {
    const world = daemon({ owner: 'worker-2', live: true })
    const one = processOf('worker-1', world, false)
    const two = processOf('worker-2', world, true)
    world.state.before = ['worker-1', 'worker-2']
    const earlier = () => one.local.calls.admit({ ...WORK, ...ADMIT } as never)
    const admit = () => two.between.calls!.admit({ ...WORK, ...ADMIT } as never)
    const opsSent = () =>
      world.sent.map(each => (JSON.parse((each as string[])[3]!) as { op: string }).op)
    return { world, one, two, earlier, admit, opsSent }
  }

  it('is not admitted again here when the slot of that process admitted it: it is asked there by the reference its call and operation make', async () => {
    const { world, one, two, earlier, admit, opsSent } = moved()
    await earlier()
    expect(await admit()).toEqual(succeed({ call: ADMIT.call, recalled: true }))
    expect([one.admitted, two.admitted]).toEqual([[ADMIT.call], []])
    expect(opsSent()).toEqual(['contact', 'admit'])
    const probe = JSON.parse((world.sent[0] as string[])[3]!) as { input: unknown }
    expect(probe.input).toEqual({ reference: REFERENCE })
  })

  it('is looked at and cancelled where it was admitted: the cancel names only the call, and goes where the reference was found', async () => {
    const { two, earlier, opsSent } = moved()
    await earlier()
    const calls = two.between.calls!
    expect(await calls.cancel({ ...WORK, call: ADMIT.call, operation: 'mop_c' } as never)).toEqual(
      succeed({ kind: 'cancelled' }),
    )
    expect(opsSent()).toEqual([])
    expect(await calls.inspect({ ...WORK, reference: REFERENCE } as never)).toEqual(
      succeed({ kind: 'running' }),
    )
    await calls.cancel({ ...WORK, call: ADMIT.call, operation: 'mop_c' } as never)
    expect(opsSent()).toEqual(['contact', 'inspect', 'cancel'])
  })

  it('is admitted here when the slot of that process says it never admitted it', async () => {
    const { one, two, admit, opsSent } = moved()
    expect(await admit()).toEqual(succeed({ call: ADMIT.call, recalled: false }))
    expect([one.admitted, two.admitted]).toEqual([[], [ADMIT.call]])
    expect(opsSent()).toEqual(['contact'])
  })

  it('is admitted nowhere while that process cannot be asked: unavailable, and admitted once when it can', async () => {
    const { world, one, two, earlier, admit } = moved()
    await earlier()
    world.state.fault = 'reply-lost'
    expect(await admit()).toEqual(
      fail({
        kind: 'unavailable',
        dependency: 'model-call-crossing',
        diagnostic: 'storage_service_gone',
      }),
    )
    expect(await admit()).toEqual(succeed({ call: ADMIT.call, recalled: true }))
    expect([one.admitted, two.admitted]).toEqual([[ADMIT.call], []])
  })

  it('leaves the records of dispatches with the slot of this process', async () => {
    const { two, earlier, opsSent } = moved()
    await earlier()
    expect(await two.between.calls!.dispatches({ ...WORK, call: ADMIT.call } as never)).toEqual(
      succeed({ entries: [] }),
    )
    expect(opsSent()).toEqual([])
  })
})
