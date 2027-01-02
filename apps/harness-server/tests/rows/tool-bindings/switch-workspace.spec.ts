import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import {
  createMemoryStore as createDrbStore,
  fakePorts,
  kindsOf,
  SESSION_SIDE,
} from '@omne-harness/drb/testing'
import {
  markReadonly,
  type Actor,
  type Asker,
  type DrbId,
  type Instant,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { standingPrincipalRef } from '@omne-harness/identity'
import { access, workspaceCodec } from '@omne-harness/legal-identity'
import { createWorkspaceKind, workspaceMemberTarget } from '@omne-harness/workspace-drb'
import {
  createCatalog,
  createGovernance,
  createInstances,
  createManagementTypes,
} from '@omne-harness/workspace'
import {
  createMemoryStore,
  fakeAccess,
  fakeAuthority,
  fakeMinting,
  fakeWorld,
} from '@omne-harness/workspace/testing'
import { operationId, type OperationId } from '@omne-harness/workspace-contract'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  SWITCH_ABSENT,
  SWITCH_SILENT,
  createBoundWorkspaceSwitch,
  type SwitchPorts,
} from '../../../src/rows/tool-bindings/switch-workspace.ts'

const [ALICE, BOB] = [fakeAccess(1), fakeAccess(2)]
const op = (text: string) => operationId(text) as OperationId
const SESSION = 'ses_1'
const OTHER = 'ses_2'
const PERSON: Actor = { kind: 'person', principal: 'p' }
const text = (workspace: unknown) => {
  const encoded = workspaceCodec.encode(workspace as never)
  if (!encoded.ok) throw new Error('workspace')
  return encoded.value
}

/** The workspace domain over a memory store: `/repo` and `/copy` are one resource, `/shop` another. */
async function world() {
  const things = fakeWorld()
  const authority = fakeAuthority()
  const types = createManagementTypes()
  types.contribute(things.type('plain'))
  types.contribute(things.type('versioned', { extends: 'plain', copies: true }))
  const deps = { authority, store: createMemoryStore(), types, minting: fakeMinting(), node: 'n' }
  const [governance, instances, catalog] = [
    createGovernance(deps),
    createInstances(deps),
    createCatalog(deps),
  ]
  for (const address of ['/repo', '/copy', '/other'])
    things.put(address, { kinds: ['plain', 'versioned'], resource: 'repo' })
  things.put('/shop', { kinds: ['plain'], resource: 'shop' })
  const register = async (who: typeof ALICE, address: string) => {
    const made = await governance.register(who, { operation: op(`r${address}`), address })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    return made.value
  }
  return { things, authority, governance, instances, catalog, register }
}
type World = Awaited<ReturnType<typeof world>>

const wholeOf = ({ workspace, instance }: Readonly<{ workspace: unknown; instance: string }>) =>
  ({ kind: 'workspace', identity: text(workspace), scope: { instance } }) satisfies ResourceRef

