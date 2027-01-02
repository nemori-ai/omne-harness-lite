import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import { sessionContextBlocksKey } from '@omne-harness/session-cordis-contract/cordis'
import { scriptConstructionOf } from '@omne-harness/tool-contract/provider'
import { releaseOf } from '../../entry/tool-release.ts'
import { entriesOf } from '../agent-adoptions/held-names.ts'
import {
  broughtBlockOf,
  type BroughtAsset,
  type BroughtKind,
  type BroughtRead,
} from '../tenant-assets/brought-block.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { toolLayersOf, toolStandingIn } from './held-current.ts'
import { TOOL_CATEGORY } from './held-tools.ts'

export const WORKSPACE_TOOLS_BLOCK = 'session.workspace-tools' as ContextBlockKey

const BROUGHT_TOOLS: BroughtKind<'tools'> = Object.freeze({
  kind: 'tools',
  says: 'These tools came with the workspaces attached here. They are not in your tool list: call one through Tools, after Tools inspect has shown what it takes.',
  find: 'search with Tools',
  bounds: Object.freeze({ things: 20, letters: 200, bytes: 4_000 }),
  readers: Object.freeze(['Tools']),
})

const broughtToolsOf =
  (ctx: Context, most: number): BroughtRead =>
  async ({ principal, tenant }, turn) => {
    const release = releaseOf(ctx)
    const layers = await toolLayersOf(ctx, {
      tenant,
      turn: { access: { principal, tenant }, ...turn },
    })
    if (release.kind !== 'trusted' || layers === undefined) return fail('unknown')
    const sources = layers.sources.filter(({ layer }) => layer === 'workspace')
    const listed = await entriesOf({ sources }, TOOL_CATEGORY)
    if (listed === undefined) return fail('unknown')
    const isOfficial = (name: string) =>
      release.manifest.entries.some(({ asset }) => asset.name === name)
    const names = [...new Set(listed.map(({ capability }) => capability.name))].filter(
      name => !isOfficial(name),
    )
    const judged = await Promise.all(
      names.slice(0, most).map(async (name): Promise<BroughtAsset | 'unread' | undefined> => {
        const standing = await toolStandingIn(ctx, tenant, name, layers)
        if (standing.kind === 'unavailable') return 'unread'
        if (standing.kind !== 'held' || !inWorkspace(standing.candidate.asset)) return undefined
        const body = await layers.body(standing.candidate)
        const read = body === undefined ? undefined : scriptConstructionOf(body)
        const told = read !== undefined && 'ok' in read ? { for: read.ok.summary } : {}
        return { name, asset: standing.candidate.asset, ...told }
      }),
    )
    if (judged.includes('unread')) return fail('unknown')
    const things = judged.filter(each => each !== undefined && each !== 'unread')
    return succeed({ things, beyond: Math.max(0, names.length - most) })
  }

/** Tells an agent of the tools the attached workspaces bring. */
export function tellBroughtTools(ctx: Context): void {
  ctx.inject([sessionContextBlocksKey], child => {
    child[sessionContextBlocksKey].register(
      WORKSPACE_TOOLS_BLOCK,
      broughtBlockOf(child, BROUGHT_TOOLS, broughtToolsOf(child, BROUGHT_TOOLS.bounds.things)),
    )
  })
}
