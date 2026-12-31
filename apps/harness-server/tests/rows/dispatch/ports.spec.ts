import { describe, expect, it } from 'vitest'
import { definitionLoopStanding, type LoopFacts } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import type { DispatchSessions, ReportWaits } from '@omne-harness/dispatch'
import type {
  CallContext,
  DispatchId,
  SessionRef,
  StepModels,
  TenantId,
} from '@omne-harness/dispatch-contract'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId as LegalTenant } from '@omne-harness/legal-identity'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import type { DispatchHolder } from '../../../src/rows/dispatch/holder.ts'
import {
  createDispatchAuthority,
  definitionsOf,
  lateCopies,
  lateDefaultModels,
  lateSessions,
  lateWaits,
  modelChoicesOf,
} from '../../../src/rows/dispatch/ports.ts'
import type { ModelTargetCheck, ModelTargets } from '@omne-harness/session-access'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'
import { definition, layersOf } from '../agent-loops/loop-layers.ts'
import type { LoopLayers } from '../../../src/rows/agent-loops/catalog.ts'

const tenantOf = (account: string): LegalTenant => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}
const A = tenantOf('1')
const B = tenantOf('2')
const textOf = (tenant: LegalTenant) =>
  (tenantCodec.encode(tenant) as { value: string }).value as TenantId
const work = (tenant: LegalTenant, session = 'session-1') => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant,
  work: { owner: SESSION_WORK_OWNER, work: session },
})
const SYSTEM = { kind: 'system', component: 'dispatch' }
const ACTIONS = ['dispatch', 'withdraw', 'report', 'message', 'read'] as const

function authority(verified: unknown | 'rejected' | 'unavailable' | 'throws' | 'absent') {
  const verifier = {
    async verify() {
      if (verified === 'throws') throw new Error('down')
      if (verified === 'unavailable') return { kind: 'unavailable' }
      return verified === 'rejected'
        ? { kind: 'rejected' }
        : { kind: 'verified', principal: verified }
    },
  } as unknown as PrincipalVerifier
  return createDispatchAuthority({
    verifier: () => (verified === 'absent' ? undefined : verifier),
    system: () => SYSTEM,
  })
}
const ctx = (subject: unknown, tenant = A, session = 'session-1'): CallContext => ({
  tenant: textOf(tenant),
  subject,
  session: session as SessionRef,
  asking: null,
})

const DISPATCHER = 'ses_dispatcher' as SessionRef

describe('who may ask dispatch for what on the release', () => {
  it('permits every action to the verified work principal of the session the call names', async () => {
    const principal = work(A)
    for (const action of ACTIONS)
      expect(await authority(principal).decide(ctx(principal), action)).toBe('permitted')
  })

  it.each([
    ['the work principal of another session', work(A, 'session-2'), ctx({})],
    ['the work principal of another tenant', work(B), ctx({})],
    ['a principal the verifier rejects', 'rejected', ctx({})],
    ['a verified principal that is no session work principal', { kind: 'login' }, ctx({})],
    ['a tenant text that is no tenant', work(A), { ...ctx({}), tenant: 'nobody' as TenantId }],
  ] as const)('denies %s', async (_name, verified, context) => {
    for (const action of ACTIONS)
      expect(await authority(verified).decide(context, action)).toBe('denied')
  })

  it.each(['unavailable', 'throws', 'absent'] as const)(
    'answers unavailable, not denied, when the verifier is %s',
    async state => {
      expect(await authority(state).decide(ctx({}), 'dispatch')).toBe('unavailable')
    },
  )

  it('lets the system principal of dispatch read, and do nothing else', async () => {
    const decide = (action: (typeof ACTIONS)[number]) =>
      authority('rejected').decide(ctx(SYSTEM, A, 'system'), action)
    expect(await decide('read')).toBe('permitted')
    for (const action of ACTIONS.filter(name => name !== 'read'))
      expect(await decide(action)).toBe('denied')
    const copy = authority('rejected').decide(ctx({ ...SYSTEM }, A, 'system'), 'read')
    expect(await copy).toBe('denied')
  })

  it('does not take a call without a subject for the system principal while that principal is absent', async () => {
    const absent = createDispatchAuthority({ verifier: () => undefined, system: () => undefined })
    expect(await absent.decide(ctx(undefined, A, 'system'), 'read')).not.toBe('permitted')
  })
})

