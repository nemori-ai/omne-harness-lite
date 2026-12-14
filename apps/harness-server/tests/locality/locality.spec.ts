import { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { CommitNotice, DomainRef, StorageNotices } from '@omne-harness/sql-contract'
import type { AskAnswer, PeerAnswerer } from '@omne-harness/sqlite-provider'
import { describe, expect, it } from 'vitest'
import {
  ABSENT,
  createLocality,
  LocalityService,
  localityUnavailable,
  matchAsked,
  type Asked,
  type BodyHandle,
  type BodyPeers,
  type LocalityRuntime,
  type UnitRef,
} from '../../src/locality/index.ts'
import type { TenantJob } from '../../src/rows/work-unit/tenant-jobs.ts'

const TENANT_TEXT = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})
const parsedTenant = tenantCodec.parse(TENANT_TEXT)
if (!parsedTenant.ok) throw new Error('bad tenant fixture')
const TENANT: TenantId = parsedTenant.value

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rules = Readonly<{
  forward: boolean
  dropOnRelease: boolean
  timeoutAsAbsent: boolean
  jobAnywhere: boolean
  localWakeOnly: boolean
}>

const DESIGN_RULES: Rules = {
  forward: true,
  dropOnRelease: true,
  timeoutAsAbsent: false,
  jobAnywhere: false,
  localWakeOnly: false,
}

type SimNode = {
  readonly id: string
  up: boolean
  dropNextAsk: boolean
  corruptNextAnswer: boolean
  readonly bodies: Set<string>
  readonly handlers: Map<string, PeerAnswerer>
  readonly noticeListeners: Set<(notice: CommitNotice) => void>
  readonly jobEntries: Map<string, TenantJob>
  readonly activeJobs: Map<string, () => void | Promise<void>>
  doing: boolean
  runtime: LocalityRuntime
}

