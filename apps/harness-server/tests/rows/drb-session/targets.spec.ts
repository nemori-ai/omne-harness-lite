import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type {
  Contribution,
  DrbId,
  DrbServices,
  Instant,
  ResourceKind,
  SelectedMember,
} from '@omne-harness/drb-contract'
import {
  attachedBy,
  drbDirectoryTargetsOf,
  drbEvidence,
  drbTargetsOf,
  drbTenantOf,
} from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const OTHER = fixtureTenant('b')
const PRINCIPAL = 'work-principal' as never

/** A directory whose contribution the test names by its identity. */
function directories(given: Readonly<Record<string, Contribution | 'throws'>>): ResourceKind {
  return {
    title: 'Directory',
    directory: true,
    reference: 'a test resource by its identity',
    resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
    availability: async () => ({ state: 'ready' }),
    operations: async () => ({ state: 'unsupported', reason: 'not in this test' }),
    changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
    async contributes(ref) {
      const contribution = given[ref.identity]
      if (contribution === 'throws') throw new Error('this member cannot tell')
      return contribution ?? { roots: [], layer: [] }
    },
    settle: async () => ({ state: 'done' }),
  }
}

const root = (directory: string, scope: unknown): Contribution => ({
  roots: [{ directory, name: directory.slice(1), writable: true, scope: scope as never }],
  layer: [],
})

const GIVEN = {
  '/a': root('/a', { read: '/a', write: '/a' }),
  '/b': root('/b', { read: ['/b'], write: ['/b'] }),
  '/r': root('/r', { read: '/r' }),
  '/odd': root('/odd', { read: 5 }),
  '/broken': 'throws',
} as const

function world() {
  const store = createMemoryStore()
  let minted = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({ workspace: directories(GIVEN) }),
    ports: fakePorts().ports,
    clock: { now: () => '2026-11-30T10:00:00.000Z' as Instant },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 200,
  })
  const tenant = drbTenantOf(TENANT)
  if (tenant === null) throw new Error('fixture: the tenant has no DRB name')
  const asker = { tenant, principal: PRINCIPAL }
  const person = { kind: 'person', principal: PRINCIPAL } as const
  async function make(...identities: readonly string[]): Promise<DrbId> {
    const made = await services.manage.create(asker, person, {
      title: identities.join(' ') || 'nothing',
      purpose: 'a test',
      scope: '',
      members: identities.map((identity, index) => ({
        ref: { kind: 'workspace', identity },
        role: { name: `m${String(index)}`, purpose: 'a member' },
      })),
      request: identities.join(' '),
    })
    if (made.kind !== 'done') throw new Error(`fixture: ${JSON.stringify(made)}`)
    return made.value.drb.id
  }
  async function release(id: DrbId) {
    const impact = await services.close.impact(asker, id, 'release')
    if (impact.kind !== 'done') throw new Error('fixture: impact')
    const closed = await services.close.release(asker, person, id, impact.value.basis)
    if (closed.kind !== 'done') throw new Error('fixture: release')
  }
  async function remove(id: DrbId) {
    const impact = await services.close.impact(asker, id, 'delete')
    if (impact.kind !== 'done') throw new Error('fixture: impact')
    const closed = await services.close.delete(asker, person, id, impact.value.basis)
    if (closed.kind !== 'done') throw new Error('fixture: delete')
  }
  return { store, services, make, release, remove }
}

const asked = (drb: string, tenant = TENANT) => ({ principal: PRINCIPAL, tenant, drb })

