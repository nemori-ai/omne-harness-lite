// The tool runtime of two processes of one daemon, each with what its row puts between it and the other.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'
import type { CrossingLocal } from '@omne-harness/tool-host-local/cordis'
import { toolCrossing } from '../../../src/rows/tool-runtime/crossing.ts'
import { SlotStandings } from '../../../src/slot-standing.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const SESSION = 'ses_1'
const UNIT = sessionDomainOf(TENANT_TEXT, SESSION)
const CONSUMER = { owner: '@omne-harness/agent', work: 'exe_1', position: 'a1', purpose: 'action' }
const REQUEST = { consumer: CONSUMER, tool: 'Files' }
const REFERENCE = 'ref:exe_1/a1'
const KEY = { kind: 'result', producer: 'tool', reference: REFERENCE, result: 'r1' }
const DELIVERY = { kind: 'result', key: KEY, consumer: CONSUMER, delivery: 'd-1', value: 'listed' }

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
    topicsOf: (name: string) => [...(answers.get(name)?.keys() ?? [])].sort(),
  }
}

/** One process: a tool ledger that runs a request once by its consumer, and a receiver that saves a delivery once. */
function processOf(name: string, world: ReturnType<typeof daemon>, holdsSession: boolean) {
  const ran: unknown[] = []
  const accepted = new Set<string>()
  const saved: unknown[] = []
  const seenPrincipals: unknown[] = []
  const keyOf = (request: typeof REQUEST) => `${request.consumer.work}/${request.consumer.position}`
  const queue = {
    standing: { queued: 2, capacity: 64 } as { queued: number; capacity: number } | undefined,
    needs: undefined as { resources: readonly never[]; execution: string } | undefined,
    asked: 0,
  }
  const tools = {
    invoke: (input: { principal: unknown; request: typeof REQUEST }) => {
      seenPrincipals.push(input.principal)
      const key = keyOf(input.request)
      const recovered = accepted.has(key)
      if (!recovered) ran.push(input.request)
      accepted.add(key)
      return Promise.resolve({ kind: 'accepted', reference: `ref:${key}`, state: 's', recovered })
    },
    queries: {
      contact: (input: { reference: string }) =>
        Promise.resolve(
          succeed({ kind: accepted.has(input.reference.slice(4)) ? 'holding' : 'not-accepted' }),
        ),
      queryOperation: () => Promise.resolve(succeed({ kind: 'not-committed' })),
      lookup: () => Promise.resolve(succeed({ kind: 'found', state: 's' })),
    },
    commands: { control: () => Promise.resolve({ kind: 'committed', operation: 'op-1' }) },
  }
  const receiver = {
    push: (input: { access: { principal: unknown }; delivery: typeof DELIVERY }) => {
      if (!holdsSession)
        return Promise.resolve(fail({ kind: 'unavailable', dependency: 'journal' }))
      seenPrincipals.push(input.access.principal)
      if (!saved.some(each => JSON.stringify(each) === JSON.stringify(input.delivery.key)))
        saved.push(input.delivery.key)
      return Promise.resolve(succeed({ key: input.delivery.key, evidence: { owner: name } }))
    },
  }
  const local = {
    tools,
    receiverOf: (owner: string) => (owner === CONSUMER.owner ? receiver : undefined),
    referenceOf: (_tenant: unknown, consumer: typeof CONSUMER) =>
      `ref:${consumer.work}/${consumer.position}`,
    standing: () => queue.standing,
    placementOf: () => {
      queue.asked += 1
      return Promise.resolve(queue.needs)
    },
  } as unknown as CrossingLocal
  const standings = new SlotStandings()
  const between = toolCrossing({
    standings,
    peers: world.peersOf(name),
    sessionOf: principal => (principal as { work?: string } | null)?.work,
    issue: (_tenant, session) => Promise.resolve({ issuedBy: name, work: session }),
  })(local)
  return { between, local, receiver, ran, saved, seenPrincipals, standings, queue }
}

