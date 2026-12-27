import type { SessionId } from '@omne-harness/session-contract'
import {
  instanceId,
  lineOfWork,
  relativePath,
  type CheckpointId,
  type InstanceId,
  type StepStood,
  type TakenEarly,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { createStepSide } from '../../../src/rows/workspace-copies/step-side.ts'
import { fixtureTenant } from '../../entry/support.ts'

const id = (letter: string) => instanceId(`wsi_${letter.repeat(26)}`)!
const [FEE, TAX, PLAIN] = [id('c'), id('d'), id('a')]
const at = {
  principal: 'agent',
  tenant: fixtureTenant('a'),
  session: 'ses_1' as SessionId,
  line: lineOfWork('ses_1')!,
}
const point = (of: string) => of.repeat(40) as CheckpointId
const BASE = point('0')
const NOTHING: TakenEarly = { kind: 'nothing' }
const clash = {
  id: 'clash-1',
  path: relativePath('src/cart.ts')!,
  kind: 'same-lines' as const,
  lines: [
    { base: { start: 8, count: 1 }, left: { start: 8, count: 1 }, right: { start: 8, count: 1 } },
  ],
  with: [{ kind: 'named' as const, landing: 'l0' as never, name: 'coupon' }],
  putAside: null,
  inCopy: 'own' as const,
  theirs: 'const coupon = 1',
}

function side(
  options: Readonly<{
    attached?: readonly InstanceId[] | null
    stand?: (copy: InstanceId, times: number) => Promise<StepStood>
    take?: (copy: InstanceId) => Promise<TakenEarly>
  }> = {},
) {
  const { attached = [FEE, PLAIN] } = options
  const seen = { stands: 0, atOnce: 0, most: 0, told: [] as string[], warned: [] as string[] }
  const steps = createStepSide({
    copies: () => ({
      among: async (_, all) => all.filter(each => each !== PLAIN),
      async stand(_, copy) {
        seen.stands += 1
        seen.most = Math.max(seen.most, (seen.atOnce += 1))
        try {
          return (
            (await options.stand?.(copy, seen.stands)) ?? {
              copy,
              checkpoint: point('1'),
              base: BASE,
            }
          )
        } finally {
          seen.atOnce -= 1
        }
      },
      takeIn: async (_, _line, copy) => options.take?.(copy) ?? NOTHING,
    }),
    attached: async () => attached,
    tell: async (_, request, text) => {
      seen.told.push(`${request} ${text}`)
      return true
    },
    warn: line => seen.warned.push(line),
  })
  return { seen, steps }
}
const inTime = new AbortController().signal

it('tells of each copy how it was before the step, and nothing of what is no copy', async () => {
  const both = side({ attached: [FEE, PLAIN, TAX] })
  expect(await both.steps.before(at, inTime)).toEqual({
    isMore: false,
    before: {
      copies: [
        { copy: FEE, checkpoint: point('1'), base: BASE },
        { copy: TAX, checkpoint: point('1'), base: BASE },
      ],
    },
  })
  for (const attached of [[PLAIN], [], null])
    expect((await side({ attached }).steps.before(at, inTime)).before).toBeUndefined()
})

it('says why there is no checkpoint, and the step goes on', async () => {
  const stand = async (copy: InstanceId) => ({ copy, missing: 'the disk is away' })
  expect(await side({ stand }).steps.before(at, inTime)).toEqual({
    isMore: false,
    before: { copies: [{ copy: FEE, missing: 'the disk is away' }] },
  })
})

it('does not wait longer than a step does; what comes late is told of the next step, and only one is under way at a time', async () => {
  const slow = Promise.withResolvers<StepStood>()
  const { seen, steps } = side({
    stand: async (copy, times) =>
      times === 1 ? slow.promise : { copy, missing: 'nothing newer came' },
  })
  const over = new AbortController()
  const first = steps.before(at, over.signal)
  await expect.poll(() => seen.stands).toBe(1)
  over.abort()
  const late = { copies: [{ copy: FEE, missing: 'it took longer than a step waits' }] }
  expect((await first).before).toEqual(late)

  const again = new AbortController()
  const second = steps.before(at, again.signal)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(seen.stands).toBe(1)
  again.abort()
  expect((await second).before).toEqual(late)

  const third = steps.before(at, inTime)
  slow.resolve({ copy: FEE, checkpoint: point('7'), base: BASE })
  expect((await third).before).toEqual({ copies: [{ copy: FEE, missing: 'nothing newer came' }] })
  expect(seen.most).toBe(1)
})

it('tells of a late checkpoint where the step itself brings none in time', async () => {
  const slow = Promise.withResolvers<StepStood>()
  const never = new Promise<StepStood>(() => undefined)
  const { seen, steps } = side({
    stand: (_, times) => (times === 1 ? slow.promise : never),
  })
  const over = new AbortController()
  const first = steps.before(at, over.signal)
  await expect.poll(() => seen.stands).toBe(1)
  over.abort()
  await first
  const next = new AbortController()
  const second = steps.before(at, next.signal)
  slow.resolve({ copy: FEE, checkpoint: point('7'), base: BASE })
  await expect.poll(() => seen.stands).toBe(2)
  next.abort()
  expect((await second).before).toEqual({
    copies: [{ copy: FEE, checkpoint: point('7'), base: BASE }],
  })
})

it('tells once of what clashes and did not come in, with the place, whose it is and what is there', async () => {
  const { seen, steps } = side({
    take: async () => ({ kind: 'took', brought: null, notTaken: [clash] }),
  })
  expect((await steps.before(at, inTime)).isMore).toBe(true)
  expect(seen.told).toHaveLength(1)
  expect(seen.told[0]).toMatch(
    /^not-taken\/clash-1 .*src\/cart\.ts .*"coupon".*line 9.*const coupon = 1/su,
  )
  expect((await steps.before(at, inTime)).isMore).toBe(false)
  expect(seen.told).toHaveLength(1)
})

it('the end of a round waits for what still comes into its copies', async () => {
  const taking = Promise.withResolvers<TakenEarly>()
  const { steps } = side({ take: () => taking.promise })
  const over = new AbortController()
  const step = steps.before(at, over.signal)
  await new Promise(resolve => setTimeout(resolve, 5))
  over.abort()
  await step
  let isSettled = false
  const settled = steps.settled(at.session, inTime).then(() => (isSettled = true))
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(isSettled).toBe(false)
  taking.resolve(NOTHING)
  await settled
  expect(isSettled).toBe(true)
})