function buildCluster(rules: Rules = DESIGN_RULES) {
  let holder: string | null = null
  let ledgerDown = false
  let owed = false
  let seq = 0
  let maxConcurrentDoers = 0
  const violations: string[] = []
  const pendingTimers: (() => void)[] = []
  const nodes = new Map<string, SimNode>()

  const flushTimers = (): void => {
    while (pendingTimers.length > 0) {
      const batch = pendingTimers.splice(0)
      for (const fn of batch) fn()
    }
  }

  for (const id of ['worker-1', 'worker-2', 'worker-3']) {
    const node: SimNode = {
      id,
      up: true,
      dropNextAsk: false,
      corruptNextAnswer: false,
      bodies: new Set<string>(),
      handlers: new Map<string, PeerAnswerer>(),
      noticeListeners: new Set(),
      jobEntries: new Map(),
      activeJobs: new Map(),
      doing: false,
      runtime: undefined as unknown as LocalityRuntime,
    }

    const peers: BodyPeers = {
      self: id,
      answer(topic, by) {
        node.handlers.set(topic, by)
        return () => void node.handlers.delete(topic)
      },
      async ask(owner, topic, asking): Promise<AskAnswer> {
        if (!rules.forward && owner !== id) {
          return { kind: 'answered', answer: { kind: 'absent' } }
        }
        const target = nodes.get(owner)
        if (target === undefined || !target.up) {
          return { kind: 'unknown', diagnostic: 'unit_holder_unreachable' }
        }
        if (target.dropNextAsk) {
          target.dropNextAsk = false
          return rules.timeoutAsAbsent
            ? { kind: 'answered', answer: { kind: 'absent' } }
            : { kind: 'unknown', diagnostic: 'timed_out' }
        }
        const fn = target.handlers.get(topic)
        if (fn === undefined)
          return { kind: 'failed', diagnostic: 'storage_service_serves_no_such_ask' }
        const answer = await fn(structuredClone(asking))
        if (target.corruptNextAnswer) {
          target.corruptNextAnswer = false
          return { kind: 'answered', answer: { kind: 'answered', answer: 'corrupted' } }
        }
        return { kind: 'answered', answer: structuredClone(answer) }
      },
      async holderOf(_domain: DomainRef) {
        if (ledgerDown) return undefined
        if (holder === null) return null
        const ownerNode = nodes.get(holder)
        return { owner: holder, live: ownerNode?.up === true }
      },
    }

    const notices: StorageNotices = {
      subscribe(listener) {
        node.noticeListeners.add(listener)
        return () => void node.noticeListeners.delete(listener)
      },
    }

    node.runtime = createLocality({
      jobs: {
        contribute(job) {
          node.jobEntries.set(job.key, job)
          return () => void node.jobEntries.delete(job.key)
        },
      },
      unit: async () => (rules.jobAnywhere ? node.up : holder === id && node.up),
      system: async () => holder === id && node.up,
      stand: undefined,
      tenants: async () => [TENANT_TEXT],
      notices,
      peers: () => peers,
      after: (_ms, run) => {
        let cancelled = false
        pendingTimers.push(() => {
          if (!cancelled && node.up) run()
        })
        return () => {
          cancelled = true
        }
      },
    })

    nodes.set(id, node)
  }

  const bodies = new Map<string, BodyHandle<{ tenant: string }, { present: string }>>()
  for (const [id, node] of nodes) {
    const handle = node.runtime.body<{ tenant: string }, { present: string }>(
      'test.body',
      asking => ({ kind: 'tenant', tenant: asking.tenant }),
      {
        async answer(asking) {
          return node.bodies.has(asking.tenant) ? { present: id } : ABSENT
        },
        read(raw) {
          if (
            typeof raw === 'object' &&
            raw !== null &&
            typeof Reflect.get(raw, 'present') === 'string'
          ) {
            return { present: String(Reflect.get(raw, 'present')) }
          }
          return undefined
        },
        drop(unit) {
          if (unit.kind === 'tenant') node.bodies.delete(unit.tenant)
        },
      },
    )
    bodies.set(id, handle)

    node.runtime.job('debt-payer', () => {
      if (!node.up) return
      if (!rules.jobAnywhere && holder !== id) return
      if (!owed) return
      node.doing = true
      const activeCount = [...nodes.values()].filter(n => n.doing).length
      if (activeCount > maxConcurrentDoers) maxConcurrentDoers = activeCount
      if (activeCount > 1) violations.push(`OneDoer violated: ${String(activeCount)} doers`)
      owed = false
      node.doing = false
    })
  }

  const syncJobsFor = (node: SimNode): void => {
    const shouldHold = node.up && (rules.jobAnywhere || holder === node.id)
    for (const [key, job] of node.jobEntries) {
      const stop = node.activeJobs.get(key)
      if (shouldHold && stop === undefined) {
        node.activeJobs.set(key, job.start(TENANT))
      } else if (!shouldHold && stop !== undefined) {
        void stop()
        node.activeJobs.delete(key)
      }
    }
  }

  const checkInvariants = (): void => {
    for (const [id, node] of nodes) {
      if (node.up && node.bodies.has(TENANT_TEXT) && holder !== id) {
        violations.push(`BodyAtHolder violated on ${id} while holder=${String(holder)}`)
      }
    }
  }

  return {
    nodes,
    bodies,
    violations,
    isOwed: () => owed,
    getHolder: () => holder,
    setLedgerDown(down: boolean) {
      ledgerDown = down
    },
    claim(id: string) {
      const node = nodes.get(id)!
      if (!node.up || holder !== null) return
      holder = id
      for (const n of nodes.values()) syncJobsFor(n)
      flushTimers()
      checkInvariants()
    },
    release(id: string) {
      const node = nodes.get(id)!
      if (holder !== id) return
      if (rules.dropOnRelease) node.runtime.dropUnit({ kind: 'tenant', tenant: TENANT_TEXT })
      holder = null
      syncJobsFor(node)
      flushTimers()
      checkInvariants()
    },
    fall(id: string) {
      const node = nodes.get(id)!
      if (!node.up) return
      node.up = false
      node.bodies.clear()
      node.doing = false
      node.activeJobs.clear()
      if (holder === id) holder = null
      checkInvariants()
    },
    restart(id: string) {
      const node = nodes.get(id)!
      if (node.up) return
      node.up = true
      syncJobsFor(node)
      checkInvariants()
    },
    beginBody(id: string) {
      const node = nodes.get(id)!
      if (holder === id && node.up) node.bodies.add(TENANT_TEXT)
      checkInvariants()
    },
    endBody(id: string) {
      const node = nodes.get(id)!
      if (holder === id && node.up) node.bodies.delete(TENANT_TEXT)
      checkInvariants()
    },
    commitDebt(writerId: string) {
      const writer = nodes.get(writerId)!
      if (!writer.up) return
      seq += 1
      owed = true
      for (const [id, node] of nodes) {
        if (!node.up) continue
        if (rules.localWakeOnly && id !== writerId) continue
        const notice: CommitNotice = {
          domain: { scope: { kind: 'tenant', tenant: TENANT_TEXT }, transactionDomain: 'shared' },
          generation: 1,
          seq,
          scopeSeq: seq,
        }
        for (const listener of node.noticeListeners) listener(notice)
      }
      if (rules.jobAnywhere) {
        let doers = 0
        for (const n of nodes.values()) {
          if (n.up) doers += 1
        }
        if (doers > 1 && owed) violations.push(`OneDoer violated: ${String(doers)} doers`)
      }
      flushTimers()
      checkInvariants()
    },
    async askAt(callerId: string): Promise<Asked<{ present: string }>> {
      const node = nodes.get(callerId)!
      const truthBefore = holder !== null && (nodes.get(holder)?.bodies.has(TENANT_TEXT) ?? false)
      const res = await bodies.get(callerId)!.ask({ tenant: TENANT_TEXT })
      const truthAfter = holder !== null && (nodes.get(holder)?.bodies.has(TENANT_TEXT) ?? false)
      if (node.up && res.kind === 'answered' && !truthBefore && !truthAfter) {
        violations.push('NoWrongDefinite violated: answered yes when body was never present')
      }
      if (node.up && res.kind === 'absent' && truthBefore && truthAfter) {
        violations.push(
          'NoWrongDefinite violated: answered absent when body was continuously present',
        )
      }
      return res
    },
  }
}