/** The switch of one call over the real DRB services: the session side is a double, the workspace kind is not. */
type Options = { who?: typeof ALICE; call?: string; at?: unknown }
function harness(w: World, options: Options = {}) {
  const who = options.who ?? ALICE
  const tenant = drbTenantOf(who.tenant)!
  const asker: Asker = { tenant, principal: who.principal }
  const ports = fakePorts()
  const consumers = {
    ...ports.ports().consumers!,
    selectable: async (_asker: Asker, ref: ResourceRef) => {
      const target = workspaceMemberTarget(ref)
      return { kind: 'read', value: target?.directory === null && target.use === 'edits' } as const
    },
  }
  const kind = createWorkspaceKind({
    verify: ({ principal }, { workspace, instance }) => {
      const named = workspaceCodec.parse(workspace)
      return named.ok
        ? w.instances.verify(access(principal as string, who.tenant), {
            workspace: named.value,
            instance,
          })
        : Promise.resolve({ kind: 'not-permitted' })
    },
    place: async (_asker, directory) => ({
      kind: 'read',
      value: { directory, files: { read: directory, write: directory } },
    }),
    locate: async () => ({ kind: 'read', value: null }),
    brought: async () => null,
    now: () => '2026-12-25T09:00:00.000Z',
  })
  let made = 0
  let minute = 0
  const services = createDrbServices({
    store: createDrbStore(),
    kinds: kindsOf({ workspace: kind }),
    ports: () => ({ ...ports.ports(), consumers }),
    clock: {
      now: () => new Date(Date.UTC(2026, 11, 25) + (minute += 1) * 60_000).toISOString() as Instant,
    },
    mint: () => `drb_${String((made += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 500,
  })
  ports.follow((each, consumer, to) => services.use.moved(each, SESSION_SIDE, consumer, to))
  const principal = { actor: { component: 'sessionWorkPrincipals' }, tenant: who.tenant }
  const work = { ...principal, work: { owner: 'session', work: SESSION } } as never
  const state = {
    session: { kind: 'session', principal: work, session: SESSION } as Awaited<
      ReturnType<SwitchPorts['session']>
    >,
    instances: w.instances as ReturnType<SwitchPorts['instances']>,
    catalog: w.catalog as ReturnType<SwitchPorts['catalog']>,
    attached: services.attached as ReturnType<SwitchPorts['attached']>,
  }
  const call = (id: string) =>
    createBoundWorkspaceSwitch(
      {
        principal: who.principal,
        tenant: who.tenant,
        call: id as never,
        request: (options.at === undefined
          ? {}
          : { directory: { path: '/', roots: [{ path: '/', workspace: options.at }] } }) as never,
      },
      {
        session: async () => state.session,
        instances: () => state.instances,
        catalog: () => state.catalog,
        attached: () => state.attached,
      },
    )
  const shown = async (session = SESSION) => {
    const now = await services.attached.read(asker, session)
    if (now.kind !== 'done') throw new Error(JSON.stringify(now))
    return now.value.places.map(({ gave, readonly }) => {
      const at = gave.state === 'given' ? gave.roots[0]?.directory : gave.state
      return `${String(at)}${readonly ? ' (read)' : ''}`
    })
  }
  const make = async (title: string, ...refs: readonly ResourceRef[]) => {
    const created = await services.manage.create(asker, PERSON, {
      title,
      purpose: '',
      scope: '',
      members: refs.map((ref, at) => ({ ref, role: { name: `part ${String(at)}`, purpose: '' } })),
      request: title,
    })
    if (created.kind !== 'done') throw new Error(JSON.stringify(created))
    return created.value.drb.id
  }
  return { bound: call(options.call ?? 'call_1'), call, state, ports, shown, make, work }
}
const refused = (reason: string) => ({ kind: 'refused', reason })
const to = (directory: string) => ({ kind: 'directory', directory }) as const
const switched = (directory: string, associated = false) => ({
  kind: 'switched',
  directory,
  associated,
  unfinished: [],
  still: [],
})

describe('switching to a directory that is an instance', () => {
  it('has the session select it, as its agent, once for one call', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w)
    expect(await h.bound.switch(to('/repo'))).toEqual(switched('/repo'))
    expect(h.ports.resources.get(SESSION)).toEqual(wholeOf(made))
    expect(h.ports.selecting).toMatchObject([
      { by: 'agent', consumer: SESSION, to: { kind: 'resource', ref: wholeOf(made) } },
    ])
    expect(await h.bound.switch(to('/repo'))).toEqual(switched('/repo'))
    expect(h.ports.selecting).toHaveLength(1)
    expect(standingPrincipalRef(h.work)).toMatch(/^principal\/1\//u)
  })

  it('leaves a directory that is nothing registered to a person: it is refused, and no workspace is made of it', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    expect(await h.bound.switch(to('/shop'))).toEqual(refused('not-registered'))
    expect(h.ports.selecting).toEqual([])
    expect(await w.instances.locate(ALICE, '/shop')).toEqual({ kind: 'none' })
  })
})

describe('switching a session that has more than one workspace', () => {
  async function both() {
    const w = await world()
    const [repo, shop] = [await w.register(ALICE, '/repo'), await w.register(ALICE, '/shop')]
    return { w, h: harness(w), repo: wholeOf(repo), shop: wholeOf(shop) }
  }

  it('takes the place of the main one and leaves the others, and only comes first when it is there already', async () => {
    const { w, h, repo, shop } = await both()
    h.ports.selected.set(SESSION, await h.make('Site', repo, shop))
    expect(await h.call('c1').switch(to('/shop'))).toEqual(switched('/shop'))
    expect(await h.shown()).toEqual(['/shop', '/repo'])
    expect(await h.call('c2').switch(to('/copy'))).toEqual(switched('/copy', true))
    expect(await h.shown()).toEqual(['/copy', '/repo'])
    expect(await w.instances.locate(ALICE, '/copy')).toMatchObject({ kind: 'located' })
  })

  it('does not come to write what is attached for reading only, there or left before', async () => {
    const { h, repo, shop } = await both()
    h.ports.selected.set(SESSION, await h.make('Site', shop, markReadonly(repo, true)))
    expect(await h.call('c1').switch(to('/repo'))).toEqual(switched('/repo'))
    expect(await h.shown()).toEqual(['/repo (read)', '/shop'])

    const alone = await both()
    const reading = await alone.h.make('Reading', markReadonly(alone.repo, true))
    alone.h.ports.selected.set(SESSION, reading)
    expect(await alone.h.call('c1').switch(to('/shop'))).toEqual(switched('/shop'))
    const mark = { mark: `${reading}/m1#1`, name: 'repo', directories: ['/repo'], attached: false }
    alone.h.ports.marks.set(SESSION, [mark])
    expect(await alone.h.call('c2').switch(to('/repo'))).toEqual({
      ...switched('/repo'),
      still: [expect.stringContaining('only the person lets it be written')],
    })
  })

  it('is refused in a DRB that others use too: they are not moved', async () => {
    const { h, repo, shop } = await both()
    const drb = await h.make('Site', repo)
    for (const session of [SESSION, OTHER]) h.ports.selected.set(session, drb)
    const asked = await h.bound.switch({ kind: 'workspace', workspace: shop.identity })
    expect(asked).toMatchObject(refused('shared'))
    expect([await h.shown(), await h.shown(OTHER)]).toEqual([['/repo'], ['/repo']])
  })
})

