import { afterEach, describe, expect, it } from 'vitest'
import type { Authority, DurableEvidence } from '@omne-harness/agent-contract'
import { agentConditionsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { DeclarationChange, Modes } from '@omne-harness/session-contract'
import type { SessionDomainLookup } from '@omne-harness/sql-contract'
import { SessionDomainLookupService } from '@omne-harness/sql-contract/cordis'
import {
  adoption,
  evidence,
  memoryOtherAccess,
  operationId,
} from '@omne-harness/session-contract/testing'
import {
  createSessionConditionsPlugin,
  type SessionConditionsInput,
} from '../src/cordis/conditions.ts'
import { instance, ok, operation } from './fixtures/common-journal.ts'
import { cordisScene, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const MODES_BASIS = evidence('tenant-defaults/modes')
const ROUTE_BASIS = evidence('route-a/saving-commit')

const modesOf = (collaboration: Modes['collaboration']): Modes => ({
  permission: 'never',
  environment: adoption('environment-mode'),
  collaboration,
})

const agentAccess = (s: SqlScene) => ({ principal: s.access.principal, tenant: s.access.tenant })

const scenes: SqlScene[] = []
const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  for (const s of scenes.splice(0)) await s.close()
})

type Options = Readonly<{
  defaults?: 'co-work' | 'auto-drive' | 'unavailable'
  selection?: 'absent'
  sessionDomains?: 'unregistered'
}>

async function provided(name: string, options: Options = {}) {
  const s = await sqlScene(name)
  scenes.push(s)
  const c = await cordisScene(s)
  disposers.push(() => c.dispose())
  const asked: Parameters<SessionConditionsInput['defaultModes']>[0][] = []
  const defaultModes: SessionConditionsInput['defaultModes'] = input => {
    asked.push(input)
    return Promise.resolve(
      options.defaults === 'unavailable'
        ? fail({ kind: 'unavailable', diagnostic: 'no mapping entry' })
        : succeed({ modes: modesOf(options.defaults ?? 'co-work'), basis: MODES_BASIS }),
    )
  }
  if (options.sessionDomains === 'unregistered') {
    class Sessions extends SessionDomainLookupService {
      readonly lookup: SessionDomainLookup['lookup'] = () =>
        Promise.resolve({ kind: 'unregistered' })
    }
    await c.mount(Sessions)
  }
  const fiber = await c.mount(createSessionConditionsPlugin<string>({ defaultModes }))
  if (options.selection !== 'absent')
    await change(s, 'model-a', { kind: 'model', name: 'route-a', basis: ROUTE_BASIS })
  const opened = ok(await c.ports().loopJournal.openLoop(s.openInput))
  const conditions = () => {
    const found = c.ctx.get(agentConditionsKey)
    if (found === undefined) throw new Error('agentConditions is not provided')
    return found
  }
  const read = (advance: Authority = opened.authority, previous: DurableEvidence | null = null) =>
    conditions().read({ ...agentAccess(s), advance, previous })
  return { s, c, fiber, asked, advance: opened.authority, read }
}

function change(s: SqlScene, operation: string, declaration: DeclarationChange) {
  return s.port.commit({
    access: s.sessionAccess,
    command: {
      kind: 'change',
      input: {
        tenant: s.access.tenant,
        session: s.access.session,
        operation: operationId(operation),
        declaration,
      },
    },
    guards: [],
  })
}

