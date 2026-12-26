import { expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import {
  DRB_KIND,
  type Actor,
  type DrbId,
  type Instant,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import type { DeclarationChange, SessionId } from '@omne-harness/session-contract'
import { attachedNow, createAttachedNotes } from '../../../src/rows/drb-session/attached-change.ts'
import type { SessionSide } from '../../../src/rows/drb-session/session-side.ts'
import { drbTargetsOf, drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const DRB_TENANT = drbTenantOf(TENANT)!
const ASKER = { tenant: DRB_TENANT, principal: 'work-principal' }
const PERSON: Actor = { kind: 'person', principal: 'p1' }
const SYSTEM: Actor = { kind: 'system', component: 'session' }
const agentOf = (consumer: string): Actor => ({ kind: 'agent', principal: 'p1', consumer })
type Change = Extract<DeclarationChange, { kind: 'workspace' }>

const place = (name: string): ResourceRef => ({
  kind: 'workspace',
  identity: `wsp_${name.padStart(26, '0')}`,
  scope: { instance: `wsi_${name.padStart(26, '0')}` },
})
const role = (name: string) => ({ name, purpose: '' })
const kind: ResourceKind = {
  title: 'Directory',
  directory: true,
  reference: 'a test resource',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: '' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ({ identity }) => {
    const directory = `/${identity.replace(/^wsp_0*/u, '')}`
    const scope = { read: directory, write: directory }
    return { roots: [{ directory, name: directory.slice(1), writable: true, scope }], layer: [] }
  },
  settle: async () => ({ state: 'done' }),
}

function world() {
  let minted = 0
  let minute = 0
  const ports = fakePorts()
  const services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ workspace: kind }),
    ports: ports.ports,
    clock: {
      now: () => new Date(Date.UTC(2026, 11, 26, 0, (minute += 1))).toISOString() as Instant,
    },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 200,
  })
  const targets = drbTargetsOf(() => services)
  const noted: [string, Change][] = []
  const session: Pick<SessionSide, 'stands' | 'self' | 'note'> = {
    stands: async (_tenant, at) => {
      const drb = ports.selected.get(at) ?? undefined
      return {
        kind: 'read',
        value:
          drb === undefined
            ? { kind: 'absent' }
            : { kind: 'there', archived: false, busy: false, selected: { kind: 'drb', drb } },
      }
    },
    self: async (_tenant, at) => ({ principal: `as ${at}` }),
    note: async ({ session: at, wanted }) => {
      noted.push([at, wanted])
      return { kind: 'done' }
    },
  }
  const valueOf = <T>(answer: { kind: string; value?: T }): T => {
    if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
    return answer.value as T
  }
  return {
    services,
    targets,
    noted,
    note: createAttachedNotes(
      { session: session as SessionSide, targets, system: 'system' },
      () => services,
    ),
    now: (drb: DrbId, at: string) =>
      attachedNow(targets, services, {
        principal: 'as it',
        tenant: TENANT,
        session: at as SessionId,
        drb,
      }),
    async make(title: string, refs: readonly ResourceRef[]) {
      const members = refs.map((ref, index) => ({ ref, role: role(`m${String(index)}`) }))
      const given = { title, purpose: '', scope: '', members, request: title }
      return valueOf(await services.manage.create(ASKER, PERSON, given)).drb.id
    },
    async uses(at: string, drb: DrbId) {
      ports.selected.set(at, drb)
      valueOf(await services.use.moved(ASKER, SYSTEM, at, drb))
    },
    /** Moves its last member to the front. */
    async turn(drb: DrbId, by: Actor) {
      const { drb: at } = valueOf(await services.manage.show(ASKER, drb))
      const { revision, members } = at.definition
      const change = { move: [{ id: members.at(-1)!.id, to: 0 }] }
      valueOf(await services.manage.adjust(ASKER, by, drb, revision, change))
    },
  }
}
const names = ({ attached }: Change) => attached.map(each => each.name)

it('says nothing of a DRB nobody changed since it was made', async () => {
  const w = world()
  const drb = await w.make('two', [place('a'), place('b')])
  expect(await w.now(drb, 's1')).toEqual({ kind: 'read', change: null })
})

it('says who changed it and from which session: the agent of a session is that session, a person who changed the DRB in no session did it here as well, and one who did it in a session did it there', async () => {
  const w = world()
  const drb = await w.make('two', [place('a'), place('b')])
  await w.uses('s1', drb)
  await w.uses('s2', drb)
  await w.turn(drb, agentOf('s1'))
  await w.note(DRB_TENANT, drb)
  expect(w.noted.map(([at, change]) => [at, names(change), change.by])).toEqual([
    ['s1', ['b', 'a'], { who: 'agent', session: 'this' }],
    ['s2', ['b', 'a'], { who: 'agent', session: 'another' }],
  ])
  expect(w.noted[0]![1]).toMatchObject({ drb: { drb }, seen: { kind: 'drb', drb } })
  w.noted.length = 0
  await w.turn(drb, PERSON)
  await w.note(DRB_TENANT, drb)
  expect(w.noted.map(([at, { by }]) => [at, by])).toEqual([
    ['s1', { who: 'person', session: 'this' }],
    ['s2', { who: 'person', session: 'this' }],
  ])
  const changed = { at: '2026-12-26T01:00:00.000Z' as Instant, by: PERSON, through: 's1' as never }
  const inOne = { selection: { changed: async () => ({ kind: 'done', value: changed }) } } as never
  const inSession = (session: string) => {
    const asked = { principal: 'as it', tenant: TENANT, session: session as SessionId, drb }
    return attachedNow(w.targets, inOne, asked)
  }
  expect(await inSession('s1')).toMatchObject({
    change: { by: { who: 'person', session: 'this' } },
  })
  expect(await inSession('s2')).toMatchObject({
    change: { by: { who: 'person', session: 'another' } },
  })
})

it('reaches the sessions of a DRB around the one that changed, and leaves alone one that went elsewhere since', async () => {
  const w = world()
  const inner = await w.make('inner', [place('a'), place('b')])
  const outer = await w.make('outer', [place('c'), { kind: DRB_KIND, identity: inner }])
  const other = await w.make('other', [place('a')])
  await w.uses('s1', outer)
  await w.uses('s2', inner)
  await w.uses('s2', other)
  await w.turn(inner, agentOf('s3'))
  await w.note(DRB_TENANT, inner)
  expect(w.noted.map(([at, change]) => [at, names(change), change.by])).toEqual([
    ['s1', ['c', 'b', 'a'], { who: 'agent', session: 'another' }],
  ])
})

it('cannot tell while DRB cannot be read, and says nothing of a DRB that was released', async () => {
  const w = world()
  const drb = await w.make('two', [place('a'), place('b')])
  await w.turn(drb, PERSON)
  const asked = { principal: 'as it', tenant: TENANT, session: 's1' as SessionId, drb }
  expect((await attachedNow(w.targets, undefined, asked)).kind).toBe('unavailable')
  const down = { check: async () => ({ kind: 'unavailable' }) as const }
  expect((await attachedNow(down, w.services, asked)).kind).toBe('unavailable')
  const impact = await w.services.close.impact(ASKER, drb, 'release')
  if (impact.kind !== 'done') throw new Error('fixture: impact')
  await w.services.close.release(ASKER, PERSON, drb, impact.value.basis)
  expect(await w.now(drb, 's1')).toEqual({ kind: 'read', change: null })
})
