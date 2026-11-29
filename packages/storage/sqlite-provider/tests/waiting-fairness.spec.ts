import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { WaitingQueue, type Acquired, type Fit, type Resource } from '../src/waiting.ts'

type Need = Readonly<{ domain: string; share: string }>

const FLOWS: readonly Need[] = [
  { domain: 'd1', share: 'A' },
  { domain: 'd1', share: 'B' },
  { domain: 'd1', share: 'C' },
  { domain: 'd2', share: '' },
  { domain: 'd2', share: 'D' },
]
const PER_DOMAIN = 3
const GLOBAL = 4
const SHARE_CAP: Readonly<Record<string, number>> = { A: 3, B: 1, C: 2, D: 1, '': PER_DOMAIN }

type Op =
  | Readonly<{ kind: 'arrive'; flow: number }>
  | Readonly<{ kind: 'release'; pick: number }>
  | Readonly<{ kind: 'abort'; pick: number }>

const busy = fc.constantFrom(0, 0, 0, 0, 1, 1, 2, 3, 4)

const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant('arrive' as const), flow: busy }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('release' as const), pick: fc.nat(7) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('abort' as const), pick: fc.nat(7) }) },
)

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const same = (a: Need, b: Need): boolean => a.domain === b.domain && a.share === b.share

type Request = {
  readonly id: number
  readonly flow: Need
  state: 'waiting' | 'held' | 'left'
  release: (() => void) | null
  readonly abort: AbortController
}

/** What the model says of one run: it keeps its own account from the answers alone. */
class Account {
  readonly requests: Request[] = []
  readonly passedDomain = new Map<Need, number>(FLOWS.map(flow => [flow, 0]))
  readonly passedAll = new Map<Need, number>(FLOWS.map(flow => [flow, 0]))

  waiting(flow?: Need): Request[] {
    return this.requests.filter(
      request => request.state === 'waiting' && (flow === undefined || same(request.flow, flow)),
    )
  }
  held(match: (flow: Need) => boolean = () => true): Request[] {
    return this.requests.filter(request => request.state === 'held' && match(request.flow))
  }
  waitingIn(domain: string): number {
    return this.waiting().filter(request => request.flow.domain === domain).length
  }
  shareFull(flow: Need): boolean {
    return this.held(other => same(other, flow)).length >= (SHARE_CAP[flow.share] ?? 0)
  }
  domainFull(domain: string): boolean {
    return this.held(other => other.domain === domain).length >= PER_DOMAIN
  }
  fits(flow: Need): boolean {
    return (
      !this.shareFull(flow) && !this.domainFull(flow.domain) && this.held().length < GLOBAL
    )
  }

  granted(request: Request): void {
    const first = this.waiting(request.flow)[0]
    expect(first?.id, 'the oldest waiter of a flow is served first').toBe(request.id)
    request.state = 'held'
    for (const flow of FLOWS) {
      if (same(flow, request.flow) || this.waiting(flow).length === 0 || this.shareFull(flow)) {
        this.passedDomain.set(flow, 0)
        this.passedAll.set(flow, 0)
        continue
      }
      if (flow.domain === request.flow.domain)
        this.passedDomain.set(flow, (this.passedDomain.get(flow) ?? 0) + 1)
      this.passedAll.set(
        flow,
        this.domainFull(flow.domain) ? 0 : (this.passedAll.get(flow) ?? 0) + 1,
      )
    }
    for (const flow of FLOWS) {
      const rivals = FLOWS.filter(other => other.domain === flow.domain).length - 1
      expect(this.passedDomain.get(flow), `FairTurn in ${flow.domain}`).toBeLessThanOrEqual(rivals)
      expect(this.passedAll.get(flow), 'FairTurn in all').toBeLessThanOrEqual(FLOWS.length - 1)
    }
  }

  checkCapacity(): void {
    expect(this.held().length).toBeLessThanOrEqual(GLOBAL)
    expect(this.waiting().length).toBeLessThanOrEqual(GLOBAL)
    for (const flow of FLOWS) {
      expect(this.held(other => same(other, flow)).length).toBeLessThanOrEqual(
        SHARE_CAP[flow.share] ?? 0,
      )
      expect(this.held(other => other.domain === flow.domain).length).toBeLessThanOrEqual(
        PER_DOMAIN,
      )
      expect(this.waitingIn(flow.domain)).toBeLessThanOrEqual(PER_DOMAIN)
      if (this.waiting(flow).length > 0) expect(this.fits(flow), 'NoIdleFit').toBe(false)
    }
  }
}

