import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import { sessionContextBlocksKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  broughtBlockOf,
  type BroughtAsset,
  type BroughtKind,
  type BroughtRead,
} from '../tenant-assets/brought-block.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import type { DefinitionReading } from './definition-mappings.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import type { DefinitionReadingInput } from './held-definitions.ts'
import { entriesOf } from './held-names.ts'
import type { OfficialNow } from './official-definitions.ts'

export const WORKSPACE_AGENTS_BLOCK = 'session.workspace-agents' as ContextBlockKey

const BROUGHT_AGENTS: BroughtKind<'agents'> = Object.freeze({
  kind: 'agents',
  says: 'These agent definitions came with the workspaces attached here: hand a part of the work to one by its name with Agents.',
  find: 'list them with Agents targets',
  bounds: Object.freeze({ things: 20, letters: 200, bytes: 4_000 }),
  readers: Object.freeze(['Agents']),
})

type Reading = Readonly<{
  layers: DefinitionReadingInput['layers']
  official: OfficialNow
  reading: DefinitionReading
}>

const broughtDefinitionsOf =
  ({ layers, official, reading }: Reading, most: number): BroughtRead =>
  async ({ principal, tenant }, turn) => {
    const asker = { tenant, turn: { access: { principal, tenant }, ...turn } }
    const [read, known] = await Promise.all([layers(asker), official().catch(() => undefined)])
    if (read === undefined || known === undefined) return fail('unknown')
    const sources = read.sources.filter(({ layer }) => layer === 'workspace')
    const listed = await entriesOf({ sources }, DEFINITION_CATEGORY)
    if (listed === undefined) return fail('unknown')
    const names = [...new Set(listed.map(({ capability }) => capability.name))].filter(
      name => !known.definitions.has(name),
    )
    const things: BroughtAsset[] = []
    for (const name of names.slice(0, most)) {
      const found = await reading.named(asker, name)
      if (found.kind === 'unavailable') return fail('unknown')
      if (found.kind !== 'found') continue
      const asset = found.entry.candidate.revision
      if (inWorkspace(asset)) things.push({ name, for: found.side.definition.summary, asset })
    }
    return succeed({ things, beyond: Math.max(0, names.length - most) })
  }

/** Tells an agent of the definitions the attached workspaces bring. */
export function tellBroughtDefinitions(ctx: Context, reading: Reading): void {
  const brought = broughtDefinitionsOf(reading, BROUGHT_AGENTS.bounds.things)
  ctx.inject([sessionContextBlocksKey], child => {
    child[sessionContextBlocksKey].register(
      WORKSPACE_AGENTS_BLOCK,
      broughtBlockOf(child, BROUGHT_AGENTS, brought),
    )
  })
}
