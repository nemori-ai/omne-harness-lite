// @module-tag slow
// Starts the release tree: an agent and a person change files of one workspace, each by their own way.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { InstanceId } from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { watchedFiles } from '../../support/watched-files.ts'
import { registered, run, sessionIn } from '../../support/workspace-guidance.ts'

const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const span = (start: number, count: number) => ({ start, count })

it(
  'what an agent and a person change is recorded with who and which lines, and the session knows the files it touched',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-changes-'))), 'shop')
    onTestFinished(() => rmSync(join(root, '..'), { recursive: true, force: true }))
    mkdirSync(join(root, 'src'), { recursive: true })
    const before = 'a\nb\nc\n'
    writeFileSync(join(root, 'src/cart.ts'), before)
    writeFileSync(join(root, 'readme.md'), 'read me\n')
    let asked = 0
    const script = toolCallsByRequest(() => {
      asked++
      if (asked > 2) return []
      const call =
        asked === 1
          ? {
              tool: 'Files',
              arguments: {
                command: 'edit',
                intent: 'change a line',
                params: { path: 'src/cart.ts', old_text: 'b', new_text: 'B' },
              },
            }
          : {
              tool: 'Code',
              arguments: {
                command: 'execute',
                intent: 'read one, write one',
                code: 'const seen = await Files.read({ path: "readme.md" }); await Files.write({ path: "new.md", text: "new\\n", mode: "create" }); return { ok: true }',
              },
            }
      return [{ id: `call_${asked}`, tool: call.tool, arguments: JSON.stringify(call.arguments) }]
    })
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const selected = await registered(tree, root)
      const [workspace = '', instance = ''] = [selected[1], selected[3]]
      const client = savedClients(tree.port, tree.home).workspace
      const at = { tenant: tenantOf(savedTenant(tree.home)), workspace, instance }
      const watch = watchedFiles(client, at)
      await watch.after(0, 'the opening')

      const session = await sessionIn(tree, selected)
      await run(tree, session)
      const after = 'a\nB\nc\n'
      expect(readFileSync(join(root, 'src/cart.ts'), 'utf8')).toBe(after)
      expect(readFileSync(join(root, 'new.md'), 'utf8')).toBe('new\n')
      const mine = 'a\nB\nC\n'
      const written = await client['write-file']({
        ...at,
        path: 'src/cart.ts',
        operation: { id: 'mine', atMs: Date.now() },
        write: {
          kind: 'put',
          content: { kind: 'whole', bytes: new TextEncoder().encode(mine) },
          over: sha(after),
        },
      })
      expect(written).toMatchObject({ outcome: 'succeeded' })

      const { principal, tenant } = tree.registrar()
      const parsed = workspaceCodec.parse(workspace)
      if (!parsed.ok) throw new Error('workspace')
      const changes = tree.scope.get(workspaceContentsKey)?.changes
      const recorded = await changes?.since(
        { principal, tenant },
        { workspace: parsed.value, instance: instance as InstanceId },
        0,
      )
      const agent = { kind: 'named', reference: `session:${session}`, name: 'agent' }
      const place = (line: number, removed: string, added: string) => ({
        places: [
          {
            before: span(line, 1),
            after: span(line, 1),
            text: { removed: [removed], added: [added] },
          },
        ],
        more: 0,
      })
      expect(recorded).toMatchObject({
        kind: 'read',
        isAll: true,
        isWhole: true,
        changes: [
          {
            by: agent,
            files: [
              {
                kind: 'written',
                path: 'src/cart.ts',
                before: sha(before),
                after: sha(after),
                lines: place(1, 'b', 'B'),
              },
            ],
          },
          {
            by: agent,
            files: [{ kind: 'written', path: 'new.md', before: 'absent', after: sha('new\n') }],
          },
          {
            by: { kind: 'named', name: '你' },
            files: [{ path: 'src/cart.ts', after: sha(mine), lines: place(2, 'c', 'C') }],
          },
        ],
      })

      const on = (position: number, name: string, path: string) => ({
        position,
        by: { kind: 'named', name },
        files: [{ kind: 'written', path }],
      })
      expect(await client['read-changes']({ ...at, after: 1 })).toEqual({
        outcome: 'succeeded',
        body: {
          changes: [on(2, 'agent', 'new.md'), on(3, '你', 'src/cart.ts')],
          position: 3,
          isAll: true,
        },
      })

      const told = (files: string[], name: string) => ({
        kind: 'changed',
        change: { files, moved: [], by: { kind: 'named', name } },
      })
      await expect
        .poll(() => watch.frames, { timeout: 10_000 })
        .toEqual(
          expect.arrayContaining([
            told(['src/cart.ts'], 'agent'),
            told(['new.md'], 'agent'),
            told(['src/cart.ts'], '你'),
          ]),
        )

      const work = await tree.work(session)
      if ('failure' in work) throw new Error(JSON.stringify(work.failure))
      const files = { workspace, instance, stamp: expect.anything() as unknown }
      expect(work.ok.touchedFiles).toEqual([
        { ...files, path: 'src/cart.ts', version: sha(after) },
        { ...files, path: 'readme.md', version: sha('read me\n') },
        { ...files, path: 'new.md', version: sha('new\n') },
      ])
    })
  },
)