const NO_STANDING = async () => null
const GIVEN = async (): Promise<LoopFacts> => ({
  found: [],
  definitions: { kind: 'any' },
  modelKinds: { kind: 'any' },
  workflows: { kind: 'any' },
})

describe('whether a loop fits an Agent definition, as the dispatching session sees both (DP-13)', () => {
  const reads = {
    ...definition('reads'),
    graph: straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], { finish: 'read' }),
  }
  const layers = async () =>
    layersOf([{ name: 'careful' }, { name: 'reads', body: reads }, { name: 'off', disabled: true }])
  const open = definitionLoopStanding({ references: [] })
  const seen: unknown[] = []
  const catalog = (standing: unknown) => ({
    listingOf: async () => null,
    loopStandingOf: async (...asked: unknown[]) => {
      seen.push(asked)
      return standing as never
    },
  })
  const fit = (
    standing: unknown,
    loop: string,
    loops: () => Promise<LoopLayers | undefined> = layers,
    facts: Parameters<typeof definitionsOf>[3] = GIVEN,
  ) =>
    definitionsOf(() => catalog(standing), undefined, loops, facts).loopFit(
      textOf(A),
      { loop, agent: 'helper' },
      DISPATCHER,
    )

  it('fits with the judgment it fits by, for the definition of that name as the tenant sees it', async () => {
    seen.length = 0
    expect(await fit(open, 'careful')).toEqual({
      kind: 'read',
      value: {
        kind: 'fits',
        basis: {
          owner: 'agent-loops',
          record: 'careful',
          revision: 'sha256:v1',
          digest: 'sha256:v1',
        },
      },
    })
    expect(seen).toEqual([[A, 'helper', undefined]])
  })

  it.each([
    [
      'uses a tool the definition does not reference',
      'reads',
      'the definition references no tool named read_file',
    ],
    ['is not held by the tenant', 'nope', 'no loop definition is named nope for this tenant'],
    ['is turned off', 'off', 'the loop definition off is disabled'],
  ])('does not fit when it %s, and says so', async (_case, loop, detail) => {
    expect(await fit(open, loop)).toEqual({ kind: 'read', value: { kind: 'unfit', detail } })
  })

  it('does not fit outside the scope the definition writes', async () => {
    const scoped = definitionLoopStanding({ references: [], allowedLoops: ['default'] })
    expect(await fit(scoped, 'careful')).toEqual({
      kind: 'read',
      value: { kind: 'unfit', detail: 'the definition does not allow the loop careful' },
    })
  })

  it('asks the moment, for the dispatching session and its turn, only what the loop names; unfit for what is not given', async () => {
    const asked: unknown[] = []
    const none = async (...input: unknown[]): Promise<LoopFacts> => {
      asked.push(input)
      return {
        found: [],
        definitions: { kind: 'listed', names: [] },
        modelKinds: { kind: 'listed', kinds: [] },
        workflows: { kind: 'listed', names: [] },
      }
    }
    expect(await fit(open, 'careful', layers, none)).toEqual({
      kind: 'read',
      value: { kind: 'unfit', detail: 'no llm model can be chosen now' },
    })
    expect(asked).toMatchObject([[A, DISPATCHER, null, { definitions: [], modelKinds: ['llm'] }]])
    expect(await fit(open, 'careful', layers, async () => undefined)).toEqual({
      kind: 'unavailable',
    })
  })

  it('is unavailable while the definition, the loops or the catalogue cannot be read: nothing is assumed', async () => {
    const unavailable = { kind: 'unavailable' }
    expect(await fit(undefined, 'careful')).toEqual(unavailable)
    expect(await fit(null, 'careful')).toEqual(unavailable)
    expect(await fit(open, 'careful', async () => undefined)).toEqual(unavailable)
    expect(
      await definitionsOf(() => undefined, undefined, layers).loopFit(
        textOf(A),
        { loop: 'careful', agent: 'helper' },
        DISPATCHER,
      ),
    ).toEqual(unavailable)
  })
})

