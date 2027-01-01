/**
 * @module-tag slow
 * Real Workers, fake clock. Random ask/hold/release/tick sequences against the real Domains, read back as
 * SlotSeats (docs/architecture/verification/slot-seats): Within, RateBound (domains taken back again within the least
 * stay only for what may be spent), Served and first-come order; three bad rules turn it red.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReportLatch } from '../src/close.ts'
import { validateConfig } from '../src/config.ts'
import { Domains } from '../src/domains.ts'
import { advance, chance, tick, until } from './gate.ts'
import {
  buildMaterials,
  defaultConfig,
  leases,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const Q = 200
const SLOTS = 2
const WAIT = 60_000
/** Real time a served domain's Worker has to open, on a loaded machine; a starved one never answers. */
const SERVED_MS = 20_000

let workspace: Workspace
let built: Built
const tables: Domains[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
})

afterEach(async () => {
  for (const made of tables.splice(0)) await made.closeAll()
  await workspace.remove()
})

const names = ['session/tenant-a/a', 'session/tenant-a/b', 'session/tenant-a/c']

type Over = Partial<{ minStayMs: number; yieldRule: 'mark' | 'idle'; order: 'fifo' | 'any' }>

function hooksOf() {
  return {
    latch: new ReportLatch(),
    readGate: { pause: () => undefined, resume: () => undefined },
    readers: {
      count: () => 0,
      readsPending: () => false,
      retireIdle: () => null,
      slotFreed: () => undefined,
    },
    durability: {
      sent: () => undefined,
      scoped: () => undefined,
      brokenOf: () => null,
      broke: () => undefined,
    },
    statements: () => undefined,
    settled: () => undefined,
  }
}

async function table(over: Over = {}, lifecycle = { closing: false }): Promise<Domains> {
  const judged = validateConfig({
    ...defaultConfig(workspace.storageRoot),
    maxWorkers: SLOTS,
    reservedWriterSlots: 1,
    maxReadWorkersPerDomain: 1,
    writerMinStayMs: over.minStayMs ?? Q,
    slotWaitMs: WAIT,
    writerIdleMs: 0,
  })
  if (judged.kind !== 'valid') throw new Error('config')
  const made = new Domains(judged.config, built.catalog, leases, lifecycle, hooksOf(), {
    yieldRule: over.yieldRule ?? 'mark',
    order: over.order ?? 'fifo',
  })
  tables.push(made)
  return made
}

/** Makes the files of the three domains with a provider of their own, then closes it. */
async function registered(): Promise<void> {
  const judged = validateConfig({
    ...defaultConfig(workspace.storageRoot),
    maxWorkers: 8,
    writerMinStayMs: 0,
  })
  if (judged.kind !== 'valid') throw new Error('config')
  const provider = new Domains(judged.config, built.catalog, leases, { closing: false }, hooksOf())
  for (const domain of names) {
    const spec = registration(built, { transactionDomain: domain })
    const outcome = await provider.ensure(domain, {
      scope: spec.scope,
      combinationVersion: spec.combinationVersion,
      manifestDigest: spec.manifestDigest,
      participants: [...spec.participants].sort(),
    })
    expect(outcome.kind).toBe('ready')
  }
  await provider.closeAll()
}

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 2 ** 32
  }
}

type Step = Readonly<{ kind: 'ask' | 'hold' | 'release' | 'tick'; at: number; ms: number }>

/** Steps: ask 0..2, hold a, release b, tick by Q/2 (c 0), Q (c 1) or 2Q (c 2); weighted by value. */
function planOf(seed: number): readonly Step[] {
  const next = random(seed)
  const steps: Step[] = []
  for (let index = 0; index < 12; index += 1) {
    const pick = next()
    const at = Math.floor(next() * 3)
    const ms = [Q / 2, Q, 2 * Q][Math.floor(next() * 3)] ?? Q
    if (pick < 0.3) steps.push({ kind: 'ask', at, ms })
    else if (pick < 0.55) steps.push({ kind: 'hold', at, ms })
    else if (pick < 0.75) steps.push({ kind: 'release', at, ms })
    else steps.push({ kind: 'tick', at, ms })
  }
  return steps
}

type Verdict = Readonly<{
  within: boolean
  rate: boolean
  served: boolean
  order: boolean
  violations: readonly string[]
}>

