// Resident bytes guard (C108): the resident pieces of the authoring surface
// (the two extension tool declarations as sent to the model and the "Skills kept at hand" blurbs) do not
// exceed their frozen baseline of 9 449 bytes; they and the prompts of the official agents carry no
// concrete point, port, UI part or category name.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createExtensionsAuthor, extensionsToolModule } from '@omne-harness/assets-tools'
import { readJsonText } from '@omne-harness/json-text'
import { OFFICIAL_SKILLS as PLUGIN_SKILLS } from '@omne-harness/plugin-host-local'
import { createExtensionPointsAuthor, extensionPointsToolModule } from '@omne-harness/plugin-tools'
import { OFFICIAL_SKILLS as DRB_SKILLS } from '@omne-harness/drb-tools'
import { OFFICIAL_SKILLS as NOTIFICATION_SKILLS } from '@omne-harness/notification-tools'
import { OFFICIAL_SKILLS as SKILL_SKILLS } from '@omne-harness/skill-host-local'
import { commandMenu } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { deriveDefinition } from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'

const BASELINE = {
  extensionPointsTool: 1855,
  extensionsTool: 4093,
  total: 9449,
} as const
const PACKAGES = join(import.meta.dirname, '../../../../packages')

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf8')

function pyJson(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  )
    return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(pyJson).join(', ')}]`
  const entries = Object.entries(value as Record<string, unknown>).map(
    ([k, v]) => `${JSON.stringify(k)}: ${pyJson(v)}`,
  )
  return `{${entries.join(', ')}}`
}

function jsonValue(raw: unknown) {
  const parsed = readJsonText(JSON.stringify(raw), {
    maxBytes: 65536,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 64,
    maxStringLength: 16384,
    maxNumberLength: 32,
  })
  if (parsed.kind !== 'ok') throw new Error('json')
  return parsed.value
}

function wireToolBytes(
  name: string,
  created: ReturnType<typeof createExtensionsAuthor>,
  adoption: typeof extensionsToolModule.executor,
): { bytes: number; text: string } {
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const reg = readToolRegistration(created.ok)
  if (reg?.kind !== 'commands') throw new Error('commands')
  const def = deriveDefinition(
    { asset: { name, adoption }, requiredCapabilities: [] },
    created.ok.facts,
  )
  if (def.kind !== 'commands') throw new Error('commands')
  const description = `${def.description}\n\n${commandMenu(def)}`
  const wire = {
    description,
    name,
    parameters: {
      additionalProperties: false,
      properties: {
        command: { enum: def.commands.map(c => c.name), type: 'string' },
        params: { type: 'object' },
      },
      required: ['command'],
      type: 'object',
    },
    type: 'function',
  }
  return { bytes: utf8Bytes(pyJson(wire)), text: `${description}\n${def.guide}` }
}

function skillDescription(directory: string): string {
  const md = readFileSync(join(directory, 'SKILL.md'), 'utf8')
  const match = /^---\n[\s\S]*?^description:\s*(.+)$/mu.exec(md)
  if (!match?.[1]) throw new Error(`no description in ${directory}`)
  return match[1].trim()
}

it('keeps resident authoring text at or below the frozen total, and free of concrete entry names (C108)', () => {
  const ep = wireToolBytes(
    'OmneExtensionPoints',
    createExtensionPointsAuthor(jsonValue({ resultMaxBytes: 131072 })),
    extensionPointsToolModule.executor,
  )
  const ex = wireToolBytes(
    'OmneExtensions',
    createExtensionsAuthor(jsonValue({ resultMaxBytes: 131072 })),
    extensionsToolModule.executor,
  )
  // general-purpose keeps every official skill at hand.
  const skillsBlock = [
    '## Skills kept at hand',
    'Each line is a skill: its name, then what it is for. Read one with Skills read before you use it.',
    ...[...SKILL_SKILLS, ...PLUGIN_SKILLS, ...DRB_SKILLS, ...NOTIFICATION_SKILLS].map(
      ({ name, directory }) => `- ${name}: ${skillDescription(directory)}`,
    ),
  ].join('\n')
  const bytes = { points: ep.bytes, extensions: ex.bytes, skills: utf8Bytes(skillsBlock) }

  expect(ep.bytes).toBeLessThanOrEqual(BASELINE.extensionPointsTool)
  expect(ex.bytes).toBeLessThanOrEqual(BASELINE.extensionsTool)
  expect(ep.bytes + ex.bytes + bytes.skills, JSON.stringify(bytes)).toBeLessThanOrEqual(
    BASELINE.total,
  )

  const prompts = ['general-purpose', 'coding'].map(name =>
    readFileSync(
      join(PACKAGES, 'official-agents/official-agents/agents', name, 'AGENT.md'),
      'utf8',
    ),
  )
  for (const forbidden of [
    'shell.pages',
    'access.protocols',
    'notification.sources',
    'tool.entry-sources',
    'PageColumn',
    'ports.observe',
  ])
    for (const text of [...prompts, ep.text, ex.text]) expect(text).not.toContain(forbidden)
})