describe('whether a graph handed to run as a workflow checks and fits, and how many layers it needs (C305, DP-09, DP-13)', () => {
  const open = definitionLoopStanding({ references: [] })
  const end = { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'end', back: 'budget' } } }
  const take = (to: string) => ({ kind: 'take', exits: { taken: { to } } })
  const plain = { start: 'take', vars: {}, nodes: { take: take('end'), end } }
  const done = { to: 'end' }
  const asking = {
    start: 'take',
    vars: {},
    nodes: {
      take: take('ask'),
      ask: {
        kind: 'agent',
        agent: "'helper'",
        instruction: "'go'",
        exits: { report: done, failed: done, withdrawn: done, blocked: done },
      },
      end,
    },
  }
  const seen: unknown[] = []
  const catalog = (standing: unknown) => ({
    listingOf: async () => null,
    loopStandingOf: async (...asked: unknown[]) => {
      seen.push(asked)
      return standing as never
    },
  })
  const fit = (
    graph: unknown,
    standing: unknown,
    facts: Parameters<typeof definitionsOf>[3] = GIVEN,
  ) =>
    definitionsOf(() => catalog(standing), undefined, undefined, facts).graphFit(
      textOf(A),
      { graph: graph as never, agent: 'coding' },
      DISPATCHER,
    )

  it('fits with one layer below, or two for a graph that sends work to another agent, judged under the definition the dispatcher runs', async () => {
    seen.length = 0
    expect(await fit(plain, open)).toEqual({ kind: 'read', value: { kind: 'fits', layers: 1 } })
    expect(seen).toEqual([[A, 'coding', undefined]])
    const dispatching = definitionLoopStanding({
      references: [{ capability: { category: 'tool', name: 'Agents' } }] as never,
    })
    expect(await fit(asking, dispatching)).toEqual({
      kind: 'read',
      value: { kind: 'fits', layers: 2 },
    })
    expect(await fit(asking, open)).toEqual({
      kind: 'read',
      value: { kind: 'problems', problems: ['the definition references no tool named Agents'] },
    })
  })

  it('answers every place a graph does not check against the nodes a workflow has', async () => {
    const wrong = {
      start: 'take',
      vars: {},
      nodes: { take: { ...take('end'), wait: true }, end: { kind: 'finish', exits: end.exits } },
    }
    const answer = await fit(wrong, open)
    if (answer.kind !== 'read' || answer.value.kind !== 'problems')
      throw new Error(JSON.stringify(answer))
    expect(answer.value.problems).toHaveLength(2)
    expect(answer.value.problems.join('\n')).toMatch(/take[^\n]*wait/u)
    expect(answer.value.problems.join('\n')).toMatch(/end[^\n]*reply/u)
  })

  it('answers what the definition of the dispatcher lacks for a graph that checks', async () => {
    const reads = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    expect(await fit(reads, open)).toEqual({
      kind: 'read',
      value: { kind: 'problems', problems: ['the definition references no tool named read_file'] },
    })
  })

  it('is unavailable while the definition or the moment cannot be read: nothing is assumed', async () => {
    const unavailable = { kind: 'unavailable' }
    expect(await fit(plain, undefined)).toEqual(unavailable)
    expect(await fit(plain, null)).toEqual(unavailable)
    expect(await fit(plain, open, async () => undefined)).toEqual(unavailable)
    expect(
      await definitionsOf(() => undefined, undefined, undefined).graphFit(
        textOf(A),
        { graph: plain as never, agent: 'coding' },
        DISPATCHER,
      ),
    ).toEqual(unavailable)
  })
})

