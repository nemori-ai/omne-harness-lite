// @module-tag slow
// Starts the release tree: an agent and a person change files of one workspace, each by their own way.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openedFile, ownLines, stepDraft } from '@omne-harness/file-view-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { InstanceId } from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  unsettledExecutions,
} from '../../support/release-tree.ts'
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
            by: { kind: 'named', reference: 'person' },
            files: [{ path: 'src/cart.ts', after: sha(mine), lines: place(2, 'c', 'C') }],
          },
        ],
      })

      const on = (position: number, kind: string, path: string, version: string) => ({
        position,
        by: { kind },
        files: [{ kind: 'written', path, version }],
      })
      expect(await client['read-changes']({ ...at, after: 1 })).toEqual({
        outcome: 'succeeded',
        body: {
          changes: [
            on(2, 'agent', 'new.md', sha('new\n')),
            on(3, 'person', 'src/cart.ts', sha(mine)),
          ],
          position: 3,
          isAll: true,
          isWhole: true,
        },
      })

      const told = (files: string[], who: string) => ({
        kind: 'changed',
        change: {
          files,
          moved: [],
          by: { kind: 'named', name: who === 'person' ? '你' : who, who },
        },
      })
      await expect
        .poll(() => watch.frames, { timeout: 10_000 })
        .toEqual(
          expect.arrayContaining([
            told(['src/cart.ts'], 'agent'),
            told(['new.md'], 'agent'),
            told(['src/cart.ts'], 'person'),
          ]),
        )

      const work = await tree.work(session)
      if ('failure' in work) throw new Error(JSON.stringify(work.failure))
      const [stamp, atMs] = [expect.anything() as unknown, expect.any(Number) as unknown]
      const files = { kind: 'seen', workspace, instance, stamp, atMs }
      expect(work.ok.touchedFiles).toEqual([
        // It changed a line of this one, and never read what else is in it.
        { ...files, path: 'src/cart.ts', version: null },
        { ...files, path: 'readme.md', version: sha('read me\n') },
        { ...files, path: 'new.md', version: sha('new\n') },
      ])
    })
  },
)

it(
  'a session knows what a program in the background read as soon as it read it, and keeps what it wrote itself since',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-changes-'))), 'shop')
    onTestFinished(() => rmSync(join(root, '..'), { recursive: true, force: true }))
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'cart.ts'), 'a\n')
    const untilThere = (name: string) => `while [ ! -f ${name} ]; do sleep 0.1; done`
    const calls = [
      {
        tool: 'Code',
        arguments: {
          command: 'execute',
          intent: 'read one, then wait',
          code: `await Files.read({ path: "cart.ts" }); await Shell.execute({ script: ${JSON.stringify(untilThere('go'))} }); return { ok: true }`,
          run_in_background: true,
        },
      },
      {
        tool: 'Shell',
        arguments: {
          command: 'execute',
          intent: 'wait',
          params: { script: untilThere('looked') },
        },
      },
      {
        tool: 'Files',
        arguments: {
          command: 'edit',
          intent: 'change it',
          params: { path: 'cart.ts', old_text: 'a', new_text: 'b' },
        },
      },
    ]
    let asked = 0
    const script = toolCallsByRequest(() => {
      const call = calls[asked]
      asked++
      return call === undefined
        ? []
        : [{ id: `call_${asked}`, tool: call.tool, arguments: JSON.stringify(call.arguments) }]
    })
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const session = await sessionIn(tree, root)
      const versions = async () => {
        const work = await tree.work(session)
        if ('failure' in work) throw new Error(JSON.stringify(work.failure))
        const files = work.ok.touchedFiles ?? []
        return files.map(file => (file.kind === 'seen' ? [file.path, file.version] : [file.path]))
      }
      const ended = run(tree, session)
      await expect.poll(versions, { timeout: 60_000 }).toEqual([['cart.ts', sha('a\n')]])
      writeFileSync(join(root, 'looked'), '')
      await ended
      expect(await versions()).toEqual([['cart.ts', sha('b\n')]])

      writeFileSync(join(root, 'go'), '')
      await pollUntil(
        'the program to end',
        async () => unsettledExecutions(tree.storageRoot, session),
        count => count === 0,
      )
      expect(await versions()).toEqual([['cart.ts', sha('b\n')]])
    })
  },
)

it(
  'names the lines of every file of one call as the file view does when it shows the same change',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-lines-'))), 'shop')
    onTestFinished(() => rmSync(join(root, '..'), { recursive: true, force: true }))
    mkdirSync(root)
    const lines = (line: (at: number) => string) =>
      Array.from({ length: 1_000 }, (_, at) => `${line(at)}\n`).join('')
    const before = lines(String)
    const files = [200, 160].map((count, at) => ({
      path: `f${at}.ts`,
      after: lines(line => (line % 5 === 0 && line < 5 * count ? 'x' : `${line}`)),
    }))
    for (const { path } of files) writeFileSync(join(root, path), before)
    const edits = files.map(({ path, after }) => ({ path, old_text: before, new_text: after }))
    const patch = { command: 'patch', intent: 'change both', params: { edits } }
    let isAsked = false
    const script = toolCallsByRequest(() => {
      if (isAsked) return []
      isAsked = true
      return [{ id: 'call_1', tool: 'Files', arguments: JSON.stringify(patch) }]
    })
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const selected = await registered(tree, root)
      await run(tree, await sessionIn(tree, selected))
      const { principal, tenant } = tree.registrar()
      const workspace = workspaceCodec.parse(selected[1] ?? '')
      if (!workspace.ok) throw new Error('workspace')
      const recorded = await tree.scope
        .get(workspaceContentsKey)
        ?.changes.since(
          { principal, tenant },
          { workspace: workspace.value, instance: selected[3] as InstanceId },
          0,
        )
      if (recorded?.kind !== 'read') throw new Error(JSON.stringify(recorded))
      const told = recorded.changes.flatMap(change => change.files)
      expect(told.map(file => file.path).sort()).toEqual(files.map(({ path }) => path))
      for (const { path, after } of files) {
        const file = told.find(each => each.path === path)
        const drawn = stepDraft(openedFile({ content: before, version: '1' }, true), {
          kind: 'typed',
          draft: after,
        })
        const places = file?.kind === 'written' ? file.lines?.places : undefined
        expect(places?.map(place => place.after)).toEqual(ownLines(drawn.state))
      }
    })
  },
)