const WORK = { principal: { issuedBy: 'the Session', work: SESSION }, tenant: TENANT }
const invoked = (reference = REFERENCE, recovered = false) => ({
  kind: 'accepted',
  reference,
  state: 's',
  recovered,
})

const ROOMY = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }

/** Process one holds the session; placing is on, and the intent of the call names the slot of process two. */
function crossed() {
  const world = daemon({ owner: 'worker-1', live: true })
  const one = processOf('worker-1', world, true)
  const two = processOf('worker-2', world, false)
  one.standings.heard([ROOMY], { enabled: true, queueBound: 0 })
  const placed = { ...WORK, request: REQUEST, slot: 'worker-2' }
  const invoke = () => one.between.tools!.invoke(placed as never)
  const deliver = () =>
    two.between.receiver!(CONSUMER, two.receiver as never)!.push({
      access: { principal: { issuedBy: 'the ledger of two', work: SESSION }, tenant: TENANT },
      delivery: DELIVERY,
      signal: new AbortController().signal,
    } as never)
  return { world, one, two, invoke, deliver }
}

describe('what the tool-runtime row puts between its runtime and the other processes of a daemon', () => {
  it('is nothing in a process that has no unit port: the runtime is published as it is', () => {
    const standings = new SlotStandings()
    const between = toolCrossing({
      standings,
      peers: undefined,
      sessionOf: () => undefined,
      issue: () => Promise.resolve(undefined),
    })({ standing: () => ({ queued: 0, capacity: 1 }) } as unknown as CrossingLocal)
    expect(between).toEqual({})
    expect(standings.beat()).toEqual({})
  })

  it('answers the two topics on the unit port of its process, and takes them away when the runtime goes', async () => {
    const world = daemon(null)
    const one = processOf('worker-1', world, true)
    expect(world.topicsOf('worker-1')).toEqual(['tool.call', 'tool.result', 'tool.standing'])
    one.between.close?.()
    expect(world.topicsOf('worker-1')).toEqual([])
  })

  it('tells how full its slot is under the name of its process, with what a call placed on this machine finds there, until the runtime goes', () => {
    const world = daemon(null)
    const one = processOf('worker-1', world, true)
    const standing = {
      slot: 'worker-1',
      queued: 2,
      capacity: 64,
      resources: [],
      executions: ['pure', 'pty', 'host-files'],
    }
    expect(one.standings.beat()).toEqual({ standing })
    one.queue.standing = undefined
    expect(one.standings.beat()).toEqual({})
    one.queue.standing = { queued: 0, capacity: 64 }
    one.between.close?.()
    expect(one.standings.beat()).toEqual({})
  })

  it('answers on the standing topic how full its slot is and what it heard of the others', async () => {
    const world = daemon(null)
    const one = processOf('worker-1', world, true)
    const two = processOf('worker-2', world, false)
    const other = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    one.standings.heard([other])
    const asked = await world.peersOf('worker-2').ask('worker-1', 'tool.standing', {})
    expect(asked).toEqual({
      kind: 'answered',
      answer: {
        own: expect.objectContaining({ slot: 'worker-1', queued: 2 }),
        others: [other],
        placing: false,
        handed: { here: 0, elsewhere: 0, unnamed: 0 },
      },
    })
    one.standings.heard([other], { enabled: true, queueBound: 1 })
    const on = await world.peersOf('worker-2').ask('worker-1', 'tool.standing', {})
    expect(on).toMatchObject({ answer: { placing: true } })
    two.queue.standing = undefined
    const none = await world.peersOf('worker-1').ask('worker-2', 'tool.standing', {})
    expect(none).toEqual({
      kind: 'answered',
      answer: {
        own: null,
        others: [],
        placing: false,
        handed: { here: 0, elsewhere: 0, unnamed: 0 },
      },
    })
  })

  it('leaves a call that is placed nowhere else with the runtime of its process, and asks nobody', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    processOf('worker-2', world, false)
    expect(await one.between.tools!.invoke({ ...WORK, request: REQUEST } as never)).toEqual(
      invoked(),
    )
    expect([one.ran, world.sent]).toEqual([[REQUEST], []])
  })

  it('runs a call placed on another process there, under a principal that process issued for the session, once it knows who holds the session', async () => {
    const { world, one, two, invoke } = crossed()
    expect(await invoke()).toEqual(invoked())
    expect([one.ran, two.ran]).toEqual([[], [REQUEST]])
    expect(two.seenPrincipals).toEqual([{ issuedBy: 'worker-2', work: SESSION }])
    expect(world.units).toEqual([
      { scope: { kind: 'tenant', tenant: TENANT_TEXT }, transactionDomain: UNIT },
    ])
    expect(
      await one.between.tools!.queries.contact({ ...WORK, reference: REFERENCE } as never),
    ).toEqual(succeed({ kind: 'holding' }))
  })

  it('refuses a call from a process that does not hold the session, and runs nothing', async () => {
    const { world, two, invoke } = crossed()
    world.state.holder = { owner: 'worker-3', live: true }
    expect(await invoke()).toEqual({
      kind: 'rejected',
      failure: { kind: 'denied', action: 'tool-call-crossing' },
    })
    expect(two.ran).toEqual([])
  })

  it('brings the result of that call back to the process that holds the session, saved by its receiver under a principal it issued', async () => {
    const { world, one, deliver } = crossed()
    expect(await deliver()).toEqual(succeed({ key: KEY, evidence: { owner: 'worker-1' } }))
    expect(one.saved).toEqual([KEY])
    expect(one.seenPrincipals).toEqual([{ issuedBy: 'worker-1', work: SESSION }])
    expect(world.sent.map(each => (each as unknown[]).slice(0, 3))).toEqual([
      ['worker-2', 'worker-1', 'tool.result'],
    ])
  })

  it('looks for a call by its reference on every slot the daemon told of once placing is on, though no other process held the session', async () => {
    const { world, invoke } = crossed()
    await invoke()
    const again = processOf('worker-1', world, true)
    const contact = () =>
      again.between.tools!.queries.contact({ ...WORK, reference: REFERENCE } as never)
    expect(await contact()).toEqual(succeed({ kind: 'not-accepted' }))
    const told = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    again.standings.heard([told], { enabled: true, queueBound: 0 })
    expect(await contact()).toEqual(succeed({ kind: 'holding' }))
  })

  it('leaves the receiver of a consumer alone when none is registered in this process', () => {
    const { two } = crossed()
    expect(two.between.receiver!(CONSUMER, undefined)).toBeUndefined()
  })
})

