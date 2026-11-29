// @module-tag slow
import { describe, expect, it } from 'vitest'
import { askControl } from '../../../src/control-port.ts'
import { officialLayer } from '../../support/official-layer.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { publisher, versionDirectory } from '../../support/version-directory.ts'

const SHIPPED = (row: string) => `export const row = kit => kit.shipped('${row}')\n`

const QUERY = [
  'query-usage',
  '--since',
  '2026-11-25T00:00:00Z',
  '--before',
  '2026-12-25T00:00:00Z',
  '--zone',
  'UTC',
]
const usage = (tree: ReleaseTree) => tree.cli(QUERY)
const swap = (tree: ReleaseTree, row: string, directory: string) =>
  askControl(tree.env.stateRoot, { op: 'swap', row, directory })
const supervision = (tree: ReleaseTree) =>
  tree.records
    .filter(r => r.kind === 'row-supervision')
    .map(r => `${String(r['row'])}:${String(r['standing'])}`)

describe('发行树：换一个声明重跑的行（C502、AS-23）', () => {
  it('换 usage：它与依赖它的行重跑，服务不停，实际重跑的等于预演；闭包里有换进程的行就拒绝并写明', async () => {
    const key = publisher()
    const usageVersion = versionDirectory(SHIPPED('usage'), key)
    const sourcesVersion = versionDirectory(SHIPPED('tool-entry-sources'), key)
    await onReleaseTree(
      { script: toolCallsThenText(() => []), publisherKeys: [key.publicKey] },
      async tree => {
        const before = officialLayer(tree)
        const first = await usage(tree)
        expect(first.status, first.stderr).toBe(0)

        const answer = await swap(tree, 'usage', usageVersion)
        expect(answer[0]).toMatchObject({
          kind: 'impact',
          way: 'rerun',
          reruns: ['usage', 'usage-adapters'],
        })
        expect(answer.at(-1)).toMatchObject({ outcome: 'swapped', row: 'usage' })
        expect(supervision(tree)).toEqual([
          'usage-adapters:waiting',
          'usage-adapters:starting',
          'usage-adapters:serving',
        ])
        const again = await usage(tree)
        expect([again.status, again.stdout.length > 0], again.stderr).toEqual([0, true])

        const after = officialLayer(tree)
        const changed = [...before].filter(([row, was]) => after.get(row)?.fiber !== was.fiber)
        expect(changed.map(([row]) => row)).toEqual(['usage'])

        const refused = await swap(tree, 'tool-entry-sources', sourcesVersion)
        expect(refused[0]).toMatchObject({ kind: 'impact', way: 'restart' })
        expect(refused.at(-1)).toMatchObject({ outcome: 'refused', reason: 'needs-new-process' })
        expect(String(refused.at(-1)?.['detail'])).toContain(
          'restart-only:mcp: its callback receiver holds a listening port',
        )

        await new Promise(resolve => setTimeout(resolve, 300))
        const stray = ['swap-mismatch', 'supervision-exit']
        expect(tree.records.filter(r => stray.includes(r.kind))).toEqual([])
      },
    )
  }, 180_000)
})