describe('switching to another working copy of a workspace the tenant can work in', () => {
  it('associates it first, then switches, and says it did both', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w)
    expect(await h.bound.switch(to('/copy'))).toEqual(switched('/copy', true))
    const located = await w.instances.locate(ALICE, '/copy')
    if (located.kind !== 'located') throw new Error('the association did not hold')
    expect(located.workspace).toEqual(made.workspace)
    expect(h.ports.resources.get(SESSION)).toEqual(wholeOf(located))
  })

  it('takes the current one when several could hold it, and guesses none when the current is not one of them', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const second = await w.register(ALICE, '/other')
    const shop = await w.register(ALICE, '/shop')
    const asked = (at?: Awaited<ReturnType<World['register']>>) => {
      // The request a call carries may be a copy of the one that was pinned.
      const pinned = at && { id: structuredClone(at.workspace), instance: at.instance }
      const h = harness(w, { at: pinned })
      return { h, answer: h.bound.switch(to('/copy')) }
    }
    for (const at of [undefined, shop]) {
      const { h, answer } = asked(at)
      expect(await answer).toEqual(refused('not-registered'))
      expect(h.ports.selecting).toEqual([])
    }
    const { h, answer } = asked(second)
    expect(await answer).toEqual(switched('/copy', true))
    expect(h.ports.resources.get(SESSION)).toMatchObject({ identity: text(second.workspace) })
    expect(await w.instances.locate(ALICE, '/copy')).toMatchObject({ workspace: second.workspace })
  })

  it('refuses a path that is no directory with why, and one the tenant may not associate, and changes nothing', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    const nowhere = await h.bound.switch(to('/nowhere'))
    expect(nowhere).toMatchObject({ kind: 'refused' })
    expect(nowhere).not.toEqual(refused('not-registered'))
    w.authority.admits((_who, action) => (action === 'workspace.associate' ? 'denied' : 'allowed'))
    expect(await h.bound.switch(to('/copy'))).toEqual(refused('not-permitted'))
    expect(h.ports.selecting).toEqual([])
    expect(await w.instances.locate(ALICE, '/copy')).toEqual({ kind: 'none' })
  })

  it.each([
    [{ kind: 'refused', reason: 'the session answered archived' }, 'refused-by-consumer'],
    [{ kind: 'unavailable', reason: 'away' }, 'away'],
  ] as const)(
    'says half-done when the association held and the session answered %j, and finishes on the next call',
    async (answer, reason) => {
      const w = await world()
      await w.register(ALICE, '/repo')
      const h = harness(w)
      h.ports.answers.select = answer
      const first = await h.call('c1').switch(to('/copy'))
      const located = await w.instances.locate(ALICE, '/copy')
      if (located.kind !== 'located') throw new Error('the association did not hold')
      expect(first).toEqual({ kind: 'half-done', associated: located.instance, reason })
      h.ports.answers.select = { kind: 'done' }
      // Another call of the same target finds the instance: nothing is associated twice.
      expect(await h.call('c2').switch(to('/copy'))).toEqual(switched('/copy'))
    },
  )

  it('says it is not known when the session does not know, associated or not', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    h.ports.answers.select = { kind: 'unknown' }
    for (const at of ['/copy', '/repo'])
      expect(await h.call(at).switch(to(at))).toEqual({ kind: 'unknown' })
  })

  it('says half-done when the new instance may not be used, with why', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    w.authority.admits((_who, action) => (action === 'workspace.attach' ? 'denied' : 'allowed'))
    expect(await h.bound.switch(to('/copy'))).toMatchObject({
      kind: 'half-done',
      reason: 'member-not-found',
    })
    expect(h.ports.selecting).toEqual([])
  })
})