describe('a call and its result when the way between two processes fails', () => {
  it('a hand-over whose answer was lost is not known to be associated; sent again it is the same message, and the call ran once', async () => {
    const { world, two, invoke } = crossed()
    world.state.fault = 'reply-lost'
    expect(await invoke()).toEqual({ kind: 'association-unknown' })
    expect(await invoke()).toEqual(invoked(REFERENCE, true))
    const [first, second] = world.sent.map(each => (each as unknown[])[3])
    expect(first).toBe(second)
    expect(two.ran).toEqual([REQUEST])
  })

  it('a hand-over the other process received twice ran once', async () => {
    const { world, two, invoke } = crossed()
    world.state.fault = 'twice'
    expect(await invoke()).toEqual(invoked(REFERENCE, true))
    expect(two.ran).toEqual([REQUEST])
  })

  it('a result whose receipt was lost is unavailable to the host; pushed again it is saved once', async () => {
    const { world, one, deliver } = crossed()
    world.state.fault = 'reply-lost'
    expect(await deliver()).toEqual(
      fail({ kind: 'unavailable', dependency: 'tool-result-crossing' }),
    )
    expect(await deliver()).toEqual(succeed({ key: KEY, evidence: { owner: 'worker-1' } }))
    expect(one.saved).toEqual([KEY])
  })

  it('a result the other process received twice is saved once', async () => {
    const { world, one, deliver } = crossed()
    world.state.fault = 'twice'
    expect(await deliver()).toEqual(succeed({ key: KEY, evidence: { owner: 'worker-1' } }))
    expect(one.saved).toEqual([KEY])
  })

  it('a result that arrives before the answer to its hand-over is saved, and the hand-over is still answered', async () => {
    const { one, two, invoke, deliver } = crossed()
    const accepted = two.local.tools.invoke
    let early: unknown
    ;(two.local.tools as { invoke: unknown }).invoke = async (input: never) => {
      const answer = await accepted(input)
      early = await deliver()
      return answer
    }
    expect(await invoke()).toEqual(invoked())
    expect(early).toEqual(succeed({ key: KEY, evidence: { owner: 'worker-1' } }))
    expect(one.saved).toEqual([KEY])
  })
})

