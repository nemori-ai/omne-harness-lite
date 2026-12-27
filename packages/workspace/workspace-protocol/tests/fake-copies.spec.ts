import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { CREW_STEPS, crewOf, fakeCopies } from '@omne-harness/workspace-protocol/testing'
import { tenant as text } from './fixtures/samples.ts'

const tenant = readTenantText(text)!
const at = { tenant, workspace: 'wsp_1' }
const bodyOf = <A extends Readonly<{ outcome: string }>>(answer: A) => {
  if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
  return (answer as Extract<A, { outcome: 'succeeded' }> & { body: unknown })['body'] as Extract<
    A,
    { outcome: 'succeeded'; body: unknown }
  >['body']
}
const stages = async (fake: ReturnType<typeof fakeCopies>) =>
  Object.fromEntries(
    bodyOf(await fake.calls['list-copies'](at)).copies.map(copy => [
      copy.kind === 'own' ? copy.name : copy.kind,
      typeof copy.stage === 'string' ? copy.stage : copy.stage.kind,
    ]),
  )
const list = async (fake: ReturnType<typeof fakeCopies>) =>
  bodyOf(await fake.calls['list-landings']({ ...at, source: 'wsi_1' })).landings

describe('three lines on one shop', () => {
  it('go their way step by step, each step answered as the service answers', async () => {
    const fake = fakeCopies()
    const crew = crewOf(fake)
    const seen: Record<string, unknown> = {}
    for (const step of CREW_STEPS) {
      crew.through(step)
      seen[step] = await stages(fake)
      for (const { copy } of fake.copies())
        bodyOf(await fake.calls['look-at-copy']({ ...at, copy }))
      for (const { landing } of await list(fake))
        bodyOf(await fake.calls['read-landing']({ ...at, landing }))
    }
    expect(seen).toMatchObject({
      dispatched: { 优惠券: 'working', 运费: 'working', 税: 'working' },
      'coupon-landed': { 优惠券: 'done', 运费: 'working', 税: 'working' },
      'shipping-clashes': { 运费: 'rework' },
      'shipping-landed': { 运费: 'done', 税: 'working' },
      'tax-fails': { 税: 'rework' },
      'tax-landed': { 优惠券: 'done', 运费: 'done', 税: 'done' },
    })
  })

  it('leaves what landed in a list, the latest first, and says of the one that was undone that it is out', async () => {
    const fake = fakeCopies()
    const crew = crewOf(fake)
    crew.through('shipping-undone')
    const [tax, shipping, coupon] = await list(fake)
    expect([tax, shipping, coupon].map(row => row?.standing.kind)).toEqual(['in', 'out', 'in'])
    const { copy } = bodyOf(await fake.calls['look-at-copy']({ ...at, copy: crew.lines.shipping }))
    expect(copy.stage).toMatchObject({ kind: 'done', landed: { isOut: true } })
    crew.through('shipping-again')
    expect(fake.standing(crew.landings.shipping).kind).toBe('in')
  })

  it('gives each file as it was before and after that one landing', async () => {
    const fake = fakeCopies()
    const crew = crewOf(fake)
    crew.through('tax-landed')
    const landing = crew.landings.shipping
    const textOf = async (side: 'before' | 'after') => {
      const asked = { ...at, landing, path: 'src/cart.ts', side }
      const file = bodyOf(await fake.calls['read-landed-file'](asked))
      return file.kind === 'file' ? new TextDecoder().decode(file.part) : file.kind
    }
    expect(await textOf('before')).toContain('return Math.max(0, sum - off)')
    expect(await textOf('after')).toContain('return paid + shipping(paid)\n')
  })
})

