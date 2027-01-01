import type { Context } from '@deepseek-ai/cordis'
import type { BindOfficialTool, LendOfficialTool } from '@omne-harness/plugin-official/cordis'
import { officialTools } from '../official-declared.ts'

type Standing = Readonly<{
  bind: BindOfficialTool
  lend: LendOfficialTool | undefined
  scope: Context
}>

const standing = new WeakMap<Context, Map<string, Standing>>()
const declared: ReadonlySet<string> = new Set(officialTools().map(({ name }) => name))

/** The tool of an official Plugin is of the release from this call to the end of the scope. */
export function standOfficialTool(
  ctx: Context,
  name: string,
  bind: BindOfficialTool,
  lend?: LendOfficialTool,
): void {
  const { root } = ctx
  const here = standing.get(root) ?? new Map<string, Standing>()
  standing.set(root, here)
  if (here.has(name)) throw new Error(`the tool ${name} already stands`)
  ctx.effect(() => {
    here.set(name, { bind, lend, scope: ctx })
    return () => here.delete(name)
  }, `official tool ${name}`)
}

/** How a call of an official Plugin's tool gets the services of its plugin; none while the plugin is not up. */
export const officialBindOf = (ctx: Context, name: string): BindOfficialTool | undefined =>
  standing.get(ctx.root)?.get(name)?.bind

/** What the card of a call of it is written from, as its plugin lends it. */
export const officialLendOf = (ctx: Context, name: string): LendOfficialTool | undefined =>
  standing.get(ctx.root)?.get(name)?.lend

/** The scope of the official Plugin that brings the tool, while it does. */
export const officialScopeOf = (ctx: Context, name: string): Context | undefined =>
  standing.get(ctx.root)?.get(name)?.scope

/** The tools the listed Plugins declare and none has put now: the release goes without them. */
export const awayTools = (ctx: Context): readonly string[] =>
  [...declared].filter(name => !standing.get(ctx.root)?.has(name))
