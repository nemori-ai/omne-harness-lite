// @module-tag slow
// A daemon with its one worker, as it is installed, and sessions that have to rest first: a writer idles for half a minute.
// On a tree of one process nothing rests: it holds every session it ever opened.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { drbsAs } from '../rows/drb-resources/person.ts'
import {
  place,
  startLabDaemon,
  until,
  type LabDaemon,
  type Placed,
} from '../support/lab-placement.ts'
import type { ReleaseTree } from '../support/release-tree.ts'

let lab: LabDaemon
beforeAll(async () => {
  lab = await startLabDaemon({ prefix: 'drb-rest', script: { steps: [] }, workers: 1 })
}, 360_000)
afterAll(async () => {
  expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
}, 60_000)

type Body = Record<string, any>
async function bodyOf(world: Placed, args: readonly string[]): Promise<Body> {
  const ran = await world.omne(args)
  expect(ran.status, `${ran.stdout}${ran.stderr}`).toBe(0)
  return ran.result?.['body'] as Body
}

it(
  'what is attached is changed while other sessions rest, and none of them is waked for it; those that use the same DRB are named before it is changed for all of them',
  { timeout: 300_000 },
  async () => {
    const world = await place(lab, 'together', 'rest')
    const registered = async (name: string) => {
      const directory = join(lab.root, name)
      mkdirSync(directory)
      const { workspace, instance } = await bodyOf(world, ['workspace', 'register', directory])
      const scope = { instance: String(instance) }
      return { kind: 'workspace', identity: String(workspace), scope }
    }
    const [shop, docs, api] = [
      await registered('shop'),
      await registered('docs'),
      await registered('api'),
    ]
    const session = async () =>
      String(
        (await bodyOf(world, ['create-session', '--definition', 'general-purpose']))['session'],
      )
    const [own, named, along, apart] = [
      await session(),
      await session(),
      await session(),
      await session(),
    ]
    const tree = { port: Number(new URL(lab.origin).port) } as ReleaseTree
    const person = drbsAs(tree, world.cli, 6)
    let keys = 0
    const change = async (at: string, operation: string, body: object) => {
      const { seen } = (await person('attached', { session: at })).body['attached']
      const controlId = `person-${String((keys += 1))}`
      return person(operation, { session: at, controlId, seen, ...body })
    }
    const done = async (...asked: Parameters<typeof change>) => {
      const answer = await change(...asked)
      expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
      const places = answer.body['attached'].places as readonly Body[]
      return places.map(({ name, readonly }) => `${String(name)}${readonly ? ' (read)' : ''}`)
    }
    for (const at of [own, named])
      for (const what of [shop, docs]) await done(at, 'attach', { what, readonly: false })
    const { seen } = (await person('attached', { session: named })).body['attached']
    const naming = { session: named, controlId: 'name', revision: seen.revision, title: 'Site' }
    expect((await person('name', naming)).outcome).toBe('succeeded')
    await bodyOf(world, ['select-resource', '--session', along, '--drb', String(seen.drb)])
    await done(apart, 'attach', { what: api, readonly: false })

    const holder = (of: string) => lab.holderOf(world.tenant, sessionDomainOf(world.tenant, of))
    const rests = async (...those: readonly string[]) => {
      for (const each of those)
        await until(async () => (await holder(each)) === undefined, `${each} to rest`, 120_000)
    }
    await rests(own, named, along, apart, world.first, world.second)

    expect(await done(own, 'set-read-only', { what: docs, readonly: true })).toEqual([
      'shop',
      'docs (read)',
    ])
    expect(await done(own, 'make-main', { what: docs })).toEqual(['docs (read)', 'shop'])
    expect(await done(own, 'detach', { what: shop })).toEqual(['docs (read)'])

    const asked = await change(named, 'detach', { what: docs })
    expect(asked, JSON.stringify(asked)).toMatchObject({ outcome: 'conflict', body: {} })
    expect(JSON.stringify(asked.body)).toContain(along)
    expect(JSON.stringify(asked.body)).not.toContain(apart)
    expect(await done(named, 'detach', { what: docs, way: 'together' })).toEqual(['shop'])
    expect([await holder(apart), await holder(world.first)]).toEqual([undefined, undefined])
    const other = (await person('attached', { session: along })).body['attached']
    expect((other.places as readonly Body[]).map(({ name }) => name)).toEqual(['shop'])
  },
)