describe('the DRB target of the session protocol: whether a session may select a DRB now', () => {
  it('answers selectable with the revision as the basis, a whole evidence and the first root as the directory', async () => {
    const w = world()
    const id = await w.make('/b', '/a')
    const targets = drbTargetsOf(() => w.services)
    expect(await targets.check(asked(id))).toEqual({
      kind: 'selectable',
      selected: { drb: id, basis: 'in-use@1' },
      attached: [],
      basis: drbEvidence(id, 1),
      directory: '/b',
    })
    expect(drbEvidence(id, 1)).toEqual({
      owner: '@omne-harness/drb',
      record: `drb/${id}`,
      revision: '1',
      digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
    })
  })

  it('answers no directory for a DRB with no directory member', async () => {
    const w = world()
    const id = await w.make()
    expect(await drbTargetsOf(() => w.services).check(asked(id))).toEqual({
      kind: 'selectable',
      selected: { drb: id, basis: 'in-use@1' },
      attached: [],
      basis: drbEvidence(id, 1),
      directory: null,
    })
  })

  it('answers not-permitted alike for a DRB that is not there, of another tenant, or no DRB name', async () => {
    const w = world()
    const id = await w.make('/a')
    const targets = drbTargetsOf(() => w.services)
    const refused = { kind: 'refused', reason: 'not-permitted' }
    expect(await targets.check(asked('drb_zzzzzzzz'))).toEqual(refused)
    expect(await targets.check(asked(id, OTHER))).toEqual(refused)
    expect(await targets.check(asked('not a DRB'))).toEqual(refused)
  })

  it('answers not-in-use for a released DRB', async () => {
    const w = world()
    const id = await w.make('/a')
    await w.release(id)
    expect(await drbTargetsOf(() => w.services).check(asked(id))).toEqual({
      kind: 'refused',
      reason: 'not-in-use',
    })
  })

  it('answers a deleted DRB as one that is not there: DRB tells the two apart to no one', async () => {
    const w = world()
    const id = await w.make('/a')
    await w.remove(id)
    expect(await drbTargetsOf(() => w.services).check(asked(id))).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
  })

  it('answers unavailable while the provider is not there, the store cannot be read, or DRB does not know', async () => {
    const w = world()
    const id = await w.make('/a')
    expect(await drbTargetsOf(() => undefined).check(asked(id))).toEqual({ kind: 'unavailable' })
    w.store.unreadable(true)
    expect(await drbTargetsOf(() => w.services).check(asked(id))).toEqual({ kind: 'unavailable' })
    const unknown: Pick<DrbServices, 'selection'> = {
      selection: {
        of: async () => ({ kind: 'unknown' }),
        marks: async () => ({ kind: 'unknown' }),
        changed: async () => ({ kind: 'unknown' }),
        adopt: async () => ({ kind: 'unknown' }),
        adopted: async () => ({ kind: 'unknown' }),
      },
    }
    expect(await drbTargetsOf(() => unknown).check(asked(id))).toEqual({ kind: 'unavailable' })
  })
})

describe('the DRB target of the step: the places of the selected DRB now', () => {
  const placesOf = async (w: ReturnType<typeof world>, id: string) =>
    drbDirectoryTargetsOf(() => w.services).places({ ...asked(id), before: [] })
  const place = (member: string, at: number, directory: string, files: object) => ({
    member,
    name: directory.slice(1),
    purpose: 'a member',
    main: at === 0,
    writable: true,
    state: 'usable',
    directory,
    files,
    ref: { kind: 'workspace', identity: directory },
  })

  it('gives each directory member in order with the reach it gave, the first the main one, and the reach of all', async () => {
    const w = world()
    const id = await w.make('/b', '/a')
    expect(await placesOf(w, id)).toEqual({
      kind: 'usable',
      places: [
        place('m1', 0, '/b', { read: ['/b'], write: ['/b'] }),
        place('m2', 1, '/a', { read: '/a', write: '/a' }),
      ],
      unanswered: [],
      files: { read: ['/b', '/a'], write: ['/b', '/a'] },
    })
  })

  it('answers with the others when one did not tell what it gives, or gave a reach that is none, and says which', async () => {
    const w = world()
    const id = await w.make('/broken', '/a', '/odd')
    expect(await placesOf(w, id)).toEqual({
      kind: 'usable',
      places: [
        {
          member: 'm1',
          name: 'm0',
          purpose: 'a member',
          main: true,
          writable: true,
          state: 'unread',
          reason: 'the resource kind "workspace" did not answer: this member cannot tell',
        },
        place('m2', 1, '/a', { read: '/a', write: '/a' }),
        {
          member: 'm3',
          name: 'm2',
          purpose: 'a member',
          main: false,
          writable: true,
          state: 'unread',
          reason: 'it gave /odd with a file reach that is none',
        },
      ],
      unanswered: [],
      files: { read: ['/a'], write: ['/a'] },
    })
  })

  it('answers refused with the reason DRB gives for a released DRB, and unavailable without the provider', async () => {
    const w = world()
    const id = await w.make('/a')
    await w.release(id)
    expect(await placesOf(w, id)).toEqual({
      kind: 'refused',
      reason: 'this DRB was released: nothing is done through it any more',
    })
    expect(
      await drbDirectoryTargetsOf(() => undefined).places({ ...asked(id), before: [] }),
    ).toEqual({ kind: 'unavailable', diagnostic: 'the DRB provider is not installed' })
  })
})

