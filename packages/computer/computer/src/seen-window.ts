import type { DesktopEyes, SeenWindow } from './eyes.ts'

/** A window is known by its run and the number it has there: the names the eyes give do not outlive the helper. */
export const runOf = (window: string): string => window.slice(0, window.lastIndexOf('|'))
export const keyOf = (run: string, { number }: Pick<SeenWindow, 'number'>): string =>
  `${run}|${String(number)}`
/** `unsure`: its application does not say, so nothing is known of the window, and least of all that it closed. */
export async function seenNow(
  eyes: Pick<DesktopEyes, 'windows' | 'mayBeThere'>,
  window: string,
): Promise<SeenWindow | 'gone' | 'unsure'> {
  const run = runOf(window)
  const all = await eyes.windows(run).catch(() => 'no-answer' as const)
  if (all === 'no-answer' || all === 'withheld') return 'unsure'
  if (all === 'gone') return 'gone'
  const seen = all.find(one => keyOf(run, one) === window)
  return seen ?? ((await hasClosed(eyes, window)) ? 'gone' : 'unsure')
}
/** One that is not listed is not gone for that: the system lists none that is on another desktop of its. */
export async function hasClosed(
  eyes: Pick<DesktopEyes, 'mayBeThere'>,
  window: string,
): Promise<boolean> {
  const run = runOf(window)
  return !(await eyes.mayBeThere(run, window.slice(run.length + 1)).catch(() => true))
}
