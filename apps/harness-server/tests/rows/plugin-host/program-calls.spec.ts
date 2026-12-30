import type { Context } from '@deepseek-ai/cordis'
import type { BodyContract } from '@omne-harness/assets'
import { readJsonText } from '@omne-harness/json-text'
import { pluginBodyContract } from '@omne-harness/plugin-host-local'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { describe, expect, it } from 'vitest'
import { gatedCategoryContract } from '../../../src/entry/category-gates.ts'
import { tenantAssetSettingsKey } from '../../../src/rows/governance/tenant-settings-service.ts'
import {
  programCallsAllowed,
  withProgramCalls,
} from '../../../src/rows/plugin-host/program-calls.ts'
import { fixtureTenant } from '../../entry/support.ts'

const ITEM = 'tools.program-calls'
const tools = { point: 'tool.entry-sources', key: 'vault__', module: 'tools.js', export: 'tools' }
const note = { point: 'workspace.conventions', key: 'vault', data: { title: 't', says: 's' } }

function bodyOf(server: object) {
  const manifest = { schema: 1, name: 'vault', summary: 'A vault.', server }
  const read = readJsonText(JSON.stringify(manifest), {
    maxBytes: 65_536,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 256,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('not JSON')
  return read.value
}

const categories = { atPoint: () => undefined, lookup: () => undefined } as never
const contract = gatedCategoryContract(withProgramCalls(pluginBodyContract(categories)), {
  ...GUEST_TOOL_GATES,
  gates: [...GUEST_TOOL_GATES.gates],
}) as BodyContract
const itemsOf = async (server: object) =>
  (await contract.settings?.(bodyOf(server), { capabilityName: 'vault' }))?.items ?? []

describe('the setting that lets programs call the tools of a plugin', () => {
  it('is one more item of a plugin that brings tools, off by default, and of no other plugin', async () => {
    const items = await itemsOf({ members: [tools, note] })
    expect(items.map(({ id }) => id)).toEqual([ITEM, 'invoke'])
    expect(items[0]).toMatchObject({
      category: 'preference',
      presentation: { title: '许可程序调用它的工具', byPerson: true },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: false },
    })
    expect((await itemsOf({ members: [note] })).map(({ id }) => id)).toEqual(['invoke'])
  })

  it('stays beside the credentials the manifest declares, and a credential of its very name is not taken for it', async () => {
    const credential = (name: string) => ({
      members: [tools],
      outbound: {
        hosts: ['api.example'],
        credentials: [{ name, title: 'Key', header: 'x-key', format: '{}' }],
      },
    })
    expect((await itemsOf(credential('key'))).map(({ id }) => id)).toEqual(['key', ITEM, 'invoke'])
    await expect(itemsOf(credential(ITEM))).rejects.toThrow()
  })
})

describe('what the tenant said of it', () => {
  const tenant = fixtureTenant('a')
  const ordinary = (value: unknown) => ({ item: ITEM, kind: 'ordinary', effective: { value } })
  const allowed = (items: unknown) => {
    const asked: unknown[] = []
    const service = { items: async (query: unknown) => (asked.push(query), items) }
    const ctx = {
      get: (key: string) => (key === tenantAssetSettingsKey ? service : undefined),
    } as unknown as Context
    return programCallsAllowed(ctx, tenant, 'vault').then(answer => ({ answer, asked }))
  }

  it.each<[string, unknown, boolean]>([
    ['it is set to true', [ordinary({ kind: 'set', value: true })], true],
    ['it is set to false', [ordinary({ kind: 'set', value: false })], false],
    ['it is set to a text', [ordinary({ kind: 'set', value: 'true' })], false],
    ['nothing is set', [ordinary({ kind: 'absent' })], false],
    ['the settings cannot be read', 'unknown', false],
    ['the plugin has no such item, or is not held', [], false],
    ['another item is on', [{ ...ordinary({ kind: 'set', value: true }), item: 'key' }], false],
    ['a secret has its name', [{ item: ITEM, kind: 'secret' }], false],
  ])('is yes only when it is set to true: %s', async (_, items, expected) => {
    expect(await allowed(items)).toEqual({
      answer: expected,
      asked: [{ tenant, asset: { category: 'plugin', name: 'vault' } }],
    })
  })

  it('is no while the settings are not there', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    expect(await programCallsAllowed(ctx, tenant, 'vault')).toBe(false)
  })
})
