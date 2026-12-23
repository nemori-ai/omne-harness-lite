import type { AppClass, AppStanding } from '@omne-harness/computer-contract'
import type { AppFacts } from './eyes.ts'

/** An application, or a kind of application, that the assembly or the tenant keeps the agent from. */
export type Exclusion = Readonly<{
  what: Readonly<{ app: string }> | Readonly<{ opens: 'web-addresses' }>
  by: 'assembly' | 'tenant'
  /** What the agent is told, such as what to use instead. */
  words: string | null
}>

export type Judged = Readonly<{
  class: AppClass
  standing: AppStanding
  by: 'product' | 'assembly' | 'tenant'
  words: string | null
}>

const DEVELOPER = 'public.app-category.developer-tools'
const FINANCE = 'public.app-category.finance'

export function classOf(app: AppFacts): AppClass {
  if (app.category === DEVELOPER || app.part === 'settings' || app.part === 'automation')
    return 'sensitive'
  return app.opensWebAddresses ? 'web' : 'ordinary'
}

function fixedStanding(app: AppFacts): AppStanding {
  if (app.ours || app.givesPasswords || app.part === 'secrets' || app.part === 'authorization')
    return 'off-limits'
  return app.runsScripts || app.category === FINANCE ? 'look-only' : 'open'
}

const names = ({ what }: Exclusion, app: AppFacts): boolean =>
  'app' in what ? what.app === app.key : app.opensWebAddresses

/** What no permission can widen: what the product fixes comes first, then what was listed. */
export function judgeApp(app: AppFacts, listed: readonly Exclusion[]): Judged {
  const judged = { class: classOf(app), by: 'product', words: null } as const
  const fixed = fixedStanding(app)
  if (fixed === 'off-limits') return { ...judged, standing: fixed }
  const listing = listed.find(entry => names(entry, app))
  if (listing === undefined) return { ...judged, standing: fixed }
  return { ...judged, standing: 'off-limits', by: listing.by, words: listing.words }
}
