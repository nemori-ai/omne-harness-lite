import { describe, shapeProblem, type Shape } from '@omne-harness/shape'

export type ShownPortMethod = Readonly<{
  name: string
  takes: unknown
  answers: string
  says?: string
}>

export type ShownPort = Readonly<{
  side: 'server' | 'client'
  key: string
  methods: readonly ShownPortMethod[]
  example?: string
  /** What a person is asked to allow first, as the page of the plugin titles it. */
  consent?: string
}>

export function readShape(given: unknown): Shape | undefined {
  if (given === undefined) return undefined
  let parsed = given
  if (typeof given === 'string') {
    try {
      parsed = JSON.parse(given)
    } catch {
      return undefined
    }
  }
  return shapeProblem(parsed) === null ? (parsed as Shape) : undefined
}

function takesOneLine(takes: unknown): string {
  const shape = readShape(takes)
  if (shape !== undefined) return describe(shape, { depth: 1 })[0] ?? 'any JSON'
  return typeof takes === 'string' ? takes : 'any JSON'
}

const BRIEF = { least: 24, most: 96, together: 900 } as const
const briefly = (said: string, most: number): string =>
  said.length <= most ? said : `${said.slice(0, most - 1).trimEnd()}…`

/** How much of each answer is said: less the more methods there are, so that every one is listed in a first look. */
function briefFor(ports: readonly ShownPort[]): number {
  const methods = ports.reduce((sum, port) => sum + port.methods.length, 0)
  return Math.max(BRIEF.least, Math.min(BRIEF.most, Math.floor(BRIEF.together / methods)))
}

export function lentPortLines(side: 'server' | 'client', ports: readonly ShownPort[]): string[] {
  if (ports.length === 0) return []
  const most = briefFor(ports)
  return [
    `a plugin asks for a port by its key, under needs on its ${side} side: "${side}": { "needs": ["<key>"], "members": [...] }`,
    'its code then calls await ports["<key>"].<method>(input); a port it did not ask for is not there',
    'ports lent now, with what each method takes and answers (show plugin.ports/<key> or plugin.ports/<key>/<method> for every field):',
    ...ports.flatMap(port => [
      `  ${port.key}`,
      ...port.methods.flatMap(method => [
        `    ${method.name}${method.says === undefined ? '' : ` — ${method.says}`}   takes: ${takesOneLine(method.takes)}`,
        `    ${' '.repeat(method.name.length)}   answers: ${briefly(method.answers, most)}`,
      ]),
    ]),
  ]
}

function methodFullLines(
  portKey: string,
  method: ShownPortMethod,
  at: readonly string[],
): string[] {
  const shape = readShape(method.takes)
  const takes =
    shape !== undefined
      ? describe(shape, { depth: 4, ...(at.length > 0 && { at }) }).map(line => `    ${line}`)
      : [`    ${typeof method.takes === 'string' ? method.takes : 'any JSON'}`]
  return [
    `  ${portKey}.${method.name}${method.says === undefined ? '' : ` — ${method.says}`}`,
    '  takes:',
    ...takes,
    `  answers: ${method.answers}`,
  ]
}

function wholePortLines(port: ShownPort): string[] {
  return [
    `plugin.ports/${port.key}   port, ${port.side}`,
    `needs: "${port.side}": { "needs": ["${port.key}"], "members": [...] }`,
    ...port.methods.flatMap(method => methodFullLines(port.key, method, [])),
    ...(port.consent === undefined
      ? []
      : [
          `a person allows it first, on the page of the plugin: ${port.consent}. Until then each call answers refused with not-allowed, and the rest of the plugin works: write what it does without.`,
        ]),
    ...(port.example === undefined ? [] : ['a call, to copy:', `  ${port.example}`]),
    'all lent ports: show plugin.ports',
  ]
}

function oneMethodLines(
  matched: readonly ShownPort[],
  portName: string,
  methodName: string,
  at: readonly string[],
): string[] {
  const out = matched.flatMap(port => {
    const found = port.methods.find(each => each.name === methodName)
    return found === undefined
      ? []
      : [
          `plugin.ports/${port.key}/${found.name}   method of port ${port.key} (${port.side})`,
          ...methodFullLines(port.key, found, at),
          ...(port.example === undefined ? [] : ['a call, to copy:', `  ${port.example}`]),
          `the whole port: show plugin.ports/${port.key}`,
        ]
  })
  if (out.length > 0) return out
  const known = [...new Set(matched.flatMap(port => port.methods.map(each => each.name)))]
  return [
    `port ${portName} has no method "${methodName}". Methods of ${portName}: ${known.join(', ')}.`,
    `the whole port: show plugin.ports/${portName}`,
  ]
}

/** One lent port or one of its methods, asked as `plugin.ports/<port>[/<method>[/<field>]]` (or with dots). */
export function lentPortPlace(asked: string, ports: readonly ShownPort[]): string[] | undefined {
  if (!asked.startsWith('plugin.ports/') && !asked.startsWith('plugin.ports.')) return undefined
  const steps = asked
    .slice('plugin.ports/'.length)
    .split(/[/.]/u)
    .filter(step => step !== '')
  const portName = steps[0]
  if (portName === undefined) return undefined
  const matched = ports.filter(port => port.key === portName)
  if (matched.length === 0) return undefined
  return steps.length === 1
    ? matched.flatMap(wholePortLines)
    : oneMethodLines(matched, portName, steps[1]!, steps.slice(2))
}
