import type { AssetStanding, ImpactLine, PlacedLine } from '@omne-harness/assets'
import type { AgentDefinition } from './definition.ts'

/** One capability a definition keeps resident, and whether it is there for this tenant now; null: that cannot be asked. Without a category it is a tool; without a point it is told on the tool point. A session is made without an `optional` one. */
export type ResidentTool = Readonly<{
  name: string
  there: boolean | null
  category?: string
  optional?: true
  /** Why it is not there, when that is known. */
  why?: string
  point?: string
}>

/** What is known of a definition as written: `official`, the deployment brings one of this name; `refused`, the first thing its category refuses. */
export type DefinitionFacts = Readonly<{
  name: string
  official: boolean
  refused: string | null
  type: AgentDefinition['type']
  residents: readonly ResidentTool[]
  /** References marked resident whose category is never kept resident, as `category/name`. */
  inert: readonly string[]
}>

type DefinitionTold<Line> = Readonly<{ lines: readonly Line[]; advice: string | null }>

const inertAdvice = (inert: readonly string[]): string | null =>
  inert.length === 0
    ? null
    : `A resident mark does nothing on: ${inert.join(', ')}. A tool, a skill or an mcp endpoint is kept resident.`

const START: Readonly<Record<AgentDefinition['type'], string>> = {
  master: 'a person can start a session with it',
  'non-master': 'a person cannot start a session with it: its type is non-master',
}

const TOOL = 'tool'
const NOUNS: Readonly<Record<string, string>> = { mcp: 'mcp endpoint' }
const nounOf = (category: string) => NOUNS[category] ?? category
const article = (noun: string) => (/^[aeiou]/u.test(noun) || noun.startsWith('mcp') ? 'an' : 'a')

const categoryOf = (resident: ResidentTool) => resident.category ?? TOOL
const isNeeded = (resident: ResidentTool) =>
  categoryOf(resident) === TOOL && resident.optional !== true

function missing(resident: ResidentTool): string {
  const what = `its resident ${nounOf(categoryOf(resident))} ${resident.name} is not there now`
  return isNeeded(resident)
    ? `${what}: a session with it cannot start until it is`
    : `${what}${resident.why === undefined ? '' : ` (${resident.why})`}: a session with it starts without it`
}

/** What publishing a directory as an Agent definition would do, said to the agent that is about to publish it. */
export function definitionImpact(
  point: string,
  toolPoint: string,
  facts: DefinitionFacts,
): DefinitionTold<ImpactLine> {
  const own = (mark: ImpactLine['mark'], says: string): ImpactLine => ({
    mark,
    of: null,
    point,
    key: facts.name,
    says,
  })
  if (facts.refused !== null)
    return { lines: [own('!', `→ would be refused: ${facts.refused}`)], advice: null }
  if (facts.official)
    return {
      lines: [
        own(
          '!',
          `→ would be refused: the definition ${facts.name} of the deployment stands and cannot be replaced`,
        ),
      ],
      advice: 'Publish it under another name.',
    }
  const absent = facts.residents.filter(resident => resident.there === false)
  return {
    lines: [
      own('+', `→ held; work can be handed to it with Agents from now, and ${START[facts.type]}`),
      ...absent.map((resident): ImpactLine => ({
        mark: '!',
        of: resident.name,
        point: resident.point ?? toolPoint,
        key: resident.name,
        says: `→ ${missing(resident)}`,
      })),
    ],
    advice: inertAdvice(facts.inert),
  }
}

/** Where a held definition stands, and each capability it keeps resident beside it. */
export function definitionPlaces(
  point: string,
  toolPoint: string,
  standing: AssetStanding | undefined,
  facts: DefinitionFacts,
): Readonly<{ places: readonly PlacedLine[]; advice: string | null }> {
  const own = (word: string, says: string): PlacedLine => ({
    point,
    key: facts.name,
    standing: word,
    says,
  })
  if (standing === undefined)
    return { places: [own('not known', 'how this one stands cannot be read now')], advice: null }
  if (standing.kind === 'unavailable')
    return {
      places: [own('not known', `the ${standing.layer} layer cannot be read now`)],
      advice: null,
    }
  if (standing.kind === 'filtered') {
    const why = standing.by === undefined ? standing.reason : `${standing.reason} by ${standing.by}`
    return { places: [own('not in effect', why)], advice: null }
  }
  if (facts.refused !== null)
    return {
      places: [own('not in effect', `it is held and not used: ${facts.refused}`)],
      advice: null,
    }
  const residents = facts.residents.map((resident): PlacedLine => {
    const noun = nounOf(categoryOf(resident))
    return {
      point: resident.point ?? toolPoint,
      key: resident.name,
      standing:
        resident.there === null ? 'not known' : resident.there ? 'in effect' : 'not in effect',
      says:
        resident.there === false
          ? missing(resident)
          : `${article(noun)} ${noun} this definition keeps resident`,
    }
  })
  const stopped = facts.residents.some(resident => isNeeded(resident) && resident.there === false)
  return {
    places: [
      stopped
        ? own('not in effect', 'a session with it cannot start now: a resident tool is not there')
        : own('selected', `work can be handed to it now, and ${START[facts.type]}`),
      ...residents,
    ],
    advice: inertAdvice(facts.inert),
  }
}
