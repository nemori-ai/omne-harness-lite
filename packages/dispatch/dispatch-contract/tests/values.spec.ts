import { describe, expect, it } from 'vitest'
import {
  DISPATCH_MODES,
  DISPATCH_STATES,
  TEXT_CEILING,
  deliverySchema,
  dispatchIdSchema,
  dispatchRequestSchema,
  dispatchSchema,
  failureSchema,
  instantSchema,
  interruptedSchema,
  isOpen,
  messageRequestSchema,
  reportSchema,
  reportTextSchema,
  sessionRefSchema,
  stopSchema,
  tenantIdSchema,
} from '@omne-harness/dispatch-contract'

type Schema = { safeParse(value: unknown): { success: boolean } }
const takes = (schema: Schema, value: unknown) => schema.safeParse(value).success

describe('what interrupted a workflow', () => {
  it('names who stopped it, and the nodes done and stopped once they are known', () => {
    for (const by of ['dispatcher', 'call-stopped', 'dispatcher-archived', 'carrier'])
      expect(takes(interruptedSchema, { by, nodes: null })).toBe(true)
    const nodes = { done: ['take'], stopped: ['each/write'] }
    expect(takes(interruptedSchema, { by: 'carrier', nodes })).toBe(true)
    expect(takes(interruptedSchema, { by: 'someone', nodes: null })).toBe(false)
    expect(takes(interruptedSchema, { nodes: null })).toBe(false)
    expect(takes(interruptedSchema, { by: 'carrier', nodes: null, more: 1 })).toBe(false)
    expect(takes(interruptedSchema, { by: 'carrier', nodes: { done: [] } })).toBe(false)
    expect(takes(interruptedSchema, { by: 'carrier', nodes: { ...nodes, more: [] } })).toBe(false)
    expect(takes(interruptedSchema, { by: 'carrier', nodes: { ...nodes, done: [''] } })).toBe(false)
    const long = { ...nodes, stopped: ['x'.repeat(401)] }
    expect(takes(interruptedSchema, { by: 'carrier', nodes: long })).toBe(false)
  })
})
const ID = `dsp_${'0123456789abcdef'.repeat(4)}`
const AT = '2026-11-20T01:02:03.456Z'
const RECORD = {
  id: ID,
  tenant: 'tenant-1',
  dispatcher: 'session-parent',
  call: 'call-1',
  mode: 'delegate',
  agent: 'helper',
  instruction: 'look into it',
  expectation: null,
  shape: null,
  context: null,
  session: 'session-child',
  state: 'accepted',
  report: null,
  failure: null,
  stop: null,
  delivery: null,
  acceptedAt: AT,
  changedAt: AT,
}

describe('the texts and identities of a dispatch', () => {
  it.each([
    ['a tenant', tenantIdSchema, 400],
    ['a session', sessionRefSchema, 200],
    ['a report text', reportTextSchema, TEXT_CEILING],
  ] as const)('%s is a text of one character up to its ceiling', (_name, schema, ceiling) => {
    expect(takes(schema, 'ab')).toBe(true)
    expect(takes(schema, 'x'.repeat(ceiling))).toBe(true)
    expect(takes(schema, '')).toBe(false)
    expect(takes(schema, 'x'.repeat(ceiling + 1))).toBe(false)
  })

  it('takes the identity of a dispatch whole, and nothing around or short of it', () => {
    expect(takes(dispatchIdSchema, ID)).toBe(true)
    expect(takes(dispatchIdSchema, `x${ID}`)).toBe(false)
    expect(takes(dispatchIdSchema, `${ID}0`)).toBe(false)
    expect(takes(dispatchIdSchema, ID.slice(0, -1))).toBe(false)
    expect(takes(dispatchIdSchema, ID.replace('f', 'g'))).toBe(false)
  })

  it('takes an instant in UTC with milliseconds, and nothing around or short of it', () => {
    expect(takes(instantSchema, AT)).toBe(true)
    expect(takes(instantSchema, `x${AT}`)).toBe(false)
    expect(takes(instantSchema, `${AT}x`)).toBe(false)
    expect(takes(instantSchema, '2026-11-20T01:02:03Z')).toBe(false)
    expect(takes(instantSchema, AT.replace('2026', 'year'))).toBe(false)
  })
})

