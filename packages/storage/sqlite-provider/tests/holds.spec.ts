import { describe, expect, it } from 'vitest'
import { Holds } from '../src/holds.ts'
import type { OpenAnswer } from '../src/leases.ts'
import { commitRequest, buildMaterials, makeWorkspace } from './support.ts'

const KEY = 'tenant-a/domain-a'

async function request() {
  const workspace = await makeWorkspace()
  try {
    return commitRequest(await buildMaterials(workspace))
  } finally {
    await workspace.remove()
  }
}

function asked(answers: OpenAnswer[]) {
  const calls: [string, string][] = []
  const ask = (domain: string, owner: string): Promise<OpenAnswer> => {
    calls.push([domain, owner])
    return Promise.resolve(answers.shift() ?? { kind: 'unavailable', diagnostic: 'no answer left' })
  }
  return { calls, ask }
}

describe('the holds of one connection', () => {
  it('claims the domain of a commit once, and sends every commit to it under that epoch', async () => {
    const input = await request()
    const { calls, ask } = asked([{ kind: 'opened', epoch: 4 }])
    const holds = new Holds({ owner: 'worker-2', claims: () => true }, ask)
    expect(await holds.under(input, undefined)).toEqual({ options: { epoch: 4 } })
    expect(await holds.under(input, { share: 'a' })).toEqual({ options: { share: 'a', epoch: 4 } })
    expect(calls).toEqual([[KEY, 'worker-2']])
  })

  it('asks once for two commits that arrive together', async () => {
    const input = await request()
    const { calls, ask } = asked([{ kind: 'opened', epoch: 1 }])
    const holds = new Holds({ owner: 'worker-2', claims: () => true }, ask)
    const both = await Promise.all([holds.under(input, undefined), holds.under(input, undefined)])
    expect(both).toEqual([{ options: { epoch: 1 } }, { options: { epoch: 1 } }])
    expect(calls).toHaveLength(1)
  })

  it('keeps the epoch a caller named itself', async () => {
    const input = await request()
    const { ask } = asked([{ kind: 'opened', epoch: 4 }])
    const holds = new Holds({ owner: 'worker-2', claims: () => true }, ask)
    expect(await holds.under(input, { epoch: 3 })).toEqual({ options: { epoch: 3 } })
  })

  it('refuses the commit when the domain is held elsewhere, or the service cannot say', async () => {
    const input = await request()
    const { ask } = asked([
      { kind: 'held', epoch: 2, owner: 'worker-3' },
      { kind: 'unavailable', diagnostic: 'storage_service_gone' },
    ])
    const holds = new Holds({ owner: 'worker-2', claims: () => true }, ask)
    expect(await holds.under(input, undefined)).toEqual({ refused: 'epoch_not_current' })
    expect(await holds.under(input, undefined)).toEqual({ refused: 'storage_service_gone' })
  })

  it('leaves alone a commit to a domain its holder does not claim, and one of a connection that holds as nobody', async () => {
    const input = await request()
    const { calls, ask } = asked([])
    expect(
      await new Holds({ owner: 'worker-2', claims: () => false }, ask).under(input, undefined),
    ).toEqual({ options: undefined })
    expect(await new Holds(undefined, ask).under(input, { share: 'a' })).toEqual({
      options: { share: 'a' },
    })
    expect(calls).toEqual([])
  })

  it('sends the epoch of a domain it opened by hand, and stops once it released it or lost the connection', async () => {
    const input = await request()
    const { ask } = asked([
      { kind: 'opened', epoch: 7 },
      { kind: 'opened', epoch: 8 },
    ])
    const holds = new Holds(undefined, ask)
    await holds.open(KEY, 'worker-2')
    expect(await holds.under(input, undefined)).toEqual({ options: { epoch: 7 } })
    holds.released(KEY)
    expect(await holds.under(input, undefined)).toEqual({ options: undefined })
    await holds.open(KEY, 'worker-2')
    holds.lost()
    expect(await holds.under(input, undefined)).toEqual({ options: undefined })
    expect(await holds.hold(KEY)).toEqual({
      kind: 'unavailable',
      diagnostic: 'this connection holds as nobody',
    })
  })

  it('does not cache an opened epoch when released or lost ran while open was in flight', async () => {
    let resolve!: (answer: { kind: 'opened'; epoch: number }) => void
    const holds = new Holds(
      { owner: 'worker-2', claims: () => true },
      () => new Promise(r => void (resolve = r)),
    )
    const opening = holds.hold(KEY)
    holds.released(KEY)
    resolve({ kind: 'opened', epoch: 9 })
    await opening
    expect(holds.epochOf(KEY)).toBeUndefined()
  })

  it.each([
    ['released', (holds: Holds) => holds.released('tenant-a/domain-b')],
    [
      'stood',
      (holds: Holds) =>
        holds.stand('tenant-a/domain-b', async () => ({
          kind: 'unavailable',
          diagnostic: 'not now',
        })),
    ],
  ] as const)(
    'keeps an opened epoch when another domain is %s while the open is in flight',
    async (_what, other) => {
      let resolve!: (answer: OpenAnswer) => void
      const holds = new Holds(
        { owner: 'worker-2', claims: () => true },
        () => new Promise(r => void (resolve = r)),
      )
      const opening = holds.hold(KEY)
      await other(holds)
      resolve({ kind: 'opened', epoch: 9 })
      await opening
      expect(holds.epochOf(KEY)).toBe(9)
    },
  )

  it('keeps the newer of what an open and a stand of the same domain said, whichever answer comes first', async () => {
    const AT = { committed: { generation: 1, seq: 0 }, lastByOthers: 0 }
    const before = { kind: 'held', owner: 'worker-1', ...AT, epoch: 8 } as const
    let resolve!: (answer: OpenAnswer) => void
    const made = () =>
      new Holds(
        { owner: 'worker-2', claims: () => true },
        () => new Promise(r => void (resolve = r)),
      )
    for (const said of [before, { kind: 'unavailable', diagnostic: 'not now' } as const]) {
      const standFirst = made()
      const opening = standFirst.hold(KEY)
      await standFirst.stand(KEY, async () => said)
      resolve({ kind: 'opened', epoch: 9 })
      await opening
      expect(standFirst.epochOf(KEY)).toBe(9)
    }
    const openFirst = made()
    const opening = openFirst.hold(KEY)
    resolve({ kind: 'opened', epoch: 9 })
    await opening
    await openFirst.stand(KEY, async () => before)
    expect(openFirst.epochOf(KEY)).toBe(9)
  })

  it('takes what the ledger just said over what it remembered: held forgets the epoch, opened keeps the new one', async () => {
    const { calls, ask } = asked([{ kind: 'opened', epoch: 4 }])
    const holds = new Holds({ owner: 'worker-2', claims: () => true }, ask)
    const AT = { committed: { generation: 1, seq: 0 }, lastByOthers: 0 }
    await holds.hold(KEY)
    await holds.stand(KEY, async () => ({ kind: 'held', owner: 'worker-1', ...AT, epoch: 5 }))
    expect(holds.epochOf(KEY)).toBeUndefined()
    await holds.stand(KEY, async () => ({ kind: 'opened', ...AT, epoch: 6 }))
    expect(holds.epochOf(KEY)).toBe(6)
    await holds.stand(KEY, async () => ({
      kind: 'unavailable',
      diagnostic: 'storage_service_gone',
    }))
    expect(holds.epochOf(KEY)).toBe(6)
    expect(await holds.hold(KEY)).toEqual({ kind: 'opened', epoch: 6 })
    expect(calls).toHaveLength(1)
  })
})
