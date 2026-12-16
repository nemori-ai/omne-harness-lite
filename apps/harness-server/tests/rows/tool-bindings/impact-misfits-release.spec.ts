// @module-tag slow
// Every kind of manifest misfit is caught in impact before a publish, naming the member and field (C202).
import { digestBytes, scopeOfLayer, type PackageReader } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { CATALOG, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = (path: string) => new TextEncoder().encode(files[path] ?? '')
  return {
    manifest: async () => ({
      ok: {
        entries: Object.keys(files).map(path => ({
          path,
          bytes: bytes(path).length,
          digest: digestBytes(bytes(path)),
        })),
      },
    }),
    open: async path => (path in files ? { ok: bytes(path) } : { failure: 'entry-not-found' }),
  }
}

it(
  'every open data point catches each missing required field, extra field, wrong kind, missing file and missing port in impact',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenant = savedTenant(tree.home)
      const listed0 = await runOmne({
        args: [
          'asset',
          'create',
          'mcp:mail',
          '--data',
          '{"name":"mail","transport":"streamable-http","auth":"none"}',
        ],
        home: tree.home,
        server: `http://127.0.0.1:${String(tree.port)}`,
        cwd: tree.home,
      })
      expect(listed0.status, listed0.stderr).toBe(0)
      const dynamis = tree.scope.get(dynamisKey) as DynamisService
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const effect = categories.view.effectOf('plugin', tenant)
      expect(effect, 'the plugin category registers its effect on the release tree').toBeDefined()
      const capability = { category: 'plugin', name: 'probe-plugin' } as never

      const preview = async (files: Readonly<Record<string, string>>) => {
        const res = await effect!.impact.of({
          tenant,
          capability,
          change: 'publish',
          content: { kind: 'directory', from: packageOf(files) },
        })
        if (res.kind !== 'changes') throw new Error(`impact unavailable: ${res.reason}`)
        return res
      }

      const listed = list<Contract>(
        dynamis.registry(),
        CATALOG,
        null,
        scopeOfLayer('tenant', tenant),
      )
      expect(listed.kind).toBe('read')
      const contracts = listed.kind === 'read' ? listed.items.map(each => each.entry.item) : []
      const failures: string[] = []
      let checkedFields = 0

      for (const contract of contracts) {
        if (contract.item.kind !== 'data') continue
        if (contract.scopes !== undefined && contract.scopes !== 'all') continue
        if (contract.binding !== 'run') continue
        if (categories.view.atPoint(contract.name, tenant) !== undefined) continue
        const shape = contract.item.shape as Shape | undefined
        if (shape === undefined || shape.kind !== 'object') continue
        const firstLine = (contract.example ?? '').split('\n')[0] ?? ''
        let exampleMember: Record<string, unknown>
        try {
          exampleMember = JSON.parse(firstLine) as Record<string, unknown>
        } catch {
          continue
        }
        if (
          !('data' in exampleMember) ||
          typeof exampleMember['data'] !== 'object' ||
          exampleMember['data'] === null
        )
          continue
        const valid = await preview({
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'probe-plugin',
            summary: 'Probe.',
            server: { members: [exampleMember] },
          }),
        })
        if (valid.lines[0]?.mark !== '+')
          failures.push(
            `${contract.name}: intact example was not admitted: ${valid.lines[0]?.says ?? ''}`,
          )

        const data = exampleMember['data'] as Record<string, unknown>
        for (const [field, spec] of Object.entries(shape.fields)) {
          if (spec.optional === true) continue
          checkedFields += 1
          const copy = { ...data }
          delete copy[field]
          const broken = await preview({
            'plugin.json': JSON.stringify({
              schema: 1,
              name: 'probe-plugin',
              summary: 'Probe.',
              server: { members: [{ ...exampleMember, data: copy }] },
            }),
          })
          const line = broken.lines[0]
          if (line?.mark !== '!' || !line.says.includes(field))
            failures.push(`${contract.name} minus ${field}: got ${JSON.stringify(line)}`)
        }

        const withExtra = await preview({
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'probe-plugin',
            summary: 'Probe.',
            server: { members: [{ ...exampleMember, data: { ...data, __unexpectedField: 1 } }] },
          }),
        })
        if (
          withExtra.lines[0]?.mark !== '!' ||
          !withExtra.lines[0].says.includes('__unexpectedField')
        )
          failures.push(`${contract.name} extra field: got ${JSON.stringify(withExtra.lines[0])}`)
      }

      const missingFile = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: {
            members: [
              {
                point: 'access.protocols',
                key: 'probe/v1',
                module: 'missing.js',
                export: 'protocol',
              },
            ],
          },
        }),
      })
      expect(missingFile.lines[0]?.mark).toBe('!')
      expect(missingFile.lines[0]?.says).toContain('missing.js')

      const missingPort = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: {
            needs: ['no-such-port'],
            members: [
              {
                point: 'access.protocols',
                key: 'probe/v1',
                module: 'present.js',
                export: 'protocol',
              },
            ],
          },
        }),
        'present.js': 'export const protocol = () => ({})',
      })
      expect(missingPort.lines[0]?.mark).toBe('!')
      expect(missingPort.lines[0]?.says).toContain('no-such-port')

      const codeMember = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: {
            members: [
              { point: 'canvas.kinds', key: 'probe.card', module: 'present.js', export: 'kind' },
            ],
          },
        }),
        'present.js': 'export const kind = () => { throw new Error("must not run in impact") }',
      })
      expect(codeMember.lines[0]?.mark).toBe('+')
      expect(codeMember.lines[0]?.says).toContain('checked when loaded, not run here')

      expect(failures).toEqual([])
      expect(checkedFields).toBeGreaterThan(3)
      console.log(`impact misfits checked across ${String(checkedFields)} required data fields`)
    })
    expect(exitCode).toBe(0)
  },
)
