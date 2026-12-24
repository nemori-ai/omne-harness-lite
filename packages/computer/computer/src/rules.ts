import type { AppClass, AppStanding, ListedWhat } from '@omne-harness/computer-contract'
import type { AppFacts } from './eyes.ts'

/** An application, or a kind of application, that the assembly or the tenant keeps the agent from. */
export type Exclusion = Readonly<{
  what: ListedWhat
  by: 'assembly' | 'tenant'
  /** What the agent is told, such as what to use instead. */
  words: string | null
}>

export type Judged = Readonly<{
  class: AppClass
  standing: AppStanding
  by: 'product' | 'assembly' | 'tenant'
  /** Whether a change of the person to the list would give it another standing. */
  liftable: boolean
  words: string | null
}>

const DEVELOPER = 'public.app-category.developer-tools'
const FINANCE = 'public.app-category.finance'

export function classOf(app: AppFacts): AppClass {
  if (app.category === DEVELOPER || app.part === 'settings' || app.part === 'automation')
    return 'sensitive'
  return app.opensWebAddresses ? 'web' : 'ordinary'
}

/** Looked at only until the person lets it in: what is done there may cost money. */
export const isForMoney = ({ category }: AppFacts): boolean => category === FINANCE

function fixedStanding(app: AppFacts): AppStanding {
  if (app.ours || app.givesPasswords || app.part === 'secrets' || app.part === 'authorization')
    return 'off-limits'
  return app.runsScripts ? 'look-only' : 'open'
}

const names = ({ what }: Exclusion, app: AppFacts): boolean =>
  'app' in what ? what.app === app.key : app.opensWebAddresses

/** What no permission can widen: what the product fixes comes first, then what was listed. */
export function judgeApp(
  app: AppFacts,
  listed: readonly Exclusion[],
  letIn: ReadonlySet<string> = new Set(),
): Judged {
  const judged = { class: classOf(app), by: 'product', words: null, liftable: false } as const
  const fixed = fixedStanding(app)
  if (fixed === 'off-limits') return { ...judged, standing: fixed }
  const listing = listed.find(entry => names(entry, app))
  if (listing !== undefined)
    return {
      ...judged,
      standing: 'off-limits',
      by: listing.by,
      words: listing.words,
      liftable: true,
    }
  return fixed === 'open' && isForMoney(app) && !letIn.has(app.key)
    ? { ...judged, standing: 'look-only', liftable: true }
    : { ...judged, standing: fixed }
}