describe('locality constructs against Locality.tla properties and totalization table', () => {
  it('covers all 8 rows of the body holder-asking totalization table', async () => {
    const cluster = buildCluster()
    cluster.claim('worker-2')
    cluster.beginBody('worker-2')

    // Row 1: local has the body -> answered immediately
    expect(await cluster.askAt('worker-2')).toEqual({
      kind: 'answered',
      answer: { present: 'worker-2' },
    })
    // Row 4a: local absent, remote holder alive & has body -> answered
    expect(await cluster.askAt('worker-1')).toEqual({
      kind: 'answered',
      answer: { present: 'worker-2' },
    })

    // Row 5a: remote holder alive, message lost/timed out -> unknown (never absent!)
    cluster.nodes.get('worker-2')!.dropNextAsk = true
    expect(await cluster.askAt('worker-1')).toMatchObject({ kind: 'unknown' })

    // Row 5b: remote holder alive, answer malformed -> unknown (never absent!)
    cluster.nodes.get('worker-2')!.corruptNextAnswer = true
    expect(await cluster.askAt('worker-1')).toMatchObject({ kind: 'unknown' })

    // Row 4b: remote holder alive & deterministically says absent -> absent
    cluster.endBody('worker-2')
    expect(await cluster.askAt('worker-1')).toEqual({ kind: 'absent' })

    // Row 2: holder is this process itself & local absent -> absent
    expect(await cluster.askAt('worker-2')).toEqual({ kind: 'absent' })

    // Row 7: ledger unreachable -> unavailable
    cluster.setLedgerDown(true)
    expect(await cluster.askAt('worker-1')).toMatchObject({ kind: 'unavailable' })
    cluster.setLedgerDown(false)

    // Row 3: no process holds the unit -> absent (and DropOnRelease clears body)
    cluster.beginBody('worker-2')
    cluster.release('worker-2')
    expect(cluster.nodes.get('worker-2')!.bodies.size).toBe(0)
    expect(await cluster.askAt('worker-1')).toEqual({ kind: 'absent' })

    // Row 6: ledger names a holder whose process is down -> unavailable
    cluster.claim('worker-3')
    cluster.nodes.get('worker-3')!.up = false
    expect(await cluster.askAt('worker-1')).toMatchObject({ kind: 'unavailable' })
  })

  it('holds NoWrongDefinite, BodyAtHolder, OneDoer and Paid across randomized traces, and all 5 bad-* negative controls fail', async () => {
    const runRandomSuite = async (rules: Rules, seeds: number) => {
      const distinct = new Set<string>()
      const allViolations: string[] = []
      const workerIds = ['worker-1', 'worker-2', 'worker-3']

      for (let seed = 1; seed <= seeds; seed += 1) {
        const rand = mulberry32(seed)
        const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!
        const cluster = buildCluster(rules)
        const trace: string[] = []

        for (let step = 0; step < 30; step += 1) {
          const w = pick(workerIds)
          const op = Math.floor(rand() * 8)
          trace.push(`${String(op)}:${w}`)
          if (op === 0) cluster.claim(w)
          else if (op === 1) cluster.release(w)
          else if (op === 2) cluster.beginBody(w)
          else if (op === 3) cluster.endBody(w)
          else if (op === 4) {
            const liveCount = [...cluster.nodes.values()].filter(n => n.up).length
            if (liveCount > 1) cluster.fall(w)
          } else if (op === 5) cluster.restart(w)
          else if (op === 6) cluster.commitDebt(w)
          else {
            if (rand() < 0.25 && cluster.getHolder() !== null) {
              cluster.nodes.get(cluster.getHolder()!)!.dropNextAsk = true
            }
            if (cluster.nodes.get(w)!.up) await cluster.askAt(w)
          }
        }

        // Liveness check (`Paid`): once some worker is live and claims the unit, any owed debt must be paid.
        for (const id of workerIds) cluster.restart(id)
        if (cluster.getHolder() === null) cluster.claim('worker-1')
        if (cluster.isOwed()) allViolations.push(`Paid violated on seed ${String(seed)}`)
        allViolations.push(...cluster.violations)
        distinct.add(trace.join(','))
      }
      return { total: seeds, distinct: distinct.size, violations: allViolations }
    }

    const design = await runRandomSuite(DESIGN_RULES, 300)
    console.info(
      `locality property check: total=${String(design.total)} distinct=${String(design.distinct)} violations=${String(design.violations.length)}`,
    )
    expect(design.distinct).toBe(300)
    expect(design.violations).toEqual([])

    // Negative controls corresponding to the 5 bad-* configs of Locality.tla:
    const badNoForward = await runRandomSuite({ ...DESIGN_RULES, forward: false }, 80)
    expect(badNoForward.violations.some(v => v.includes('NoWrongDefinite'))).toBe(true)

    const badKeepOnRelease = await runRandomSuite({ ...DESIGN_RULES, dropOnRelease: false }, 80)
    expect(badKeepOnRelease.violations.some(v => v.includes('BodyAtHolder'))).toBe(true)

    const badTimeoutIsNo = await runRandomSuite({ ...DESIGN_RULES, timeoutAsAbsent: true }, 120)
    expect(badTimeoutIsNo.violations.some(v => v.includes('NoWrongDefinite'))).toBe(true)

    const badJobAnywhere = await runRandomSuite({ ...DESIGN_RULES, jobAnywhere: true }, 80)
    expect(badJobAnywhere.violations.some(v => v.includes('OneDoer'))).toBe(true)

    const badLocalWake = await runRandomSuite({ ...DESIGN_RULES, localWakeOnly: true }, 80)
    expect(badLocalWake.violations.some(v => v.includes('Paid'))).toBe(true)
  })

  it('enforces per-process vs tenant/instance limits at the unique owner', async () => {
    const cluster = buildCluster()
    cluster.claim('worker-2')
    const limits = new Map(
      [...cluster.nodes.entries()].map(([id, n]) => [
        id,
        n.runtime.limit('transcribe', 'tenant', 2),
      ]),
    )
    const a1 = await limits.get('worker-1')!.acquire(TENANT_TEXT)
    const a2 = await limits.get('worker-3')!.acquire(TENANT_TEXT)
    const a3 = await limits.get('worker-1')!.acquire(TENANT_TEXT)
    expect(a1).toMatchObject({ kind: 'answered', answer: { kind: 'acquired' } })
    expect(a2).toMatchObject({ kind: 'answered', answer: { kind: 'acquired' } })
    expect(a3).toEqual({ kind: 'answered', answer: { kind: 'full' } })

    if (a1.kind === 'answered' && a1.answer.kind === 'acquired') {
      await a1.answer.lease.release()
    }
    const a4 = await limits.get('worker-3')!.acquire(TENANT_TEXT)
    expect(a4).toMatchObject({ kind: 'answered', answer: { kind: 'acquired' } })
  })

  it('covers matchAsked, UnitRef domains, wire edge cases, systemJob, signal, views, limits, LocalityService and localityUnavailable', async () => {
    const arms = {
      answered: (n: number) => `ok:${String(n)}`,
      absent: () => 'none',
      unavailable: (d: string) => `unavail:${d}`,
      unknown: (d?: string) => `unk:${d ?? ''}`,
    }
    expect([
      matchAsked<number, string>({ kind: 'answered', answer: 7 }, arms),
      matchAsked<number, string>({ kind: 'absent' }, arms),
      matchAsked<number, string>({ kind: 'unavailable', diagnostic: 'down' }, arms),
      matchAsked<number, string>({ kind: 'unknown', diagnostic: 'lost' }, arms),
    ]).toEqual(['ok:7', 'none', 'unavail:down', 'unk:lost'])

    const unavailView = localityUnavailable.view('v', { tenant: async () => 1, all: async () => 1 })
    await unavailView.caughtUp(TENANT_TEXT)
    unavailView.withdraw()
    await localityUnavailable.caughtUp(TENANT_TEXT)
    const unavailJob = localityUnavailable.job('j', () => undefined)
    expect(await unavailJob.owns(TENANT_TEXT)).toBe(false)
    expect(unavailJob.holding(TENANT_TEXT)).toBe(false)
    expect(unavailJob.tenants()).toEqual([])
    await unavailJob.wake(TENANT_TEXT)
    unavailJob.withdraw()
    const unavailSysJob = localityUnavailable.systemJob('sj', () => undefined)
    expect(await unavailSysJob.owns()).toBe(false)
    await unavailSysJob.wake()
    unavailSysJob.withdraw()
    const unavailSig = localityUnavailable.signal('s')
    const unsubSig = unavailSig.subscribe(() => undefined)
    unavailSig.emit(TENANT_TEXT)
    unsubSig()
    unavailSig.withdraw()
    const unavailBody = localityUnavailable.body('b', () => ({ kind: 'system' }), {
      answer: async () => ABSENT,
      read: () => undefined,
      drop: () => undefined,
    })
    expect(await unavailBody.ask('x')).toEqual({
      kind: 'unavailable',
      diagnostic: 'locality_unavailable',
    })
    unavailBody.withdraw()
    localityUnavailable.dropUnit({ kind: 'system' })
    const unavailLim = localityUnavailable.limit('l', 'process', 1)
    expect(await unavailLim.acquire('k')).toEqual({
      kind: 'unavailable',
      diagnostic: 'locality_unavailable',
    })
    expect(await unavailLim.active('k')).toEqual({
      kind: 'unavailable',
      diagnostic: 'locality_unavailable',
    })
    unavailLim.withdraw()
    expect(await localityUnavailable.ownsTenant(TENANT_TEXT)).toBe(false)
    expect(await localityUnavailable.ownsSystem()).toBe(false)

    // Standalone runtime without stand or notices
    const solo = createLocality({
      jobs: { contribute: () => () => undefined },
      unit: async () => true,
      system: async () => true,
      stand: undefined,
      tenants: async () => [],
      notices: undefined,
      peers: () => undefined,
      after: () => () => undefined,
    })
    await solo.caughtUp(TENANT_TEXT)
    expect(await solo.standFor(TENANT_TEXT, false)).toEqual({ kind: 'held' })
    solo.close()

    const seenDomains: DomainRef[] = []
    const handlers = new Map<string, PeerAnswerer>()
    let currentPeers: BodyPeers | undefined
    let holderOwner = 'worker-2'
    let customAsk: (() => Promise<AskAnswer>) | undefined
    let askMode:
      | 'normal'
      | 'throw-error'
      | 'throw-string'
      | 'non-object'
      | 'bad-kind'
      | 'unreadable'
      | 'failed' = 'normal'
    const peersA: BodyPeers = {
      self: 'worker-1',
      answer(topic, by) {
        handlers.set(topic, by)
        return () => void handlers.delete(topic)
      },
      async ask(_owner, topic, asking) {
        if (customAsk !== undefined) return customAsk()
        if (askMode === 'throw-error') throw new Error('boom')
        if (askMode === 'throw-string') throw 'plain-boom'
        if (askMode === 'failed') return { kind: 'failed', diagnostic: 'peer_failed' }
        if (askMode === 'non-object') return { kind: 'answered', answer: null }
        if (askMode === 'bad-kind') return { kind: 'answered', answer: { kind: 'weird' } }
        if (askMode === 'unreadable') {
          return { kind: 'answered', answer: { kind: 'answered', answer: 123 } }
        }
        const fn = handlers.get(topic)
        if (!fn) return { kind: 'failed', diagnostic: 'no_topic' }
        return { kind: 'answered', answer: await fn(asking) }
      },
      async holderOf(domain) {
        seenDomains.push(domain)
        return { owner: holderOwner, live: true }
      },
    }

    let systemOwned = false
    let systemThrows = false
    let unitOwned = true
    let unitThrows = false
    let tenantsThrow = false
    const noticeSubs = new Set<(n: CommitNotice) => void>()
    const timers: { run: () => void; cancelled: boolean }[] = []
    let standResult: Awaited<
      ReturnType<NonNullable<Parameters<typeof createLocality>[0]['stand']>>
    > = { kind: 'unavailable', diagnostic: 'stand_down' }

    const rt = createLocality({
      jobs: {
        contribute(job) {
          const stop = job.start(TENANT)
          return () => void stop()
        },
      },
      unit: async () => {
        if (unitThrows) throw new Error('unit-err')
        return unitOwned
      },
      system: async () => {
        if (systemThrows) throw new Error('sys-err')
        return systemOwned
      },
      stand: async () => standResult,
      tenants: async () => {
        if (tenantsThrow) throw new Error('tenants-err')
        return [TENANT_TEXT]
      },
      notices: {
        subscribe(fn) {
          noticeSubs.add(fn)
          return () => void noticeSubs.delete(fn)
        },
      },
      peers: () => currentPeers,
      after: (_ms, run) => {
        const entry = { run, cancelled: false }
        timers.push(entry)
        return () => {
          entry.cancelled = true
        }
      },
    })

    const flush = () => {
      while (timers.length > 0) {
        const batch = timers.splice(0)
        for (const t of batch) if (!t.cancelled) t.run()
      }
    }

    const ctx = new Context()
    const svc = new LocalityService(ctx, rt)
    expect(LocalityService.provide).toBe('locality')
    expect(await svc.ownsTenant(TENANT_TEXT)).toBe(true)
    unitThrows = true
    expect(await svc.ownsTenant(TENANT_TEXT)).toBe(false)
    unitThrows = false
    expect(await svc.ownsSystem()).toBe(false)
    systemThrows = true
    expect(await svc.ownsSystem()).toBe(false)
    systemThrows = false

    const remoteAnswer = 'ok-val'
    let droppedAfterThrow = false
    const throwingBody = svc.body<string, string>('throw.drop', () => ({ kind: 'system' }), {
      answer: async () => ABSENT,
      read: () => undefined,
      drop: () => {
        throw new Error('drop-boom')
      },
    })
    const unitBody = svc.body<{ unit: UnitRef; valid?: boolean }, string>(
      'unit.routing',
      a => a.unit,
      {
        answer: async () => ABSENT,
        read: raw => (typeof raw === 'string' ? raw : undefined),
        drop: () => {
          droppedAfterThrow = true
        },
        packAsking: a => ({ u: a.unit, ok: a.valid ?? true }),
        unpackAsking: raw => {
          if (typeof raw !== 'object' || raw === null || Reflect.get(raw, 'ok') !== true) {
            return undefined
          }
          return { unit: Reflect.get(raw, 'u') as UnitRef }
        },
        packAnswer: r => r.toUpperCase(),
      },
    )
    svc.dropUnit({ kind: 'system' })
    expect(droppedAfterThrow).toBe(true)
    throwingBody.withdraw()

    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({ kind: 'absent' })

    currentPeers = peersA
    expect(await unitBody.ask({ unit: { kind: 'slot', slot: 'worker-1' } })).toEqual({
      kind: 'absent',
    })
    const registeredHandler = handlers.get('unit.routing')!
    await expect(registeredHandler({ ok: false })).rejects.toThrow('unit.routing: malformed asking')

    handlers.set('unit.routing', async raw => {
      const res = await registeredHandler(raw)
      if (typeof res === 'object' && res !== null && Reflect.get(res, 'kind') === 'absent') {
        return { kind: 'answered', answer: remoteAnswer.toUpperCase() }
      }
      return res
    })

    expect(
      await unitBody.ask({ unit: { kind: 'session', tenant: TENANT_TEXT, session: 'sess-1' } }),
    ).toEqual({ kind: 'answered', answer: 'OK-VAL' })
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'answered',
      answer: 'OK-VAL',
    })
    expect(await unitBody.ask({ unit: { kind: 'slot', slot: 'worker-2' } })).toEqual({
      kind: 'answered',
      answer: 'OK-VAL',
    })
    expect(
      await unitBody.ask({ unit: { kind: 'slot', slot: 'worker-2', tenant: TENANT_TEXT } }),
    ).toEqual({ kind: 'answered', answer: 'OK-VAL' })
    expect(seenDomains.map(d => d.scope.kind)).toEqual(['tenant', 'system', 'tenant'])

    askMode = 'throw-error'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'boom',
    })
    askMode = 'throw-string'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'plain-boom',
    })
    askMode = 'failed'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'peer_failed',
    })
    askMode = 'non-object'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'malformed_holder_answer',
    })
    askMode = 'bad-kind'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'malformed_holder_answer',
    })
    askMode = 'unreadable'
    expect(await unitBody.ask({ unit: { kind: 'system' } })).toEqual({
      kind: 'unknown',
      diagnostic: 'malformed_holder_answer',
    })
    askMode = 'normal'
    unitBody.withdraw()
    expect(handlers.has('unit.routing')).toBe(false)

    const tick = () => new Promise(r => setTimeout(r, 0))
    const sysReasons: string[] = []
    const sysJob = svc.systemJob('sys-k', reason => {
      sysReasons.push(reason)
      if (reason === 'woken') throw new Error('swallowed-sync')
    })
    await tick()
    expect(sysReasons).toEqual([])
    expect(await sysJob.owns()).toBe(false)

    systemOwned = true
    expect(await sysJob.owns()).toBe(true)
    const sysNotice: CommitNotice = {
      domain: { scope: { kind: 'system' }, transactionDomain: 'sys' },
      generation: 1,
      seq: 1,
      scopeSeq: 1,
    }
    for (const sub of noticeSubs) {
      sub({ ...sysNotice, own: true })
      sub({
        domain: { scope: { kind: 'tenant', tenant: TENANT_TEXT }, transactionDomain: 'shared' },
        generation: 1,
        seq: 2,
        scopeSeq: 2,
      })
    }
    expect(timers.length).toBe(0)

    for (const sub of noticeSubs) {
      sub(sysNotice)
      sub({ ...sysNotice, seq: 3, scopeSeq: 3 })
    }
    expect(timers.length).toBe(1)
    flush()
    await tick()
    expect(sysReasons).toEqual(['gained'])

    for (const sub of noticeSubs) sub({ ...sysNotice, seq: 4, scopeSeq: 4 })
    flush()
    await tick()
    expect(sysReasons).toEqual(['gained', 'noticed'])

    for (const sub of noticeSubs) sub({ kind: 'resubscribed' })
    await tick()
    expect(sysReasons).toEqual(['gained', 'noticed', 'resubscribed'])

    systemOwned = false
    await sysJob.wake()
    systemOwned = true
    await sysJob.wake()
    expect(sysReasons).toEqual(['gained', 'noticed', 'resubscribed', 'woken'])

    for (const sub of noticeSubs) sub({ ...sysNotice, seq: 5, scopeSeq: 5 })
    sysJob.withdraw()
    flush()
    await tick()
    expect(sysReasons.length).toBe(4)

    const tenantReasons: string[] = []
    const tJob = svc.job('t-job', (_t, r) => {
      tenantReasons.push(r)
    })
    expect(tJob.holding(TENANT_TEXT)).toBe(true)
    expect(tJob.holding('not-a-tenant')).toBe(false)
    expect(tJob.tenants()).toEqual([TENANT_TEXT])
    expect(await tJob.owns(TENANT_TEXT)).toBe(true)
    expect(await tJob.owns('not-a-tenant')).toBe(false)
    await tJob.wake('not-a-tenant')
    await tJob.wake(TENANT_TEXT)
    for (const sub of noticeSubs) sub({ kind: 'resubscribed' })
    expect(tenantReasons).toEqual(['gained', 'woken', 'resubscribed'])
    tJob.withdraw()
    expect(tJob.holding(TENANT_TEXT)).toBe(false)
    expect(await tJob.owns(TENANT_TEXT)).toBe(true)

    const sigEvents: string[] = []
    const sig = svc.signal('sig')
    const unsub1 = sig.subscribe(t => sigEvents.push(`1:${t}`))
    sig.subscribe(t => sigEvents.push(`2:${t}`))
    sig.emit(TENANT_TEXT)
    expect(sigEvents).toEqual([`1:${TENANT_TEXT}`, `2:${TENANT_TEXT}`])
    unsub1()
    for (const sub of noticeSubs) sub({ kind: 'resubscribed' })
    await new Promise(r => setTimeout(r, 0))
    expect(sigEvents).toEqual([`1:${TENANT_TEXT}`, `2:${TENANT_TEXT}`, `2:${TENANT_TEXT}`])
    tenantsThrow = true
    for (const sub of noticeSubs) sub({ kind: 'resubscribed' })
    await new Promise(r => setTimeout(r, 0))
    tenantsThrow = false
    sig.withdraw()
    sig.emit(TENANT_TEXT)
    expect(sigEvents.length).toBe(3)

    let rereadCount = 0
    let allCount = 0
    let viewThrows = false
    const v1 = svc.view('v1', {
      tenant: async () => {
        if (viewThrows) throw new Error('view-fail')
        rereadCount += 1
      },
      all: async () => {
        allCount += 1
      },
    })
    const v2 = svc.view('v2', {
      tenant: async () => undefined,
      all: async () => undefined,
    })
    await svc.caughtUp(TENANT_TEXT)
    expect(rereadCount).toBe(1)
    for (const sub of noticeSubs) sub({ kind: 'resubscribed' })
    flush()
    await new Promise(r => setTimeout(r, 0))
    expect(allCount).toBeGreaterThanOrEqual(1)

    expect(await rt.standFor(TENANT_TEXT, false)).toEqual({
      kind: 'unavailable',
      diagnostic: 'stand_down',
    })
    standResult = {
      kind: 'held',
      owner: 'worker-3',
      epoch: 1,
      committed: { generation: 1, seq: 5 },
      lastByOthers: 5,
    }
    expect(await rt.standFor(TENANT_TEXT, false)).toEqual({
      kind: 'elsewhere',
      owner: 'worker-3',
    })
    standResult = {
      kind: 'opened',
      epoch: 1,
      committed: { generation: 1, seq: 5 },
      lastByOthers: 5,
    }
    expect(await rt.standFor(TENANT_TEXT, false)).toEqual({ kind: 'held' })
    viewThrows = true
    standResult = {
      kind: 'opened',
      epoch: 1,
      committed: { generation: 1, seq: 9 },
      lastByOthers: 9,
    }
    expect(await rt.standFor(TENANT_TEXT, false)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the views of the tenant could not be read',
    })
    viewThrows = false

    v1.withdraw()
    v2.withdraw()

    const procLim = svc.limit('proc', 'process', 2)
    expect(await procLim.active()).toEqual({ kind: 'answered', answer: 0 })
    expect(await procLim.active('k1')).toEqual({ kind: 'answered', answer: 0 })
    const p1 = await procLim.acquire('k1')
    const p2 = await procLim.acquire('k1')
    const p3 = await procLim.acquire('k1')
    expect(p3).toEqual({ kind: 'answered', answer: { kind: 'full' } })
    expect(await procLim.active('k1')).toEqual({ kind: 'answered', answer: 2 })
    expect(await procLim.active()).toEqual({ kind: 'answered', answer: 2 })
    if (p1.kind === 'answered' && p1.answer.kind === 'acquired') {
      await p1.answer.lease.release()
      await p1.answer.lease.release()
    }
    expect(await procLim.active('k1')).toEqual({ kind: 'answered', answer: 1 })
    if (p2.kind === 'answered' && p2.answer.kind === 'acquired') {
      await p2.answer.lease.release()
    }
    expect(await procLim.active('k1')).toEqual({ kind: 'answered', answer: 0 })
    procLim.withdraw()

    currentPeers = peersA
    holderOwner = 'worker-1'
    systemOwned = true
    unitOwned = true
    const instLim = svc.limit('inst', 'instance', 1)
    const i1 = await instLim.acquire('global')
    expect(i1).toMatchObject({ kind: 'answered', answer: { kind: 'acquired' } })
    expect(await instLim.acquire('global')).toEqual({ kind: 'answered', answer: { kind: 'full' } })
    expect(await instLim.active('global')).toEqual({ kind: 'answered', answer: 1 })
    expect(await instLim.active()).toEqual({ kind: 'answered', answer: 1 })
    svc.dropUnit({ kind: 'tenant', tenant: TENANT_TEXT })
    expect(await instLim.active('global')).toEqual({ kind: 'answered', answer: 1 })
    svc.dropUnit({ kind: 'system' })
    expect(await instLim.active('global')).toEqual({ kind: 'answered', answer: 0 })

    const tenLim = svc.limit('ten', 'tenant', 1)
    const t1 = await tenLim.acquire(TENANT_TEXT)
    expect(t1).toMatchObject({ kind: 'answered', answer: { kind: 'acquired' } })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({ kind: 'answered', answer: 1 })
    svc.dropUnit({ kind: 'system' })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({ kind: 'answered', answer: 1 })
    svc.dropUnit({ kind: 'tenant', tenant: 'other-tenant' })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({ kind: 'answered', answer: 1 })
    svc.dropUnit({ kind: 'tenant', tenant: TENANT_TEXT })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({ kind: 'answered', answer: 0 })

    unitOwned = false
    expect(await tenLim.acquire(TENANT_TEXT)).toEqual({
      kind: 'unknown',
      diagnostic: 'limit_holder_moved',
    })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({ kind: 'answered', answer: 0 })

    const limHandler = handlers.get('locality.limit.ten')!
    for (const badAsk of [
      null,
      'str',
      { op: 'unknown' },
      { op: 'acquire', key: 123 },
      { op: 'release', key: 'k' },
      { op: 'release', token: 't' },
      { op: 'count', key: 123 },
    ]) {
      await expect(limHandler(badAsk)).rejects.toThrow('malformed asking')
    }
    unitOwned = true
    const rawAcq = (await limHandler({ op: 'acquire', key: TENANT_TEXT })) as {
      kind: string
      answer: { op: string; token: string }
    }
    expect(rawAcq.kind).toBe('answered')
    expect(await limHandler({ op: 'count', key: TENANT_TEXT })).toEqual({
      kind: 'answered',
      answer: { op: 'counted', value: 1 },
    })
    expect(await limHandler({ op: 'count' })).toEqual({
      kind: 'answered',
      answer: { op: 'counted', value: 1 },
    })
    expect(
      await limHandler({ op: 'release', key: TENANT_TEXT, token: rawAcq.answer.token }),
    ).toEqual({
      kind: 'answered',
      answer: { op: 'released' },
    })

    unitOwned = false
    holderOwner = 'worker-2'
    for (const badReply of [
      null,
      { op: 'other' },
      { op: 'acquired', token: 99 },
      { op: 'counted', value: 'nan' },
    ]) {
      customAsk = async () => ({
        kind: 'answered',
        answer: { kind: 'answered', answer: badReply },
      })
      expect(await tenLim.acquire(TENANT_TEXT)).toEqual({
        kind: 'unknown',
        diagnostic: 'malformed_holder_answer',
      })
    }
    customAsk = async () => ({
      kind: 'answered',
      answer: { kind: 'answered', answer: { op: 'counted', value: 1 } },
    })
    expect(await tenLim.acquire(TENANT_TEXT)).toEqual({
      kind: 'unknown',
      diagnostic: 'unexpected_limit_reply',
    })
    customAsk = async () => ({
      kind: 'answered',
      answer: { kind: 'answered', answer: { op: 'released' } },
    })
    expect(await tenLim.active(TENANT_TEXT)).toEqual({
      kind: 'unknown',
      diagnostic: 'unexpected_limit_reply',
    })
    customAsk = undefined

    instLim.withdraw()
    tenLim.withdraw()
    rt.close()
  })
})