async function runPlan(seed: number, over: Over = {}): Promise<Verdict> {
  await registered()
  const made = await table(over)
  const violations: string[] = []
  const askQueue: string[] = []
  const pending = new Map<number, Promise<string>>()
  const holds = new Map<number, () => void>()
  const seatedBefore = new Set<string>()
  const start = performance.now()

  const observe = (label: string): void => {
    const state = made.seatState()
    if (made.writerSlots() > SLOTS)
      violations.push(`${label}: within ${String(made.writerSlots())} > ${String(SLOTS)}`)
    violations.push(...bounces(made, label, performance.now() - start))
    const seatedNow = new Set(state.seated)
    for (const domain of askQueue.toReversed()) {
      if (!seatedNow.has(domain)) continue
      if (!seatedBefore.has(domain) && askQueue[0] !== domain)
        violations.push(`${label}: order ${domain} seated before ${askQueue[0] ?? ''}`)
      askQueue.splice(askQueue.indexOf(domain), 1)
    }
    for (const domain of Array.from(seatedBefore))
      if (!seatedNow.has(domain)) seatedBefore.delete(domain)
    for (const domain of seatedNow) seatedBefore.add(domain)
  }

  for (const [index, step] of planOf(seed).entries()) {
    if (step.kind === 'ask') {
      if (!pending.has(step.at)) {
        const domain = names[step.at]!
        if (!made.seatState().seated.includes(domain) && !askQueue.includes(domain))
          askQueue.push(domain)
        const asked = made.ensure(domain, null).then(outcome => outcome.kind)
        pending.set(step.at, asked)
        void asked.then(() => pending.delete(step.at))
      }
    } else if (step.kind === 'hold') {
      const domain = names[step.at]!
      if (!holds.has(step.at) && made.seatState().seated.includes(domain))
        holds.set(step.at, made.hold(domain))
    } else if (step.kind === 'release') {
      holds.get(step.at)?.()
      holds.delete(step.at)
    } else {
      advance(step.ms)
    }
    await tick(5)
    observe(`step ${String(index)} ${step.kind} ${names[step.at] ?? ''}`)
  }
  for (const release of holds.values()) release()
  holds.clear()
  advance(Q * 4)
  await tick(20)
  observe('end')
  for (const [at, asked] of Array.from(pending)) {
    const outcome = await Promise.race([asked, tick(SERVED_MS).then(() => 'pending')])
    if (outcome === 'pending') violations.push(`served ${names[at] ?? ''} waiting`)
    else if (outcome !== 'ready') violations.push(`served ${names[at] ?? ''} answered ${outcome}`)
  }
  tables.splice(tables.indexOf(made), 1)
  await made.closeAll()
  return {
    within: !violations.some(item => item.includes('within')),
    rate: !violations.some(item => item.includes('rate')),
    served: !violations.some(item => item.includes('served')),
    order: !violations.some(item => item.includes('order')),
    violations,
  }
}

/** A fixed plan: the seated domains hold or are free as the script says; the clock advances past the stay. */
async function fixed(
  script: (
    made: Domains,
    ask: (at: number) => Promise<string>,
    hold: (at: number) => () => void,
  ) => void | Promise<void>,
  over: Over,
  fourth = false,
): Promise<Verdict> {
  await registered()
  const pool = fourth ? [...names, 'session/tenant-a/d'] : names
  if (fourth) {
    const judged = validateConfig({
      ...defaultConfig(workspace.storageRoot),
      maxWorkers: 8,
      writerMinStayMs: 0,
    })
    if (judged.kind !== 'valid') throw new Error('config')
    const provider = new Domains(
      judged.config,
      built.catalog,
      leases,
      { closing: false },
      hooksOf(),
    )
    const spec = registration(built, { transactionDomain: pool[3]! })
    await provider.ensure(pool[3]!, {
      scope: spec.scope,
      combinationVersion: spec.combinationVersion,
      manifestDigest: spec.manifestDigest,
      participants: [...spec.participants].sort(),
    })
    await provider.closeAll()
  }
  const made = await table(over)
  const violations: string[] = []
  const pending: { domain: string; asked: Promise<string> }[] = []
  const holds: (() => void)[] = []
  const start = performance.now()
  const observe = (label: string): void => {
    const state = made.seatState()
    if (made.writerSlots() > SLOTS)
      violations.push(`${label}: within ${String(made.writerSlots())} > ${String(SLOTS)}`)
    violations.push(...bounces(made, label, performance.now() - start))
    const now = new Set(state.seated)
    for (const domain of Array.from(line)) {
      if (!now.has(domain)) continue
      if (line[0] !== domain)
        violations.push(`${label}: order ${domain} seated before ${line[0] ?? ''}`)
      line.splice(line.indexOf(domain), 1)
    }
  }
  const line: string[] = []
  const ask = (at: number): Promise<string> => {
    const domain = pool[at]!
    const asked = made.ensure(domain, null).then(outcome => outcome.kind)
    pending.push({ domain, asked })
    if (!made.seatState().seated.includes(domain)) line.push(domain)
    return asked
  }
  const hold = (at: number): (() => void) => {
    const domain = pool[at]!
    if (!made.seatState().seated.includes(domain)) throw new Error(`${domain} has no seat to hold`)
    const release = made.hold(domain)
    holds.push(release)
    return release
  }
  await script(made, ask, hold)
  await tick(5)
  observe('settled')
  for (let step = 0; step < 3; step += 1) {
    advance(Q)
    await tick(5)
    observe(`after ${String(step + 1)} stays`)
  }
  for (const release of holds) release()
  advance(Q)
  await tick(20)
  observe('end')
  for (const { domain, asked } of pending) {
    const outcome = await Promise.race([asked, tick(SERVED_MS).then(() => 'pending')])
    if (outcome === 'pending') violations.push(`served ${domain} waiting`)
  }
  tables.splice(tables.indexOf(made), 1)
  await made.closeAll()
  return {
    within: !violations.some(item => item.includes('within')),
    rate: !violations.some(item => item.includes('rate')),
    served: !violations.some(item => item.includes('served')),
    order: !violations.some(item => item.includes('order')),
    violations,
  }
}

