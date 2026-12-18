// @module-tag slow
// Every kind of manifest misfit is caught in impact before a publish, naming the member and field (C202).
import { digestBytes, scopeOfLayer, type PackageReader } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { CATALOG, declare, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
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

          // 3. Wrong kind for each required field
          const wrongValue =
            spec.shape.kind === 'object' || spec.shape.kind === 'record' ? 'wrong-text' : {}
          const mistyped = await preview({
            'plugin.json': JSON.stringify({
              schema: 1,
              name: 'probe-plugin',
              summary: 'Probe.',
              server: {
                members: [{ ...exampleMember, data: { ...data, [field]: wrongValue } }],
              },
            }),
          })
          const mistypedLine = mistyped.lines[0]
          if (mistypedLine?.mark !== '!' || !mistypedLine.says.includes(field))
            failures.push(
              `${contract.name} wrong kind ${field}: got ${JSON.stringify(mistypedLine)}`,
            )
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
      expect(codeMember.lines[0]?.says).toContain('admit')

      // 4. Key misfit against keyShape
      const keyedRow = tree.scope.plugin({
        name: 'keyed-probe-row',
        inject: [dynamisKey],
        apply(ctx) {
          ;(ctx.get(dynamisKey) as DynamisService).put([
            declare({
              name: 'probe.keyed',
              title: '按键校验点',
              tree: 'server',
              arity: 'keyed-one',
              keyFrom: null,
              key: 'a lowercase dotted key',
              keyShape: { kind: 'pattern', pattern: '^probe\\.[a-z]+$', says: 'probe.<word>' },
              gives: 'nothing',
              item: {
                kind: 'data',
                fields: { label: 'string' },
                shape: { kind: 'object', fields: { label: { shape: { kind: 'text' } } } },
              },
              trial: 'Publish one and check.',
              example: '{"point":"probe.keyed","key":"probe.ok","data":{"label":"ok"}}',
              resolve: 'conflict',
              binding: 'run',
              onError: 'refused',
              version: 1,
              revision: 1,
              keys: 'public',
              conformance: null,
              summary: 'Probe point with keyShape.',
            }),
          ])
        },
      })
      await keyedRow.await()
      const badKey = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: { members: [{ point: 'probe.keyed', key: 'BAD_KEY!', data: { label: 'ok' } }] },
        }),
      })
      expect(badKey.lines[0]?.mark).toBe('!')
      expect(badKey.lines[0]?.says).toContain('probe.')
      await keyedRow.dispose()

      // 5. Closed point
      const closedPoint = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: { members: [{ point: 'plugin.ports', key: 'fake', data: {} }] },
        }),
      })
      expect(closedPoint.lines[0]?.mark).toBe('!')
      expect(closedPoint.lines[0]?.says).toContain('closed to plugins')

      // 6. Undeclared / absent point
      const absentPoint = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: { members: [{ point: 'no-such.point', key: 'x', data: {} }] },
        }),
      })
      expect(absentPoint.lines[0]?.mark).toBe('!')
      expect(absentPoint.lines[0]?.says).toContain('not a point')

      // 7. Wrong way (code member on a data-only point)
      const wrongWay = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Probe.',
          server: {
            members: [
              {
                point: 'request-context.prompt',
                key: 'probe.note',
                module: 'present.js',
                export: 'note',
              },
            ],
          },
        }),
        'present.js': 'export const note = () => ({})',
      })
      expect(wrongWay.lines[0]?.mark).toBe('!')
      expect(wrongWay.lines[0]?.says).toContain('takes data; this member gives code')

      // Table M Precheck: conflict with an already-held enabled plugin + human steps advice
      const rivalUp = await uploadPlugin(tree.clients.assets, tenantOf(tenant), 'rival-plugin', {
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'rival-plugin',
          summary: 'Holds canvas.kinds probe.card already.',
          server: {
            members: [{ point: 'canvas.kinds', key: 'probe.card', module: 'k.js', export: 'k' }],
          },
        }),
        'k.js':
          'export const k = () => ({ name: "probe.card", label: "R", summary: "s", reference: "r" })\n',
      })
      expect(rivalUp.outcome).toBe('succeeded')

      const conflictAndHuman = await preview({
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'probe-plugin',
          summary: 'Conflicts with rival-plugin and declares a secret.',
          server: {
            outbound: {
              hosts: ['api.example.test'],
              credentials: [
                {
                  name: 'apiKey',
                  title: 'API Key',
                  header: 'authorization',
                  format: 'Bearer {}',
                },
              ],
            },
            members: [
              { point: 'canvas.kinds', key: 'probe.card', module: 'present.js', export: 'kind' },
            ],
          },
        }),
        'present.js': 'export const kind = () => ({})',
      })
      expect(JSON.stringify(conflictAndHuman.lines)).toContain('rival-plugin')
      expect(conflictAndHuman.advice).toContain('Steps only a person can do')
      expect(conflictAndHuman.advice).toContain('apiKey')

      expect(failures).toEqual([])
      expect(checkedFields).toBeGreaterThan(3)
      console.log(`impact misfits checked across ${String(checkedFields)} required data fields`)
    })
    expect(exitCode).toBe(0)
  },
)