describe('what a dispatch carries', () => {
  it('takes a report from either origin, and no other member', () => {
    expect(takes(reportSchema, { text: 'ab', origin: 'report' })).toBe(true)
    expect(takes(reportSchema, { text: 'ab', origin: 'final-reply' })).toBe(true)
    expect(takes(reportSchema, { text: 'ab', origin: 'guess' })).toBe(false)
    expect(takes(reportSchema, { text: 'ab', origin: 'report', more: 1 })).toBe(false)
  })

  it.each(['session-not-created', 'run-failed', 'run-cancelled', 'report-unfit'])(
    'takes the failure cause %s with a detail up to its ceiling',
    cause => {
      expect(takes(failureSchema, { cause, detail: '' })).toBe(true)
      expect(takes(failureSchema, { cause, detail: 'x'.repeat(2000) })).toBe(true)
      expect(takes(failureSchema, { cause, detail: 'x'.repeat(2001) })).toBe(false)
      expect(takes(failureSchema, { cause: 'other', detail: '' })).toBe(false)
    },
  )

  it('takes each place an outcome can be at, with nothing more', () => {
    for (const kind of ['pending', 'undeliverable', 'wait-closed']) {
      expect(takes(deliverySchema, { kind })).toBe(true)
      expect(takes(deliverySchema, { kind, to: 'result' })).toBe(false)
    }
    expect(takes(deliverySchema, { kind: 'delivered', to: 'result' })).toBe(true)
    expect(takes(deliverySchema, { kind: 'delivered', to: 'input' })).toBe(true)
    expect(takes(deliverySchema, { kind: 'delivered', to: 'nowhere' })).toBe(false)
    expect(takes(deliverySchema, { kind: 'lost' })).toBe(false)
  })

  it('takes the three stops', () => {
    for (const stop of ['start-not-known', 'not-needed', 'requested', 'confirmed'])
      expect(takes(stopSchema, stop)).toBe(true)
    expect(takes(stopSchema, 'stopped')).toBe(false)
  })

  it('takes a record in every state and mode, with what the state carries', () => {
    for (const state of DISPATCH_STATES)
      expect(takes(dispatchSchema, { ...RECORD, state })).toBe(true)
    for (const mode of DISPATCH_MODES) expect(takes(dispatchSchema, { ...RECORD, mode })).toBe(true)
    const full = {
      ...RECORD,
      expectation: 'x'.repeat(4000),
      context: 'x'.repeat(400),
      call: 'x'.repeat(400),
      agent: 'x'.repeat(200),
      state: 'reported',
      report: { text: 'ab', origin: 'report' },
      failure: { cause: 'run-failed', detail: '' },
      stop: 'requested',
      delivery: { kind: 'pending' },
    }
    expect(takes(dispatchSchema, full)).toBe(true)
    expect(takes(dispatchSchema, { ...RECORD, more: 1 })).toBe(false)
    const over = { expectation: 4001, context: 401, call: 401, agent: 201 }
    for (const [member, length] of Object.entries(over))
      expect(takes(dispatchSchema, { ...full, [member]: 'x'.repeat(length) })).toBe(false)
    for (const member of ['context', 'call', 'agent', 'instruction'])
      expect(takes(dispatchSchema, { ...full, [member]: '' })).toBe(false)
  })

  it('counts a dispatch as open while it is accepted or started', () => {
    expect(DISPATCH_STATES.filter(state => isOpen({ state }))).toEqual(['accepted', 'started'])
  })
})

