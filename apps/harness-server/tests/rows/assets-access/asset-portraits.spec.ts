import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AssetPortraitView } from '@omne-harness/assets-protocol'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf, type ProtocolClients } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { COUNT_PY, WORDCOUNT } from '../../self-extension/support.ts'

type Assets = ProtocolClients['assets']

/** The text after the frontmatter of the released general-purpose definition. */
const INSTRUCTIONS = readFileSync(
  new URL(
    '../../../../../packages/official-plugins/general-purpose-plugin/agents/general-purpose/AGENT.md',
    import.meta.url,
  ),
  'utf8',
)
  .replace(/^---\n[\s\S]*?\n---\n/u, '')
  .trim()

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
    'a release tool, one the tenant publishes and the release general-purpose definition: their sections, who carries a tool resident, what the definition inherits and carries each round, no run details, and nothing for a tenant the login does not act for',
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
            {
              kind: 'asset',
              category: 'AgentDefinition',
              name: 'general-purpose',
              state: { kind: 'held' },
            },
          ]),
        })

        const general = await portraitOf(assets, tenant, 'AgentDefinition', 'general-purpose')
        expect(general.lead?.text.text).toContain('Works on anything the user brings')
        expect(sectionIds(general)).toEqual(['round', 'recipe', 'seen', 'agent'])
        const recipe = general.sections[1]!.blocks.find(block => block.kind === 'facts')
        if (recipe?.kind !== 'facts') throw new Error('recipe')
        expect(recipe.facts).toEqual([
          { name: '另外常驻', value: [{ kind: 'text', text: '官方的全部工具与技能' }] },
        ])
        const [prompt, bars] = general.sections[3]!.blocks
        if (prompt?.kind !== 'footprint' || bars?.kind !== 'bars') throw new Error('agent')
        const system = prompt.texts[0]!.text
        expect(INSTRUCTIONS.startsWith('# Role\n')).toBe(true)
        expect(system.startsWith(`${INSTRUCTIONS}\n## Skills kept at hand\n`)).toBe(true)
        expect(system).toContain('\n- skill-authoring: ')
        expect(system).toContain('\n- extending-the-app: ')
        const release = tree.scope.get('assetCategories')?.official() ?? []
        if (release === 'unavailable') throw new Error('the official layer is not there')
        const tools = release.filter(each => each.capability.category === 'tool')
        expect(tools.length).toBeGreaterThan(20)
        expect(bars.bars).toHaveLength(tools.length)
        const target = general.sections[2]!.blocks[0]
        if (target?.kind !== 'footprint') throw new Error('seen')
        expect(JSON.parse(target.texts[0]!.text)).toMatchObject({
          agent: 'general-purpose',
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
            {
              kind: 'asset',
              category: 'AgentDefinition',
              name: 'general-purpose',
              state: { kind: 'held' },
            },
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
