import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  GuardCommand,
  SessionAccess,
  SessionCommand,
  SessionFailure,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  guard,
  initializationFixtureFacts,
  initializationFixtureGuard,
  memoryAccess,
  memoryOtherAccess,
  operationId,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  SessionAdoptionSourceService,
  sessionEvidenceKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { SessionEvidenceBridgeProvider } from '../src/cordis/evidence-bridge.ts'

const A = memoryAccess<unknown>('caller')
const B = memoryOtherAccess<unknown>('caller')

type SourceName = 'adoption'
type Answer = (
  command: SessionCommand,
  access?: SessionAccess<unknown>,
) => Promise<{ ok: readonly GuardCommand[] } | { failure: SessionFailure }>

function command(kind: SessionCommand['kind'], base: typeof A = A): SessionCommand {
  return {
    kind,
    input: {
      tenant: base.tenant,
      session: base.session,
      operation: operationId(`op-${kind}`),
      ...(kind === 'change'
        ? {
            declaration: {
              kind: 'recovery-input',
              item: 'fixture',
              value: evidence('recovery'),
              basis: evidence('declaration'),
            },
          }
        : {}),
    },
  } as unknown as SessionCommand
}

const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  await Promise.all(disposers.splice(0).map(dispose => dispose()))
})
async function mount(ctx: Context, plugin: Parameters<Context['plugin']>[0]) {
  const fiber = await ctx.plugin(plugin)
  disposers.push(() => fiber.dispose())
  return fiber
}

function sources(scripts: Partial<Record<SourceName, Answer>> = {}) {
  const asked: { source: SourceName; kind: string }[] = []
  const received: { source: SourceName; given: readonly unknown[] }[] = []
  const answer =
    (source: SourceName): Answer =>
    async (...given) => {
      const [command, access] = given
      asked.push({ source, kind: command.kind })
      received.push({ source, given })
      const scripted = scripts[source]
      return scripted
        ? scripted(command, access)
        : succeed([guard(`${source}-source`, source, command.kind)])
    }
  class Adoption extends SessionAdoptionSourceService {
    readonly prepare = answer('adoption') as SessionAdoptionSourceService['prepare']
  }
  return { asked, received, services: { adoption: Adoption } }
}

async function assembled(scripts: Partial<Record<SourceName, Answer>> = {}) {
  const ctx = new Context()
  const { asked, received, services } = sources(scripts)
  const fibers = { adoption: await mount(ctx, services.adoption) }
  const bridge = await mount(ctx, SessionEvidenceBridgeProvider)
  const prepare = (given: SessionCommand, access?: SessionAccess<unknown>) =>
    ctx.get(sessionEvidenceKey)!.prepare(given, access)
  return { ctx, asked, received, fibers, bridge, prepare }
}
const provides = (ctx: Context) => ctx.get(sessionEvidenceKey) !== undefined

describe('loading and stopping on real Cordis', () => {
  it('provides sessionEvidence and removes the key when the plugin stops', async () => {
    const { ctx, bridge } = await assembled()
    expect(sessionEvidenceKey).toBe('sessionEvidence')
    expect(provides(ctx)).toBe(true)
    await bridge.dispose()
    expect(provides(ctx)).toBe(false)
  })

  it('stays absent while the adoption source is absent and appears when it arrives', async () => {
    const ctx = new Context()
    const { services } = sources()
    await mount(ctx, SessionEvidenceBridgeProvider)
    expect(provides(ctx)).toBe(false)
    await mount(ctx, services.adoption)
    expect(provides(ctx)).toBe(true)
  })

  it('goes away with its source and prepares through the source that replaces it', async () => {
    const { ctx, fibers } = await assembled()
    await fibers.adoption.dispose()
    expect(provides(ctx)).toBe(false)
    const next = sources({ adoption: async () => succeed([guard('next', 'adoption-next', 'x')]) })
    await mount(ctx, next.services.adoption)
    const answer = await ctx.get(sessionEvidenceKey)!.prepare(command('startRun'))
    expect(answer).toEqual(succeed([guard('next', 'adoption-next', 'x')]))
  })

  it('answers unavailable through a handle held after the plugin stopped', async () => {
    const { ctx, bridge, asked } = await assembled()
    const held = ctx.get(sessionEvidenceKey)!
    await bridge.dispose()
    expect(await held.prepare(command('startRun'))).toMatchObject({
      failure: { kind: 'unavailable', owner: 'sessionEvidence' },
    })
    expect(asked).toEqual([])
  })
})

