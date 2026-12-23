import { readJsonText } from '@omne-harness/json-text'
import { createModelsAuthor, modelsToolModule } from '@omne-harness/model-tools'
import { deriveDefinition } from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'
import { modelsCourses } from '../../../src/rows/model-tools/course.ts'

const LIMITS = {
  maxBytes: 256,
  maxDepth: 4,
  maxItems: 8,
  maxMembers: 8,
  maxStringLength: 64,
  maxNumberLength: 16,
}

function modelsNamed(name: string) {
  const construction = readJsonText('{"resultMaxBytes":4096}', LIMITS)
  if (construction.kind !== 'ok') throw new Error('construction')
  const author = createModelsAuthor(construction.value)
  if ('failure' in author) throw new Error(author.failure.reason)
  return deriveDefinition(
    { asset: { name, adoption: modelsToolModule.executor }, requiredCapabilities: [] },
    author.ok.facts,
  )
}

type Profiles = NonNullable<ReturnType<Parameters<typeof modelsCourses>[0]>>
type Settings = Record<string, unknown>
const ON: Settings = { batchFirst: true, batchWaitMs: 600_000 }
const access = { principal: 'p', tenant: 't' } as never

/** The course of one call, with the profiles as told; what they were asked is kept. */
async function settled(
  call: unknown,
  given: Readonly<{ name?: string; settings?: Settings; read?: object | null }> = {},
) {
  const asked: unknown[] = []
  const profiles = {
    resolve: async (input: unknown) => {
      asked.push(input)
      if (given.read === undefined) throw new Error('profiles are not read')
      return given.read
    },
  } as unknown as Profiles
  const courses = modelsCourses(() => (given.read === null ? undefined : profiles))
  const course = await courses(
    {
      definition: modelsNamed(given.name ?? 'Models'),
      effectiveArguments: JSON.stringify(call),
      settings: new Map(Object.entries(given.settings ?? {})),
    },
    access,
  )
  return { course, asked }
}

const chat = { command: 'chat', intent: 'ask', params: { model: 'lab/m', prompt: 'Which?' } }
const ask = { state: 's', questions: { holds: { type: 'noul' } } }
const decide = { command: 'decide', intent: 'judge', params: { model: 'lab/d', ask } }
const resolved = (definition: object) => ({ ok: { kind: 'resolved', profile: { definition } } })

it('says of a question to a model how it goes out, and keeps nothing for a normal request', async () => {
  expect(await settled(chat)).toEqual({
    course: { note: 'Models chat asks lab/m with a normal request.' },
    asked: [],
  })
  expect((await settled(decide, { settings: ON })).course).toEqual({
    note: 'Models decide asks lab/d with a normal request.',
  })
})

it('keeps the batch wait with a chat to a model its provider offers in batches, and says the same course', async () => {
  const { course, asked } = await settled(chat, {
    settings: ON,
    read: resolved({ kind: 'llm', batch: true }),
  })
  expect(course?.course).toBe('{"batchWaitMs":600000}')
  expect(course?.note).toContain("through the provider's batch interface first")
  expect(course?.note).toContain('within 10 minutes')
  expect(asked).toMatchObject([
    { principal: 'p', tenant: 't', route: 'lab/m', required: { kind: 'llm' } },
  ])
})

it('goes the normal way to a model that is not offered in batches, and says why', async () => {
  const read = resolved({ kind: 'llm' })
  expect((await settled(chat, { settings: ON, read })).course).toEqual({
    note: 'Models chat asks lab/m with a normal request: the tenant prefers the batch interface, but this model is not offered through it.',
  })
})

it.each([
  ['is not there', { ok: { kind: 'absent', reason: 'unknown-name' } }],
  ['cannot be read', { failure: { kind: 'unavailable' } }],
  ['has profiles that throw', undefined],
  ['has no profiles here', null],
])('claims nothing of a model that %s, and goes the normal way', async (_what, read) => {
  const { course } = await settled(chat, { settings: ON, ...(read === undefined ? {} : { read }) })
  expect(course).toEqual({ note: 'Models chat asks lab/m with a normal request.' })
})

it.each([
  ['a query', { command: 'search', params: {} }],
  ['a generation', { command: 'generate', intent: 'draw', params: { model: 'm', parameters: {} } }],
  ['a question it refuses', { command: 'chat', intent: 'ask', params: { prompt: 'no model' } }],
  ['a call without its intent', { command: 'chat', params: { model: 'm', prompt: 'hi' } }],
])('settles nothing of %s', async (_what, call) => {
  expect((await settled(call, { settings: ON })).course).toBeUndefined()
})

it('settles nothing of a call of another tool', async () => {
  expect((await settled(chat, { name: 'Asker', settings: ON })).course).toBeUndefined()
})
