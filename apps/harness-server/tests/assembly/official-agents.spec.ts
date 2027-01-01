import { Context } from '@deepseek-ai/cordis'
import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_LOOPS } from '@omne-harness/agent'
import { definitionContributions, definitionSourceOf } from '@omne-harness/agent-context'
import {
  LOOP_DEFINITION_CATALOG,
  definitionLoopStanding,
  loopFit,
  loopGraphNeeds,
  withLoopFacts,
} from '@omne-harness/agent-contract'
import { officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { assembleSystemPrompt } from '@omne-harness/request-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { AgentAdoptionsImpl } from '../../src/rows/agent-adoptions/services.ts'
import { holding, officialLayer, readingOf } from '../rows/adoptions/definitions.ts'
import {
  definitionsByPlugin,
  releasedAdoptions,
  releasedDefinitions,
  releasedToolNames,
} from '../rows/adoptions/released.ts'
import { TENANT_A } from '../rows/storage/fixtures/tree.ts'

const tools = releasedToolNames.map(name => ({ category: 'tool', name }))
const released = [...(await releasedDefinitions()), ...officialLayer([], tools)]
const reading = readingOf([], {
  config: releasedAdoptions,
  official: () => released,
  others: [],
  layers: async () => holding([]),
})
const access = { principal: 'tester', tenant: TENANT_A }

async function agentOf(name: string) {
  const read = await reading.named({ tenant: TENANT_A }, name)
  if (read.kind !== 'found') throw new Error(JSON.stringify(read))
  return {
    ...read,
    text: (read.side.definition.instructions ?? []).map(each => each.text).join('\n'),
  }
}

async function mastersAmong(names: readonly string[]): Promise<readonly string[]> {
  const read = await Promise.all(names.map(agentOf))
  return names.filter((_, at) => read[at]?.side.definition.type === 'master')
}

const MASTERS = await mastersAmong(
  definitionsByPlugin.flatMap(({ definitions }) => definitions.map(({ name }) => name)),
)

it('every agent a person can start with is brought by a Plugin of its own name, which brings no other', async () => {
  const brought = await Promise.all(
    definitionsByPlugin.map(async ({ plugin, definitions }) => ({
      plugin,
      masters: await mastersAmong(definitions.map(({ name }) => name)),
    })),
  )
  for (const { plugin, masters } of brought)
    expect(masters, plugin).toEqual(masters.length === 0 ? [] : [plugin])
  const group = readdirSync(new URL('../../../../packages/official-plugins/', import.meta.url))
  const members = group.filter(name => name.endsWith('-plugin'))
  expect(MASTERS.map(name => `${name}-plugin`).toSorted()).toEqual(members.toSorted())
})

describe.each(MASTERS)('the official agent %s', name => {
  it('is one a person can start with, on a model of its own', async () => {
    const { side, entry } = await agentOf(name)
    expect(side.definition.type).toBe('master')
    expect(entry.initialModelSelection?.name).toBe(side.definition.defaultModel?.name)
  })

  it('names no model vendor in its prompt and marks its guardrails', async () => {
    const { text } = await agentOf(name)
    for (const forbidden of ['Claude', 'Anthropic', 'OpenAI', 'GPT', 'Gemini', 'Codex'])
      expect(text, forbidden).not.toContain(forbidden)
    expect(text).toMatch(/Guardrail/u)
    expect(text).not.toContain('{{')
  })

  it('leaves out of a call only parts that its prompt has, and no guardrail with them', async () => {
    const { side, text } = await agentOf(name)
    const parts = text.split(/^# /mu)
    const notInCalls = (side.definition.instructions ?? []).flatMap(each => each.notInCalls ?? [])
    expect(notInCalls.length).toBeGreaterThan(0)
    for (const heading of notInCalls) {
      const under = parts.filter(part => part.startsWith(`${heading}\n`))
      expect(under, heading).toHaveLength(1)
      expect(under[0], heading).not.toContain('Guardrail:')
    }
  })

  it('fits every loop the release brings, a call among them, and one that calls any official tool', async () => {
    const { side } = await agentOf(name)
    const written = definitionLoopStanding({ ...side.definition, references: side.references })
    const any = { kind: 'any' } as const
    const given = { found: releasedToolNames, definitions: any, modelKinds: any, workflows: any }
    const standing = withLoopFacts(written, given)
    for (const { name: loop, definition } of OFFICIAL_LOOPS) {
      const needs = loopGraphNeeds(definition.graph, LOOP_DEFINITION_CATALOG)
      expect(loopFit(loop, needs, standing), loop).toEqual({ fits: true })
    }
    const needs = { tools: releasedToolNames, definitions: [], modelKinds: [], workflows: [] }
    expect(loopFit('calls-them-all', needs, standing)).toEqual({ fits: true })
  })

  it('is resolved by its adoption, and by no adoption a digit off', async () => {
    const { entry, side } = await agentOf(name)
    const face = new AgentAdoptionsImpl(new Context(), reading)
    const resolved = await face.resolve({ ...access, adoption: entry.candidate })
    expect('ok' in resolved && resolved.ok.definition).toEqual({
      ...side.definition,
      references: side.references,
    })
    const wrong = { ...entry.candidate, digest: `${entry.candidate.digest}0` }
    expect(await face.resolve({ ...access, adoption: wrong })).toMatchObject({
      failure: { kind: 'invalid', field: 'adoption' },
    })
  })

  it('gives its prompt whole as the start of the system prompt', async () => {
    const { entry, side, text } = await agentOf(name)
    const face = new AgentAdoptionsImpl(new Context(), reading)
    const read = await definitionSourceOf(face)({ access, definition: entry.candidate })
    if (read.kind !== 'value' || read.value === null)
      throw new Error(`expected sections, got ${JSON.stringify(read)}`)
    const decoded = decodeScopeRef({ ref: 'scope:official-agents-spec' })
    if (!('ok' in decoded)) throw new Error('fixture scope')
    const scope = decoded.ok
    const rendered = assembleSystemPrompt(
      definitionContributions(entry.candidate, scope, read.value),
      { scope, definition: JSON.stringify(entry.candidate), workspace: null, keys: {} },
    )
    if (rendered.kind !== 'rendered') throw new Error(rendered.reason)
    const [block] = rendered.blocks
    expect(block?.kind === 'text' ? block.text : '').toBe(text)
    expect(rendered.sections.map(section => section.name)).toEqual(
      (side.definition.instructions ?? []).map(section => `definition/${section.id}`),
    )
  })
})

it('they guard secrets by the same words, and in every case', async () => {
  const guarding = await Promise.all(
    MASTERS.map(async name =>
      (await agentOf(name)).text.split('\n').filter(line => /\bsecrets?\b/iu.test(line)),
    ),
  )
  for (const lines of guarding) expect(lines).toEqual(guarding[0])
  expect(guarding[0]).toHaveLength(4)
  for (const line of guarding[0]!) expect(line).toMatch(/^- Guardrail: /u)
})

it('coding starts on a model an official profile gives', async () => {
  const { entry } = await agentOf('coding')
  const models = officialAnthropicProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: '0'.repeat(64) },
    compactionTriggerPercent: '80',
  }).flatMap(definition => definition.suppliers.map(supplier => supplier.model))
  expect(models).toContain(entry.initialModelSelection?.name)
})

it('the release starts a session in co-work, with an action that would need the person looked at first', () => {
  expect(releasedAdoptions.runtime.modes).toMatchObject({
    permission: 'auto_permission',
    collaboration: 'co-work',
  })
})

it('the default of the release is one a person can start with', async () => {
  const { side } = await agentOf(releasedAdoptions.defaultDefinition ?? '')
  expect(side.definition.type).toBe('master')
})
