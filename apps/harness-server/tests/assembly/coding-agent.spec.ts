import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  INSTRUCTION_LIMITS,
  judgeAgentDefinition,
  type AgentDefinition,
} from '@omne-harness/agent-contract'
import { definitionContributions, definitionSourceOf } from '@omne-harness/agent-context'
import { officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { assembleSystemPrompt } from '@omne-harness/request-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { contentDigest } from '../../src/rows/agent-adoptions/definition-mappings.ts'
import { agentAdoptionsConfig } from '../../src/rows/agent-adoptions/config.ts'
import { AgentAdoptionsImpl } from '../../src/rows/agent-adoptions/services.ts'
import { buildTable } from '../../src/rows/agent-adoptions/table.ts'
import { tableReading } from '../../src/rows/agent-adoptions/held-definitions.ts'
import { TENANT_A } from '../rows/storage/fixtures/tree.ts'

type Distribution = Readonly<{ rows: readonly Readonly<{ id: string; config: unknown }>[] }>

const distribution = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../config/serve.distribution.json'), 'utf8'),
) as Distribution
const row = distribution.rows.find(item => item.id === 'agent-adoptions')
if (row === undefined) throw new Error('the release has no agent-adoptions row')
const config = agentAdoptionsConfig.parse(row.config)
const entry = config.mappings.find(item => item.name === 'coding')
if (entry === undefined) throw new Error('the release has no coding entry')
const configured = entry.definition as AgentDefinition
const instructions = configured.instructions ?? []
const fullText = instructions.map(section => section.text).join('\n')

const access = { principal: 'tester', tenant: TENANT_A }

async function adoptionsFace() {
  const table = await buildTable(config)
  return new AgentAdoptionsImpl(new Context(), table, tableReading(table))
}

