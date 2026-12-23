import type { Denied, DesktopScreen, ScreenPart } from '@omne-harness/computer-contract'
import type { AppFacts, ShownWindow } from './eyes.ts'
import { judgeApp, type Exclusion } from './rules.ts'

/** `left-out` is told to whoever gets the picture. `never` is not: such windows are clear and as large as the screen, and there all the time. */
export type Place = 'drawn' | 'left-out' | 'never'

/** Whether a window is drawn in a picture of a whole screen. `denied` has the applications the person said never to. */
export function placeOf(
  window: ShownWindow,
  listed: readonly Exclusion[],
  denied: ReadonlySet<string>,
): Place {
  if (!window.shared) return window.of === 'app' && window.app.ours ? 'never' : 'left-out'
  switch (window.of) {
    case 'system':
      return 'drawn'
    case 'notices':
      // Below the ordinary windows are what the person put on the background themselves.
      return window.layer > 0 ? 'never' : 'drawn'
    case 'unknown-system':
      return 'left-out'
    case 'nobody':
      return window.layer === 0 ? 'drawn' : 'left-out'
    case 'app':
      return placeOfApp(window.app, listed, denied)
  }
}

function placeOfApp(
  app: AppFacts,
  listed: readonly Exclusion[],
  denied: ReadonlySet<string>,
): Place {
  if (app.ours) return 'never'
  // What the assembly lists says what to use instead, not that it must not be seen.
  const kept = listed.filter(({ by }) => by === 'tenant')
  return judgeApp(app, kept).standing === 'off-limits' || denied.has(app.key) ? 'left-out' : 'drawn'
}

/** The websites denied in one application, for those denied there and not as a whole. */
export function sitesDenied(denied: readonly Denied[]): ReadonlyMap<string, ReadonlySet<string>> {
  const sites = new Map<string, Set<string>>()
  for (const { app, site } of denied)
    if (site !== null) sites.set(app, (sites.get(app) ?? new Set()).add(site))
  return sites
}

/** Whether somebody would see this window in that part of the screen. */
export function seenIn(window: ShownWindow, screen: DesktopScreen, part: ScreenPart): boolean {
  const { scale, origin } = screen
  const [left, top] = [origin.x + part.x / scale, origin.y + part.y / scale]
  const { x, y, width, height } = window.bounds
  return (
    window.opacity > 0.05 &&
    x < left + part.width / scale &&
    x + width > left &&
    y < top + part.height / scale &&
    y + height > top
  )
}
