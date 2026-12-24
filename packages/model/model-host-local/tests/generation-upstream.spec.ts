import {
  BYTEDANCE_IMAGES_RECORDS,
  BYTEDANCE_SPEECH_RECORDS,
  BYTEDANCE_VIDEOS_RECORDS,
} from '@omne-harness/pi-ai-bytedance'
import { FAL_RECORDS } from '@omne-harness/pi-ai-fal'
import {
  GOOGLE_SONG_RECORDS,
  GOOGLE_SPEECH_RECORDS,
  GOOGLE_VIDEO_RECORDS,
} from '@omne-harness/pi-ai-google'
import { OPENAI_IMAGES_RECORDS } from '@omne-harness/pi-ai-openai'
import {
  QWEN_SPEECH_RECORDS,
  QWEN_TRANSCRIPTIONS_RECORDS,
  QWEN_VIDEOS_RECORDS,
} from '@omne-harness/pi-ai-qwen'
import {
  STUDIOS_IMAGES_RECORDS,
  STUDIOS_SPEECH_RECORDS,
  STUDIOS_VIDEOS_RECORDS,
} from '@omne-harness/pi-ai-studios'
import type { GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'
import type { GenerationValueRule } from '@omne-harness/model-contract'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Standing = Readonly<{ open: readonly string[] } | { no: string } | { next: string }>
type Table = Readonly<Record<string, Standing>>
type Sides = Readonly<{ inputs: Table; outputs: Table }>
type Named = Readonly<{ inputs: readonly string[]; outputs: readonly string[] }>
type Bounds = Readonly<Record<string, Readonly<{ min?: number; max?: number }>>>
type Signature = Named &
  Readonly<{
    interface: string
    source: string
    values: Readonly<Record<string, readonly string[]>>
    counts?: Readonly<Record<string, number>>
    required: readonly string[]
    /** What the upstream states of a number, of the length of a text and of how many media, by field. */
    ranges?: Bounds
    lengths?: Bounds
    items?: Bounds
  }>

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/upstream/${name}.json`, import.meta.url), 'utf8'))
const SIGNATURES = read('signatures') as Readonly<{
  read: string
  interfaces: Readonly<Record<string, Named>>
  models: Readonly<Record<string, Signature>>
}>
const STANDINGS = read('dispositions') as Readonly<{
  words: Readonly<Record<string, string>>
  interfaces: Readonly<Record<string, Sides>>
  models: Readonly<Record<string, Sides & Readonly<{ values?: Table }>>>
}>
const RECORDS: readonly GenerationRecord[] = [
  ...BYTEDANCE_IMAGES_RECORDS,
  ...BYTEDANCE_SPEECH_RECORDS,
  ...BYTEDANCE_VIDEOS_RECORDS,
  ...FAL_RECORDS,
  ...GOOGLE_SONG_RECORDS,
  ...GOOGLE_SPEECH_RECORDS,
  ...GOOGLE_VIDEO_RECORDS,
  ...OPENAI_IMAGES_RECORDS,
  ...QWEN_SPEECH_RECORDS,
  ...QWEN_TRANSCRIPTIONS_RECORDS,
  ...QWEN_VIDEOS_RECORDS,
  ...STUDIOS_IMAGES_RECORDS,
  ...STUDIOS_SPEECH_RECORDS,
  ...STUDIOS_VIDEOS_RECORDS,
]
const MODELS = RECORDS.map(record => [record.route.model, record] as const)

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(what)
  return value
}

/** Everything the upstream names for a model and how it stands: what its interface has, then what is its own. */
function standingOf(model: string) {
  const signature = need(SIGNATURES.models[model], `${model} has no signature`)
  const shared = need(SIGNATURES.interfaces[signature.interface], signature.interface)
  const own = need(STANDINGS.models[model], `${model} has no table`)
  const common = need(STANDINGS.interfaces[signature.interface], signature.interface)
  return {
    signature,
    values: own.values ?? {},
    inputs: { ...common.inputs, ...own.inputs },
    outputs: { ...common.outputs, ...own.outputs },
    named: {
      inputs: [...shared.inputs, ...signature.inputs],
      outputs: [...shared.outputs, ...signature.outputs],
    },
  }
}

const REFERENCES = { image: 'image', video: 'video', voice: 'audio' } as const

/** The fields of the upstream a parameter is written to, named as the signatures name them. */
function writtenTo({ generation }: GenerationRecord, name: string): readonly string[] {
  const declared = generation.parameters.find(each => each.name === name)
  const wire = generation.wire[name as keyof typeof generation.wire]
  if (declared === undefined || wire === undefined) return []
  const modality = declared.value.kind === 'media' ? declared.value.modality : null
  const field =
    wire.media?.frame !== undefined
      ? `${wire.field}.${wire.media.frame}`
      : wire.field === 'input_references' && modality !== null
        ? `${wire.field}.${REFERENCES[modality]}`
        : wire.field === 'content'
          ? `messages.${modality === null ? 'text' : 'input_audio'}`
          : wire.field
  return [
    ...[wire.within ?? [], ...(wire.alsoWithin === undefined ? [] : [wire.alsoWithin])].map(at =>
      [...at, field].join('.'),
    ),
    ...Object.keys(wire.sets ?? {}),
  ]
}

const wordsOf = (standing: Standing) =>
  'open' in standing ? null : 'no' in standing ? standing.no : standing.next

/** Whether a parameter can say a value the upstream lists. */
function says(
  rule: GenerationValueRule,
  map: Readonly<Record<string, string>> | undefined,
  value: string,
): boolean {
  if (rule.kind === 'choice') return rule.values.some(each => (map?.[each] ?? each) === value)
  const least = rule.kind === 'integer' ? Number(rule.min) : NaN
  return Number(value) >= least && rule.kind === 'integer' && Number(value) <= Number(rule.max)
}

type Bound = Readonly<{ min: number; max: number }>

/** The least and the most a rule takes, in what the upstream bounds: a number, a length or a count. */
function boundsOf(rule: GenerationValueRule): Bound | null {
  switch (rule.kind) {
    case 'integer':
    case 'decimal':
      return { min: Number(rule.min), max: Number(rule.max) }
    case 'text':
      return { min: Number(rule.minLength ?? 1), max: Number(rule.maxLength) }
    case 'pairs':
      return { min: 1, max: Number(rule.maxLength) }
    case 'media':
      return { min: 1, max: Number(rule.max) }
    default:
      return null
  }
}

const isWider = (
  own: Bound | null,
  { min = -Infinity, max = Infinity }: Readonly<{ min?: number; max?: number }>,
): boolean => own !== null && (own.min < min || own.max > max)

describe('what the upstream has, model by model, against what a record opens', () => {
  it('has a signature and a table for every record, and none beside', () => {
    const routes = MODELS.map(([model]) => model).toSorted()
    expect(Object.keys(SIGNATURES.models).toSorted()).toEqual(routes)
    expect(Object.keys(STANDINGS.models).toSorted()).toEqual(routes)
  })

  it.each(MODELS)('%s: every field of the signature stands somewhere, with a reason', model => {
    const { named, inputs, outputs, values } = standingOf(model)
    expect(Object.keys(inputs).toSorted()).toEqual([...new Set(named.inputs)].toSorted())
    expect(Object.keys(outputs).toSorted()).toEqual([...new Set(named.outputs)].toSorted())
    for (const standing of [inputs, outputs, values].flatMap(each => Object.values(each))) {
      const words = wordsOf(standing)
      expect(words === null || Object.hasOwn(STANDINGS.words, words), String(words)).toBe(true)
    }
  })

  it.each(MODELS)('%s: what the table calls open is what the record writes', (model, record) => {
    const { inputs } = standingOf(model)
    const open = Object.entries(inputs).flatMap(([field, standing]) =>
      'open' in standing && field !== 'model' ? [[field, standing.open] as const] : [],
    )
    const names = record.generation.parameters.map(({ name }) => name as string)
    for (const [field, by] of open) {
      const declared = by.filter(name => names.includes(name))
      expect(declared.length, `${field} by ${by.join(', ')}`).toBeGreaterThan(0)
      for (const name of declared) expect(writtenTo(record, name)).toContain(field)
    }
    for (const name of names)
      for (const field of writtenTo(record, name))
        expect(inputs[field], `${name} writes ${field}`).toMatchObject({
          open: expect.arrayContaining([name]) as unknown,
        })
  })

  it.each(MODELS)('%s: every value the upstream lists can be said, or stands', (model, record) => {
    const { signature, inputs, values } = standingOf(model)
    for (const [field, listed] of Object.entries(signature.values)) {
      const standing = need(inputs[field], field)
      if (!('open' in standing)) continue
      const rules = record.generation.parameters.filter(({ name }) => standing.open.includes(name))
      const unsaid = listed.filter(
        value =>
          !rules.some(({ name, value: rule }) =>
            says(rule, record.generation.wire[name]?.values, value),
          ),
      )
      expect(unsaid.map(value => `${field}=${value}`).toSorted()).toEqual(
        Object.keys(values)
          .filter(each => each.startsWith(`${field}=`))
          .toSorted(),
      )
    }
    for (const [field, count] of Object.entries(signature.counts ?? {})) {
      const rule = record.generation.parameters.find(({ name }) => name === field)?.value
      expect(rule?.kind === 'choice' && rule.values.length).toBe(count)
    }
  })

  it.each(MODELS)('%s: takes no more than the upstream does', (model, record) => {
    const { signature, inputs } = standingOf(model)
    const { ranges = {}, lengths = {}, items = {} } = signature
    const wider = [ranges, lengths, items].flatMap(each =>
      Object.entries(each).flatMap(([field, upstream]) => {
        const standing = need(inputs[field], field)
        if (!('open' in standing)) return []
        return record.generation.parameters
          .filter(({ name }) => standing.open.includes(name))
          .filter(({ value }) => isWider(boundsOf(value), upstream))
          .map(({ name }) => `${name} by ${field}`)
      }),
    )
    expect(wider).toEqual([])
  })

  it.each(MODELS)(
    '%s: asks for what the upstream asks for, or writes it itself',
    (model, record) => {
      const { signature, inputs } = standingOf(model)
      const { parameters, fixed = {} } = record.generation
      const loose = signature.required.filter(field => {
        const standing = need(inputs[field], field)
        const asked = parameters.some(
          ({ name, required }) => required && 'open' in standing && standing.open.includes(name),
        )
        return !asked && !Object.hasOwn(fixed, field)
      })
      expect(loose).toEqual([])
    },
  )

  it('names no more reasons than are used', () => {
    const used = new Set(
      MODELS.flatMap(([model]) => {
        const { inputs, outputs, values } = standingOf(model)
        return [inputs, outputs, values].flatMap(each => Object.values(each)).map(wordsOf)
      }),
    )
    expect(Object.keys(STANDINGS.words).filter(word => !used.has(word))).toEqual([])
  })
})