describe('the material table, split by command', () => {
  it.each([
    ['create', ['adoption']],
    ['startRun', ['adoption']],
    ['reload', ['adoption']],
    ['change', ['adoption']],
    ['freeze', ['adoption']],
    ['completeInitialization', ['adoption']],
  ] as const)('%s asks %j and hands over their material in that order', async (kind, names) => {
    const { asked, prepare } = await assembled()
    const answer = await prepare(command(kind))
    expect(asked).toEqual(names.map(source => ({ source, kind })))
    expect(answer).toEqual(succeed(names.map(source => guard(`${source}-source`, source, kind))))
  })

  it.each([null, { pick: 'deny', allowedSet: null }] as const)(
    'leaves permission assignment %j to the protected transaction without adoption material',
    async rule => {
      const { asked, prepare } = await assembled({ adoption: async () => succeed([]) })
      const change: SessionCommand = {
        kind: 'change',
        input: {
          tenant: A.tenant,
          session: A.session,
          operation: operationId('permission-change'),
          declaration: {
            kind: 'permission-assignment',
            capabilityId: 'calendar',
            enforcementKey: 'create',
            definition: {
              origin: { kind: 'independent', providerId: 'calendar', definitionRef: 'v1' },
              itemId: 'create',
              revision: '1',
            },
            rule,
            expectedRevision: '0',
            authorization: evidence('caller-reference-is-not-write-authority'),
          },
        },
      }
      expect(await prepare(change, A)).toEqual(succeed([]))
      expect(asked).toEqual([])
    },
  )

  it.each([
    [
      'a permission mode change to the access check of its commit',
      {
        kind: 'permission-mode',
        value: 'auto_permission',
        expectedRevision: '0',
        authorization: evidence('login-entry'),
      },
    ],
    [
      'a model selection to the caller that judged the target with Model',
      {
        kind: 'model',
        name: 'anthropic/claude-sonnet-5',
        basis: evidence('the-profile-the-route-resolved-to'),
      },
    ],
    [
      'a workspace selection to the caller that verified the attachment with Workspace',
      {
        kind: 'workspace',
        value: null,
        workspaceAttachment: null,
        attached: [],
        by: { who: 'person', session: 'this' },
        basis: evidence('the-verification-of-the-attachment'),
      },
    ],
    [
      'a loop selection to the caller that checked the name with Agent',
      { kind: 'loop', name: 'careful', authorization: evidence('login-entry') },
    ],
    [
      'the name a person gives the session to the session, which judges it at the commit',
      { kind: 'title', value: '发布前的检查', authorization: evidence('login-entry') },
    ],
    [
      'a pin to the session',
      { kind: 'pinned', value: true, authorization: evidence('login-entry') },
    ],
    [
      'a setting of this session alone to the access check of its commit',
      { kind: 'declaration', item: 'setting:x', value: null, basis: evidence('login-entry') },
    ],
  ] as const)('leaves %s without adoption material', async (_, declaration) => {
    const { asked, prepare } = await assembled({ adoption: async () => succeed([]) })
    const change: SessionCommand = {
      kind: 'change',
      input: {
        tenant: A.tenant,
        session: A.session,
        operation: operationId('declaration-change'),
        declaration,
      },
    }
    expect(await prepare(change, A)).toEqual(succeed([]))
    expect(asked).toEqual([])
  })

  it.each(['claim', 'receive', 'preserveResult', 'completeConsumption'] as const)(
    'asks no source and hands no material for %s, a command outside the table',
    async kind => {
      const { asked, prepare } = await assembled()
      expect(await prepare(command(kind))).toEqual(succeed([]))
      expect(asked).toEqual([])
    },
  )
})

