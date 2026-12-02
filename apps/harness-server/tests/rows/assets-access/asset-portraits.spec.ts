import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AssetPortraitView } from '@omne-harness/assets-protocol'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf, type ProtocolClients } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { COUNT_PY, WORDCOUNT } from '../../self-extension/support.ts'

type Assets = ProtocolClients['assets']

type Reference = Readonly<{ capability: { category: string; name: string }; resident?: boolean }>
type Mapping = Readonly<{
  name: string
  definition: { instructions?: { text: string }[]; references: Reference[] }
}>
const release = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../config/serve.distribution.json'), 'utf8'),
) as { rows: { id: string; config: { mappings: Mapping[] } }[] }
const codingDefinition = (
  release.rows.find(row => row.id === 'agent-adoptions')?.config.mappings ?? []
).find(mapping => mapping.name === 'coding')?.definition
const codingSections = codingDefinition?.instructions
const residentOf = (category: string) =>
  (codingDefinition?.references ?? [])
    .filter(one => one.resident === true && one.capability.category === category)
    .map(one => one.capability.name)

async function portraitOf(
  assets: Assets,
  tenant: ReturnType<typeof tenantOf>,
  category: string,
  name: string,
): Promise<AssetPortraitView> {
  const answer = await assets['describe-asset-portrait']({ tenant, category, name })
  if (answer.outcome !== 'succeeded' || answer.body.portrait === null)
    throw new Error(`${category}/${name}: ${answer.outcome}`)
  return answer.body.portrait
}

const sectionIds = (portrait: AssetPortraitView) => portrait.sections.map(section => section.id)

/** Publishes a directory of a few small files through assets/v1, one part per file. */
async function publishDirectory(
  assets: Assets,
  tenant: ReturnType<typeof tenantOf>,
  category: string,
  name: string,
  files: Readonly<Record<string, string>>,
) {
  const encoded = Object.entries(files).map(([path, text]) => ({
    path,
    bytes: new TextEncoder().encode(text),
  }))
  const operation = `publish-${name}`
  const manifest = encoded.map(({ path, bytes }) => ({ path, bytes: bytes.length }))
  const begun = await assets['begin-asset-upload']({ tenant, operation, category, name, manifest })
  if (begun.outcome !== 'succeeded') throw new Error(`begin: ${begun.outcome}`)
  for (const { path, bytes } of encoded) {
    const sent = await assets['append-asset-upload']({
      tenant,
      upload: operation,
      path,
      offset: 0,
      bytes,
    })
    if (sent.outcome !== 'succeeded') throw new Error(`append ${path}: ${sent.outcome}`)
  }
  const committed = await assets['commit-asset-upload']({ tenant, upload: operation })
  if (committed.outcome !== 'succeeded') throw new Error(`commit: ${committed.outcome}`)
}