describe('the workspaces a DRB has attached', () => {
  const instance = (n: number) => `wsi_${String(n).padStart(26, '0')}`
  type Gave = SelectedMember['gave']
  const LACKS = { state: 'missing', reason: 'it is not checked out' } as const
  const UNREAD = { state: 'unread', reason: 'its owner is away' } as const
  const gives = (directory: string, name: string, writable = true): Gave => ({
    state: 'given',
    roots: [{ directory, name, writable, scope: {} }],
  })
  const member = (n: number, gave: Gave, scope: object = {}): SelectedMember => ({
    from: ['m1' as never],
    within: 'drb_00000001' as DrbId,
    ref: {
      kind: 'workspace',
      identity: `w${String(n)}`,
      scope: { instance: instance(n), ...scope },
    },
    role: { name: `role ${String(n)}`, purpose: '' },
    directory: true,
    gave,
  })
  const at = (n: number, name: string, writable = true) => ({
    workspace: `w${String(n)}`,
    instance: instance(n),
    name,
    writable,
  })
  const usable = (directory: string) => ({ state: 'usable', directory })

  it('are its workspace members in member order, each with the name its kind gives and whether it can be written', () => {
    const members = [
      member(2, gives('/srv/shop', 'shop')),
      member(1, gives('/srv/docs', 'docs')),
      member(3, gives('/srv/back/src/api', 'api', false), { directory: 'src/api' }),
    ]
    expect(attachedBy({ members })).toEqual([
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
      { workspace: at(1, 'docs'), standing: usable('/srv/docs') },
      {
        workspace: { ...at(3, 'api', false), subdirectory: 'src/api' },
        standing: usable('/srv/back/src/api'),
      },
    ])
  })

  it('keep in its place one that did not answer, marked so, and one that gives nothing now, each named by its role', () => {
    const members = [member(1, UNREAD), member(2, gives('/srv/shop', 'shop')), member(3, LACKS)]
    expect(attachedBy({ members })).toEqual([
      {
        workspace: { ...at(1, 'role 1'), unread: true },
        standing: { state: 'unread', reason: 'no-answer' },
      },
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
      { workspace: at(3, 'role 3'), standing: { state: 'unusable', reason: 'gives-nothing' } },
    ])
  })

  it('are read only where a member marks the place so, answering or not, whichever of two comes first', () => {
    const marked = { readonly: true }
    const members = [
      member(1, UNREAD, marked),
      member(2, gives('/srv/shop', 'shop')),
      member(2, gives('/srv/shop', 'shop', false), marked),
    ]
    expect(attachedBy({ members })).toEqual([
      {
        workspace: { ...at(1, 'role 1', false), unread: true },
        standing: { state: 'unread', reason: 'no-answer' },
      },
      { workspace: at(2, 'shop', false), standing: usable('/srv/shop') },
    ])
  })

  it('leave out a member of another kind, and count the same place named twice once', () => {
    const shop = gives('/srv/shop', 'shop')
    const members = [
      { ...member(1, gives('/srv/drive', 'drive')), ref: { kind: 'canvas', identity: 'c' } },
      member(2, shop),
      member(2, shop),
      member(2, shop, { directory: '.' }),
    ]
    expect(attachedBy({ members })).toEqual([
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
    ])
  })
})
