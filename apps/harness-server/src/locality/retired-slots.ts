import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** A place named for a slot beyond the configured workers: no process takes it any more. The first slot keeps the plain name. */
export const beyondSlots = (number: string, workers: number): boolean =>
  /^[1-9]\d*$/.test(number) && Number(number) > Math.max(1, workers)

/** The places beside `base` that slots beyond the configured workers left: `<base>-<n>`. */
export async function retiredPlaces(base: string, workers: number): Promise<readonly string[]> {
  const prefix = `${basename(base)}-`
  const names = await readdir(dirname(base)).catch(() => [])
  return names
    .filter(name => name.startsWith(prefix) && beyondSlots(name.slice(prefix.length), workers))
    .sort()
    .map(name => join(dirname(base), name))
}
