import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type {
  Contribution,
  DrbId,
  DrbServices,
  Instant,
  ResourceKind,
} from '@omne-harness/drb-contract'
import type { FilesReach } from '@omne-harness/session-adapters'
import {
  attachedBy,
  drbDirectoryTargetsOf,
  drbEvidence,
  drbTargetsOf,
  drbTenantOf,
  joinedReach,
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
  '/none': { roots: [], layer: [] },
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
      title: identities.join(' '),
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
    const id = await w.make('/none')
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
        adopt: async () => ({ kind: 'unknown' }),
        adopted: async () => ({ kind: 'unknown' }),
      },
    }
    expect(await drbTargetsOf(() => unknown).check(asked(id))).toEqual({ kind: 'unavailable' })
  })
})

describe('the DRB target of the step: the roots of the selected DRB now', () => {
  it('gives each root with the path of its member and the reach that member gave, in member order, and the reach of all', async () => {
    const w = world()
    const id = await w.make('/b', '/a')
    const members = await w.services.manage.show(
      { tenant: drbTenantOf(TENANT)!, principal: PRINCIPAL },
      id,
    )
    if (members.kind !== 'done') throw new Error('fixture: show')
    const [first, second] = members.value.drb.definition.members.map(member => member.id)
    expect(await drbDirectoryTargetsOf(() => w.services).roots(asked(id))).toEqual({
      kind: 'usable',
      roots: [
        { member: first, directory: '/b', files: { read: ['/b'], write: ['/b'] } },
        { member: second, directory: '/a', files: { read: '/a', write: '/a' } },
      ],
      files: { read: ['/b', '/a'], write: ['/b', '/a'] },
    })
  })

  it('answers unavailable naming the members that did not tell what they give: unread is not none', async () => {
    const w = world()
    const id = await w.make('/a', '/broken')
    const answer = await drbDirectoryTargetsOf(() => w.services).roots(asked(id))
    expect(answer).toEqual({
      kind: 'unavailable',
      diagnostic: 'DRB members that did not answer what they give: m2',
    })
  })

  it('answers unavailable for a root whose reach is not a file reach', async () => {
    const w = world()
    const id = await w.make('/odd')
    expect(await drbDirectoryTargetsOf(() => w.services).roots(asked(id))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the DRB member m1 gave a root whose reach is no file reach',
    })
  })

  it('answers refused with the reason DRB gives for a released DRB, and unavailable without the provider', async () => {
    const w = world()
    const id = await w.make('/a')
    await w.release(id)
    expect(await drbDirectoryTargetsOf(() => w.services).roots(asked(id))).toEqual({
      kind: 'refused',
      reason: 'this DRB was released: nothing is done through it any more',
    })
    expect(await drbDirectoryTargetsOf(() => undefined).roots(asked(id))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the DRB provider is not installed',
    })
  })
})