describe('the coding entry of the release mapping', () => {
  it('is a legal definition: the release tools resident, the model attribute, its ordered sections, no extension', async () => {
    const table = await buildTable(config)
    expect(table.mappings.byName('coding')?.candidate).toEqual(entry.candidate)
    const judged = await judgeAgentDefinition(entry.definition)
    expect(judged.kind).toBe('accepted')
    expect(configured.references).toEqual([
      { capability: { category: 'tool', name: 'Files' }, resident: true },
      { capability: { category: 'tool', name: 'Shell' }, resident: true },
      { capability: { category: 'tool', name: 'Tools' }, resident: true },
      { capability: { category: 'tool', name: 'TodoItems' }, resident: true },
      { capability: { category: 'tool', name: 'BkgToolCalls' }, resident: true },
      { capability: { category: 'tool', name: 'Ask' }, resident: true },
      { capability: { category: 'tool', name: 'Web' }, resident: true },
      { capability: { category: 'tool', name: 'Calendar' }, resident: true },
      { capability: { category: 'tool', name: 'Schedules' }, resident: true },
      { capability: { category: 'tool', name: 'Notifications' }, resident: true },
      { capability: { category: 'tool', name: 'DRB' }, resident: true },
      { capability: { category: 'tool', name: 'Canvas' }, resident: true },
      { capability: { category: 'tool', name: 'Sessions' }, resident: true },
      { capability: { category: 'tool', name: 'Agents' }, resident: true },
      { capability: { category: 'tool', name: 'DynamicWorkflow' }, resident: true },
      { capability: { category: 'tool', name: 'Models' }, resident: true },
      { capability: { category: 'tool', name: 'Goal' }, resident: true },
      { capability: { category: 'tool', name: 'SwitchWorkspace' }, resident: true },
      { capability: { category: 'tool', name: 'OmneExtensionPoints' }, resident: true },
      { capability: { category: 'tool', name: 'OmneExtensions' }, resident: true },
      { capability: { category: 'tool', name: 'Screen' }, resident: true },
      { capability: { category: 'tool', name: 'Browser' }, resident: true },
      { capability: { category: 'tool', name: 'Computer' }, resident: true },
      { capability: { category: 'tool', name: 'AppView' }, resident: true },
      { capability: { category: 'tool', name: 'Skills' }, resident: true },
      { capability: { category: 'tool', name: 'Code' }, resident: true },
      { capability: { category: 'tool', name: 'Loops' }, resident: false },
      { capability: { category: 'tool', name: 'Usage' }, resident: false },
      { capability: { category: 'skill', name: 'skill-authoring' }, resident: true },
      { capability: { category: 'skill', name: 'extending-the-app' }, resident: true },
      { capability: { category: 'skill', name: 'connect-service' }, resident: true },
      { capability: { category: 'skill', name: 'connect-source' }, resident: true },
      { capability: { category: 'skill', name: 'watch-and-report' }, resident: true },
    ])
    expect(configured.attributes).toEqual([{ item: 'model' }])
    expect(instructions.map(section => section.id)).toEqual([
      'role',
      'trust',
      'autonomy',
      'method',
      'tools',
      'file-delivery',
      'extensions',
      'agents',
      'reporting',
      'safety',
      'git',
      'communication',
      'environment',
    ])
    expect(entry.extensions).toEqual([])
    expect(entry.requiredIdentities).toEqual([])
  })

  it('says nothing of a tool a row brings: the tool describes itself, and the prompt holds without the row', () => {
    for (const section of instructions) expect(section.text).not.toMatch(/SwitchWorkspace/u)
  })

  it('the adoption digest is the content digest of the definition, prompt included', () => {
    expect(entry.candidate.digest).toBe(contentDigest(entry.definition))
  })

  it('a prompt that differs by one character has another digest, so the adoption would not match', () => {
    const [first, ...rest] = instructions
    if (first === undefined) throw new Error('no sections')
    const changed = {
      ...entry.definition,
      instructions: [{ ...first, text: `${first.text}.` }, ...rest],
    }
    expect(contentDigest(changed)).not.toBe(entry.candidate.digest)
    expect(contentDigest(JSON.parse(JSON.stringify(entry.definition)))).toBe(entry.candidate.digest)
  })

  it('the initial model route names an official Anthropic profile (anthropic/claude-sonnet-5.6)', () => {
    expect(entry.initialModelSelection?.name).toBe('anthropic/claude-sonnet-5.6')
    const routes = officialAnthropicProfiles({
      retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: '0'.repeat(64) },
      compactionTriggerPercent: '80',
    }).flatMap(definition => definition.suppliers.map(supplier => supplier.model))
    expect(routes).toContain(entry.initialModelSelection?.name)
    expect(entry.initialModelSelection?.basis.digest).toBe(
      contentDigest({ name: entry.initialModelSelection?.name }),
    )
  })

  it('every mapped definition of the release carries an initial model selection', () => {
    expect(config.mappings.length).toBeGreaterThan(0)
    for (const mapping of config.mappings)
      expect(mapping.initialModelSelection?.name, mapping.name).toBeTruthy()
  })

  it('the prompt names no model vendor, the resident tools, and carries the guardrails and the state words', () => {
    for (const forbidden of ['Claude', 'Anthropic', 'OpenAI', 'GPT', 'Gemini', 'Codex'])
      expect(fullText, forbidden).not.toContain(forbidden)
    for (const word of ['Verified', 'Partly verified', 'Not verified', 'Failed'])
      expect(fullText).toContain(word)
    for (const word of ['已验证', '部分验证', '未验证', '失败']) expect(fullText).toContain(word)
    expect(fullText).toContain(
      'You have fifteen resident command tools: Files, Shell, Tools, TodoItems, BkgToolCalls, Ask, Web, Calendar, Schedules, Notifications, DRB, Canvas, Sessions, Agents and Skills.',
    )
    expect(fullText).toContain('## BkgToolCalls')
    // Code comes with a row, so the prompt names it only as a condition: the sentence holds without the row.
    expect(fullText).toContain(
      'With Code among your tools, use one program when a step repeats over many items, calls feed each other or a result is large.',
    )
    expect(fullText).not.toContain('## Code')
    const extending = instructions.find(section => section.id === 'extensions')?.text ?? ''
    for (const word of [
      'OmneExtensionPoints',
      'OmneExtensions',
      'Files',
      'impact',
      'disable',
      'Tools search',
    ])
      expect(extending, word).toContain(word)
    for (const named of ['shell.', 'plugin', 'skill.', 'session.'])
      expect(extending, named).not.toContain(named)
    expect(fullText).toContain('Do not poll: you are woken when a background call ends.')
    expect(fullText).toContain('## Web')
    expect(fullText).toContain('selected search configuration')
    expect(fullText).toContain('external data')
    expect(fullText.match(/Guardrail:/gu)).toHaveLength(6)
    expect(fullText).not.toContain('{{')
    for (const section of instructions)
      expect(Buffer.byteLength(section.text, 'utf8')).toBeLessThanOrEqual(
        INSTRUCTION_LIMITS.maxSectionBytes,
      )
  })

  it('tells the model to read how far its files reach from the working directory block, holds no value of the rule, and does not call the directory an authorized workspace', () => {
    const environment = instructions.find(section => section.id === 'environment')?.text ?? ''
    expect(environment).toContain('session.working-directory')
    for (const field of [
      '"files.read"',
      '"files.write"',
      '"unusable"',
      '"drb"',
      '"places"',
      '"main"',
    ])
      expect(environment).toContain(field)
    expect(environment).toContain('A side that is not there has no limit')
    // The rule's values live in the block, not in the prompt.
    expect(environment).not.toContain('nothing limits the paths')
    expect(environment).not.toContain('setting for files outside the workspace')
    expect(environment).toContain(
      'Do not tell the user that a path is out of reach before a call has refused it.',
    )
    expect(fullText).not.toContain('one workspace that the harness authorized')
  })

  it('the adoption face resolves the candidate to the definition with its instructions, and a digest off by one is invalid', async () => {
    const face = await adoptionsFace()
    const resolved = await face.resolve({ ...access, adoption: entry.candidate })
    expect('ok' in resolved && resolved.ok.definition).toEqual(configured)
    const wrong = await face.resolve({
      ...access,
      adoption: {
        ...entry.candidate,
        digest: `${entry.candidate.digest.slice(0, -1)}${entry.candidate.digest.endsWith('0') ? '1' : '0'}`,
      },
    })
    expect(wrong).toMatchObject({ failure: { kind: 'invalid', field: 'adoption' } })
  })

  it('agent-context over the real adoption face assembles a system prompt that starts with the first section of v2', async () => {
    const face = await adoptionsFace()
    const read = await definitionSourceOf(face)({ access, definition: entry.candidate })
    if (read.kind !== 'value' || read.value === null)
      throw new Error(`expected sections, got ${JSON.stringify(read)}`)
    const decoded = decodeScopeRef({ ref: 'scope:coding-agent-spec' })
    if (!('ok' in decoded)) throw new Error('fixture scope')
    const scope = decoded.ok
    const set = definitionContributions(entry.candidate, scope, read.value)
    const rendered = assembleSystemPrompt(set, {
      scope,
      definition: JSON.stringify(entry.candidate),
      workspace: null,
      keys: {},
    })
    if (rendered.kind !== 'rendered') throw new Error(rendered.reason)
    const [block] = rendered.blocks
    const text = block?.kind === 'text' ? block.text : ''
    const first = instructions[0]?.text ?? ''
    expect(first.startsWith('# Role and goal\n\nYou are the coding agent of OMNE Harness.')).toBe(
      true,
    )
    expect(text.startsWith(first)).toBe(true)
    expect(text).toBe(fullText)
    expect(rendered.sections.map(section => section.name)).toEqual(
      instructions.map(section => `definition/${section.id}`),
    )
  })

  it('the assistant entry still carries no prompt: the adoption face gives a definition without instructions', async () => {
    const assistant = config.mappings.find(item => item.name === 'assistant')
    if (assistant === undefined) throw new Error('the release has no assistant entry')
    const face = await adoptionsFace()
    const read = await definitionSourceOf(face)({ access, definition: assistant.candidate })
    expect(read).toEqual({ kind: 'value', value: null })
  })
})

describe('the permission mode of the coding entry', () => {
  it('skips the inquiry for an action that still needs a decision', () => {
    expect(entry.modes.permission).toBe('bypass-permissions')
    expect(entry.modes.collaboration).toBe('co-work')
  })
})
