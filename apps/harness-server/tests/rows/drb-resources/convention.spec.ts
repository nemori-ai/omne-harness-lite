import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Asker } from '@omne-harness/drb-contract'
import { readJsonText } from '@omne-harness/json-text'
import {
  conventionName,
  instanceId,
  relativePath,
  type ConventionHere,
  type ConventionStanding,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import {
  conventionBrought,
  type ConventionSources,
} from '../../../src/rows/drb-resources/convention.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const ASKER: Asker = { tenant: drbTenantOf(fixtureTenant('a'))!, principal: 'work' }
const INSTANCE = instanceId('wsi_abcdefghjkmnpqrstvwxyz2345')!
const VAULT = conventionName('obsidian-vault')!
const SCHEMA = '{"type":"object","properties":{"note":{"type":"string"}}}'
const read = readJsonText(SCHEMA, {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
})
if (read.kind !== 'ok') throw new Error('not JSON')
const schema = read.value

const operation = {
  name: 'backlinks',
  says: 'Lists what links to a note.',
  tool: 'vault__backlinks',
  command: 'run',
  effect: 'internal',
  requires: [],
  paths: ['note'],
  fills: { instance: 'instance', directory: 'vault' },
} as const
const inEffect: ConventionStanding = {
  kind: 'in-effect',
  convention: VAULT,
  isThere: true,
  interpretation: { title: 'Obsidian 库', says: 's', operations: [operation] },
}

type Tool = Readonly<{ plugin?: string; command?: string; answers?: boolean; isOpen?: boolean }>
const entryOf = ({
  plugin = 'obsidian-vault',
  command = 'run',
  answers = true,
  isOpen = true,
}: Tool = {}) =>
  ({
    capability: { category: 'plugin', name: plugin },
    definition: {
      kind: 'commands',
      ...(isOpen && { programmable: true }),
      commands: [
        {
          name: command,
          parameters: { kind: 'declared', value: { schema } },
          ...(answers && { program: { kind: 'open', unless: [] } }),
        },
      ],
    },
  }) as never

const root = realpathSync(mkdtempSync(join(tmpdir(), 'drb-convention-')))
for (const path of ['docs/drafts', 'docs-old', 'notes/é'])
  mkdirSync(join(root, path), { recursive: true })

type Given = Readonly<{
  declared?: Readonly<Record<string, ConventionStanding>>
  tool?: Parameters<ConventionSources['tool']>[1] | Tool
  isPerson?: boolean
  interpreter?: string | null
  conventions?: ReturnType<ConventionSources['conventions']>
}>
function brought(directory: string, given: Given = {}) {
  const { declared = { docs: inEffect }, tool = {}, isPerson = false } = given
  const directories = Object.entries(declared).map(([path, standing]) => ({
    path: relativePath(path)!,
    writtenIn: 'shared',
    standing,
    stocked: null,
  })) as unknown as readonly ConventionHere[]
  const sources: ConventionSources = {
    conventions: () =>
      'conventions' in given
        ? given.conventions
        : {
            read: async () => ({
              kind: 'read',
              declared: { kind: 'read', directories, total: directories.length },
              proposed: [],
            }),
          },
    interpreterOf: () => (given.interpreter === undefined ? 'obsidian-vault' : given.interpreter),
    tool: async () => (typeof tool === 'string' ? tool : entryOf(tool)),
    isPerson: async () => isPerson,
  }
  const at = { workspace: 'wsp_00000000000000000000000001', instance: INSTANCE, root }
  return conventionBrought(sources)(ASKER, at, relativePath(directory)!)
}
const targetOf = async (given: Given) => (await brought('docs', given))?.operations[0]?.target

const PARAMETERS = JSON.parse(SCHEMA) as object

describe('the convention in effect where a DRB member is', () => {
  it.each([
    ['docs', true],
    ['docs/drafts', true],
    ['docs-old', false],
    ['.', false],
  ])('at %s, with docs declared, brings its operations: %s', async (directory, isThere) => {
    const found = await brought(directory)
    expect(found).toEqual(
      isThere
        ? {
            convention: VAULT,
            title: 'Obsidian 库',
            operations: [{ operation, target: { kind: 'open', parameters: PARAMETERS } }],
          }
        : null,
    )
  })

  it('is the nearest one, and none where the nearest is code or not in effect', async () => {
    const code: ConventionStanding = {
      ...inEffect,
      convention: conventionName('code')!,
      interpretation: { title: '代码', says: 's' },
    }
    const declared = { '.': inEffect, docs: code }
    expect(await brought('docs/drafts', { declared })).toBeNull()
    expect(await brought('notes', { declared })).not.toBeNull()
    const gone: ConventionStanding = { kind: 'not-installed', convention: VAULT, isThere: true }
    expect(await brought('docs', { declared: { docs: gone } })).toBeNull()
  })

  it.runIf(process.platform === 'darwin')(
    'is known by the directory on the disk, not by how workspace.json spells it',
    async () => {
      expect(await brought('docs', { declared: { DOCS: inEffect } })).not.toBeNull()
      const spelled = 'notes/e\u0301'
      expect(await brought('notes/é', { declared: { [spelled]: inEffect } })).not.toBeNull()
      expect(await brought('docs-old', { declared: { DOCS: inEffect } })).toBeNull()
    },
  )

  it.each<[string, Given]>([
    ['the conventions are not there', { conventions: undefined }],
    [
      'workspace.json cannot be read',
      {
        conventions: {
          read: async () =>
            ({
              kind: 'read',
              declared: { kind: 'unreadable', file: 'x', reason: 'y' },
              proposed: [],
            }) as never,
        },
      },
    ],
    [
      'the asker may not see the workspace',
      { conventions: { read: async () => ({ kind: 'not-permitted' }) } },
    ],
    ['no single plugin interprets it', { interpreter: null }],
  ])('is none while %s', async (_, given) => {
    expect(await brought('docs', given)).toBeNull()
  })
})

describe('the tool an operation names, as it stands for who asks', () => {
  it('that the tenant opened to programs is open', async () => {
    expect(await targetOf({})).toEqual({ kind: 'open', parameters: PARAMETERS })
  })

  it.each<[string, Given, RegExp]>([
    [
      'the tenant has not opened',
      { tool: { isOpen: false } },
      /not allowed\nA person allows them in the settings of the plugin obsidian-vault: 许可程序调用它的工具 \(tools\.program-calls\)\. Until then call vault__backlinks run yourself/u,
    ],
    [
      'its author does not say answers one value',
      { tool: { isOpen: false, answers: false } },
      /one whole value\nThe plugin has to write programmable: true/u,
    ],
    ['has no such command', { tool: { command: 'other' } }, /no command run/u],
    [
      'another plugin brings',
      { tool: { plugin: 'other' } },
      /no tool of the plugin obsidian-vault/u,
    ],
    ['is not there', { tool: 'its source does not list it' }, /not here now: its source does not/u],
  ])('that %s lacks a condition, and says which', async (_, given, told) => {
    const target = await targetOf(given)
    if (target?.kind !== 'missing') throw new Error('it is open')
    expect(`${target.condition}\n${target.next}`).toMatch(told)
  })

  it('is open to the person whatever is set for programs', async () => {
    for (const answers of [true, false])
      expect(await targetOf({ isPerson: true, tool: { isOpen: false, answers } })).toEqual({
        kind: 'open',
        parameters: PARAMETERS,
      })
  })
})