describe('the workspaces a DRB has attached', () => {
  const instance = (n: number) => `wsi_${String(n).padStart(26, '0')}`
  const member = (
    from: string,
    n: number,
    gave: 'something' | 'nothing' | 'no-answer' = 'something',
    directory?: string,
  ) =>
    ({
      from: [from],
      ref: {
        kind: 'workspace',
        identity: `w${String(n)}`,
        scope: { instance: instance(n), ...(directory === undefined ? {} : { directory }) },
      },
      role: { name: `role ${from}`, purpose: '' },
      gave,
    }) as never
  const root = (from: string, directory: string, name: string, writable = true) =>
    ({ directory, name, writable, scope: {}, from: [from] }) as never
  const at = (n: number, name: string, writable = true) => ({
    workspace: `w${String(n)}`,
    instance: instance(n),
    name,
    writable,
  })
  const usable = (directory: string) => ({ state: 'usable', directory })

  it('are its workspace members in member order, each with the name its kind gives and whether it can be written', () => {
    const members = [member('m2', 2), member('m1', 1), member('m3', 3, 'something', 'src/api')]
    const roots = [
      root('m1', '/srv/docs', 'docs'),
      root('m2', '/srv/shop', 'shop'),
      root('m3', '/srv/back/src/api', 'api', false),
    ]
    expect(attachedBy({ members, roots })).toEqual([
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
      { workspace: at(1, 'docs'), standing: usable('/srv/docs') },
      {
        workspace: { ...at(3, 'api', false), subdirectory: 'src/api' },
        standing: usable('/srv/back/src/api'),
      },
    ])
  })

  it('keep in its place one that did not answer, marked so, and one that gives nothing now, each named by its role', () => {
    const members = [member('m1', 1, 'no-answer'), member('m2', 2), member('m3', 3, 'nothing')]
    expect(attachedBy({ members, roots: [root('m2', '/srv/shop', 'shop')] })).toEqual([
      {
        workspace: { ...at(1, 'role m1'), unread: true },
        standing: { state: 'unread', reason: 'no-answer' },
      },
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
      {
        workspace: at(3, 'role m3'),
        standing: { state: 'unusable', reason: 'gives-nothing' },
      },
    ])
  })

  it('are read only where a member marks the place so, answering or not, whichever of two comes first', () => {
    const readonly = (from: string, n: number, gave: 'something' | 'no-answer' = 'something') => {
      const plain = member(from, n, gave) as { ref: { scope: object } }
      return { ...plain, ref: { ...plain.ref, scope: { ...plain.ref.scope, readonly: true } } }
    }
    const members = [
      readonly('m1', 1, 'no-answer') as never,
      member('m2', 2),
      readonly('m3', 2) as never,
    ]
    const roots = [root('m2', '/srv/shop', 'shop', false)]
    expect(attachedBy({ members, roots })).toEqual([
      {
        workspace: { ...at(1, 'role m1', false), unread: true },
        standing: { state: 'unread', reason: 'no-answer' },
      },
      { workspace: at(2, 'shop', false), standing: usable('/srv/shop') },
    ])
  })

  it('leave out a member of another kind, and count the same place named twice once', () => {
    const other = {
      ...(member('m1', 1) as object),
      ref: { kind: 'canvas', identity: 'c' },
    } as never
    const members = [other, member('m2', 2), member('m3', 2), member('m4', 2, 'something', '.')]
    const roots = [root('m1', '/srv/drive', 'drive'), root('m2', '/srv/shop', 'shop')]
    expect(attachedBy({ members, roots })).toEqual([
      { workspace: at(2, 'shop'), standing: usable('/srv/shop') },
    ])
  })
})

describe('the reach of several roots together', () => {
  const cases: readonly (readonly [string, readonly FilesReach[], FilesReach])[] = [
    ['no root reaches nothing', [], { read: [], write: [] }],
    [
      'a side one root leaves unlimited is unlimited',
      [{ read: '/a', write: '/a' }, { read: '/r' }],
      { read: ['/a', '/r'] },
    ],
    [
      'both sides limited by every root join in order',
      [
        { read: ['/a', '/x'], write: '/a' },
        { read: '/b', write: ['/b'] },
      ],
      { read: ['/a', '/x', '/b'], write: ['/a', '/b'] },
    ],
    [
      'one root given by two members counts once',
      [
        { read: '/a', write: '/a' },
        { read: ['/a'], write: ['/a'] },
      ],
      { read: ['/a'], write: ['/a'] },
    ],
    [
      'what one root leaves out of a side is out of it for all, unlimited or not',
      [
        { read: '/a', except: { write: [{ root: '/a', below: 'deepest' }] } },
        { except: { write: [{ root: '/src', below: 'all', instead: '/copy' }] } },
      ],
      {
        except: {
          read: [],
          write: [
            { root: '/a', below: 'deepest' },
            { root: '/src', below: 'all', instead: '/copy' },
          ],
        },
      },
    ],
    ['one root unlimited on both sides is unlimited', [{}, { read: '/a', write: '/a' }], {}],
  ]
  it.each(cases)('%s', (_name, reaches, joined) => {
    expect(joinedReach(reaches)).toEqual(joined)
  })
})