describe('the type of an Agent definition as a tenant sees it', () => {
  const catalog = {
    listingOf: async (tenant: LegalTenant, name: string) =>
      textOf(tenant) === textOf(A) && name === 'coding'
        ? { name: 'coding', type: 'master' as const, summary: 's' }
        : null,
    loopStandingOf: NO_STANDING,
  }

  it('reads the type from the catalogue of the tenant, and null for a name the tenant does not see', async () => {
    const definitions = definitionsOf(() => catalog)
    expect(await definitions.typeOf(textOf(A), 'coding', DISPATCHER)).toEqual({
      kind: 'read',
      value: 'master',
    })
    expect(await definitions.typeOf(textOf(A), 'other', DISPATCHER)).toEqual({
      kind: 'read',
      value: null,
    })
    expect(await definitions.typeOf(textOf(B), 'coding', DISPATCHER)).toEqual({
      kind: 'read',
      value: null,
    })
    expect(await definitions.typeOf('nobody' as TenantId, 'coding', DISPATCHER)).toEqual({
      kind: 'read',
      value: null,
    })
  })

  it('is unavailable while the catalogue cannot know what the tenant sees', async () => {
    const unknown = { listingOf: async () => undefined, loopStandingOf: NO_STANDING }
    expect(
      await definitionsOf(() => unknown).typeOf(textOf(A) as TenantId, 'coding', DISPATCHER),
    ).toEqual(
      await definitionsOf(() => undefined).typeOf(textOf(A) as TenantId, 'coding', DISPATCHER),
    )
    expect(
      await definitionsOf(() => unknown).typeOf(textOf(A) as TenantId, 'coding', DISPATCHER),
    ).not.toEqual({
      kind: 'read',
      value: null,
    })
  })

  it('does not ask the catalogue for a tenant text that is no tenant', async () => {
    const asked: unknown[] = []
    const everything = {
      listingOf: async (tenant: LegalTenant) => {
        asked.push(tenant)
        return { name: 'coding', type: 'master' as const, summary: 's' }
      },
      loopStandingOf: NO_STANDING,
    }
    expect(
      await definitionsOf(() => everything).typeOf('nobody' as TenantId, 'coding', DISPATCHER),
    ).toEqual({
      kind: 'read',
      value: null,
    })
    expect(asked).toEqual([])
  })

  it('is unavailable while the catalogue is not mounted', async () => {
    expect(await definitionsOf(() => undefined).typeOf(textOf(A), 'coding', DISPATCHER)).toEqual({
      kind: 'unavailable',
    })
  })

  it('sees the definitions of the workspace of the dispatching session through its turn, and none while that turn cannot be read', async () => {
    const turn = { access: { principal: 'p', tenant: A }, key: 'run_now' }
    const asked: unknown[] = []
    const catalog = {
      listingOf: async (_tenant: unknown, name: string, given?: unknown) => {
        asked.push(given)
        return given === undefined || name !== 'helper'
          ? null
          : { name: 'helper', type: 'non-master' as const }
      },
    } as never
    const through = (turns: () => unknown) =>
      definitionsOf(() => catalog, turns as never).typeOf(textOf(A), 'helper', DISPATCHER)
    const dispatchers: unknown[] = []
    const read = async (_tenant: unknown, dispatcher: unknown) => {
      dispatchers.push(dispatcher)
      return turn
    }
    expect(await through(() => read)).toEqual({ kind: 'read', value: 'non-master' })
    expect(dispatchers).toEqual([DISPATCHER])
    expect(asked).toEqual([turn])
    // No turn: only what the tenant holds is seen. Unreadable: no answer is made up.
    expect(await through(() => async () => null)).toEqual({ kind: 'read', value: null })
    expect(await through(() => async () => undefined)).toEqual({ kind: 'unavailable' })
    expect(await through(() => null)).toEqual({ kind: 'unavailable' })
  })
})

