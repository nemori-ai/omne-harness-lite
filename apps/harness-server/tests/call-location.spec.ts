// Where a call of a session is, once placing may have sent it to another slot: asked of the slots it may be on.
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
  const where = locating({
    self: 'worker-3',
    topic: 'tool.call',
    others: () => Object.keys(answers),
    ask: (owner, topic, asking) => {
      asked.push([owner, topic, asking])
      const answer = answers[owner]
      if (answer instanceof Error) return Promise.reject(answer)
      return Promise.resolve(answer as never)
    },
    probe: () => PROBE,
    ...over,
  })
  return { where, asked }
}

describe('the slot of a call no other slot can have', () => {
  it('is this slot, and nobody is asked, without working out how the call would be asked for', async () => {
    const { where, asked } = world({
      probe: () => {
        throw new Error('not asked')
      },
    })
    expect(await where(ASKED)).toBeUndefined()
    expect(asked).toEqual([])
  })
})

describe('the slot of a call other slots may have', () => {
  it('is the one that says it took the call: each is asked the probe of the operation, as this process, with no principal', async () => {
    const { where, asked } = world({}, { 'worker-1': done('never'), 'worker-2': done('took') })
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
  })

  it('is this slot when every one of them says it never took the call', async () => {
    const { where, asked } = world({}, { 'worker-1': done('never'), 'worker-2': done('never') })
    expect(await where(ASKED)).toBeUndefined()
    expect(asked).toHaveLength(2)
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
    'is not known when one of them %s and none says it took the call',
    async (_, reply, diagnostic) => {
      const { where } = world({}, { 'worker-1': reply, 'worker-2': done('never') })
      expect(await where(ASKED)).toEqual({ unknown: diagnostic })
    },
  )

  it('is not known when the tenant has no text, and nobody is asked', async () => {
    const { where, asked } = world({}, { 'worker-1': done('took') })
    expect(await where({ ...ASKED, tenant: JSON.parse(TENANT_TEXT) as never })).toEqual({
      unknown: 'the tenant has no text',
    })
    expect(asked).toEqual([])
  })
})