describe('a call of a session that another process held before this one', () => {
  /** Process two holds the session now; process one held it before, and its slot may have taken calls then. */
  function moved() {
    const world = daemon({ owner: 'worker-2', live: true })
    const one = processOf('worker-1', world, false)
    const two = processOf('worker-2', world, true)
    world.state.before = ['worker-1', 'worker-2']
    const earlier = () => one.local.tools.invoke({ ...WORK, request: REQUEST } as never)
    const invoke = () => two.between.tools!.invoke({ ...WORK, request: REQUEST } as never)
    const topics = () => world.sent.map(each => (each as string[]).slice(0, 3).join(' '))
    const opsSent = () =>
      world.sent.map(each => (JSON.parse((each as string[])[3]!) as { op: string }).op)
    return { world, one, two, earlier, invoke, topics, opsSent }
  }

  it('is not run again here when the slot of that process took it: the hand-over goes there and is answered as taken before', async () => {
    const { one, two, earlier, invoke, topics, opsSent } = moved()
    await earlier()
    expect(await invoke()).toEqual(invoked(REFERENCE, true))
    expect([one.ran, two.ran]).toEqual([[REQUEST], []])
    expect(topics()).toEqual(['worker-2 worker-1 tool.call', 'worker-2 worker-1 tool.call'])
    expect(opsSent()).toEqual(['contact', 'invoke'])
  })

  it('is asked after, controlled and found where it was taken, and the slot is asked for it only once', async () => {
    const { two, earlier, opsSent } = moved()
    await earlier()
    const tools = two.between.tools!
    expect(await tools.queries.contact({ ...WORK, reference: REFERENCE } as never)).toEqual(
      succeed({ kind: 'holding' }),
    )
    expect(await tools.commands.control({ ...WORK, reference: REFERENCE } as never)).toEqual({
      kind: 'committed',
      operation: 'op-1',
    })
    expect(opsSent()).toEqual(['contact', 'contact', 'control'])
  })

  it('runs here when the slot of that process says it never took it', async () => {
    const { one, two, invoke, opsSent } = moved()
    expect(await invoke()).toEqual(invoked())
    expect([one.ran, two.ran]).toEqual([[], [REQUEST]])
    expect(opsSent()).toEqual(['contact'])
  })

  it('is not handed over anywhere while that process cannot be asked: not known to be associated, and it ran nowhere twice once it can', async () => {
    const { world, one, two, earlier, invoke } = moved()
    await earlier()
    world.state.fault = 'reply-lost'
    expect(await invoke()).toEqual({ kind: 'association-unknown' })
    expect(
      await two.between.tools!.queries.contact({ ...WORK, reference: REFERENCE } as never),
    ).toEqual(succeed({ kind: 'holding' }))
    expect(await invoke()).toEqual(invoked(REFERENCE, true))
    expect([one.ran, two.ran]).toEqual([[REQUEST], []])
  })

  it('asks the operation itself of that process for an operation reference: its answer when it knows the operation, this slot when it does not', async () => {
    const { one, two, opsSent } = moved()
    const tools = two.between.tools!
    expect(await tools.queries.queryOperation({ ...WORK, operation: 'op-9' } as never)).toEqual(
      succeed({ kind: 'not-committed' }),
    )
    expect(opsSent()).toEqual(['queryOperation'])
    ;(one.local.tools.queries as { queryOperation: unknown }).queryOperation = () =>
      Promise.resolve(succeed({ kind: 'committed', revision: 3 }))
    expect(await tools.queries.queryOperation({ ...WORK, operation: 'op-9' } as never)).toEqual(
      succeed({ kind: 'committed', revision: 3 }),
    )
    expect(opsSent()).toEqual(['queryOperation', 'queryOperation', 'queryOperation'])
  })
})

