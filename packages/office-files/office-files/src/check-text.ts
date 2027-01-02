import type { Checked, Finding } from './check.ts'

/** Places named for one thing that is found. */
const PLACES = 10

function listed(found: readonly Finding[]): readonly string[] {
  const places = new Map<string, string[]>()
  for (const { at, says } of found) places.set(says, [...(places.get(says) ?? []), at])
  return [...places].map(([says, all]) => {
    const named = all.filter(Boolean)
    const rest = named.length - PLACES
    const more = rest > 0 ? ` and ${String(rest)} more` : ''
    return `- ${says}${named.length === 0 ? '' : `: ${named.slice(0, PLACES).join(', ')}${more}`}`
  })
}

/** What was found in a file, in words: what is wrong first, then what is only worth knowing. */
export function checkedText({ checks }: Checked): string {
  const [opens] = checks
  if (opens !== undefined && 'unchecked' in opens) return `Not looked into: ${opens.unchecked}.`
  const of = (weight: string) =>
    listed(checks.flatMap(each => ('found' in each && each.weight === weight ? each.found : [])))
  const [troubles, notices] = [of('trouble'), of('notice')]
  return [
    ...(troubles.length === 0
      ? ['Looked into the file: nothing wrong was found.']
      : ['Wrong in the file:', ...troubles]),
    ...(notices.length === 0 ? [] : ['To know of it:', ...notices]),
  ].join('\n')
}