describe('switching to a workspace by its identity', () => {
  it('takes its one instance; none or more than one is refused by name', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w)
    const target = { kind: 'workspace', workspace: text(made.workspace) } as const
    expect(await h.bound.switch(target)).toEqual(switched('/repo'))
    await w.instances.associate(ALICE, {
      operation: op('a'),
      workspace: made.workspace,
      address: '/copy',
    })
    expect(await h.bound.switch(target)).toEqual({
      ...refused('more-than-one-instance'),
      choices: ['/repo', '/copy'],
    })
    const view = await w.catalog.describe(ALICE, made.workspace)
    if (view.kind !== 'read') throw new Error('view')
    for (const [index, { instance }] of view.value.instances.entries())
      await w.instances.dissociate(ALICE, {
        operation: op(`d${index}`),
        workspace: made.workspace,
        instance,
      })
    expect(await h.bound.switch(target)).toEqual(refused('no-instance'))
    expect(h.ports.selecting).toHaveLength(1)
  })

  it('refuses a workspace the tenant has no relation with, one that is not there, and a text that is no identity, alike', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w, { who: BOB })
    for (const workspace of [text(made.workspace), 'wsp_00000000000000000000000099', 'nonsense'])
      expect(await h.bound.switch({ kind: 'workspace', workspace })).toEqual(
        refused('not-permitted'),
      )
    // Its directory is nothing to this tenant either, and cannot be taken into a workspace of its own.
    expect(await h.bound.switch(to('/repo'))).toEqual(refused('not-registered'))
    await w.register(BOB, '/other')
    expect(await h.bound.switch(to('/repo'))).toMatchObject({ kind: 'refused' })
    expect(h.ports.selecting).toEqual([])
  })

  it('refuses when the instance cannot be used now, with what to do, and is unavailable when that cannot be told', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w)
    const target = { kind: 'workspace', workspace: text(made.workspace) } as const
    w.things.things.get('/repo')!.state = 'gone'
    const gone = await h.call('c1').switch(target)
    expect(gone).toMatchObject({ kind: 'refused', reason: 'cannot-be-used' })
    expect(gone).toHaveProperty('said.next', 'attach it once it can be used')
    w.authority.admits((_who, action) =>
      action === 'workspace.attach' ? 'unavailable' : 'allowed',
    )
    expect((await h.call('c2').switch(target)).kind).toBe('unavailable')
    expect(h.ports.selecting).toEqual([])
  })
})