describe('the slot a call is handed to, as its intent names it', () => {
  const handOver = (from: ReturnType<typeof processOf>, slot?: string) =>
    from.between.tools!.invoke({
      ...WORK,
      request: REQUEST,
      ...(slot === undefined ? {} : { slot }),
    } as never)

  it('is the slot of this process, said for any request while placing is off', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    expect(await one.between.tools!.placing!({ ...WORK, request: REQUEST } as never)).toBe(
      'worker-1',
    )
    expect(world.sent).toEqual([])
  })

  it('stays with this runtime when the intent names this slot, whatever would be said of placing it now, and nobody is asked', async () => {
    const { world, one, two } = crossed()
    expect(await handOver(one, 'worker-1')).toEqual(invoked())
    expect([one.ran, two.ran, world.sent]).toEqual([[REQUEST], [], []])
  })

  it('goes to the slot the intent names when placing it now would keep it here', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const two = processOf('worker-2', world, false)
    expect(await handOver(one, 'worker-2')).toEqual(invoked())
    expect([one.ran, two.ran]).toEqual([[], [REQUEST]])
  })

  it('goes back to the slot its intent names after the session moved here, without asking the earlier holders which of them took it', async () => {
    const world = daemon({ owner: 'worker-2', live: true })
    const one = processOf('worker-1', world, false)
    const two = processOf('worker-2', world, true)
    world.state.before = ['worker-1']
    expect(await handOver(two, 'worker-1')).toEqual(invoked())
    expect([one.ran, two.ran]).toEqual([[REQUEST], []])
    expect(world.sent.map(each => JSON.parse((each as string[])[3]!).op)).toEqual(['invoke'])
  })

  it('is another slot once placing is on, this slot holds more calls than the bound, the tool declared what it needs, and the other offers it with room', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const place = () => one.between.tools!.placing!({ ...WORK, request: REQUEST } as never)
    const roomy = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    one.queue.needs = { resources: [], execution: 'pure' }
    one.standings.heard([roomy], { enabled: true, queueBound: 1 })
    expect(await place()).toBe('worker-2')
    one.queue.needs = { resources: [], execution: 'pty' }
    expect(await place()).toBe('worker-1')
    one.queue.needs = undefined
    expect(await place()).toBe('worker-1')
    expect(one.queue.asked).toBe(3)
  })

  it('takes what the assembly declares for the tool the request names before the definition of the tool is read', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const roomy = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    one.standings.heard([roomy], { enabled: true, queueBound: 1 })
    one.standings.declares('Files', { resources: [], execution: 'pure' })
    const named = { ...REQUEST, availability: { name: 'Files' } }
    expect(await one.between.tools!.placing!({ ...WORK, request: named } as never)).toBe('worker-2')
    expect(one.queue.asked).toBe(0)
    const other = { ...REQUEST, availability: { name: 'Shell' } }
    expect(await one.between.tools!.placing!({ ...WORK, request: other } as never)).toBe('worker-1')
    expect(one.queue.asked).toBe(1)
  })

  it('does not read what the tool declares while the call would stay here whatever it declares', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const place = () => one.between.tools!.placing!({ ...WORK, request: REQUEST } as never)
    const roomy = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    one.queue.needs = { resources: [], execution: 'pure' }
    expect(await place()).toBe('worker-1')
    one.standings.heard([roomy], { enabled: true, queueBound: 2 })
    expect(await place()).toBe('worker-1')
    one.standings.heard([], { enabled: true, queueBound: 1 })
    expect(await place()).toBe('worker-1')
    expect(one.queue.asked).toBe(0)
  })

  it('stays here when what the tool declares cannot be read', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const roomy = { slot: 'worker-2', queued: 0, capacity: 64, resources: [], executions: ['pure'] }
    one.standings.heard([roomy], { enabled: true, queueBound: 1 })
    ;(one.local as { placementOf: unknown }).placementOf = () => Promise.reject(new Error('down'))
    expect(await one.between.tools!.placing!({ ...WORK, request: REQUEST } as never)).toBe(
      'worker-1',
    )
  })

  it('counts the hand-overs by where their intent sent them, and tells the count with its standing', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    processOf('worker-2', world, false)
    await handOver(one, 'worker-1')
    await handOver(one, 'worker-2')
    await handOver(one, 'worker-2')
    await handOver(one)
    const asked = await world.peersOf('worker-2').ask('worker-1', 'tool.standing', {})
    expect(asked).toMatchObject({ answer: { handed: { here: 1, elsewhere: 2, unnamed: 1 } } })
  })

  it('takes an intent whose slot is no name as naming none, and counts no operation but a hand-over', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    expect(await handOver(one, '')).toEqual(invoked())
    await one.between.tools!.queries.contact({ ...WORK, reference: REFERENCE } as never)
    expect(one.ran).toEqual([REQUEST])
    const asked = await world.peersOf('worker-2').ask('worker-1', 'tool.standing', {})
    expect(asked).toMatchObject({ answer: { handed: { here: 0, elsewhere: 0, unnamed: 1 } } })
  })

  it('asks no slot the daemon told of for a call while placing is off', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    processOf('worker-2', world, false)
    one.standings.heard([ROOMY], { enabled: false, queueBound: 0 })
    await one.between.tools!.queries.contact({ ...WORK, reference: REFERENCE } as never)
    expect(world.sent).toEqual([])
  })

  it('does not know where a call is while who held the session before cannot be told, placing on or off', async () => {
    for (const enabled of [true, false]) {
      const world = daemon({ owner: 'worker-1', live: true })
      const one = processOf('worker-1', world, true)
      processOf('worker-2', world, false)
      one.standings.heard([ROOMY], { enabled, queueBound: 0 })
      const peers = world.peersOf('worker-1')
      ;(peers as { heldBefore: unknown }).heldBefore = () => Promise.resolve(undefined)
      const between = toolCrossing({
        standings: one.standings,
        peers,
        sessionOf: principal => (principal as { work?: string } | null)?.work,
        issue: () => Promise.resolve(undefined),
      })(one.local)
      expect(await between.tools!.invoke({ ...WORK, request: REQUEST } as never)).toEqual({
        kind: 'association-unknown',
      })
      expect(world.sent).toEqual([])
    }
  })

  it('is not known to be associated while the slot the intent names cannot be reached, and runs nowhere else', async () => {
    const world = daemon({ owner: 'worker-1', live: true })
    const one = processOf('worker-1', world, true)
    const two = processOf('worker-2', world, false)
    expect(await handOver(one, 'worker-9')).toEqual({ kind: 'association-unknown' })
    expect([one.ran, two.ran]).toEqual([[], []])
  })
})
