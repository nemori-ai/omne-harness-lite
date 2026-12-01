import { describe, expect, it } from 'vitest'
import type { AssetPortraitView } from '@omne-harness/assets-protocol'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf, type ProtocolClients } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { COUNT_PY, WORDCOUNT } from '../../self-extension/support.ts'

type Assets = ProtocolClients['assets']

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
    'a release tool and one the tenant publishes: their sections, who carries it resident, no run details, and nothing for a tenant the login does not act for',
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
      })
      expect(exitCode).toBe(0)
    },
  )
})