describe('assets/v1 draws the portrait of a held asset on the release tree', () => {
  it(
    'a release tool, one the tenant publishes and the release coding definition: their sections, who carries a tool resident, what coding carries each round, no run details, and nothing for a tenant the login does not act for',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await settledSession(tree, 'hello')
        const assets = tree.clients.assets
        const tenant = tenantOf(savedTenant(tree.home))

        const shell = await portraitOf(assets, tenant, 'tool', 'Shell')
        expect(shell.lead?.caption).toBe('给模型的说明')
        expect(sectionIds(shell)).toEqual(['overview', 'commands', 'agent'])
        const overview = shell.sections[0]!.blocks[0]
        if (overview?.kind !== 'facts') throw new Error('facts')
        expect(overview.facts[0]).toMatchObject({
          name: '常驻在',
          value: expect.arrayContaining([
            { kind: 'asset', category: 'AgentDefinition', name: 'coding', state: { kind: 'held' } },
          ]),
        })

        const coding = await portraitOf(assets, tenant, 'AgentDefinition', 'coding')
        expect(coding.lead?.text.text).toContain('A coding agent with the full tool set')
        expect(sectionIds(coding)).toEqual(['round', 'recipe', 'seen', 'agent'])
        const recipe = coding.sections[1]!.blocks.find(block => block.kind === 'facts')
        if (recipe?.kind !== 'facts') throw new Error('recipe')
        const held = { kind: 'held' }
        expect(recipe.facts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              value: expect.arrayContaining([
                { kind: 'asset', category: 'tool', name: 'Shell', state: held },
              ]),
            }),
            expect.objectContaining({
              value: residentOf('skill').map(name => ({
                kind: 'asset',
                category: 'skill',
                name,
                state: held,
              })),
            }),
            {
              name: '引用了但不常驻',
              value: [
                { kind: 'asset', category: 'tool', name: 'Models', state: held },
                { kind: 'asset', category: 'tool', name: 'Loops', state: held },
              ],
            },
          ]),
        )
        const [prompt, bars] = coding.sections[3]!.blocks
        if (prompt?.kind !== 'footprint' || bars?.kind !== 'bars') throw new Error('agent')
        const system = prompt.texts[0]!.text
        const sections = (codingSections ?? []).map(section => section.text).join('\n')
        expect(sections.startsWith('# Role and goal')).toBe(true)
        expect(system.startsWith(`${sections}\n## Skills kept at hand\n`)).toBe(true)
        expect(system).toContain('\n- skill-authoring: ')
        expect(system.indexOf('- skill-authoring')).toBeLessThan(
          system.indexOf('- extending-the-app'),
        )
        expect(residentOf('skill')).toEqual(expect.arrayContaining(['skill-authoring']))
        expect(bars.bars).toHaveLength(residentOf('tool').length)
        const target = coding.sections[2]!.blocks[0]
        if (target?.kind !== 'footprint') throw new Error('seen')
        expect(JSON.parse(target.texts[0]!.text)).toMatchObject({
          agent: 'coding',
          type: 'master',
          modes: ['spawn', 'delegate', 'handoff'],
        })

        const other = tenantOf(
          JSON.stringify({
            organization: 'org_00000000000000000000000000',
            account: 'acc_00000000000000000000000000',
          }),
        )
        expect(
          await assets['describe-asset-portrait']({
            tenant: other,
            category: 'tool',
            name: 'Shell',
          }),
        ).toEqual({ outcome: 'denied' })

        await publishDirectory(assets, tenant, 'tool', 'wordcount', {
          'tool.json': JSON.stringify(WORDCOUNT),
          'count.py': COUNT_PY,
        })
        const wordcount = await portraitOf(assets, tenant, 'tool', 'wordcount')
        expect(wordcount.lead?.text.text).toContain('Count the words of a text')
        expect(sectionIds(wordcount)).toEqual(['overview', 'commands', 'agent'])
        const written = JSON.stringify(wordcount)
        expect(written).not.toContain('python3')
        expect(written).not.toContain('count.py')

        const authoring = await portraitOf(assets, tenant, 'skill', 'skill-authoring')
        expect(sectionIds(authoring)).toEqual(['who', 'head', 'body', 'files', 'agent'])
        expect(JSON.stringify(authoring.sections[1])).toContain('name: skill-authoring')
        const kept = authoring.sections[0]!.blocks[0]
        if (kept?.kind !== 'facts') throw new Error('who')
        expect(kept.facts[0]).toMatchObject({
          name: '常驻在',
          value: expect.arrayContaining([
            { kind: 'asset', category: 'AgentDefinition', name: 'coding', state: { kind: 'held' } },
          ]),
        })
        const moments = authoring.sections[4]!.blocks.flatMap(block =>
          block.kind === 'footprint' ? [[block.moment, block.texts[0]!.text]] : [],
        )
        expect(moments.map(([moment]) => moment)).toEqual([
          'every-round',
          'discovery',
          'read',
          'named',
        ])
        expect(system).toContain(`\n${moments[0]![1]}`)
        expect(moments[2]![1]).toMatch(
          /^done Skills read skill=skill-authoring bytes=0-\d+ total=\d+\nsource=official version=/u,
        )
        expect(moments[3]![1]).toMatch(/^\[skill:skill-authoring \(layer official, version /u)

        const SKILL =
          '---\nname: weekly-report\ndescription: Write the weekly report.\n---\n# Weekly report\n\nRun scripts/collect.sh.\n'
        await publishDirectory(assets, tenant, 'skill', 'weekly-report', {
          'SKILL.md': SKILL,
          'scripts/collect.sh': 'echo SCRIPT-BODY-MARKER\n',
        })
        const weekly = await portraitOf(assets, tenant, 'skill', 'weekly-report')
        const listed = weekly.sections[3]!.blocks[0]
        if (listed?.kind !== 'tree') throw new Error('files')
        expect(listed.entries.map(entry => entry.path).sort()).toEqual([
          'SKILL.md',
          'scripts/collect.sh',
        ])
        expect(JSON.stringify(weekly)).not.toContain('SCRIPT-BODY-MARKER')
        expect(JSON.stringify(weekly.sections[2])).toContain('Run scripts/collect.sh.')
      })
      expect(exitCode).toBe(0)
    },
  )
})
