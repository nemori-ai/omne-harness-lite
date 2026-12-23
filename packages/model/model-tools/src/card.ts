import {
  generationExample,
  generationRuleText,
  inlineTaken,
  type GenerationGuide,
  type GenerationNote,
  type ModelProfileDefinition,
} from '@omne-harness/model-contract'
import { parameterTaken } from './values.ts'

type Definition = ModelProfileDefinition<'generation'>
export const NO_GUIDE =
  'there is no usage guide for this model: what is declared here is all that is known of it.'

/** Notes as a card shows them: the sentence and where it is from, a day it was measured or the number of a source. */
function notebook() {
  const sources: string[] = []
  const cite = ({ says, basis }: GenerationNote): string => {
    if (basis.kind === 'measured') return `${says} (measured ${basis.on})`
    const source = `${basis.at} (read ${basis.on})`
    if (!sources.includes(source)) sources.push(source)
    return `${says} [${String(sources.indexOf(source) + 1)}]`
  }
  return {
    sources,
    all: (notes: readonly GenerationNote[] = []) => notes.map(cite),
  }
}

const present = (name: string, items: readonly unknown[]) =>
  items.length === 0 ? {} : { [name]: items }

function guided(definition: Definition, guide: GenerationGuide) {
  const { sources, all } = notebook()
  const noted = (notes: GenerationGuide['media']) => {
    const lines = Object.entries(notes).map(([name, each]) => [name, all(each)] as const)
    return lines.length === 0 ? undefined : Object.fromEntries(lines)
  }
  const media = noted(guide.media)
  const own = noted(guide.own ?? {})
  return {
    tasks: guide.tasks.map(({ task, parameters }) => ({
      task,
      parameters: generationExample(definition, parameters),
    })),
    ...(media === undefined ? {} : { media }),
    ...(own === undefined ? {} : { own }),
    ...present('leftOut', all(guide.leftOut)),
    ...present('prompt', all(guide.prompt)),
    ...present('pitfalls', all(guide.pitfalls)),
    cost: all(guide.cost),
    ...present('notMeasured', all(guide.notMeasured)),
    ...present('notFound', guide.notFound ?? []),
    ...present(
      'sources',
      sources.map((source, index) => `[${String(index + 1)}] ${source}`),
    ),
  }
}

/** What a caller needs to write a first call that is taken: what the profile declares, then how the model is used. */
export function generationCard(definition: Definition, guide: GenerationGuide | undefined) {
  return {
    products: definition.output[0],
    maxProducts: definition.maxProducts,
    ...(definition.usageUnit === undefined ? {} : { usageUnit: definition.usageUnit }),
    parameters: Object.fromEntries(
      definition.parameters.map(declared => [declared.name, parameterTaken(declared)]),
    ),
    ...present('rules', [
      ...(definition.rules ?? []).map(generationRuleText),
      ...(definition.inlineBytes === undefined ? [] : [inlineTaken(definition.inlineBytes)]),
    ]),
    ...(guide === undefined ? { guide: NO_GUIDE } : guided(definition, guide)),
  }
}
