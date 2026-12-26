import type { Context } from '@deepseek-ai/cordis'
import type { BindOfficialTool } from '@omne-harness/plugin-official/cordis'
import { officialTools } from '../official-declared.ts'

const standing = new WeakMap<Context, Map<string, BindOfficialTool>>()
const declared: ReadonlySet<string> = new Set(officialTools().map(({ name }) => name))

/** The tool of an official Plugin is of the release from this call to the end of the scope. */
export function standOfficialTool(ctx: Context, name: string, bind: BindOfficialTool): void {
  const { root } = ctx
  const here = standing.get(root) ?? new Map<string, BindOfficialTool>()
  standing.set(root, here)
  if (here.has(name)) throw new Error(`the tool ${name} already stands`)
  ctx.effect(() => {
    here.set(name, bind)
    return () => here.delete(name)
  }, `official tool ${name}`)
}

/** How a call of an official Plugin's tool gets the services of its plugin; none while the plugin is not up. */
export const officialBindOf = (ctx: Context, name: string): BindOfficialTool | undefined =>
  standing.get(ctx.root)?.get(name)

/** The tools the listed Plugins declare and none has put now: the release goes without them. */
export const awayTools = (ctx: Context): readonly string[] =>
  [...declared].filter(name => !standing.get(ctx.root)?.has(name))