describe('the ports the contributing rows mount', () => {
  const T = textOf(A)
  const S = 'session-1' as SessionRef
  const D = `dsp_${'1'.repeat(64)}` as DispatchId
  const started = { id: D, session: S, mode: 'delegate' as const }

  it('answers every read as unavailable and makes no write while no row has mounted its port', async () => {
    const holder: DispatchHolder = {
      sessions: null,
      waits: null,
      copies: null,
      reports: null,
      turns: null,
      defaultModels: null,
      workspaces: null,
      isolatedCopies: null,
      copyPermissions: null,
    }
    const sessions = lateSessions(holder)
    expect(await sessions.row(T, S)).toEqual({ kind: 'unavailable' })
    expect(await sessions.modelOf(T, S)).toEqual({ kind: 'unavailable' })
    expect(await sessions.startFate(T, started)).toEqual({ kind: 'unavailable' })
    expect(await sessions.create(T, {} as never)).toEqual({ kind: 'unknown' })
    expect(await sessions.send(T, {} as never)).toEqual({ kind: 'unknown' })
    expect(await sessions.cancelStart(T, started)).toEqual({ kind: 'unknown' })
    expect(await lateWaits(holder).hand(T, {} as never, {} as never)).toBe('unreadable')
    expect(sessions.sessionOf(T, D)).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('cannot read the default model of a definition while the row that knows Session is not started, and asks it when it is (C104)', async () => {
    const holder: DispatchHolder = {
      sessions: null,
      waits: null,
      copies: null,
      reports: null,
      turns: null,
      defaultModels: null,
      workspaces: null,
      isolatedCopies: null,
      copyPermissions: null,
    }
    const defaults = lateDefaultModels(holder)
    expect(await defaults(A, 'coding', S)).toEqual(undefined)
    const asked: unknown[] = []
    holder.defaultModels = async (...input) => {
      asked.push(input)
      return 'gpt-default'
    }
    expect(await defaults(A, 'coding', S)).toEqual('gpt-default')
    expect(asked).toEqual([[A, 'coding', S]])
    holder.defaultModels = null
    expect(await defaults(A, 'coding', S)).toEqual(undefined)
  })

  it('reads the mounted port at each call, so a row that comes and goes is seen', async () => {
    const holder: DispatchHolder = {
      sessions: null,
      waits: null,
      copies: null,
      reports: null,
      turns: null,
      defaultModels: null,
      workspaces: null,
      isolatedCopies: null,
      copyPermissions: null,
    }
    const sessions = lateSessions(holder)
    const waits = lateWaits(holder)
    const row = { kind: 'read', value: null } as const
    const STOPPED = { kind: 'stopped', nodes: { done: [], stopped: [] } } as const
    holder.sessions = {
      row: async () => row,
      cancelStart: async () => STOPPED,
    } as unknown as DispatchSessions
    holder.waits = { hand: async () => 'closed' } as unknown as ReportWaits
    expect(await sessions.row(T, S)).toEqual(row)
    expect(await sessions.cancelStart(T, started)).toBe(STOPPED)
    expect(await waits.hand(T, {} as never, {} as never)).toBe('closed')
    holder.sessions = null
    holder.waits = null
    expect(await sessions.row(T, S)).toEqual({ kind: 'unavailable' })
    expect(await waits.hand(T, {} as never, {} as never)).toBe('unreadable')
  })

  it('cannot fix the moment of a spawn while the row that knows Session is not started, and asks it when it is', async () => {
    const holder: DispatchHolder = {
      sessions: null,
      waits: null,
      copies: null,
      reports: null,
      turns: null,
      defaultModels: null,
      workspaces: null,
      isolatedCopies: null,
      copyPermissions: null,
    }
    const copies = lateCopies(holder)
    expect(await copies.moment(T, S, 'call-1')).toEqual({ kind: 'unavailable' })
    const fixed = { kind: 'read', value: { kind: 'moment', moment: 'm' } } as const
    const asked: unknown[] = []
    holder.copies = {
      moment: async (...input) => {
        asked.push(input)
        return fixed
      },
    }
    expect(await copies.moment(T, S, 'call-1')).toEqual(fixed)
    expect(asked).toEqual([[T, S, 'call-1']])
    holder.copies = null
    expect(await copies.moment(T, S, 'call-1')).toEqual({ kind: 'unavailable' })
  })
})

describe('the workflow definition a name stands for, as the tenant of the dispatching session holds it (C309)', () => {
  const GRAPH = {
    start: 'take',
    vars: {},
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'end' } } },
      end: { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  }
  const SHAPE = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
    additionalProperties: false,
  }
  const triage = { name: 'triage', summary: 'Sorts the items it is given.', graph: GRAPH }
  const asking = { ...triage, name: 'asking', graph: { ...GRAPH, start: 'nowhere' } }
  const held = (fault?: 'candidates') => async () =>
    layersOf(
      [
        { name: 'triage', version: 'sha256:v7', body: { ...triage, input: SHAPE } },
        { name: 'off', disabled: true, body: { ...triage, name: 'off' } },
        { name: 'asking', body: asking },
      ],
      fault,
      'WorkflowDefinition',
    )
  const of = (
    name: string,
    layers: () => Promise<LoopLayers | undefined> = held(),
    models: StepModels = {},
  ) =>
    definitionsOf(() => undefined, undefined, undefined, undefined, layers).workflowOf(
      textOf(A),
      name,
      models,
    )

  it('gives its exact version, its graph and the shapes it declares', async () => {
    expect(await of('triage')).toEqual({
      kind: 'read',
      value: { version: 'sha256:v7', graph: GRAPH, input: SHAPE, outcome: null },
    })
  })

  it('says which steps take a model when its caller sets one where there is none (#2805)', async () => {
    expect(await of('triage', held(), { take: { model: 'm' } })).toEqual({
      kind: 'read',
      value: {
        problems: ['models.take: no step of that name takes a model; this workflow has none'],
      },
    })
  })

  it('gives none for a name the tenant holds no definition by, or one that is turned off', async () => {
    expect(await of('nope')).toEqual({ kind: 'read', value: null })
    expect(await of('off')).toEqual({ kind: 'read', value: null })
  })

  it('is unavailable while the layers cannot be read, or what is held does not read as a workflow definition: nothing is assumed', async () => {
    expect(await of('triage', async () => undefined)).toEqual({ kind: 'unavailable' })
    expect(await of('triage', held('candidates'))).toEqual({ kind: 'unavailable' })
    expect(await of('asking')).toEqual({ kind: 'unavailable' })
  })
})

