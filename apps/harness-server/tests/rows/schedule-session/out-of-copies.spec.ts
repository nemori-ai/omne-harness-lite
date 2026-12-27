import { workspaceCodec } from '@omne-harness/legal-identity'
import { instanceId, type InstanceId } from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { outOfCopies, topSourceOf } from '../../../src/rows/schedule-session/out-of-copies.ts'
import { sessionWorkingDirectoryKey } from '../../../src/rows/session-ad03/working-directory.ts'
import { fixtureTenant } from '../../entry/support.ts'

const WORKSPACE = `wsp_${'a'.repeat(26)}`
const [source, copy, copyOfCopy] = ['s', 'c', 'd'].map(letter =>
  instanceId(`wsi_${letter.repeat(26)}`)!,
) as [InstanceId, InstanceId, InstanceId]
const instances = [
  { instance: source, copyOf: null },
  { instance: copy, copyOf: source },
  { instance: copyOfCopy, copyOf: copy },
]
const access = { principal: {}, tenant: fixtureTenant('a'), session: 'ses_1' } as never
const placeOf = (instance: string) => ({
  workspace: { workspaceRef: WORKSPACE, instanceRef: instance, basisRef: 'b-old' },
})

const asked = (
  resource: Parameters<typeof outOfCopies>[3],
  { view = { kind: 'read', value: { instances } } as object, held = [] as string[] } = {},
) => {
  const services = new Map<unknown, unknown>([
    [workspaceCatalogKey, { describe: async () => view }],
    [
      workspaceInstancesKey,
      {
        verify: async (_as: unknown, { instance }: { instance: string }) => ({
          kind: 'attachable',
          attachment: { instance, basis: 'b-new' },
        }),
      },
    ],
    [
      sessionWorkingDirectoryKey,
      {
        inForce: async () => ({
          state: 'drb',
          files: null,
          places: held.map(instance => ({
            state: 'usable',
            directory: '/x',
            name: 'x',
            ref: { kind: 'workspace', identity: WORKSPACE, scope: { instance } },
          })),
        }),
      },
    ],
  ])
  return outOfCopies(
    { get: (key: unknown) => services.get(key) } as never,
    access,
    {} as never,
    resource,
  )
}

it('the source above all copies stands in for a copy, and what is no copy stays as it was', async () => {
  expect(workspaceCodec.parse(WORKSPACE).ok).toBe(true)
  expect([source, copy, copyOfCopy].map(each => topSourceOf(instances, each))).toEqual([
    source,
    source,
    source,
  ])
  const replaced = {
    workspace: { workspaceRef: WORKSPACE, instanceRef: source, basisRef: 'b-new' },
  }
  expect(await asked(placeOf(copyOfCopy))).toEqual(replaced)
  expect(await asked(placeOf(source))).toEqual(placeOf(source))
  expect(await asked({ workspace: null })).toEqual({ workspace: null })
})

it('a DRB that holds a copy says so, and one that holds none is taken as it is', async () => {
  const drb = { workspace: null, drbRef: 'drb_1' }
  expect(await asked(drb, { held: [source, copy] })).toEqual({ ...drb, holdsCopy: true })
  expect(await asked(drb, { held: [source] })).toEqual(drb)
})

it('is not told while it cannot be known whether it is a copy, rather than pointing at one', async () => {
  expect(await asked(placeOf(copy), { view: { kind: 'unavailable' } })).toBeUndefined()
  const torn = { kind: 'read', value: { instances: [{ instance: copy, copyOf: source }] } }
  expect(await asked(placeOf(copy), { view: torn })).toBeUndefined()
})
