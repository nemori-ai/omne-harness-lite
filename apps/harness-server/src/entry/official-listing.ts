import type { Context } from '@deepseek-ai/cordis'

/** What the official Plugins this deployment lists say they bring, up or not: read of their manifests, before any of them runs. */
export type OfficialListing = Readonly<{
  /** The keys they put on a point. */
  keysAt(point: string): readonly string[]
  supplies(need: string): boolean
}>

const NONE: OfficialListing = { keysAt: () => [], supplies: () => false }
const listings = new WeakMap<Context, OfficialListing>()

/** The assembly hands over what it lists before any row starts; a run lists it once. */
export function holdListing(root: Context, listing: OfficialListing): void {
  if (listings.has(root)) throw new Error('this run already lists its official Plugins')
  listings.set(root, listing)
}

/** Tells what the deployment left out from what it lists and is not up now: the first is none, the second is no basis. */
export const listingOf = (ctx: Context): OfficialListing => listings.get(ctx.root) ?? NONE
