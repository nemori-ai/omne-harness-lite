import { describe, expect, it } from 'vitest'
import { markReadonly, type Json } from '@omne-harness/drb-contract'
import type { FileReach } from '@omne-harness/workspace-drb'
import { ASKER, INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

const WHOLE = member({ instance: INSTANCE })
const DOCS = member({ instance: INSTANCE, directory: 'docs' })

const namesOf = async (scope: Json) => {
  const answer = await workspaceWorld().kind.operations(member(scope), ROLE, ASKER)
  return answer.state === 'supported' ? answer.value.map(each => each.name) : answer.reason
}

describe('a workspace member marked for reading only', () => {
  it('has the operations that read and none that creates, replaces or keeps', async () => {
    const all = ['find', 'list', 'read', 'create', 'replace', 'keep', 'versions']
    expect(await namesOf({ instance: INSTANCE })).toEqual(all)
    expect(await namesOf({ instance: INSTANCE, keeps: true })).toEqual([
      'find',
      'list',
      'read',
      'keep',
      'versions',
    ])
    expect(await namesOf({ instance: INSTANCE, readonly: true })).toEqual([
      'find',
      'list',
      'read',
      'versions',
    ])
  })

  it('names nothing when readonly is anything but true, or stands together with keeps', async () => {
    const world = workspaceWorld()
    for (const odd of [{ readonly: false }, { readonly: 'yes' }, { readonly: true, keeps: true }])
      expect(await world.kind.resolve(member({ instance: INSTANCE, ...odd }), ASKER)).toEqual({
        state: 'not-found',
      })
    expect(world.asked).toEqual([])
  })

  it.each<[string, FileReach, Json]>([
    ['nothing outside', { read: ROOT, write: ROOT }, { read: ROOT }],
    ['reading outside', { write: ROOT }, {}],
    ['reading and writing outside', {}, {}],
  ])('lets nothing be written with %s allowed', async (_setting, value, read) => {
    const world = workspaceWorld()
    world.reaches({ kind: 'read', value })
    const { roots, layer } = await world.kind.contributes(markReadonly(WHOLE, true), ASKER)
    expect(roots).toEqual([
      {
        directory: ROOT,
        name: 'site',
        writable: false,
        scope: { ...(read as object), write: [] },
      },
    ])
    expect(layer).toEqual((await world.kind.contributes(WHOLE, ASKER)).layer)
  })
})

describe('a workspace member that is a copy', () => {
  const COPY = '/copies/1'
  const kept = {
    write: [
      { root: '/copies/0', below: 'all', instead: COPY },
      { root: ROOT, below: 'all', instead: COPY },
    ],
  }
  const copied = () => {
    const world = workspaceWorld()
    world.verifies(world.attachable(COPY, ['/copies/0', ROOT]))
    return world
  }

  it.each<[string, FileReach]>([
    ['nothing outside', { read: COPY, write: COPY }],
    ['reading outside', { write: COPY }],
    ['reading and writing outside', {}],
  ])(
    'keeps the directories it comes from out of what may be written with %s allowed, whole or a directory of it, to write or only to read',
    async (_setting, reach) => {
      const world = copied()
      world.reaches({ kind: 'read', value: reach })
      for (const ref of [WHOLE, DOCS, markReadonly(WHOLE, true)]) {
        const { roots } = await world.kind.contributes(ref, ASKER)
        expect(roots.map(({ scope }) => (scope as { except?: unknown }).except)).toEqual([kept])
      }
    },
  )

  it('says that it may keep others from being written; an instance that is no copy does not', async () => {
    expect(await copied().kind.resolve(WHOLE, ASKER)).toMatchObject({ bars: true })
    expect(await workspaceWorld().kind.resolve(WHOLE, ASKER)).not.toHaveProperty('bars')
  })
})

describe('the root of a workspace member', () => {
  it('has the name of its directory and says whether something can be written in it', async () => {
    const world = workspaceWorld()
    const rootOf = async (value: FileReach) => {
      world.reaches({ kind: 'read', value })
      return (await world.kind.contributes(DOCS, ASKER)).roots[0]
    }
    const docs = { directory: `${ROOT}/docs`, name: 'docs' }
    expect(await rootOf({ write: `${ROOT}/docs` })).toMatchObject({ ...docs, writable: true })
    expect(await rootOf({})).toMatchObject({ ...docs, writable: true })
    expect(await rootOf({ write: [] })).toMatchObject({ ...docs, writable: false })
    world.verifies(world.attachable('/'))
    expect((await world.kind.contributes(WHOLE, ASKER)).roots[0]).toMatchObject({
      directory: '/',
      name: '/',
    })
  })

  it('is given by no directory a link leads to: it cannot be used, and says where to go instead', async () => {
    const world = workspaceWorld()
    world.links.set(`${ROOT}/docs`, `${ROOT}/notes/real`)
    for (const docs of [DOCS, markReadonly(DOCS, true)]) {
      expect((await world.kind.contributes(docs, ASKER)).roots).toEqual([])
      expect(await world.kind.availability(docs, ASKER)).toEqual({
        state: 'unavailable',
        reason: `${ROOT}/docs goes through a link, which is not followed; it leads to ${ROOT}/notes/real: attach that one`,
      })
    }
    world.links.set(`${ROOT}/docs`, null)
    expect(await world.kind.availability(DOCS, ASKER)).toEqual({
      state: 'unavailable',
      reason: `${ROOT}/docs goes through a link, which is not followed`,
    })
    world.links.clear()
    expect(await world.kind.availability(DOCS, ASKER)).toEqual({ state: 'ready' })
    expect((await world.kind.contributes(DOCS, ASKER)).roots).toHaveLength(1)
  })

  it('comes from a kind that says its members give directories', () => {
    expect(workspaceWorld().kind.directory).toBe(true)
  })
})