describe('whether a dispatched session may start on a model, judged as selecting a model in a session is (C104)', () => {
  const BASIS = { owner: 'model-profiles', record: 'gpt-x', revision: '1', digest: 'd'.repeat(64) }
  const SELECTABLE: ModelTargetCheck = {
    kind: 'selectable',
    credential: 'available',
    reasoningEfforts: ['low', 'high'],
    basis: BASIS,
  }
  function choices(answer: ModelTargetCheck | 'throws' | 'absent', fallback?: string | null) {
    const asked: Parameters<ModelTargets['check']>[0][] = []
    const targets: ModelTargets = {
      async check(input) {
        asked.push(input)
        if (answer === 'throws') throw new Error('down')
        return answer as ModelTargetCheck
      },
    }
    const port = modelChoicesOf({
      targets: () => (answer === 'absent' ? undefined : targets),
      defaultOf: async () => fallback,
    })
    return { port, asked }
  }
  const asking = (route: string | null, effort: 'low' | 'xhigh' | null, forked = false) => ({
    route,
    effort,
    agent: 'helper',
    forked,
  })
  const subject = work(A)

  it('fits with the judgment of the route for the caller and its tenant; a fork is judged with the history of the dispatcher', async () => {
    const { port, asked } = choices(SELECTABLE)
    expect(await port.check(ctx(subject), asking('gpt-x', 'low'))).toEqual({
      kind: 'read',
      value: { kind: 'fits', name: 'gpt-x', basis: BASIS },
    })
    await port.check(ctx(subject), asking('gpt-x', null, true))
    expect(asked).toEqual([
      { principal: subject, tenant: A, route: 'gpt-x' },
      { principal: subject, tenant: A, route: 'gpt-x', session: 'session-1' },
    ])
  })

  it('judges an effort alone on the default model of the definition, and says when the definition names none', async () => {
    const { port, asked } = choices(SELECTABLE, 'gpt-default')
    expect(await port.check(ctx(subject), asking(null, 'high' as never))).toEqual({
      kind: 'read',
      value: { kind: 'fits', name: 'gpt-default', basis: BASIS },
    })
    expect(asked.map(item => item.route)).toEqual(['gpt-default'])
    expect(await choices(SELECTABLE, null).port.check(ctx(subject), asking(null, 'low'))).toEqual({
      kind: 'read',
      value: {
        kind: 'unfit',
        detail: 'the agent definition helper names no model to set the reasoning effort on',
      },
    })
  })

  it('does not fit a route that is not selectable, or an effort it does not support, and says which', async () => {
    const refused: ModelTargetCheck = { kind: 'refused', reason: 'withdrawn' }
    expect(await choices(refused).port.check(ctx(subject), asking('gpt-gone', null))).toEqual({
      kind: 'read',
      value: { kind: 'unfit', detail: 'model gpt-gone is not selectable: withdrawn' },
    })
    expect(await choices(SELECTABLE).port.check(ctx(subject), asking('gpt-x', 'xhigh'))).toEqual({
      kind: 'read',
      value: { kind: 'unfit', detail: 'model gpt-x does not support the reasoning effort xhigh' },
    })
  })

  it('is unavailable while the check cannot answer, is not mounted, or the default cannot be read: nothing is assumed', async () => {
    const unavailable = { kind: 'unavailable' }
    for (const answer of [{ kind: 'unavailable' } as const, 'throws', 'absent'] as const)
      expect(await choices(answer).port.check(ctx(subject), asking('gpt-x', null))).toEqual(
        unavailable,
      )
    expect(
      await choices(SELECTABLE, undefined).port.check(ctx(subject), asking(null, 'low')),
    ).toEqual(unavailable)
  })
})
