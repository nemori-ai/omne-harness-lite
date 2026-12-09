// Where a call of a session is, once the session was held by more than one process: asked of the slots that held it before.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { locating, type Locating, type Probe } from '../src/call-location.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const ASKED = { op: 'contact', tenant: TENANT, session: 'ses_1', input: { reference: 'ref-1' } }
const took = (answer: unknown): boolean | undefined =>
  answer === 'took' ? true : answer === 'never' ? false : undefined
const PROBE: Probe = { op: 'contact', input: { reference: 'ref-1' }, took }
const done = (answer: unknown) => ({ kind: 'answered', answer: { kind: 'done', answer } }) as const

function world(over: Partial<Locating> = {}, answers: Readonly<Record<string, unknown>> = {}) {
  const asked: unknown[] = []
  const read: unknown[] = []
  const placed: unknown[] = []
  const where = locating({
    self: 'worker-3',
    topic: 'tool.call',
    heldBefore: (tenant, session) => {
      read.push([tenant, session])
      return Promise.resolve(Object.keys(answers))
    },
    ask: (owner, topic, asking) => {
      asked.push([owner, topic, asking])
      const answer = answers[owner]
      if (answer instanceof Error) return Promise.reject(answer)
      return Promise.resolve(answer as never)
    },
    probe: () => PROBE,
    placed: at => {
      placed.push(at)
      return Promise.resolve(undefined)
    },
    ...over,
  })
  return { where, asked, read, placed }
}

describe('the slot of a call of a session no other process held', () => {
  it('is where the placement says, and nobody is asked: the names are read with the tenant as text and the session', async () => {
    const { where, asked, read, placed } = world({
      placed: () => Promise.resolve('worker-9'),
    })
    expect(await where(ASKED)).toBe('worker-9')
    expect(read).toEqual([[TENANT_TEXT, 'ses_1']])
    expect([asked, placed]).toEqual([[], []])
    const here = world()
    expect(await here.where(ASKED)).toBeUndefined()
    expect(here.placed).toEqual([ASKED])
  })
})

describe('the slot of a call of a session no other process held, whatever the call is', () => {
  it('is where the placement says without working out how the call would be asked for', async () => {
    const { where, placed } = world({
      probe: () => {
        throw new Error('not asked')
      },
    })
    expect(await where(ASKED)).toBeUndefined()
    expect(placed).toEqual([ASKED])
  })
})

