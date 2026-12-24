import type { DesktopEyes, SeenWindow } from './eyes.ts'

/** A window is known by its run and the number it has there: the names the eyes give do not outlive the helper. */
export const runOf = (window: string): string => window.slice(0, window.lastIndexOf('|'))
export const keyOf = (run: string, { number }: Pick<SeenWindow, 'number'>): string =>
  `${run}|${String(number)}`
/** `unsure`: its application does not say, so nothing is known of the window, and least of all that it closed. */
export async function seenNow(
  eyes: Pick<DesktopEyes, 'windows'>,
  window: string,
): Promise<SeenWindow | 'gone' | 'unsure'> {
  const run = runOf(window)
  const all = await eyes.windows(run).catch(() => 'no-answer' as const)
  if (all === 'no-answer' || all === 'withheld') return 'unsure'
  const seen = all === 'gone' ? undefined : all.find(one => keyOf(run, one) === window)
  return seen ?? 'gone'
}
