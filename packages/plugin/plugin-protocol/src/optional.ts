import type { Member, SideName } from './manifest.ts'

const FOR = 'optional is for a point another plugin declares'

/** The host of a point: its name before the first dot. */
export const hostOf = (point: string): string => point.split('.')[0] ?? point

/** Why a member of the plugin `name` may not be optional where it is; undefined when it may, or when it is not optional. */
export function optionalFault(
  name: string,
  member: Member,
  side: SideName,
  at: string,
  official?: (host: string) => boolean,
): string | undefined {
  if (member.optional !== true) return undefined
  const where = `${at} (${member.point}, ${member.key}): ${FOR}`
  if (side === 'client') return `${where}; no plugin declares a point on the client`
  const host = hostOf(member.point)
  if (host === name) return `${where}; ${member.point} is this plugin's own`
  if (official?.(host) === true) return `${where}; ${member.point} is a point of the application`
  return undefined
}
