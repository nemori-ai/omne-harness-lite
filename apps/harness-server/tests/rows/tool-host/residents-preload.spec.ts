import { afterEach, describe, expect, it } from 'vitest'
import type { ToolBindingScope } from '@omne-harness/tool-contract/provider'
import { toolBindingsKey, toolGenerationsKey } from '@omne-harness/tool-cordis-contract/cordis'
import { officialTools } from '../../../src/official-declared.ts'
import {
  createAdoptionPlanner,
  type AdoptionDefinition,
} from '../../../src/rows/adoption-sources/planner.ts'
import { RELEASE_TOOLS } from '../../../src/entry/tool-release-manifest.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { createToolHostPlugin } from '../../../src/rows/tool-host/index.ts'
import { access } from '../adoptions/support.ts'
import { got, okOf } from '../../entry/support.ts'
import {
  TEST_CONSTRUCTION,
  authorityOf,
  entryOf,
  releaseFixture,
  type ReleaseFixture,
} from './support.ts'

const CODING = [
  'Agents',
  'AppView',
  'Ask',
  'BkgToolCalls',
  'Browser',
  'Calendar',
  'Canvas',
  'Code',
  'Computer',
  'DRB',
  'DynamicWorkflow',
  'Files',
  'Notifications',
  'OmneExtensionPoints',
  'OmneExtensions',
  'Schedules',
  'Screen',
  'Sessions',
  'Shell',
  'Skills',
  'SwitchWorkspace',
  'TodoItems',
  'Tools',
  'Web',
  'Workspace',
] as const
const SYSTEM = { scope: 'system' } as const
const roots: ReleaseFixture[] = []
afterEach(async () => {
  for (const fixture of roots.splice(0)) await fixture.root.fiber.dispose()
})

function definitionOf(fixture: ReleaseFixture, name: string): AdoptionDefinition {
  const { adoption } = entryOf(fixture.manifest, name).asset
  return {
    authority: authorityOf(fixture.manifest, name),
    version: adoption.revision,
    admitted: {
      owner: adoption.owner,
      record: `tool-release.json#${name}/asset`,
      revision: adoption.revision,
      digest: adoption.digest,
    },
  }
}

async function until(ready: () => boolean) {
  const end = Date.now() + 8000
  while (!ready() && Date.now() < end) await new Promise(r => setTimeout(r, 20))
  return ready()
}

async function treeWith(preload: boolean, construction: unknown) {
  const fixture = await releaseFixture()
  roots.push(fixture)
  await fixture.root.plugin(toolBindingsRow)
  await fixture.root.plugin(createToolHostPlugin({ preload }), { construction })
  const registry = got(fixture.root.get(toolBindingsKey), 'toolBindings') as {
    snapshot(scope: ToolBindingScope<unknown>): { ok: readonly unknown[] }
  }
  const live = () => okOf(registry.snapshot(SYSTEM), 'snapshot').length
  const warnings = () =>
    fixture.logs.filter(message => message.name === 'tool-host' && message.type === 'warn').length
  const planner = createAdoptionPlanner<unknown>({
    readBindings: () => fixture.root.get(toolBindingsKey) as never,
    readGenerations: () => fixture.root.get(toolGenerationsKey) as never,
    authorityOf: () => undefined,
    definitionFor: name => definitionOf(fixture, name),
  })
  const plan = () => planner.plan(access as never, { recorded: [], capabilities: CODING })
  return { live, warnings, plan }
}

/** The host loads these at its start; a tool of an official Plugin is loaded when its plugin puts it. */
const OWN = RELEASE_TOOLS.filter(({ name }) => !officialTools().some(tool => tool.name === name))

describe('the resident tools of a coding create follow the start load', () => {
  it(
    'after the start load, the planner gives the release tools as residents',
    { timeout: 20_000 },
    async () => {
      const { live, plan } = await treeWith(true, TEST_CONSTRUCTION)
      expect(await until(() => live() === OWN.length)).toBe(true)
      const planned = await plan()
      if (!('ok' in planned)) throw new Error(`plan: ${JSON.stringify(planned)}`)
      expect(planned.ok.material.keys.map(pair => pair.capability)).toEqual([...CODING])
    },
  )

  it(
    'a failed start load (no operator construction) leaves the create unavailable',
    { timeout: 20_000 },
    async () => {
      const { live, warnings, plan } = await treeWith(true, {})
      expect(await until(() => warnings() >= OWN.length)).toBe(true)
      expect(live()).toBe(0)
      expect(await plan()).toEqual({ failure: { kind: 'unavailable' } })
    },
  )

  it(
    'before the start load, a session access cannot load the official authors: unavailable',
    { timeout: 20_000 },
    async () => {
      const { live, plan } = await treeWith(false, TEST_CONSTRUCTION)
      expect(await plan()).toEqual({ failure: { kind: 'unavailable' } })
      expect(live()).toBe(0)
    },
  )
})