function world() {
  const byFlow = new Map<string, number>()
  const byDomain = new Map<string, number>()
  let count = 0
  const key = (need: Need): string => `${need.domain}/${need.share}`
  const resource: Resource<Need> = {
    fit: (need): Fit => {
      if ((byFlow.get(key(need)) ?? 0) >= (SHARE_CAP[need.share] ?? 0)) return 'share'
      if ((byDomain.get(need.domain) ?? 0) >= PER_DOMAIN) return 'domain'
      return count < GLOBAL ? 'fits' : 'global'
    },
    take: need => {
      byFlow.set(key(need), (byFlow.get(key(need)) ?? 0) + 1)
      byDomain.set(need.domain, (byDomain.get(need.domain) ?? 0) + 1)
      count += 1
      return () => {
        byFlow.set(key(need), (byFlow.get(key(need)) ?? 1) - 1)
        byDomain.set(need.domain, (byDomain.get(need.domain) ?? 1) - 1)
        count -= 1
      }
    },
  }
  return new WaitingQueue(resource, { perDomain: PER_DOMAIN, global: GLOBAL })
}

async function run(ops: readonly Op[]): Promise<void> {
  const queue = world()
  const account = new Account()
  const full: Request[] = []
  const broken: unknown[] = []
  const answered = (request: Request) => (acquired: Acquired) => {
    if (acquired.kind === 'granted') {
      request.release = acquired.release
      try {
        account.granted(request)
      } catch (error) {
        broken.push(error)
      }
    } else {
      if (acquired.kind === 'full') full.push(request)
      request.state = 'left'
    }
  }
  try {
    for (const next of ops) {
      if (broken.length > 0) throw broken[0]
      full.length = 0
      if (next.kind === 'arrive') {
        const flow = FLOWS[next.flow]!
        const scope = account.waitingIn(flow.domain) >= PER_DOMAIN ? flow.domain : null
        const listFull = scope !== null || account.waiting().length >= GLOBAL
        const lengths = FLOWS.filter(other => scope === null || other.domain === scope).map(
          other => account.waiting(other).length,
        )
        const longest = Math.max(...lengths)
        const own = account.waiting(flow).length
        const before = new Map(FLOWS.map(other => [other, account.waiting(other).length]))
        const request: Request = {
          id: account.requests.length,
          flow,
          state: 'waiting',
          release: null,
          abort: new AbortController(),
        }
        account.requests.push(request)
        void Promise.resolve(queue.acquire(flow, 10_000, request.abort.signal)).then(
          answered(request),
        )
        await settle()
        expect(full.length, 'one arrival sends at most one request away').toBeLessThanOrEqual(1)
        const gone = full[0]
        if (gone !== undefined) {
          expect(listFull, 'only a full list refuses').toBe(true)
          if (gone === request) expect(own + 2, 'LightKept: refused').toBeGreaterThan(longest)
          else {
            expect(before.get(gone.flow), 'LightKept: sent away').toBe(longest)
            expect(own + 2, 'room is made for a short flow only').toBeLessThanOrEqual(longest)
          }
        } else if (listFull) expect.fail('a full list took a request and sent nobody away')
      } else if (next.kind === 'release') {
        const held = account.held()
        const request = held[next.pick % Math.max(held.length, 1)]
        if (request !== undefined) {
          request.state = 'left'
          request.release?.()
          await settle()
        }
      } else {
        const waiting = account.waiting()
        const request = waiting[next.pick % Math.max(waiting.length, 1)]
        if (request !== undefined) {
          request.abort.abort()
          await settle()
          expect(request.state).toBe('left')
        }
      }
      account.checkCapacity()
    }
    if (broken.length > 0) throw broken[0]
  } finally {
    queue.close()
    await settle()
  }
}

const arrive = (flow: number): Op => ({ kind: 'arrive', flow })
const release: Op = { kind: 'release', pick: 0 }

const ONE_SHARE_KEEPS_COMING: readonly Op[] = [
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(1),
  release,
  arrive(0),
  release,
  arrive(0),
  release,
]

const SHORT_SHARE_MEETS_A_FULL_LIST: readonly Op[] = [
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(0),
  arrive(1),
]

describe('WaitingQueue: any order of arrivals, releases and aborts', () => {
  it('keeps the turns fair and refuses only the longest flows (FairTurn, LightKept)', async () => {
    await fc.assert(fc.asyncProperty(fc.array(op, { maxLength: 160 }), run), {
      numRuns: 400,
      examples: [[[...ONE_SHARE_KEEPS_COMING]], [[...SHORT_SHARE_MEETS_A_FULL_LIST]]],
    })
  })
})
