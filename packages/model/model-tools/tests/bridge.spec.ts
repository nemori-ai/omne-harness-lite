import { describe, expect, it } from 'vitest'
import { judgeContentBlock } from '@omne-harness/content-block'
import {
  decodeResultVersion,
  type ResultPart,
  type Termination,
} from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolWaitId, WaitRecord } from '@omne-harness/tool-contract'
import { callWait, createCallBridge, identitiesOf } from '../src/index.ts'
import { TENANT } from './world.ts'

const TOOL_CALL = 'call-one'
const WAIT = 'w1' as ToolWaitId
const ids = identitiesOf(TENANT, 'ses_one', TOOL_CALL, 'chat')
const ACCESS = { principal: 'tool', tenant: TENANT, call: TOOL_CALL as never }
const decoded = decodeResultVersion('mrver_2')
if ('failure' in decoded) throw new Error('fixture')
const VERSION = decoded.ok

function textPart(text: string): ResultPart {
  const block = judgeContentBlock({
    kind: 'text',
    id: 'b1',
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in block) throw new Error('fixture')
  return { kind: 'sealed', block: block.ok, trims: [] } as ResultPart
}

// The shape Tool keeps of a wait, as the tests of the dispatch bridge write it.
const openWait = (contract = callWait.adoption): WaitRecord =>
  ({ phase: 'open', intent: { kind: 'ask', wait: WAIT, schemas: { contract } } }) as never

function world(
  start: Readonly<{
    termination?: Termination
    position?: string
    model?: boolean
    purpose?: string
    parts?: readonly ResultPart[]
  }> = {},
) {
  const state = {
    termination: start.termination ?? null,
    waits: [openWait()],
    kept: true,
    request: JSON.stringify({ call: ids.reference }),
    keptWait: WAIT,
    cancel: 'taken' as 'taken' | 'unavailable' | 'throws' | 'refused',
    recovery: true,
    inspect: 'found' as 'found' | 'not-accepted' | 'fails' | 'throws',
    opened: 'reading' as 'reading' | 'acknowledged' | 'fails',
    pages: ['seven'],
    next: true,
    tasks: [] as unknown[],
    dispatches: [] as unknown[] | null,
  }
  const cancelled: string[] = []
  const reads: string[] = []
  const page = (at: number) => ({
    kind: 'reading',
    page: {
      parts: start.parts ?? [textPart(state.pages[at] ?? '')],
      next: at + 1 < state.pages.length ? String(at + 1) : null,
    },
  })
  const callState = () => {
    const base = {
      call: ids.call,
      consumer: {
        ...ids.consumer,
        position: start.position ?? TOOL_CALL,
        purpose: start.purpose ?? ids.consumer.purpose,
      },
    }
    const { termination } = state
    return termination === null
      ? { ...base, phase: 'running' }
      : { ...base, phase: 'settled', settlement: { version: VERSION, termination } }
  }
  const model = {
    calls: {
      inspect: async () => {
        if (state.inspect === 'throws') throw new Error('Model is down')
        if (state.inspect === 'fails') return fail({ kind: 'unavailable' })
        return succeed(
          state.inspect === 'found'
            ? { kind: 'found', state: callState() }
            : { kind: 'not-accepted' },
        )
      },
      dispatches: async () =>
        state.dispatches === null ? fail({ kind: 'unavailable' }) : succeed(state.dispatches),
      cancel: async ({ operation }: { operation: string }) => {
        cancelled.push(operation)
        if (state.cancel === 'throws') throw new Error('Model is down')
        if (state.cancel === 'refused') return fail({ kind: 'invalid' })
        return state.cancel === 'taken' ? succeed({}) : fail({ kind: 'unavailable' })
      },
    },
    consumption: {
      beginRead: async () => {
        reads.push('begin')
        if (state.opened === 'fails') return fail({ kind: 'unavailable' })
        if (state.opened === 'acknowledged') return succeed({ kind: 'acknowledged' })
        return succeed({ kind: 'reading', read: 'r1', value: page(0) })
      },
      readNext: async ({ after, read }: { after: string; read: string }) => {
        reads.push(`next:${read}`)
        return state.next ? succeed(page(Number(after))) : fail({ kind: 'invalid' })
      },
      closeRead: async ({ read }: { read: string }) => {
        reads.push(`close:${read}`)
        return succeed({})
      },
    },
  }
  const bridge = createCallBridge({
    recoveryOf: async () =>
      state.recovery
        ? succeed({
            waits: state.waits,
            waitRequest: state.kept ? { wait: state.keptWait, request: state.request } : null,
            tasks: state.tasks,
          } as never)
        : fail({ kind: 'unavailable', dependency: 'tool', diagnostic: 'down' }),
    model: () => (start.model === false ? undefined : (model as never)),
  })
  return { state, bridge, cancelled, reads }
}

const settle = (state: ReturnType<typeof world>['state'], termination: Termination) => {
  state.termination = termination as never
}

describe('the bridge of the wait of a Models call', () => {
  it('registers a wait whose Model call is of this tool call, and refuses another wait, another call, and an absent Model', async () => {
    const ensure = (bridge: ReturnType<typeof world>['bridge']) =>
      bridge.ensure({ ...ACCESS, operation: 'op' as never, wait: WAIT, request: {} as never })
    expect(await ensure(world().bridge)).toMatchObject({
      ok: { owner: '@omne-harness/model-tools' },
    })
    const stranger = world()
    stranger.state.waits = [openWait({ ...callWait.adoption, digest: 'sha256:other' })]
    expect(await ensure(stranger.bridge)).toMatchObject({
      failure: { kind: 'invalid', field: 'wait' },
    })
    expect(await ensure(world({ position: 'call-two' }).bridge)).toMatchObject({
      failure: { kind: 'invalid', field: 'request' },
    })
    expect(await ensure(world({ model: false }).bridge)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('gives a decision only once the Model call settled, and answers it with what the call gave', async () => {
    const { state, bridge, reads } = world()
    expect(await bridge.inspect({ ...ACCESS, wait: WAIT })).toMatchObject({
      ok: { decision: null },
    })
    settle(state, { kind: 'completed', reason: 'stop' })
    const seen = await bridge.inspect({ ...ACCESS, wait: WAIT })
    if (!('ok' in seen) || seen.ok.decision === null) throw new Error('a decision')
    const resolved = await bridge.resolve({
      ...ACCESS,
      wait: WAIT,
      decision: seen.ok.decision,
    } as never)
    expect(resolved).toEqual({
      ok: {
        kind: 'answer',
        value: expect.objectContaining({
          kind: 'object',
        }),
      },
    })
    expect(JSON.stringify(resolved)).toContain('"seven"')
    expect(reads).toEqual(['begin', 'close:r1'])
    const forged = { ...seen.ok.decision, digest: 'sha256:forged' }
    expect(
      await bridge.resolve({ ...ACCESS, wait: WAIT, decision: forged } as never),
    ).toMatchObject({
      failure: { kind: 'invalid', field: 'decision' },
    })
  })

  it('answers a failed call with its fault and reads nothing', async () => {
    const { state, bridge, reads } = world()
    const fault = {
      cause: 'upstream-protocol',
      diagnostic: 'bad frame',
      upstreamStatus: null,
    } as const
    settle(state, { kind: 'failed', fault })
    const seen = await bridge.inspect({ ...ACCESS, wait: WAIT })
    if (!('ok' in seen) || seen.ok.decision === null) throw new Error('a decision')
    const resolved = JSON.stringify(
      await bridge.resolve({ ...ACCESS, wait: WAIT, decision: seen.ok.decision } as never),
    )
    expect(resolved).toContain('"failed"')
    expect(resolved).toContain('"bad frame"')
    expect(reads).toEqual([])
  })

  // Tool keeps no request once the call ended: the Model call is derived from the tool call. It is
  // Model that knows whether its call still runs, so the stop is asked either way.
  it('asks Model to stop the call of a closed wait, though Tool keeps its request no more', async () => {
    const invalidate = (bridge: ReturnType<typeof world>['bridge']) =>
      bridge.invalidate({
        ...ACCESS,
        wait: WAIT,
        operation: 'op' as never,
        terminal: {} as never,
        cause: 'cancelled',
      } as never)
    const closed = world()
    closed.state.kept = false
    expect(await invalidate(closed.bridge)).toMatchObject({
      ok: { owner: '@omne-harness/model-tools' },
    })
    expect(closed.cancelled).toEqual([ids.operation('cancel')])
    const stranger = world()
    stranger.state.waits = [openWait({ ...callWait.adoption, digest: 'sha256:other' })]
    expect(await invalidate(stranger.bridge)).toHaveProperty('ok')
    expect(stranger.cancelled).toEqual([])
  })

  it('answers unavailable while Model cannot take the stop, so that Tool asks again', async () => {
    const invalidate = (bridge: ReturnType<typeof world>['bridge']) =>
      bridge.invalidate({
        ...ACCESS,
        wait: WAIT,
        operation: 'op',
        terminal: {},
        cause: 'cancelled',
      } as never)
    expect(await invalidate(world({ model: false }).bridge)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    for (const answer of ['unavailable', 'throws'] as const) {
      const away = world()
      away.state.cancel = answer
      expect(await invalidate(away.bridge)).toMatchObject({ failure: { kind: 'unavailable' } })
    }
  })

  const inspect = (bridge: ReturnType<typeof world>['bridge'], wait = WAIT) =>
    bridge.inspect({ ...ACCESS, wait })
  const decision = async (w: ReturnType<typeof world>) => {
    const seen = await inspect(w.bridge)
    if (!('ok' in seen) || seen.ok.decision === null) throw new Error('a decision')
    return seen.ok.decision
  }
  const resolve = async (w: ReturnType<typeof world>) =>
    w.bridge.resolve({ ...ACCESS, wait: WAIT, decision: await decision(w) } as never)
  const field = (failure: string, at: string) => ({ failure: { kind: failure, field: at } })
  const away = { failure: { kind: 'unavailable' } }

  it('refuses a wait it does not know, a kept request of another wait or naming no Model call, and a call Model never accepted', async () => {
    expect(await inspect(world().bridge, 'w2' as ToolWaitId)).toMatchObject(
      field('invalid', 'wait'),
    )
    const unkept = world()
    unkept.state.kept = false
    expect(await inspect(unkept.bridge)).toMatchObject(field('invalid', 'request'))
    for (const request of ['{}', 'not json', JSON.stringify({ call: 'not-a-reference' })]) {
      const unread = world()
      unread.state.request = request
      expect(await inspect(unread.bridge), request).toMatchObject(field('invalid', 'request'))
    }
    const never = world()
    never.state.inspect = 'not-accepted'
    expect(await inspect(never.bridge)).toMatchObject(field('invalid', 'request'))
  })

  it('answers unavailable while Tool or Model cannot be read, and passes on what Tool answered', async () => {
    const down = world()
    down.state.recovery = false
    expect(await inspect(down.bridge)).toEqual({
      failure: { kind: 'unavailable', dependency: 'tool', diagnostic: 'down' },
    })
    for (const answer of ['fails', 'throws'] as const) {
      const unread = world()
      unread.state.inspect = answer
      expect(await inspect(unread.bridge)).toMatchObject(away)
    }
  })

  it('names the registration by the call and the wait, and the decision by the result version', async () => {
    const one = world({ termination: { kind: 'completed', reason: 'stop' } })
    const seen = await inspect(one.bridge)
    const other = world({ termination: { kind: 'completed', reason: 'stop' } })
    other.state.waits = [{ ...openWait(), intent: { ...openWait().intent, wait: 'w2' } } as never]
    other.state.keptWait = 'w2' as ToolWaitId
    const elsewhere = await other.bridge.inspect({ ...ACCESS, wait: 'w2' as ToolWaitId })
    if (!('ok' in seen) || !('ok' in elsewhere)) throw new Error('inspected')
    expect(seen.ok.registration.digest).not.toBe(elsewhere.ok.registration.digest)
    expect(seen.ok.registration).toMatchObject({
      owner: '@omne-harness/model-tools',
      revision: '1',
    })
    const ensured = await one.bridge.ensure({
      ...ACCESS,
      operation: 'op',
      wait: WAIT,
      request: {},
    } as never)
    expect(ensured).toEqual({ ok: seen.ok.registration })
    expect(seen.ok.decision?.record).toMatch(/^call-outcome\//u)
    expect(seen.ok.registration.record).toMatch(/^call-wait\//u)
  })

  it('reads every page of the result, closes the read, and gives nothing when a page or the read fails', async () => {
    const paged = world({ termination: { kind: 'completed', reason: 'stop' } })
    paged.state.pages = ['one', 'two', 'three']
    expect(JSON.stringify(await resolve(paged))).toContain('one\\ntwo\\nthree')
    expect(paged.reads).toEqual(['begin', 'next:r1', 'next:r1', 'close:r1'])
    const broken = world({ termination: { kind: 'completed', reason: 'stop' } })
    broken.state.pages = ['one', 'two']
    broken.state.next = false
    expect(await resolve(broken)).toMatchObject(away)
    expect(broken.reads).toEqual(['begin', 'next:r1', 'close:r1'])
    for (const opened of ['fails', 'acknowledged'] as const) {
      const shut = world({ termination: { kind: 'completed', reason: 'stop' } })
      shut.state.opened = opened
      expect(await resolve(shut), opened).toMatchObject(away)
    }
  })

  it('answers an interrupted call as interrupted, with no content and no read', async () => {
    const stopped = world({ termination: { kind: 'interrupted', control: 'mop_x' } as never })
    const answered = JSON.stringify(await resolve(stopped))
    expect(answered).toContain('"interrupted"')
    expect(answered).toContain('{"key":"content","value":{"kind":"null"}}')
    expect(stopped.reads).toEqual([])
  })

  it('refuses to resolve a call that has not settled', async () => {
    const running = world()
    const settled = world({ termination: { kind: 'completed', reason: 'stop' } })
    const given = await decision(settled)
    expect(
      await running.bridge.resolve({ ...ACCESS, wait: WAIT, decision: given } as never),
    ).toMatchObject(field('invalid', 'decision'))
  })

  it('rebuilds the receipt of a wait duty from what Tool keeps, the same one the duty gave', async () => {
    const duty = (action: 'ensure' | 'invalidate', operation = 'op-1') => ({
      kind: 'wait-registration',
      operation,
      wait: WAIT,
      action,
      state: 'pending',
      evidence: { owner: 't', record: 'terminal', revision: '1', digest: 'sha256:t' },
    })
    const operation = (w: ReturnType<typeof world>, at = 'op-1') =>
      w.bridge.inspectOperation({ ...ACCESS, operation: at } as never)
    const ensured = world()
    ensured.state.tasks = [duty('ensure')]
    const registration = await ensured.bridge.ensure({
      ...ACCESS,
      operation: 'op-1',
      wait: WAIT,
      request: {},
    } as never)
    expect(await operation(ensured)).toEqual({
      ok: {
        kind: 'committed',
        operation: 'op-1',
        receipt: 'ok' in registration ? registration.ok : null,
      },
    })
    expect(await operation(ensured, 'op-2')).toMatchObject({
      ok: { kind: 'unknown', operation: 'op-2' },
    })
    const lost = world()
    lost.state.tasks = [duty('ensure')]
    lost.state.kept = false
    expect(await operation(lost)).toMatchObject({ ok: { kind: 'unknown' } })

    const closedBy = (cause: string) => {
      const w = world()
      w.state.tasks = [duty('invalidate')]
      w.state.waits = [{ ...openWait(), phase: 'closed', cause, evidence: {} } as never]
      return w
    }
    const cancelled = closedBy('cancelled')
    const invalidated = await cancelled.bridge.invalidate({
      ...ACCESS,
      operation: 'op-1',
      wait: WAIT,
      terminal: duty('invalidate').evidence,
      cause: 'cancelled',
    } as never)
    expect(await operation(cancelled)).toEqual({
      ok: {
        kind: 'committed',
        operation: 'op-1',
        receipt: 'ok' in invalidated ? invalidated.ok : null,
      },
    })
    expect(await operation(closedBy('continued'))).toMatchObject({ ok: { kind: 'unknown' } })
    const open = world()
    open.state.tasks = [duty('invalidate')]
    expect(await operation(open)).toMatchObject({ ok: { kind: 'unknown' } })
    const down = world()
    down.state.recovery = false
    expect(await operation(down)).toMatchObject({ ok: { kind: 'unknown', operation: 'op-1' } })
  })

  it('takes a stop Model refused as asked, and asks nothing for a wait Tool cannot read', async () => {
    const invalidate = (bridge: ReturnType<typeof world>['bridge'], wait = WAIT) =>
      bridge.invalidate({
        ...ACCESS,
        wait,
        operation: 'op',
        terminal: {},
        cause: 'cancelled',
      } as never)
    const refused = world()
    refused.state.cancel = 'refused'
    expect(await invalidate(refused.bridge)).toHaveProperty('ok')
    const other = world()
    expect(await invalidate(other.bridge, 'w2' as ToolWaitId)).toHaveProperty('ok')
    expect(other.cancelled).toEqual([])
    const down = world()
    down.state.recovery = false
    expect(await invalidate(down.bridge)).toMatchObject(away)
    expect(down.cancelled).toEqual([])
  })

  it('does not say a call that failed or was stopped hit its output limit', async () => {
    const NO_LIMIT = '{"key":"limit","value":{"kind":"boolean","value":false}}'
    const fault = { cause: 'upstream-protocol', diagnostic: 'bad frame', upstreamStatus: null }
    const failed = world({ termination: { kind: 'failed', fault } as never })
    expect(JSON.stringify(await resolve(failed))).toContain(NO_LIMIT)
    const stopped = world({ termination: { kind: 'interrupted', control: 'mop_x' } as never })
    expect(JSON.stringify(await resolve(stopped))).toContain(NO_LIMIT)
  })

  it('says when the model stopped at its output limit, and keeps the text it gave so far', async () => {
    const cut = world({
      termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
    })
    cut.state.pages = ['two']
    const answered = JSON.stringify(await resolve(cut))
    expect(answered).toContain('{"key":"limit","value":{"kind":"boolean","value":true}}')
    const whole = JSON.stringify(
      await resolve(world({ termination: { kind: 'completed', reason: 'stop' } })),
    )
    expect(whole).toContain('{"key":"limit","value":{"kind":"boolean","value":false}}')
  })

  const REF = {
    storage: 'local',
    key: 'k'.repeat(64),
    mediaType: 'image/png',
    bytes: '2048',
    digest: `sha256:${'d'.repeat(64)}`,
  }
  const FACTS = { kind: 'image', widthPixels: 1024, heightPixels: 1536 }
  function imagePart(): ResultPart {
    const block = judgeContentBlock({
      kind: 'image',
      id: 'blk_product',
      visibility: { toHuman: true, toModel: true },
      ref: REF,
      transcript: null,
      facts: FACTS,
    })
    if ('rejected' in block) throw new Error('fixture')
    return { kind: 'sealed', block: block.ok, trims: [] } as ResultPart
  }
  const contentOf = (resolved: unknown): unknown => {
    const value = (resolved as { ok: { value: { entries: { key: string; value: unknown }[] } } }).ok
      .value
    const content = value.entries.find(entry => entry.key === 'content')?.value as {
      value: string
    }
    return JSON.parse(content.value)
  }
  const account = (lexeme: string) => ({
    subject: { kind: 'model_call', id: 'd' },
    usage: [{ name: 'output', state: 'known', lexeme, unit: 'token' }],
    cost: [{ state: 'known', lexeme: '0.04', unit: 'USD', source: 'billable' }],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'openrouter',
    duration: { state: 'unknown' },
    receipt: 'received',
    revision: '1',
  })

  it('answers a generation with each product and the account of the dispatch that settled it', async () => {
    const generation = () =>
      world({
        termination: { kind: 'completed', reason: 'stop' },
        purpose: 'generate',
        parts: [imagePart()],
      })
    const w = generation()
    w.state.dispatches = [{ account: null }, { account: account('4160') }, { account: null }]
    expect(contentOf(await resolve(w))).toEqual({
      products: [{ kind: 'image', ref: REF, facts: FACTS }],
      usage: [{ name: 'output', state: 'known', lexeme: '4160', unit: 'token' }],
      cost: [{ state: 'known', lexeme: '0.04', unit: 'USD', source: 'billable' }],
    })
    const unread = generation()
    unread.state.dispatches = null
    expect(contentOf(await resolve(unread))).toEqual({
      products: [{ kind: 'image', ref: REF, facts: FACTS }],
    })
  })
})
