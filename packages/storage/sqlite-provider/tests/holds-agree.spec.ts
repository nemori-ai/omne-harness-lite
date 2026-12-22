import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Holds } from '../src/holds.ts'
import { Leases } from '../src/leases.ts'

const DOMAINS = ['tenant-a/one', 'tenant-a/two']
const AT = { committed: { generation: 1, seq: 0 }, lastByOthers: 0 }

type Step = Readonly<{ kind: 'hold' | 'stand' | 'release' | 'other' | 'answer'; domain: string }>

const steps = fc.array(
  fc.record<Step>({
    kind: fc.constantFrom('hold', 'stand', 'release', 'other', 'answer', 'answer'),
    domain: fc.constantFrom(...DOMAINS),
  }),
  { maxLength: 24 },
)

const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
}

/** One connection and the real ledger: the ledger decides at once, its answers arrive later and in order. */
function connected() {
  const leases = new Leases()
  const me = {}
  const another = {}
  const due: (() => void)[] = []
  const later = <T>(answer: T): Promise<T> => new Promise(arrive => due.push(() => arrive(answer)))
  const holds = new Holds({ owner: 'worker-1', claims: () => true }, (domain, owner) =>
    later(leases.open(domain, owner, me)),
  )
  const answer = async (): Promise<void> => {
    due.shift()?.()
    await settled()
  }
  const act: Record<Step['kind'], (domain: string) => void | Promise<void>> = {
    hold: domain => void holds.hold(domain),
    stand: domain =>
      void holds.stand(domain, () => later({ ...leases.stand(domain, 'worker-1', me), ...AT })),
    release: domain => {
      holds.released(domain)
      leases.close(domain, me)
    },
    other: domain => {
      if (!leases.close(domain, another)) leases.open(domain, 'worker-2', another)
    },
    answer,
  }
  const ledger = (domain: string): number | undefined => {
    const held = leases.held(domain)
    return held?.owner === 'worker-1' ? held.epoch : undefined
  }
  const quiet = async (): Promise<void> => {
    while (due.length > 0) await answer()
  }
  return { holds, act, ledger, quiet }
}

describe('what a connection remembers of its holds', () => {
  it('is what the ledger has, once every answer arrived, in whatever order the asks were made', async () => {
    await fc.assert(
      fc.asyncProperty(steps, async taken => {
        const { holds, act, ledger, quiet } = connected()
        for (const { kind, domain } of taken) await act[kind](domain)
        await quiet()
        for (const domain of DOMAINS) expect(holds.epochOf(domain)).toBe(ledger(domain))
      }),
      { numRuns: 2_000 },
    )
  })
})
