import type {
  Denied,
  DesktopScreen,
  ScreenPart,
  ScreenPicture,
} from '@omne-harness/computer-contract'
import type { DesktopEyes, SeenWindow, ShownWindow } from './eyes.ts'
import { placeOf, seenIn, sitesDenied } from './pictured.ts'
import type { Exclusion } from './rules.ts'

type Asked = Readonly<{ screen: DesktopScreen; part: ScreenPart }>
type Kept = Readonly<{
  listed: readonly Exclusion[]
  denied: readonly Denied[]
  /** Whether a window of an application is not for the agents to see now, for the person has it or locked it. */
  theirs: (window: Pick<SeenWindow, 'number'> & Readonly<{ run: string }>) => boolean
}>

/** The windows are judged first and only those that may be seen are drawn: nothing that comes up meanwhile gets in. */
export async function pictureOfScreen(
  eyes: DesktopEyes,
  { screen, part }: Asked,
  kept: Kept,
): Promise<ScreenPicture | 'gone'> {
  const { listed, denied } = kept
  const theirs = (window: ShownWindow) =>
    window.of === 'app' &&
    window.run !== null &&
    kept.theirs({ run: window.run, number: window.window })
  const windows = await eyes.shown()
  const hidden = await showingDenied(eyes, windows, denied)
  const never = new Set(denied.filter(({ site }) => site === null).map(({ app }) => app))
  const placed = windows.map(window => ({
    window,
    place:
      hidden.has(window.window) || theirs(window) ? 'left-out' : placeOf(window, listed, never),
  }))
  const drawn = placed.filter(({ place }) => place === 'drawn').map(({ window }) => window)
  const names = drawn.map(({ window }) => window)
  const frame = await eyes.frame(screen.id, part, names)
  if (frame === 'gone') return frame
  // One they took meanwhile is in it: it is thrown away, and taken again without that one.
  if (drawn.some(theirs)) return pictureOfScreen(eyes, { screen, part }, kept)
  const missing = placed.filter(
    ({ window, place }) => place === 'left-out' && seenIn(window, screen, part),
  )
  return { ...frame, leftOut: missing.length }
}

/** The windows that show a website the person denied, and those of the same application whose website cannot be told. */
async function showingDenied(
  eyes: DesktopEyes,
  windows: readonly ShownWindow[],
  denied: readonly Denied[],
): Promise<ReadonlySet<string>> {
  const sites = sitesDenied(denied)
  const hidden = new Set<string>()
  const told = new Map<string, ReadonlyMap<string, string | null>>()
  for (const window of windows) {
    if (window.of !== 'app') continue
    const forbidden = sites.get(window.app.key)
    if (forbidden === undefined) continue
    const run = window.run ?? ''
    if (!told.has(run)) told.set(run, await sitesOf(eyes, run))
    const site = told.get(run)!.get(window.window) ?? null
    if (site === null || forbidden.has(site)) hidden.add(window.window)
  }
  return hidden
}

async function sitesOf(eyes: DesktopEyes, run: string) {
  const windows = await eyes.windows(run)
  const sites = new Map<string, string | null>()
  if (!Array.isArray(windows)) return sites
  for (const { id, number } of windows as readonly SeenWindow[])
    sites.set(number, await eyes.site(id))
  return sites
}
