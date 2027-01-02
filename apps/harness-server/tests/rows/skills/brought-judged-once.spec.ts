import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssetLayerSource } from '@omne-harness/assets'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { assetDigests, layoutsOf } from '@omne-harness/workspace-asset-source'
import { createGovernance, createManagementTypes, createSources } from '@omne-harness/workspace'
import {
  createMemoryStore,
  fakeAccess,
  fakeAuthority,
  fakeMinting,
  fakeWorld,
} from '@omne-harness/workspace/testing'
import { operationId, type OperationId } from '@omne-harness/workspace-contract'
import { localSourceFiles } from '@omne-harness/workspace-filesystem'
import { expect, it, onTestFinished } from 'vitest'
import { SEARCH_RANKING } from '../../../src/entry/search-ranking.ts'
import { tenantSkills } from '../../../src/rows/skills/tenant-skills.ts'

const SKILL = skillBodyContract()
const ALICE = fakeAccess(1)
const op = (name: string) => operationId(name) as OperationId

/** A workspace with this many Skills, adopted by one turn, beside a tenant that holds two hundred. */
async function world(skills: number) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'judged-once-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (let at = 0; at < skills; at += 1) {
    const directory = join(root, `.omne/skills/way-${String(at).padStart(3, '0')}`)
    mkdirSync(directory, { recursive: true })
    const head = `name: way-${String(at).padStart(3, '0')}\ndescription: Way ${String(at)}.`
    writeFileSync(join(directory, 'SKILL.md'), `---\n${head}\n---\nDo it.\n`)
  }
  const things = fakeWorld()
  const types = createManagementTypes()
  types.contribute(things.type('plain'))
  things.put(root, { kinds: ['plain'] })
  const deps = {
    authority: fakeAuthority(),
    store: createMemoryStore(),
    types,
    minting: fakeMinting(),
    node: 'node-1',
  }
  const sources = createSources({ ...deps, files: localSourceFiles, digests: assetDigests })
  const made = await createGovernance(deps).register(ALICE, { operation: op('r'), address: root })
  if (made.kind !== 'done') throw new Error(made.kind)
  const { workspace, instance } = made.value
  const layouts = layoutsOf([SKILL])
  const adopted = await sources.adopt(ALICE, { workspace, instance, key: 'run_1', layouts })
  if (adopted.kind !== 'adopted') throw new Error(adopted.kind)

  const judged: string[] = []
  const held: AssetLayerSource = {
    layer: 'tenant',
    async candidates({ name }) {
      judged.push(name)
      return { layer: 'tenant', state: 'not-applicable' }
    },
    list: async () => ({ layer: 'tenant', state: 'not-applicable' }),
  }
  const names = new Map(Array.from({ length: 200 }, (_, at) => [`held-${String(at)}`, 'd']))
  const set = tenantSkills(
    {} as never,
    ALICE.tenant,
    SEARCH_RANKING,
    {
      sources: () => sources,
      contractOf: () => SKILL,
      drb: () => undefined,
      categories: () => undefined,
    },
    [held],
    { assets: () => [], directoryOf: () => undefined },
    () => ({ at: names, names }),
  )
  const turn = { key: 'run_1', selected: { kind: 'workspace', workspace, instance } } as const
  return { set, judged, turn }
}

it('judges each Skill it tells of once, and none beyond, nor any of what the tenant holds', async () => {
  const { set, judged, turn } = await world(7)
  const read = await set.brought(ALICE, turn, 3)
  if (!('ok' in read)) throw new Error(read.failure)
  expect(read.ok.things.map(each => [each.name, each.for])).toEqual([
    ['way-000', 'Way 0.'],
    ['way-001', 'Way 1.'],
    ['way-002', 'Way 2.'],
  ])
  expect(read.ok.beyond).toBe(4)
  expect(judged.toSorted()).toEqual(['way-000', 'way-001', 'way-002'])
})
