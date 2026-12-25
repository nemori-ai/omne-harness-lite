// @module-tag slow
// Starts the release tree and writes the files of a workspace over workspace/v1, as a client does.
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  onReleaseTreeRuns,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { watchedFiles, type Attached } from '../../support/watched-files.ts'

type Client = ClientOf<WorkspaceProtocol>
type Write = Parameters<Client['write-file']>[0]
const sha = (bytes: string | Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`
const bytesOf = (value: string) => new TextEncoder().encode(value)
const whole = (value: string) => ({ kind: 'whole', bytes: bytesOf(value) }) as const
const script = toolCallsThenText(() => [])

let names = 0
const operation = () => ({ id: `w-${++names}`, atMs: Date.now() })

function shop(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-writes-'))), 'shop')
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'cart.ts'), 'a\nb\nc\nd\ne\n')
  return root
}

const clientOf = (tree: ReleaseTree) => savedClients(tree.port, tree.home).workspace

async function registered(tree: ReleaseTree, root: string): Promise<Attached> {
  const ran = await tree.cli(['workspace', 'register', root])
  expect(ran.status, ran.stderr).toBe(0)
  const { workspace, instance } = (JSON.parse(ran.stdout) as { body: Record<string, string> }).body
  return {
    tenant: tenantOf(savedTenant(tree.home)),
    workspace: String(workspace),
    instance: String(instance),
  }
}

it(
  'a file is written over what was read, refused over anything else, and both changes merge into one',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = shop()
    const path = 'src/cart.ts'
    const there = () => readFileSync(join(root, path), 'utf8')
    await onReleaseTree({ script }, async tree => {
      const client = clientOf(tree)
      const at = await registered(tree, root)
      const watch = watchedFiles(client, at)
      const opened = await watch.after(0, 'the opening')
      const base = there()
      expect(await client['look-at-file']({ ...at, path })).toMatchObject({
        body: { saving: { kind: 'offered' } },
      })
      const put = (value: string, over: string | null): Write['write'] => ({
        kind: 'put',
        content: whole(value),
        over,
      })
      const mine = 'A\nb\nc\nd\ne\n'
      const first = { ...at, path, operation: operation(), write: put(mine, sha(base)) }
      const saved = {
        outcome: 'succeeded',
        body: { version: sha(mine), overwritten: null, leftover: null },
      }
      expect(await client['write-file'](first)).toEqual(saved)
      await watch.after(opened, 'the write')
      expect(watch.frames.at(-1)).toEqual({
        kind: 'changed',
        change: { files: [path], moved: [], by: { kind: 'named', name: 'person', who: 'person' } },
      })

      const theirs = 'A\nb\nc\nd\nE\n'
      writeFileSync(join(root, path), theirs)
      // The answer was lost: asked again it is the same, and sent again it does not cover what came since.
      expect(await client['write-file'](first)).toEqual(saved)
      expect(await client['query-write-file']({ ...at, operation: first.operation })).toEqual({
        outcome: 'succeeded',
        body: {
          kind: 'ended',
          end: { kind: 'written', version: sha(mine), overwritten: null, leftover: null },
        },
      })
      expect(there()).toBe(theirs)

      const more = 'A\nb\nC\nd\ne\n'
      const late = { ...at, path, operation: operation(), write: put(more, sha(mine)) }
      expect(await client['write-file'](late)).toEqual({
        outcome: 'conflict',
        body: { path, present: sha(theirs), overwritten: null },
      })
      const both = 'A\nb\nC\nd\nE\n'
      const contents = { base: whole(mine), left: whole(more), right: whole(theirs) }
      const merged = await client['merge-files']({ ...at, operation: operation(), ...contents })
      expect(merged).toMatchObject({
        outcome: 'succeeded',
        body: { kind: 'merged', version: sha(both), changes: [{ by: 'left' }, { by: 'right' }] },
      })
      const again = { ...at, path, operation: operation(), write: put(both, sha(theirs)) }
      expect(await client['write-file'](again)).toMatchObject({ outcome: 'succeeded' })
      expect(there()).toBe(both)

      const never = operation()
      expect(await client['query-write-file']({ ...at, operation: never })).toEqual({
        outcome: 'succeeded',
        body: { kind: 'never-seen' },
      })
      expect(
        await client['write-file']({ ...at, path, operation: never, write: put('x', sha(both)) }),
      ).toEqual({ outcome: 'not-committed', body: { why: 'asked-before' } })
      expect(there()).toBe(both)
      expect(readdirSync(join(root, 'src'))).toEqual(['cart.ts'])
    })
  },
)

it(
  'a long file is sent in parts, and files are made, moved and removed as they were seen',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = shop()
    await onReleaseTree({ script }, async tree => {
      const client = clientOf(tree)
      const at = await registered(tree, root)
      const write = (path: string, asked: Write['write'], named = operation()) =>
        client['write-file']({ ...at, path, operation: named, write: asked })
      expect(await write('docs', { kind: 'make-directory' })).toMatchObject({
        outcome: 'succeeded',
      })
      const long = bytesOf('0123456789abcde\n'.repeat(80_000))
      const PART = 512 * 1024
      const count = Math.ceil(long.byteLength / PART)
      const named = operation()
      const asked: Write['write'] = {
        kind: 'put',
        content: { kind: 'parts', count, version: sha(long) },
        over: null,
      }
      const send = (index: number) => {
        const bytes = long.slice(index * PART, (index + 1) * PART)
        const part = { of: 'content', index, version: sha(bytes), bytes } as const
        return client['send-file-part']({ ...at, operation: named, ...part })
      }
      for (const index of [2, 0]) expect(await send(index)).toMatchObject({ outcome: 'succeeded' })
      expect(await write('docs/long.txt', asked, named)).toEqual({
        outcome: 'not-committed',
        body: { why: 'parts-missing', of: 'content', missing: [1] },
      })
      await send(1)
      expect(await write('docs/long.txt', asked, named)).toMatchObject({
        body: { version: sha(long) },
      })
      expect(readFileSync(join(root, 'docs/long.txt')).equals(long)).toBe(true)

      const seen = { kind: 'file', version: sha(long) } as const
      const move: Write['write'] = { kind: 'move', to: 'docs/moved.txt', seen }
      expect(await write('docs/long.txt', move)).toMatchObject({ outcome: 'succeeded' })
      expect(
        await write('src/cart.ts', { kind: 'move', to: 'docs/moved.txt', seen }),
      ).toMatchObject({ outcome: 'conflict', body: { path: 'src/cart.ts' } })
      expect(await write('docs/moved.txt', { kind: 'remove', seen })).toMatchObject({
        outcome: 'succeeded',
      })
      expect([existsSync(join(root, 'docs/moved.txt')), readdirSync(root)]).toEqual([
        false,
        ['docs', 'src'],
      ])
    })
  },
)

it(
  'after the server was started again an earlier write is told of from its record, and is not made once more',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const root = shop()
    const before = { at: undefined as Attached | undefined, operation: operation() }
    const write: Write['write'] = { kind: 'put', content: whole('one\n'), over: null }
    const path = 'src/new.ts'
    await onReleaseTreeRuns({ script }, [
      async tree => {
        const at = (before.at = await registered(tree, root))
        before.operation = operation()
        const asked = { ...at, path, operation: before.operation, write }
        expect(await clientOf(tree)['write-file'](asked)).toMatchObject({ outcome: 'succeeded' })
      },
      async tree => {
        const { at } = before
        if (at === undefined) throw new Error('the first run registered nothing')
        const client = clientOf(tree)
        await client['read-file']({ ...at, path })
        const named = { ...at, operation: before.operation }
        const fate = await client['query-write-file'](named)
        const end = { kind: 'written', version: sha('one\n'), overwritten: null, leftover: null }
        expect(fate).toEqual({ outcome: 'succeeded', body: { kind: 'ended', end } })
        const { id, atMs } = before.operation
        const unmade = { ...at, operation: { id: `${id}-not`, atMs } }
        expect(await client['query-write-file'](unmade)).toMatchObject({
          body: { kind: 'forgotten' },
        })
        expect(await client['write-file']({ ...named, path, write })).toMatchObject({
          outcome: 'not-committed',
          body: { why: 'forgotten' },
        })
        const next: Write['write'] = { kind: 'put', content: whole('two\n'), over: sha('one\n') }
        const asked = { ...at, path, operation: operation(), write: next }
        expect(await client['write-file'](asked)).toMatchObject({ outcome: 'succeeded' })
        expect(readFileSync(join(root, path), 'utf8')).toBe('two\n')
      },
    ])
  },
)
