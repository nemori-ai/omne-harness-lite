// What a connection remembers it holds, against the ledger that decides it, with requests and answers in any interleaving.
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { Holds } from '../src/holds.ts'
import { Leases, type OpenAnswer } from '../src/leases.ts'

const DOMAINS = ['tenant-a/slot', 'tenant-a/session'] as const
const OWNER = 'worker-1'

const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
}

/** One connection: requests reach the ledger in order, and answers come back in order, each when it is let through. */
function connection() {
  const leases = new Leases()
  const me = {}
  const requests: (() => void)[] = []
  const answers: (() => void)[] = []
  const call = <T>(ask: () => T): Promise<T> =>
    new Promise(resolve => {
      requests.push(() => {
        const answer = ask()
        answers.push(() => resolve(answer))
      })
    })
  const holds = new Holds({ owner: OWNER, claims: () => true }, (domain, owner) =>
    call((): OpenAnswer => leases.open(domain, owner, me)),
  )
  const acts = {
    hold: (domain: string) => void holds.hold(domain),
    release: (domain: string) => {
      holds.released(domain)
      void call(() => leases.close(domain, me))
    },
    stand: (domain: string) => {
      void holds.learn(
        domain,
        call((): OpenAnswer => leases.open(domain, OWNER, me)),
      )
    },
    serve: () => requests.shift()?.(),
    answer: () => answers.shift()?.(),
  }
  return { leases, holds, acts, busy: () => requests.length + answers.length > 0 }
}

const step = fc.record({
  act: fc.constantFrom('hold', 'release', 'stand', 'serve', 'answer'),
  domain: fc.constantFrom(...DOMAINS),
})

it('once nothing is on its way, the connection remembers exactly the holds the ledger gives it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 30 }), async steps => {
      const { leases, holds, acts, busy } = connection()
      for (const { act, domain } of steps) {
        acts[act as keyof typeof acts](domain)
        await settled()
      }
      while (busy()) {
        acts.serve()
        acts.answer()
        await settled()
      }
      for (const domain of DOMAINS) expect(holds.epochOf(domain)).toBe(leases.held(domain)?.epoch)
    }),
    { numRuns: 2000 },
  )
})