const marks = (made: Domains): [string, number][] =>
  made.writerCounts().map(({ domain, marked }) => [domain, marked])

/** RateBound for one domain, taken back n times in t: a round spent ahead, what the pace gave back, one that stayed in each least stay, and the two before it keeps coming back, which start over only after it was gone for one. */
function bounces(made: Domains, label: string, elapsed: number): string[] {
  return made
    .writerCounts()
    .filter(({ marked }) => (marked - SLOTS - 2) * Q > elapsed * (2 + SLOTS))
    .map(
      ({ domain, marked }) =>
        `${label}: rate ${domain} taken ${String(marked)} in ${String(elapsed)}`,
    )
}

describe('the seats of Domains under SlotSeats', () => {
  it('keeps Within, RateBound and first-come order over random plans, and serves every waiting domain', async () => {
    for (const seed of [7, 19, 41, 73, 101]) {
      const result = await runPlan(seed)
      expect(result.violations).toEqual([])
    }
  }, 180_000)

  it('marks the seat used least lately, not the one seated longest: a domain every step uses keeps its seat', async () => {
    await registered()
    const made = await table()
    const [hot, cold, late] = names as [string, string, string]
    expect((await made.ensure(hot, null)).kind).toBe('ready')
    advance(Q / 2)
    expect((await made.ensure(cold, null)).kind).toBe('ready')
    advance(Q)
    made.hold(hot)()
    const asked = made.ensure(late, null)
    await until(() => made.seatState().seated.includes(late))
    expect(marks(made)).toEqual([
      [hot, 0],
      [cold, 1],
      [late, 0],
    ])
    expect((await asked).kind).toBe('ready')
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('lets a seat new here go at once for a waiter, however short its stay', async () => {
    await registered()
    const made = await table()
    const [hot, cold, late] = names as [string, string, string]
    expect((await made.ensure(cold, null)).kind).toBe('ready')
    advance(1)
    expect((await made.ensure(hot, null)).kind).toBe('ready')
    advance(1)
    made.hold(hot)()
    const asked = made.ensure(late, null).then(outcome => outcome.kind)
    expect(await Promise.race([asked, tick(SERVED_MS).then(() => 'still waiting')])).toBe('ready')
    expect(marks(made)).toEqual([
      [hot, 0],
      [cold, 1],
      [late, 0],
    ])
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('does not take back a busy new seat before its least stay when no idle new seat is there', async () => {
    await registered()
    const made = await table()
    const [a, b, c] = names as [string, string, string]
    expect((await made.ensure(a, null)).kind).toBe('ready')
    advance(1)
    expect((await made.ensure(b, null)).kind).toBe('ready')
    const ha = made.hold(a)
    const hb = made.hold(b)
    const asked = made.ensure(c, null)
    await chance()
    expect(made.seatState().leaving).toEqual([])
    expect(marks(made)).toEqual([
      [a, 0],
      [b, 0],
    ])
    hb()
    await until(() => made.seatState().seated.includes(c))
    ha()
    expect((await asked).kind).toBe('ready')
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('takes idle seats that keep coming back at once for one round of the slots, the one used least lately first; then a waiter waits for the pace of one round in a least stay', async () => {
    await registered()
    const made = await table()
    const [a, b, c] = names as [string, string, string]
    const ready = async (domain: string) =>
      expect((await made.ensure(domain, null)).kind).toBe('ready')
    // Going over them all twice, as a restart does, makes nobody wait and spends nothing.
    for (const domain of [a, b, c, a, b, c, a, b]) await ready(domain)
    expect(made.seatState().seated.toSorted()).toEqual([a, b].toSorted())
    expect(marks(made).map(([, marked]) => marked)).toEqual([2, 2, 2])
    // Both seats came back twice: each of these takes one of them, unasked to wait.
    advance(1)
    made.hold(a)()
    await ready(c)
    expect(marks(made)).toContainEqual([b, 3])
    await ready(b)
    expect(marks(made)).toContainEqual([a, 3])
    const asked = made.ensure(a, null)
    advance(Q / SLOTS - 1)
    await chance()
    expect(made.seatState().waiting).toEqual([a])
    advance(1)
    await until(() => made.seatState().seated.includes(a))
    expect((await asked).kind).toBe('ready')
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('does not take a busy seat that came back before its least stay, whatever may still be spent', async () => {
    await registered()
    const made = await table()
    const [a, b, c] = names as [string, string, string]
    for (const domain of [a, b, c, a, b])
      expect((await made.ensure(domain, null)).kind).toBe('ready')
    const done = [made.hold(a), made.hold(b)]
    const asked = made.ensure(c, null)
    advance(Q - 1)
    await chance()
    expect(made.seatState().leaving).toEqual([])
    advance(1)
    await until(() => made.seatState().leaving.length === 1)
    for (const release of done) release()
    expect((await asked).kind).toBe('ready')
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('answers a domain still waiting for a seat at once when the provider closes, not when its wait runs out', async () => {
    await registered()
    const lifecycle = { closing: false }
    const made = await table({}, lifecycle)
    const [one, two, three] = names as [string, string, string]
    for (const domain of [one, two]) expect((await made.ensure(domain, null)).kind).toBe('ready')
    const asked = made.ensure(three, null).then(outcome => outcome.kind)
    await until(() => made.seatState().waiting.includes(three))
    tables.splice(tables.indexOf(made), 1)
    lifecycle.closing = true
    const closed = made.closeAll()
    const answer = await Promise.race([asked, tick(SERVED_MS).then(() => 'still waiting')])
    await closed
    expect(answer).toBe('closing')
  }, 60_000)

  it('negative control: with no minimum stay, a domain that comes back is taken back again at once (RateBound)', async () => {
    const result = await fixed(
      async (made, ask) => {
        await Promise.all([ask(0), ask(1)])
        for (let round = 0; round < 6; round += 1) for (const at of [2, 0, 1]) await ask(at)
      },
      { minStayMs: 0 },
    )
    expect(result.rate).toBe(false)
    expect(result.violations).toContainEqual(expect.stringContaining('rate'))
  }, 60_000)

  it('negative control: taking back only idle seats leaves a waiter without one (Served)', async () => {
    await registered()
    const made = await table({ yieldRule: 'idle' })
    const [a, b, c] = names as [string, string, string]
    expect((await made.ensure(a, null)).kind).toBe('ready')
    expect((await made.ensure(b, null)).kind).toBe('ready')
    const ha = made.hold(a)
    const hb = made.hold(b)
    const asked = made.ensure(c, null).then(outcome => outcome.kind)
    advance(Q * 3)
    await tick(20)
    // Without marking, a held domain starts its next operation before the waiter can take the seat.
    expect(made.seatState().leaving).toEqual([])
    const ha2 = made.hold(a)
    ha()
    const hb2 = made.hold(b)
    hb()
    advance(Q)
    await tick(20)
    expect(await Promise.race([asked, tick(200).then(() => 'pending')])).toBe('pending')
    ha2()
    hb2()
    expect(await asked).toBe('ready')
    tables.splice(tables.indexOf(made), 1)
    await made.closeAll()
  }, 60_000)

  it('negative control: handing a freed seat to anyone waiting breaks first-come order', async () => {
    const result = await fixed(
      async (made, ask, hold) => {
        await Promise.all([ask(0), ask(1)])
        await tick(5)
        hold(1)
        ask(2)
        await tick(5)
        ask(3)
        await tick(5)
        advance(Q)
        await until(() => made.seatState().waiting.length < 2)
      },
      { order: 'any' },
      true,
    )
    expect(result.order).toBe(false)
    expect(result.violations).toContainEqual(expect.stringContaining('order session/tenant-a/d'))
  }, 60_000)
})
