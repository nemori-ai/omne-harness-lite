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
  ])(
    'lets nothing be written with %s allowed, and closes its directory to what others may write',
    async (_setting, value, read) => {
      const world = workspaceWorld()
      world.reaches({ kind: 'read', value })
      const { roots, layer } = await world.kind.contributes(markReadonly(WHOLE, true), ASKER)
      expect(roots).toEqual([
        {
          directory: ROOT,
          name: 'site',
          writable: false,
          scope: {
            ...(read as object),
            write: [],
            except: { write: [{ root: ROOT, below: 'deepest' }] },
          },
        },
      ])
      expect(layer).toEqual((await world.kind.contributes(WHOLE, ASKER)).layer)
    },
  )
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

  it('is where the links in it lead, under the name it was written with', async () => {
    const world = workspaceWorld()
    world.links.set(`${ROOT}/docs`, `${ROOT}/notes/real`)
    const docs = { directory: `${ROOT}/notes/real`, name: 'docs' }
    expect((await world.kind.contributes(DOCS, ASKER)).roots[0]).toMatchObject(docs)
    expect((await world.kind.contributes(markReadonly(DOCS, true), ASKER)).roots[0]).toMatchObject({
      ...docs,
      scope: { except: { write: [{ root: `${ROOT}/notes/real`, below: 'deepest' }] } },
    })
  })

  it('comes from a kind that says its members give directories', () => {
    expect(workspaceWorld().kind.directory).toBe(true)
  })
})