describe('the access of the original call', () => {
  it('gives the adoption source the access object of the call as it came', async () => {
    const { received, prepare } = await assembled()
    expect(await prepare(command('startRun'), A)).toHaveProperty('ok')
    expect(received).toHaveLength(1)
    expect(received[0]?.given[1]).toBe(A)
  })

  it('keeps an absent access absent, and authorizes nothing by it', async () => {
    const { received, prepare } = await assembled()
    expect(await prepare(command('startRun'))).toHaveProperty('ok')
    expect(received[0]?.given[1]).toBeUndefined()
  })

  it('passes the access of the call to the adoption source for every adoption command', async () => {
    const { received, prepare } = await assembled()
    for (const kind of ['startRun', 'reload', 'change', 'freeze'] as const)
      expect(await prepare(command(kind), A)).toHaveProperty('ok')
    expect(received.filter(item => item.source === 'adoption').map(item => item.given[1])).toEqual([
      A,
      A,
      A,
      A,
    ])
  })

  it('still loads a source written before access and plan', async () => {
    const ctx = new Context()
    class Old extends SessionAdoptionSourceService {
      readonly prepare = (async () =>
        succeed([guard('old', 'adoption', 'x')])) as SessionAdoptionSourceService['prepare']
    }
    await mount(ctx, Old)
    expect(ctx.get('sessionAdoptionSource')?.plan).toBeUndefined()
  })
})

describe('failures of the sources', () => {
  it('hands a source failure back as the source gave it', async () => {
    const refusal = fail({ kind: 'denied' as const, action: 'startRun' })
    const down = fail({ kind: 'unavailable' as const, owner: 'adoption-store', diagnostic: 'down' })
    const refused = await assembled({ adoption: async () => refusal })
    expect(await refused.prepare(command('startRun'))).toEqual(refusal)
    const unreachable = await assembled({ adoption: async () => down })
    expect(await unreachable.prepare(command('startRun'))).toEqual(down)
  })

  it('answers unavailable with the source key when a source throws or answers malformed', async () => {
    const thrown = await assembled({
      adoption: async () => {
        throw new Error('crashed')
      },
    })
    expect(await thrown.prepare(command('reload'))).toMatchObject({
      failure: { kind: 'unavailable', owner: 'sessionAdoptionSource' },
    })
    const malformed = await assembled({
      adoption: async () => succeed([{ owner: 'adoption' } as unknown as GuardCommand]),
    })
    expect(await malformed.prepare(command('startRun'))).toMatchObject({
      failure: { kind: 'unavailable', owner: 'sessionAdoptionSource' },
    })
  })

  it('answers unavailable, not an empty success, when the source gives no material', async () => {
    const { prepare } = await assembled({ adoption: async () => succeed([]) })
    expect(await prepare(command('startRun'))).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})

describe('the boundary checks of the bridge', () => {
  it('refuses a command whose tenant was not minted, before it asks any source', async () => {
    const { asked, prepare } = await assembled()
    const forged = {
      kind: 'startRun',
      input: { ...command('startRun').input, tenant: { organization: 'org', account: 'acc' } },
    } as unknown as SessionCommand
    expect(await prepare(forged)).toEqual(fail({ kind: 'denied', action: 'startRun' }))
    expect(asked).toEqual([])
  })

  it('refuses an initialization material bound to another tenant or session than the command', async () => {
    const create = (
      base: typeof A,
      session = base.session,
    ): Extract<SessionCommand, { kind: 'create' }> => ({
      kind: 'create',
      input: {
        tenant: base.tenant,
        session,
        operation: operationId('create'),
        creation: creation(),
      },
    })
    const materialOf = (given: Extract<SessionCommand, { kind: 'create' }>) =>
      initializationFixtureGuard(
        initializationFixtureFacts(given, null, adoptedInitializationFixture(given), []),
      )
    const ours = materialOf(create(A))
    const own = await assembled({ adoption: async () => succeed([ours]) })
    expect(await own.prepare(create(A))).toEqual(succeed([ours]))

    const theirs = await assembled({ adoption: async () => succeed([materialOf(create(B))]) })
    expect(await theirs.prepare(create(A))).toEqual(fail({ kind: 'denied', action: 'create' }))
    const otherSession = await assembled({
      adoption: async () => succeed([materialOf(create(A, sessionId('session-2')))]),
    })
    expect(await otherSession.prepare(create(A))).toEqual(
      fail({ kind: 'denied', action: 'create' }),
    )
  })
})