describe('the conditions of a current Authority', () => {
  it('every field is the committed Session fact, and the same facts give the same source', async () => {
    const f = await provided('conditions-full')
    const work = ok(await f.s.port.readWork(f.s.access))
    if (work.run.kind !== 'active') throw new Error('fixture: no active Run')
    const scope = work.contextScopes?.[0]
    if (scope === undefined) throw new Error('fixture: no context scope')
    const first = ok(await f.read())
    expect(first.configuration).toEqual(work.run.adoption)
    expect(first.configuration).toEqual(adoption('assistant@1'))
    expect(first.progression).toEqual({ kind: 'evaluate-completion', basis: MODES_BASIS })
    expect(first.model).toEqual({
      owner: ROUTE_BASIS.owner,
      name: 'route-a',
      revision: ROUTE_BASIS.revision,
      digest: ROUTE_BASIS.digest,
    })
    expect(first.context).toMatchObject({
      owner: 'session',
      record: scope.scope,
      revision: scope.generation,
    })
    expect(first.context.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(first.bindings).toEqual([])
    expect(first.source).toMatchObject({
      owner: 'session-adapters/conditions',
      record: `${f.s.tenantText(f.s.access.tenant)}/${f.s.access.session}/${work.run.run}`,
    })
    expect(f.asked).toEqual([
      {
        tenant: f.s.access.tenant,
        session: f.s.access.session,
        definition: work.definition,
        source: adoption('tenant-defaults'),
      },
    ])
    const second = ok(await f.read(f.advance, first.source))
    expect(second).toEqual(first)
  })

  it('says a compaction request the session holds, and nothing of it while none is held', async () => {
    const f = await provided('conditions-compaction')
    const before = ok(await f.read())
    expect(before).not.toHaveProperty('compactionRequested')
    const { tenant, session } = f.s.access
    const input = { tenant, session, operation: operationId('ask-compaction') }
    ok(
      await f.s.port.commit({
        access: f.s.sessionAccess,
        command: { kind: 'requestCompaction', input },
        guards: [],
      }),
    )
    const held = ok(await f.read())
    expect(held.source.digest).not.toBe(before.source.digest)
    expect({ ...held, source: before.source }).toEqual({ ...before, compactionRequested: true })
  })

  it('an auto-drive tenant default asks for the completion to be evaluated too: whether the round goes on is checked where it would end', async () => {
    const f = await provided('conditions-auto-default', { defaults: 'auto-drive' })
    expect(ok(await f.read()).progression).toEqual({
      kind: 'evaluate-completion',
      basis: MODES_BASIS,
    })
  })

  it('a declared collaboration change wins over the tenant default, with its own authorization', async () => {
    const f = await provided('conditions-change')
    const authorization = evidence('hitl/auto-drive')
    ok(
      await change(f.s, 'mode-1', {
        kind: 'collaboration-mode',
        value: 'auto-drive',
        authorization,
      }),
    )
    const read = ok(await f.read())
    expect(read.progression).toEqual({ kind: 'evaluate-completion', basis: authorization })
    expect(f.asked).toEqual([])
    ok(
      await change(f.s, 'mode-2', {
        kind: 'collaboration-mode',
        value: 'co-work',
        authorization: evidence('hitl/co-work'),
      }),
    )
    const back = ok(await f.read(f.advance, read.source))
    expect(back.progression).toEqual({
      kind: 'evaluate-completion',
      basis: evidence('hitl/co-work'),
    })
    expect(back.source).not.toEqual(read.source)
  })
})

describe('an absent source closes the read', () => {
  it('a tenant default the resolver cannot give is unavailable, not a default directive', async () => {
    const f = await provided('conditions-no-default', { defaults: 'unavailable' })
    expect(await f.read()).toMatchObject({
      failure: { kind: 'unavailable', owner: 'session-adapters/conditions' },
    })
    expect(f.asked).toHaveLength(1)
  })

  it('a session with no saved model selection is unavailable, not a default route', async () => {
    const f = await provided('conditions-no-model', { selection: 'absent' })
    expect(await f.read()).toMatchObject({
      failure: { kind: 'unavailable', owner: 'session-adapters/conditions' },
    })
  })

  it('an execution the tenant never started is denied', async () => {
    const f = await provided('conditions-unknown-execution')
    const foreign = { ...f.advance, execution: 'exec-never-started' as never }
    expect(await f.read(foreign)).toEqual({
      failure: { kind: 'denied', action: 'read-conditions' },
    })
  })

  it('a stopped provider answers unavailable through a held reference', async () => {
    const f = await provided('conditions-stopped')
    const held = f.c.ctx.get(agentConditionsKey)
    if (held === undefined) throw new Error('agentConditions is not provided')
    const input = { ...agentAccess(f.s), advance: f.advance, previous: null }
    ok(await held.read(input))
    await f.fiber.dispose()
    expect(await held.read(input)).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})

describe('tenant and advance', () => {
  it("another tenant's Access with this tenant's Authority finds nothing and reads no snapshot", async () => {
    const f = await provided('conditions-other-tenant')
    const other = memoryOtherAccess('conditions-other-tenant')
    const before = f.s.controls?.reads.length ?? 0
    const answer = await f.c.ctx.get(agentConditionsKey)?.read({
      principal: other.principal,
      tenant: other.tenant,
      advance: f.advance,
      previous: null,
    })
    expect(answer).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.s.controls?.reads.length ?? 0).toBe(before)
  })

  it('a superseded Authority is stale-advance, and a previous source grants nothing', async () => {
    const f = await provided('conditions-stale')
    const current = ok(await f.read())
    const stale = { ...f.advance, executionAttachment: 'attachment-superseded' as never }
    expect(await f.read(stale, current.source)).toEqual({ failure: { kind: 'stale-advance' } })
    expect(await f.read(stale)).toEqual({ failure: { kind: 'stale-advance' } })
  })

  it('negative control: after a takeover by the same instance, the Authority of the previous attempt is stale-advance and the current one reads', async () => {
    const f = await provided('conditions-takeover')
    ok(await f.read())
    const before = ok(await f.s.port.readWork(f.s.sessionAccess))
    if (before.run.kind !== 'active') throw new Error('an active Run is expected')
    const claimed = ok(
      await f.s.port.commit({
        access: f.s.sessionAccess,
        command: {
          kind: 'claim',
          input: {
            tenant: f.s.access.tenant,
            session: f.s.access.session,
            operation: operationId('claim-2'),
            run: before.run.run,
            instance: { owner: 'agent', id: 'instance-1' },
            continuity: evidence('continuity-2'),
            expected: before.run.revision,
          },
        },
        guards: [],
      }),
    )
    const attached = ok(
      await f.c.journal().attach({
        ...f.s.access,
        execution: f.s.execution,
        operation: operation('attach-2'),
        instance: instance(),
        grant: claimed.receipt.source,
        recovery: evidence('recovery-2'),
        takeover: evidence('takeover-2'),
      }),
    )
    expect(attached.authority.instance).toBe(f.advance.instance)
    expect(await f.read(f.advance)).toEqual({ failure: { kind: 'stale-advance' } })
    const current = ok(await f.read(attached.authority))
    expect(current.configuration).toEqual(before.run.adoption)
  })

  it('without owner domains the read asks the session index; with them it asks the projection the tenant keeps', async () => {
    const plain = await provided('conditions-index-plain')
    const before = plain.s.controls?.reads.length ?? 0
    ok(await plain.read())
    const asked = plain.s.controls?.reads.slice(before) ?? []
    expect(asked).toContain('session.execution')
    expect(asked).not.toContain('session.execution-session')

    // The lookup answers unregistered and this scene keeps no projection: nothing is found, and the
    // session index that still holds the row is not asked.
    const owned = await provided('conditions-index-owned', { sessionDomains: 'unregistered' })
    const from = owned.s.controls?.reads.length ?? 0
    expect(await owned.read()).toEqual({ failure: { kind: 'denied', action: 'read-conditions' } })
    const projected = owned.s.controls?.reads.slice(from) ?? []
    expect(projected).toEqual(['session.execution-session'])
  })
})