describe('what is asked of the registry', () => {
  const ask = { mode: 'spawn', agent: 'ab', instruction: 'ab', call: 'ab' }

  it('takes a request with or without the hoped shape, within the ceilings', () => {
    expect(takes(dispatchRequestSchema, ask)).toBe(true)
    expect(takes(dispatchRequestSchema, { ...ask, expectation: null })).toBe(true)
    const widest = {
      ...ask,
      agent: 'x'.repeat(200),
      call: 'x'.repeat(400),
      expectation: 'x'.repeat(4000),
    }
    expect(takes(dispatchRequestSchema, widest)).toBe(true)
    expect(takes(dispatchRequestSchema, { ...ask, more: 1 })).toBe(false)
    const over = { agent: 201, call: 401, expectation: 4001, instruction: TEXT_CEILING + 1 }
    for (const [member, length] of Object.entries(over))
      expect(takes(dispatchRequestSchema, { ...ask, [member]: 'x'.repeat(length) })).toBe(false)
    for (const member of ['agent', 'call', 'instruction'])
      expect(takes(dispatchRequestSchema, { ...ask, [member]: '' })).toBe(false)
  })

  it('takes a model and an effort of the four; only a spawn may leave its definition out (C104)', () => {
    const named = { ...ask, model: 'gpt-x', effort: 'xhigh' }
    expect(takes(dispatchRequestSchema, named)).toBe(true)
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max'])
      expect(takes(dispatchRequestSchema, { ...ask, effort })).toBe(true)
    expect(takes(dispatchRequestSchema, { ...ask, effort: 'ultra' })).toBe(false)
    expect(takes(dispatchRequestSchema, { ...ask, model: '' })).toBe(false)
    const { agent: _agent, ...nameless } = ask
    expect(takes(dispatchRequestSchema, nameless)).toBe(true)
    for (const mode of ['delegate', 'handoff'])
      expect(takes(dispatchRequestSchema, { ...nameless, mode })).toBe(false)
  })

  it('names a permission by a call, up to sixteen, and not with a handoff; an old record carries none (DP-12)', () => {
    const call = { tool: 'Computer', command: 'open', params: { app: 'Notes' } }
    const taken = (allow: unknown, more = {}) =>
      takes(dispatchRequestSchema, { ...ask, ...more, allow })
    expect(taken([call, { ...call, intent: 'write' }])).toBe(true)
    expect(taken(Array(16).fill(call))).toBe(true)
    expect(taken(Array(17).fill(call))).toBe(false)
    expect(taken([{ ...call, params: 'Notes' }])).toBe(false)
    expect(taken([{ ...call, gate: 'use' }])).toBe(false)
    expect(taken([call], { mode: 'handoff' })).toBe(false)
    expect(dispatchSchema.parse(RECORD).allow).toEqual([])
    const gate = { capability: 'tool.Computer', key: 'tool.use' }
    const allow = [gate, { ...gate, target: 'com.apple.Notes' }]
    expect(dispatchSchema.parse({ ...RECORD, allow }).allow).toEqual(allow)
  })

  it('reads a record written before dispatches carried a model as one without (C104)', () => {
    expect(dispatchSchema.parse(RECORD).model).toEqual(null)
    const basis = { owner: 'o', record: 'r', revision: '1', digest: 'd' }
    const model = { name: 'gpt-x', reasoningEffort: 'low', basis }
    expect(dispatchSchema.parse({ ...RECORD, model }).model).toEqual(model)
    expect(
      takes(dispatchSchema, { ...RECORD, model: { ...model, reasoningEffort: 'ultra' } }),
    ).toBe(false)
  })

  it('takes a message with media named by their content references, up to eight (C105)', () => {
    const message = { to: 'session-other', text: 'ab', id: 'ab' }
    const ref = {
      storage: 'local',
      key: 'k1',
      mediaType: 'image/png',
      bytes: '12',
      digest: 'sha256:d',
    }
    expect(takes(messageRequestSchema, { ...message, media: [ref, ref] })).toBe(true)
    expect(takes(messageRequestSchema, { ...message, media: Array(8).fill(ref) })).toBe(true)
    expect(takes(messageRequestSchema, { ...message, media: Array(9).fill(ref) })).toBe(false)
    expect(takes(messageRequestSchema, { ...message, media: [{ ...ref, bytes: '-1' }] })).toBe(
      false,
    )
    expect(takes(messageRequestSchema, { ...message, media: [{ ...ref, more: 1 }] })).toBe(false)
  })

  it('takes a message with its receiver, text and identity, within the ceilings', () => {
    const message = { to: 'session-other', text: 'ab', id: 'ab' }
    expect(takes(messageRequestSchema, message)).toBe(true)
    expect(takes(messageRequestSchema, { ...message, id: 'x'.repeat(200) })).toBe(true)
    expect(takes(messageRequestSchema, { ...message, more: 1 })).toBe(false)
    expect(takes(messageRequestSchema, { ...message, id: 'x'.repeat(201) })).toBe(false)
    for (const member of ['to', 'text', 'id'])
      expect(takes(messageRequestSchema, { ...message, [member]: '' })).toBe(false)
  })
})

describe('the loop a dispatch names', () => {
  const basis = {
    owner: 'agent-loops',
    record: 'careful',
    revision: 'sha256:v1',
    digest: 'sha256:v1',
  }
  const asked = { mode: 'delegate', agent: 'helper', instruction: 'do it', call: 'call-1' }

  it('a request may name one loop by its name, or none', () => {
    expect(takes(dispatchRequestSchema, asked)).toBe(true)
    expect(takes(dispatchRequestSchema, { ...asked, loop: 'careful' })).toBe(true)
    expect(takes(dispatchRequestSchema, { ...asked, loop: null })).toBe(true)
    for (const loop of ['', 'not a name', 7])
      expect(takes(dispatchRequestSchema, { ...asked, loop })).toBe(false)
  })

  it('a record keeps the name with the judgment it was accepted by; a record written before reads as naming none', () => {
    expect(takes(dispatchSchema, { ...RECORD, loop: { name: 'careful', basis } })).toBe(true)
    expect(takes(dispatchSchema, { ...RECORD, loop: { name: 'careful' } })).toBe(false)
    expect(
      takes(dispatchSchema, {
        ...RECORD,
        loop: { name: 'careful', basis: { ...basis, digest: '' } },
      }),
    ).toBe(false)
    const { loop: _loop, ...before } = { ...RECORD, loop: null }
    expect(dispatchSchema.parse(before).loop).toBeNull()
  })

  it('a record keeps the place its session works at as the owner of sessions wrote it; one written before says none', () => {
    expect(dispatchSchema.parse({ ...RECORD, place: 'the shop' }).place).toBe('the shop')
    expect(takes(dispatchSchema, { ...RECORD, place: '' })).toBe(false)
    expect(dispatchSchema.parse(RECORD).place).toBeNull()
  })
})