describe('what the switch stands on', () => {
  it('refuses a caller that is not the work principal of a session, and waits when that cannot be told', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    h.state.session = { kind: 'denied' }
    expect(await h.bound.switch(to('/repo'))).toEqual(refused('not-permitted'))
    h.state.session = { kind: 'unavailable', diagnostic: 'principal verifier absent' }
    expect(await h.bound.switch(to('/repo'))).toEqual({
      kind: 'unavailable',
      diagnostic: 'principal verifier absent',
    })
    expect(h.ports.selecting).toEqual([])
  })

  it('says a service is absent, or did not answer, and never says switched', async () => {
    expect([SWITCH_ABSENT, SWITCH_SILENT]).toEqual([
      'a service the switch needs is absent',
      'a service the switch needs did not answer',
    ])
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const workspace = text(made.workspace)
    const absent = { kind: 'unavailable', diagnostic: SWITCH_ABSENT }
    const silent = { kind: 'unavailable', diagnostic: SWITCH_SILENT }
    const down = async () => {
      throw new Error('down')
    }
    const h = harness(w)
    const attached = h.state.attached!
    h.state.attached = undefined
    expect(await h.bound.switch(to('/repo'))).toEqual(absent)
    h.state.attached = { ...attached, change: down }
    expect(await h.bound.switch(to('/repo'))).toEqual({ kind: 'unknown' })
    h.state.attached = { ...attached, read: down }
    expect(await h.bound.switch(to('/repo'))).toMatchObject({ kind: 'switched', directory: null })
    h.state.instances = undefined
    expect(await h.bound.switch(to('/repo'))).toEqual(absent)
    h.state.catalog = undefined
    expect(await h.bound.switch({ kind: 'workspace', workspace })).toEqual(absent)
    h.state.catalog = { describe: down }
    expect(await h.bound.switch({ kind: 'workspace', workspace })).toEqual(silent)
  })

  it('answers what the workspace owner could not tell, with its word for why', async () => {
    const w = await world()
    const made = await w.register(ALICE, '/repo')
    const h = harness(w)
    const unsure = { kind: 'unavailable', diagnostic: 'admission' }
    w.authority.admits((_who, action) => (action === 'workspace.view' ? 'unavailable' : 'allowed'))
    expect(await h.bound.switch({ kind: 'workspace', workspace: text(made.workspace) })).toEqual(
      unsure,
    )
    w.authority.admits((_who, action) => (action === 'workspace.list' ? 'unavailable' : 'allowed'))
    expect(await h.bound.switch(to('/copy'))).toEqual(unsure)
    expect(await w.instances.locate(ALICE, '/copy')).toMatchObject({ kind: 'unavailable' })
  })

  it.each(['unavailable', 'conflict'])(
    'a claim that answered %s is not known to hold: nothing is switched and nothing is called half-done',
    async kind => {
      const w = await world()
      await w.register(ALICE, '/repo')
      const h = harness(w)
      const answer = kind === 'unavailable' ? { kind, diagnostic: 'store' } : { kind }
      h.state.instances = { ...w.instances, claim: async () => answer as never }
      expect(await h.bound.switch(to('/copy'))).toEqual({
        kind: 'unavailable',
        diagnostic: kind === 'unavailable' ? 'store' : 'the claim answered conflict',
      })
      expect(h.ports.selecting).toEqual([])
    },
  )

  it('the same call asking for another directory is not the operation it made: nothing more is associated', async () => {
    const w = await world()
    await w.register(ALICE, '/repo')
    const h = harness(w)
    await h.bound.switch(to('/copy'))
    expect(await h.bound.switch(to('/other'))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the claim answered conflict',
    })
    expect(await w.instances.locate(ALICE, '/other')).toEqual({ kind: 'none' })
  })

  it.each([
    ['answers that it does not know', async () => ({ kind: 'unknown' })],
    ['does not answer', async () => Promise.reject(new Error('down'))],
  ])(
    'when the claim of a directory %s, says the session was not switched and only the association is not known; the same target again finishes',
    async (_, claim) => {
      const w = await world()
      await w.register(ALICE, '/repo')
      const h = harness(w)
      const lost: typeof w.instances.claim = async (...asked) => {
        await w.instances.claim(...asked)
        return claim() as never
      }
      h.state.instances = { ...w.instances, claim: lost }
      expect(await h.bound.switch(to('/copy'))).toEqual({ kind: 'association-unknown' })
      expect(h.ports.selecting).toEqual([])
      h.state.instances = w.instances
      expect(await h.bound.switch(to('/copy'))).toMatchObject({
        kind: 'switched',
        directory: '/copy',
      })
      expect(h.ports.selecting).toHaveLength(1)
    },
  )
})