describe('the slot of a call of a session other processes held before', () => {
  it('is the one that says it took the call: each is asked the probe of the operation, as this process, with no principal', async () => {
    const { where, asked, placed } = world(
      {},
      { 'worker-1': done('never'), 'worker-2': done('took') },
    )
    expect(await where(ASKED)).toBe('worker-2')
    const asking = {
      from: 'worker-3',
      tenant: TENANT_TEXT,
      session: 'ses_1',
      op: 'contact',
      input: { reference: 'ref-1' },
    }
    expect(asked).toEqual([
      ['worker-1', 'tool.call', asking],
      ['worker-2', 'tool.call', asking],
    ])
    expect(placed).toEqual([])
  })

  it('is where the placement says when every one of them says it never took the call', async () => {
    const { where, placed } = world(
      { placed: () => Promise.resolve('worker-9') },
      { 'worker-1': done('never'), 'worker-2': done('never') },
    )
    expect(await where(ASKED)).toBe('worker-9')
    const here = world({}, { 'worker-1': done('never') })
    expect(await here.where(ASKED)).toBeUndefined()
    expect(here.placed).toEqual([ASKED])
    expect(placed).toEqual([])
  })

  it('is the one that took it also when another of them could not be asked', async () => {
    const { where } = world(
      {},
      {
        'worker-1': { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
        'worker-2': done('took'),
      },
    )
    expect(await where(ASKED)).toBe('worker-2')
  })

  it.each([
    [
      'could not be reached',
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
      'unit_holder_unreachable',
    ],
    ['threw', { kind: 'failed', diagnostic: 'boom' }, 'boom'],
    [
      'refused',
      { kind: 'answered', answer: { kind: 'refused', why: 'not-holder' } },
      'worker-1 refused to say',
    ],
    [
      'could not tell who holds the session',
      { kind: 'answered', answer: { kind: 'unavailable', diagnostic: 'x' } },
      'x',
    ],
    [
      'answered what tells neither way',
      done('perhaps'),
      'worker-1 could not say whether it took the call',
    ],
    [
      'answered what is no answer',
      { kind: 'answered', answer: 'took' },
      'worker-1 could not say whether it took the call',
    ],
    ['could not be asked at all', new Error('the link broke'), 'the link broke'],
  ])(
    'is not known when one of them %s and none says it took the call: the placement is not asked',
    async (_, reply, diagnostic) => {
      const { where, placed } = world({}, { 'worker-1': reply, 'worker-2': done('never') })
      expect(await where(ASKED)).toEqual({ unknown: diagnostic })
      expect(placed).toEqual([])
    },
  )

  it('is not known when who held the session before cannot be told, or the tenant has no text', async () => {
    const untold = world({ heldBefore: () => Promise.resolve(undefined) })
    expect(await untold.where(ASKED)).toEqual({
      unknown: 'who held the session before cannot be told',
    })
    const thrown = world({ heldBefore: () => Promise.reject(new Error('the storage is gone')) })
    expect(await thrown.where(ASKED)).toEqual({ unknown: 'the storage is gone' })
    const forged = world()
    expect(await forged.where({ ...ASKED, tenant: JSON.parse(TENANT_TEXT) as never })).toEqual({
      unknown: 'the tenant has no text',
    })
    expect([untold.asked, untold.placed, forged.read]).toEqual([[], [], []])
  })
})

describe('an operation that names no call another slot can be asked for', () => {
  const CANCEL = { op: 'cancel', tenant: TENANT, session: 'ses_1', input: { call: 'call-1' } }
  const probe = (asked: { op: string }): Probe | undefined =>
    asked.op === 'cancel' ? undefined : PROBE
  const callOf = (): string => 'call-1'

  it('goes where an earlier operation on the same call of the same session was found to be', async () => {
    const { where, asked } = world({ probe, callOf }, { 'worker-1': done('took') })
    expect(await where(CANCEL)).toBeUndefined()
    expect(await where(ASKED)).toBe('worker-1')
    expect(await where(CANCEL)).toBe('worker-1')
    expect(await where({ ...CANCEL, session: 'ses_2' })).toBeUndefined()
    expect(asked).toHaveLength(1)
  })

  it('goes where the placement says when no call is named, or none was found before', async () => {
    const { where, placed } = world({ probe }, { 'worker-1': done('took') })
    await where(ASKED)
    expect(await where(CANCEL)).toBeUndefined()
    expect(placed).toEqual([CANCEL])
  })

  it('remembers that none of them took a named call and that it stays here: the next operation on it asks nobody, not even where to place it', async () => {
    const never = { 'worker-1': done('never'), 'worker-2': done('never') }
    const { where, asked, placed } = world({ callOf: () => 'call-1' }, never)
    expect(await where(ASKED)).toBeUndefined()
    expect([asked.length, placed]).toEqual([2, [ASKED]])
    expect(await where(ASKED)).toBeUndefined()
    expect([asked.length, placed]).toEqual([2, [ASKED]])
  })

  it('asks again each time for a call none of them took when the call has no name, or the placement sends it elsewhere', async () => {
    const never = { 'worker-1': done('never') }
    const unnamed = world({}, never)
    await unnamed.where(ASKED)
    await unnamed.where(ASKED)
    expect(unnamed.asked).toHaveLength(2)
    const sent = world({ callOf: () => 'call-1', placed: () => Promise.resolve('worker-9') }, never)
    expect([await sent.where(ASKED), await sent.where(ASKED)]).toEqual(['worker-9', 'worker-9'])
    expect(sent.asked).toHaveLength(2)
  })

  it('remembers only calls that have a name: one found without a name takes no place of a named one', async () => {
    const calls = { next: 'call-1' as string | undefined }
    const { where } = world(
      { probe, callOf: () => calls.next, remembered: 1 },
      { 'worker-1': done('took') },
    )
    await where(ASKED)
    calls.next = undefined
    expect(await where(ASKED)).toBe('worker-1')
    calls.next = 'call-1'
    expect(await where(CANCEL)).toBe('worker-1')
  })

  it('forgets the oldest of the calls it found once it remembers as many as it was told to', async () => {
    const calls = { next: 'call-1' }
    const { where } = world(
      { probe, callOf: () => calls.next, remembered: 2 },
      { 'worker-1': done('took') },
    )
    for (const call of ['call-1', 'call-2', 'call-3']) {
      calls.next = call
      await where(ASKED)
    }
    const at: unknown[] = []
    for (const call of ['call-1', 'call-2', 'call-3']) {
      calls.next = call
      at.push(await where(CANCEL))
    }
    expect(at).toEqual([undefined, 'worker-1', 'worker-1'])
  })
})
