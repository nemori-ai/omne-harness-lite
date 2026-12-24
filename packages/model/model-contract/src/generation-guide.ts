import {
  GENERATION_SOURCES,
  type GenerationParameterDeclaration,
  type GenerationParameterName,
} from './profile.ts'
import { judgeGeneration, type GenerationProfileTerms } from './generation-rules.ts'

export const GENERATION_TASKS = [
  'text-to-image',
  'edit-image',
  'text-to-video',
  'frames-to-video',
  'references-to-video',
  'talking-picture',
  'edit-video',
  'edit-video-by-references',
  'extend-video',
  'extend-video-by-references',
  'lip-sync',
  'translate-video',
  'dub-video',
  'dub-video-by-voices',
  'speak',
  'clone-voice',
  'voice-of-picture',
  'make-sound',
  'make-music',
  'make-music-without-voice',
  'music-from-recording',
  'split-sound',
  'transcribe',
] as const
export type GenerationTaskName = (typeof GENERATION_TASKS)[number]

export type GenerationNote = Readonly<{
  says: string
  basis:
    | Readonly<{ kind: 'measured'; on: string }>
    | Readonly<{ kind: 'documented'; on: string; at: string }>
}>
/** A set of parameters that works: each plain value as it is given, and for a media parameter how many media. */
export type GenerationExample = Readonly<
  Partial<Record<GenerationParameterName, string | number | boolean>>
>
export type GenerationParameterNotes = Readonly<
  Partial<Record<GenerationParameterName, readonly GenerationNote[]>>
>
/** How one model is used well, beside what its profile declares: kept apart from the profile, whose bytes are the identity of a request. */
export type GenerationGuide = Readonly<{
  tasks: readonly [GenerationTask, ...GenerationTask[]]
  media: GenerationParameterNotes
  own?: GenerationParameterNotes
  leftOut: readonly GenerationNote[]
  prompt: readonly GenerationNote[]
  pitfalls: readonly GenerationNote[]
  cost: readonly GenerationNote[]
  notMeasured?: readonly GenerationNote[]
  notFound?: readonly string[]
}>
export type GenerationTask = Readonly<{ task: GenerationTaskName; parameters: GenerationExample }>

function filledBy(
  terms: Pick<GenerationProfileTerms, 'parameters'>,
  example: GenerationExample,
  medium: (declared: GenerationParameterDeclaration, index: number) => unknown,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(example).map(([name, value]) => {
      const declared = terms.parameters.find(each => each.name === name)
      if (declared?.value.kind !== 'media') return [name, value]
      const media = Array.from({ length: Number(value) }, (_, index) => medium(declared, index))
      return [name, declared.value.max === '1' ? media[0] : media]
    }),
  )
}

/** An example as it is written in a call, with a word in angle brackets where each content reference goes. */
export function generationExample(
  terms: Pick<GenerationProfileTerms, 'parameters'>,
  example: GenerationExample,
): Readonly<Record<string, unknown>> {
  return filledBy(terms, example, ({ name }, index) => `<${name} reference ${String(index + 1)}>`)
}

/** What a call meant: a medium given as a reference while the one to work on is missing was that one. */
function meantBy(
  terms: Pick<GenerationProfileTerms, 'parameters'>,
  given: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const source = GENERATION_SOURCES.find(
    name =>
      !Object.hasOwn(given, name) &&
      terms.parameters.some(each => each.name === name && each.required),
  )
  const reference = source === 'sourceVideo' ? 'videos' : 'audios'
  if (source === undefined || !Object.hasOwn(given, reference)) return given
  const { [reference]: medium, ...rest } = given
  return { ...rest, [source]: medium }
}

/** The example nearest to what a call meant: the one that shares the most media with it, then asks for the fewest more, then shares the most parameters. */
export function nearestGenerationExample(
  terms: Pick<GenerationProfileTerms, 'parameters'>,
  guide: GenerationGuide,
  given: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const isMedia = (name: string) =>
    terms.parameters.some(each => each.name === name && each.value.kind === 'media')
  const meant = meantBy(terms, given)
  const nearness = ({ parameters }: GenerationTask): number => {
    const names = Object.keys(parameters)
    const shared = names.filter(name => Object.hasOwn(meant, name))
    const unasked = names.filter(name => isMedia(name) && !Object.hasOwn(meant, name))
    return 10_000 * shared.filter(isMedia).length - 100 * unasked.length + shared.length
  }
  const [first, ...rest] = guide.tasks
  const nearest = rest.reduce(
    (best, each) => (nearness(each) > nearness(best) ? each : best),
    first,
  )
  return generationExample(terms, nearest.parameters)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/u

function noteProblem({ says, basis }: GenerationNote): boolean {
  return (
    says.trim() === '' ||
    !DAY.test(basis.on) ||
    (basis.kind === 'documented' && !basis.at.startsWith('https://'))
  )
}

const sample = (declared: GenerationParameterDeclaration, index: number) => ({
  storage: 'sample',
  key: `${declared.name}-${String(index)}`,
  mediaType: declared.value.kind === 'media' ? declared.value.mediaTypes[0] : '',
  bytes: '1',
  digest: `sha256:${'0'.repeat(64)}`,
})

/** The ways a guide does not fit the profile it is for: an example that would be refused, a medium it does not explain, a note without its basis. */
export function generationGuideProblems(
  terms: GenerationProfileTerms,
  guide: GenerationGuide,
): readonly string[] {
  const media = terms.parameters.flatMap(({ name, value }) =>
    value.kind === 'media' ? [name] : [],
  )
  const examples = guide.tasks.flatMap(({ task, parameters }) => {
    const judged = judgeGeneration(terms, filledBy(terms, parameters, sample))
    return 'ok' in judged ? [] : judged.problems.map(({ text }) => `${task}: ${text}`)
  })
  const unshown = media.filter(name => !guide.tasks.some(({ parameters }) => name in parameters))
  const own = terms.parameters.flatMap(({ name }) => (name.startsWith('x-') ? [name] : []))
  const unsaid = [
    ...media.filter(name => (guide.media[name] ?? []).length === 0),
    ...own.filter(name => (guide.own?.[name] ?? []).length === 0),
  ]
  const notesOf = (notes: GenerationParameterNotes) =>
    Object.values(notes).flatMap(each => each ?? [])
  const stray = Object.keys(guide.media).filter(name => !media.some(each => each === name))
  const { tasks: _tasks, media: explained, own: owned = {}, notFound = [], ...said } = guide
  const unknown = Object.keys(owned).filter(name => !own.some(each => each === name))
  const notes = [...notesOf(explained), ...notesOf(owned), ...Object.values(said).flat()]
  return [
    ...examples,
    ...unshown.map(name => `${name} is in no task`),
    ...unsaid.map(name => `${name} is not explained`),
    ...[...stray, ...unknown].map(name => `${name} is explained and not declared`),
    ...(guide.cost.length === 0 ? ['no cost is given'] : []),
    ...notes.filter(noteProblem).map(({ says }) => `a note without its basis: ${says}`),
    ...notFound.filter(each => each.trim() === '').map(() => 'an empty question'),
  ]
}
