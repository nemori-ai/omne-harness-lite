import { Context } from '@deepseek-ai/cordis'
import { install, type Placed } from '@omne-harness/dynamis'
import { dynamisKey, DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { access } from '@omne-harness/legal-identity'
import { conventionName } from '@omne-harness/workspace-contract'
import {
  WORKSPACE_CONVENTIONS_POINT,
  WorkspaceConventionsService,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { pluginReachPorts } from '../../../src/rows/workspace/plugin-reach-ports.ts'
import { tenantScope } from '../../../src/entry/tenant-scope.ts'
import { fixtureTenant } from '../../entry/support.ts'

const VAULT = conventionName('vault')!
const nothing = async () => ({ kind: 'not-permitted' }) as const
class Conventions extends WorkspaceConventionsService {
  readonly read = nothing
  readonly of = nothing
  readonly declare = nothing
  readonly fate = nothing
}
const TENANT = fixtureTenant('a')

async function interpreterAmong(...plugins: readonly (readonly [string, string])[]) {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(Conventions)
  let registry = (root.get(dynamisKey) as DynamisService).registry()
  for (const [name, says] of plugins) {
    const item = {
      point: WORKSPACE_CONVENTIONS_POINT,
      key: VAULT,
      id: '',
      scope: tenantScope(TENANT),
      rank: 0,
      digest: says,
      item: { title: 'Vault', says },
    } as unknown as Placed
    const made = install(registry, { fiber: `plugin:${name}`, generation: 1 }, [item])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    registry = made.registry
  }
  const ctx = { get: (key: string) => (key === dynamisKey ? { registry: () => registry } : null) }
  const ports = pluginReachPorts(ctx as unknown as Context, {} as never)
  return ports.interpreterOf(access<unknown>('someone', TENANT), VAULT)
}

it('a convention is read by the one plugin that interprets it, and by none when two do, however alike', async () => {
  expect(await interpreterAmong(['notes', 'One.'])).toBe('notes')
  expect(await interpreterAmong()).toBeNull()
  expect(await interpreterAmong(['notes', 'One.'], ['others', 'Another.'])).toBeNull()
  expect(await interpreterAmong(['notes', 'One.'], ['twin', 'One.'])).toBeNull()
  expect(await interpreterAmong(['twin', 'One.'], ['notes', 'One.'])).toBeNull()
})