describe('what a person does', () => {
  const landedOnce = (moves: 'at-once' | 'held' = 'at-once') => {
    const fake = fakeCopies({ moves })
    const copy = fake.copy({ name: '优惠券' })
    return { fake, copy, landing: fake.land(copy, { 'a.ts': ['1', '2'] }) }
  }

  it('undoes and does again, once for each name, and answers so when it is so already', async () => {
    const { fake, landing } = landedOnce()
    const undo = (operation: string) => fake.calls['undo-landing']({ ...at, landing, operation })
    expect(await undo('op-1')).toMatchObject({ outcome: 'succeeded' })
    expect(fake.standing(landing).kind).toBe('out')
    expect(await undo('op-2')).toMatchObject({ outcome: 'no-change' })
    const redo = { ...at, landing, operation: 'op-3' }
    expect(await fake.calls['redo-landing'](redo)).toMatchObject({ outcome: 'succeeded' })
    expect(await undo('op-1')).toMatchObject({ outcome: 'succeeded' })
    expect(fake.standing(landing).kind).toBe('in')
  })

  it('tells the query whether it was done, and refuses another thing by the same name', async () => {
    const { fake, copy, landing } = landedOnce()
    const asked = { ...at, copy, operation: 'op-1' }
    expect(await fake.calls['query-discard-copy'](asked)).toMatchObject({
      outcome: 'not-committed',
    })
    await fake.calls['discard-copy'](asked)
    expect(await fake.calls['query-discard-copy'](asked)).toMatchObject({ outcome: 'succeeded' })
    await fake.calls['undo-landing']({ ...at, landing, operation: 'op-2' })
    expect(
      await fake.calls['undo-landing']({ ...at, landing: 'lnd_9', operation: 'op-2' }),
    ).toMatchObject({ outcome: 'conflict' })
  })

  it('waits while it is on its way, and ends with somebody who sorts it out where it hangs together', async () => {
    const { fake, landing } = landedOnce('held')
    fake.entangle(landing, {
      with: [],
      places: [{ path: 'a.ts', lines: [1] }],
      moved: { count: 0, first: [] },
      sorting: { kind: 'nobody' },
    })
    await fake.calls['undo-landing']({ ...at, landing, operation: 'op-1' })
    expect(fake.standing(landing)).toMatchObject({ kind: 'going', toward: 'out' })
    fake.settle()
    expect(fake.standing(landing)).toMatchObject({ kind: 'entangled', sorting: { kind: 'nobody' } })
    const given = { ...at, landing, operation: 'op-2', session: 'ses_9' }
    expect(await fake.calls['sort-out-landing'](given)).toMatchObject({ outcome: 'succeeded' })
    expect(fake.standing(landing)).toMatchObject({ sorting: { kind: 'asked', session: 'ses_9' } })
    const again = { ...at, landing, operation: 'op-3' }
    expect(await fake.calls['undo-landing'](again)).toMatchObject({ outcome: 'invalid' })
  })

  it('once it was taken out by hand it can be called out, and be brought in again', async () => {
    const { fake, landing } = landedOnce('at-once')
    fake.stand(landing, {
      kind: 'entangled',
      toward: 'out',
      with: [],
      places: [],
      moved: { count: 0, first: [] },
      sorting: { kind: 'sorted', session: 'ses_9', atMs: 1, landing: null },
    })
    const undo = { ...at, landing, operation: 'op-1' }
    expect(await fake.calls['undo-landing'](undo)).toMatchObject({ outcome: 'succeeded' })
    expect(fake.standing(landing)).toMatchObject({ kind: 'out' })
    const redo = { ...at, landing, operation: 'op-2' }
    expect(await fake.calls['redo-landing'](redo)).toMatchObject({ outcome: 'succeeded' })
    expect(fake.standing(landing)).toMatchObject({ kind: 'in' })
  })

  it('is out where a file it made has another name since, and names that file', async () => {
    const { fake, landing } = landedOnce('at-once')
    fake.renamedSince(landing, 'new.ts')
    await fake.calls['undo-landing']({ ...at, landing, operation: 'op-1' })
    const out = { kind: 'out', notThere: { count: 1, first: ['new.ts'] } }
    expect(fake.standing(landing)).toMatchObject(out)
    const listed = await fake.calls['list-landings']({ ...at, source: 'wsi_1' })
    expect(listed).toMatchObject({ body: { landings: [{ standing: out }] } })
  })

  it('discards a copy, brings it back, and goes on with it in another session', async () => {
    const { fake, copy } = landedOnce()
    const session = 'ses_9'
    await fake.calls['discard-copy']({ ...at, copy, operation: 'op-1' })
    expect(await stages(fake)).toEqual({ 优惠券: 'closed' })
    expect(
      await fake.calls['continue-copy']({ ...at, copy, session, operation: 'op-2' }),
    ).toMatchObject({ outcome: 'invalid', body: { reason: 'closed' } })
    await fake.calls['bring-back-copy']({ ...at, copy, operation: 'op-3' })
    await fake.calls['continue-copy']({ ...at, copy, session, operation: 'op-4' })
    expect(fake.copies()[0]).toMatchObject({ stage: { kind: 'working' }, session: { session } })
  })

  it('may not undo what another participant landed', async () => {
    const fake = fakeCopies()
    const landing = fake.landingOfAnother({ 'a.ts': ['1', '2'] })
    expect(await fake.calls['undo-landing']({ ...at, landing, operation: 'op-1' })).toEqual({
      outcome: 'denied',
    })
  })
})

describe('what it is told to answer', () => {
  it('goes before what is there, once; and nothing it gives is what the protocol could not carry', async () => {
    const fake = fakeCopies()
    fake.answers('list-copies', { outcome: 'basis-unavailable' })
    expect(await fake.calls['list-copies'](at)).toEqual({ outcome: 'basis-unavailable' })
    expect(await stages(fake)).toEqual({})
    fake.copy({ name: '税', changedAtMs: -1 })
    await expect(fake.calls['list-copies'](at)).rejects.toThrow('changedAtMs')
  })

  it('pages the copies, those that are closed last', async () => {
    const fake = fakeCopies()
    const [closed = '', ...open] = ['一', '二', '三'].map(name => fake.copy({ name }))
    await fake.calls['discard-copy']({ ...at, copy: closed, operation: 'op-1' })
    const first = bodyOf(await fake.calls['list-copies']({ ...at, limit: 2 }))
    expect(first.copies.map(({ copy }) => copy)).toEqual(open)
    const rest = bodyOf(
      await fake.calls['list-copies']({
        ...at,
        limit: 2,
        ...(first.next && { after: first.next }),
      }),
    )
    expect([rest.copies.map(({ copy }) => copy), rest.next]).toEqual([[closed], null])
  })
})

it('an observer hears one frame on opening and one for each change, until the connection is lost', async () => {
  const fake = fakeCopies()
  const watching = new AbortController()
  const frames = fake.observe['observe-copies'](at, watching)
  expect((await frames.next()).value).toEqual({ kind: 'changed' })
  fake.copy({ name: '税' })
  expect((await frames.next()).value).toEqual({ kind: 'changed', source: 'wsi_1' })
  fake.offline(true)
  expect(await frames.next()).toEqual({ done: true, value: { kind: 'uncertain' } })
  expect(await fake.calls['list-copies'](at)).toEqual({ outcome: 'unavailable' })
  expect(fake.observers()).toBe(0)
})
