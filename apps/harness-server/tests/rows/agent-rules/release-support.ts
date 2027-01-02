import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { capabilityId } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  cliOk,
  files,
  plannedModel,
  planner,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { EVERY_TOOL, onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { tenantOf } from '../loop-extension/support.ts'

export const DEFINITION = 'AgentDefinition'
export const READ = { capabilityId: 'tool.Files', enforcementKey: 'tool.read' } as const
export const FILES = { kind: 'asset', category: 'tool', name: 'Files' } as const

/** An AGENT.md of an agent that reads files and can send work out, with these lines in its head. */
export const agentMd = (
  name: string,
  head: readonly string[] = [],
  summary = 'Reads files.',
) => `---
name: ${name}
type: master
summary: ${summary}
${head.join('\n')}
references:
  - { category: tool, name: Files, resident: true }
  - { category: tool, name: Agents, resident: true }
---
You read files.
`
export const readsA: readonly PlannedCall[] = [files('read', { path: 'a.txt' })]

/** What the page of an agent says it lays down, as one text. */
export async function rulesShown(tree: ReleaseTree, tenantRef: string, name: string) {
  const capability = capabilityId(DEFINITION, name)
  const portrait = tree.scope.get(assetCategoriesKey)?.view.portraitOf(DEFINITION, tenantRef)
  if (!capability.ok || portrait === undefined) throw new Error('no portrait of an agent')
  const drawn = await portrait.of({ tenant: tenantRef, capability: capability.id })
  if (drawn.kind !== 'drawn') throw new Error(drawn.reason)
  return JSON.stringify(drawn.portrait.sections.find(({ id }) => id === 'rules'))
}

/** A directory for the sessions of this tree to work in, as the command line names it. */
const places = new WeakMap<ReleaseTree, Promise<readonly string[]>>()
function placeOf(tree: ReleaseTree): Promise<readonly string[]> {
  const known = places.get(tree)
  if (known !== undefined) return known
  const made = (async () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'agent-rules-')))
    const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
    return ['--workspace', String(workspace), '--instance', String(instance)]
  })()
  places.set(tree, made)
  return made
}

type World = Readonly<{
  tree: ReleaseTree
  tenant: Awaited<ReturnType<typeof tenantOf>>
  /** Publishes an agent as the person does. */
  agent(name: string, head?: readonly string[], summary?: string): Promise<string>
  session(definition: string): Promise<string>
  send: ReturnType<typeof planner>
}>

/** A release tree in the mode the release ships, where a gate set to ask brings up a card. */
export async function askingTree(body: (world: World) => Promise<void>): Promise<void> {
  const exit = await onReleaseTree(
    { script: plannedModel, permission: 'auto_permission' },
    async tree => {
      const tenant = await tenantOf(tree)
      await body({
        tree,
        tenant,
        agent: (name, head, summary) =>
          tenant.hold(DEFINITION, name, { 'AGENT.md': agentMd(name, head, summary) }),
        async session(definition) {
          const named = definition === 'general-purpose' ? EVERY_TOOL : ['--definition', definition]
          const made = await cliOk(tree, ['create-session', ...named, ...(await placeOf(tree))])
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          return String(made.body['session'])
        },
        send: planner(tree),
      })
    },
  )
  expect(exit).toBe(0)
}
