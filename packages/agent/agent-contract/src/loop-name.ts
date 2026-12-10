export const LOOP_NAME_TEXT = '[A-Za-z][A-Za-z0-9_-]{0,63}'
export const LOOP_NAME = new RegExp(`^${LOOP_NAME_TEXT}$`, 'u')

/** The name of the official loop: a session selects it like any other, and no tenant's loop takes it. */
export const OFFICIAL_LOOP_NAME = 'default'

/** The name of the official live loop: a loop written by this name is live wherever it is named. */
export const LIVE_LOOP_NAME = 'live'

/** The names the release keeps for its own loops: no tenant's loop takes one. */
export const OFFICIAL_LOOP_NAMES: readonly string[] = Object.freeze([
  OFFICIAL_LOOP_NAME,
  LIVE_LOOP_NAME,
])

export const isOfficialLoopName = (name: string): boolean => OFFICIAL_LOOP_NAMES.includes(name)

/** What is wrong with the default loop and the allowed loops a definition writes, read as plain values. */
export function definitionLoopsProblem(
  defaultLoop: unknown,
  allowedLoops: unknown,
): string | undefined {
  const named = (value: unknown): value is string =>
    typeof value === 'string' && LOOP_NAME.test(value)
  if (defaultLoop !== undefined && !named(defaultLoop)) return 'defaultLoop is not a loop name'
  if (allowedLoops === undefined) return undefined
  if (!Array.isArray(allowedLoops) || !allowedLoops.every(named))
    return 'allowedLoops is not a list of loop names'
  if (new Set(allowedLoops).size !== allowedLoops.length) return 'allowedLoops names a loop twice'
  const runs = defaultLoop ?? OFFICIAL_LOOP_NAME
  return allowedLoops.includes(runs)
    ? undefined
    : `allowedLoops does not list ${runs}, the loop a session runs when it selects none`
}
