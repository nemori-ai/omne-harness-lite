// @module-tag slow
// Starts the release tree and reads the files of a workspace over workspace/v1, as a client does.
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { command, files, plan, plannedModel } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { watchedFiles, type Attached } from '../../support/watched-files.ts'

type Reply = { outcome: string; body: Record<string, unknown> }
const sha = (bytes: string | Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

function shop(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-files-'))), 'shop')
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, '.gitignore'), '*.log\n')
  writeFileSync(join(root, 'run.log'), 'discount\n')
  writeFileSync(join(root, 'src', 'cart.ts'), 'const total = 1\nconst discount = 0\n')
  symlinkSync('/etc', join(root, 'src', 'etc'))
  return root
}

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

/** A person on the tree: the tree as their account drives it, and their client of workspace/v1. */
function person(tree: ReleaseTree) {
  const tenant = savedTenant(tree.home)
  return { tree, tenant, client: savedClients(tree.port, tree.home).workspace }
}

async function another(tree: ReleaseTree, name: string) {
  const base = dirname(tree.home)
  const home = join(base, name)
  const server = `http://127.0.0.1:${String(tree.port)}`
  for (const step of ['register', 'login']) {
    const args = [step, '--login-identifier', name]
    const done = await runOmne({ args, home, server, cwd: base, credential: `${name}-pw-5a7c01d9` })
    expect(done.status, done.stderr).toBe(0)
  }
  const cli = (args: readonly string[]) => runOmne({ args, home, server, cwd: base })
  return person({ ...tree, home, cli } as ReleaseTree)
}

async function registered(tree: ReleaseTree, root: string, tenant: string): Promise<Attached> {
  const { workspace, instance } = (await ok(tree, ['workspace', 'register', root])).body
  return {
    tenant: tenantOf(tenant),
    workspace: String(workspace),
    instance: String(instance),
  }
}

/** The outcome of each read on one place. */
const outcomes = async ({ client }: ReturnType<typeof person>, at: Attached, path = 'src') => {
  const where = { ...at, path }
  const answers = await Promise.all([
    client['list-files'](where),
    client['look-at-file'](where),
    client['seek-file']({ ...where, mark: '7:9' }),
    client['read-file']({ ...where, path: path === 'src' ? 'src/cart.ts' : path }),
    client['find-files']({ ...where, pattern: { by: 'text', text: 'discount' } }),
  ])
  return answers.map(answer => answer.outcome)
}
const SUCCEEDED = Array(5).fill('succeeded')
const DENIED = Array(5).fill('denied')

describe('the files of a workspace over workspace/v1', () => {
  it(
    'are listed, looked at, read with the digest of what is on the disk, and found by the line; no link is followed',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const root = shop()
      await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const { client, tenant } = person(tree)
        const at = await registered(tree, root, tenant)
        const listed = await client['list-files']({ ...at, path: '.' })
        expect(listed).toMatchObject({
          outcome: 'succeeded',
          body: {
            entries: [
              { name: '.gitignore', kind: 'file', ignored: false },
              { name: 'run.log', kind: 'file', ignored: true, bytes: 9 },
              { name: 'src', kind: 'directory', ignored: false },
            ],
            next: null,
          },
        })
        const cart = { ...at, path: 'src/cart.ts' }
        const text = readFileSync(join(root, 'src/cart.ts'))
        const read = await client['read-file'](cart)
        expect(read).toMatchObject({
          outcome: 'succeeded',
          body: { version: sha(text), bytes: text.length, from: 0 },
        })
        if (read.outcome !== 'succeeded') throw new Error('not read')
        expect(Buffer.from(read.body.part).equals(text)).toBe(true)
        writeFileSync(join(root, 'src/cart.ts'), 'const total = 2\n')
        expect(await client['read-file']({ ...cart, from: 6, limit: 5 })).toMatchObject({
          body: { version: sha('const total = 2\n'), part: Uint8Array.from(Buffer.from('total')) },
        })
        const looked = await client['look-at-file'](cart)
        const mark =
          looked.outcome === 'succeeded' && looked.body.kind === 'file' && looked.body.mark
        if (typeof mark !== 'string') throw new Error('it has no mark')
        renameSync(join(root, 'src'), join(root, 'lib'))
        expect(await client['seek-file']({ ...cart, mark })).toEqual({
          outcome: 'succeeded',
          body: { path: 'lib/cart.ts', isWhole: true },
        })
        renameSync(join(root, 'lib'), join(root, 'src'))
        const found = await client['find-files']({
          ...at,
          path: '.',
          pattern: { by: 'regex', regex: 'total = \\d' },
        })
        expect(found).toMatchObject({
          outcome: 'succeeded',
          body: { hits: [{ path: 'src/cart.ts', line: { number: 1 } }], end: { kind: 'complete' } },
        })
        expect(await client['read-file']({ ...at, path: 'src/etc/passwd' })).toEqual({
          outcome: 'invalid',
          body: { reason: 'through-link' },
        })
        expect(await client['read-file']({ ...at, path: '../shop/run.log' })).toEqual({
          outcome: 'invalid',
          body: { reason: 'bad-path' },
        })
        renameSync(root, `${root}-moved`)
        mkdirSync(join(root, 'src'), { recursive: true })
        expect(await client['list-files']({ ...at, path: '.' })).toEqual({
          outcome: 'not-found',
          body: { what: 'instance', reason: 'replaced' },
        })
      })
    },
  )

  it(
    'are read by no tenant that was not let in: the answer is the same as for a workspace that is not there',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const root = shop()
      await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const owner = person(tree)
        const at = await registered(tree, root, owner.tenant)
        const frank = await another(tree, 'frank')
        const asFrank = { ...at, tenant: tenantOf(frank.tenant) }
        expect(await outcomes(owner, at)).toEqual(SUCCEEDED)
        expect(await outcomes(frank, asFrank)).toEqual(DENIED)
        expect(await outcomes(frank, asFrank, 'nowhere')).toEqual(DENIED)
        const nowhere = { ...asFrank, workspace: 'wsp_00000000000000000000000001' }
        expect(await outcomes(frank, nowhere)).toEqual(DENIED)
        // Naming the tenant of the owner does not make the login act for it.
        expect(await outcomes(frank, at)).toEqual(DENIED)
        const watch = watchedFiles(frank.client, asFrank)
        await pollUntil('the end of the observation', async () => watch.ended(), Boolean)
        expect([watch.frames, watch.ended()]).toEqual([[], { kind: 'refused', outcome: 'denied' }])
      })
    },
  )

  it(
    'are read no more by a tenant once it is removed, and its observation ends with the next news',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const root = shop()
      const asked = { script: plannedModel, permission: 'bypass-permissions' }
      await onReleaseTree(asked, async tree => {
        const owner = person(tree)
        const at = await registered(tree, root, owner.tenant)
        const frank = await another(tree, 'frank')
        await ok(tree, ['workspace', 'grant', at.workspace, frank.tenant])
        const asFrank = { ...at, tenant: tenantOf(frank.tenant) }
        expect(await outcomes(frank, asFrank)).toEqual(SUCCEEDED)
        const watch = watchedFiles(frank.client, asFrank)
        await watch.after(0, 'the opening')
        await ok(tree, ['workspace', 'remove', at.workspace, frank.tenant])
        expect(await outcomes(frank, asFrank)).toEqual(DENIED)
        expect(await outcomes(owner, at)).toEqual(SUCCEEDED)
        await worked(tree, at, plan([files('list', { path: '.' })]))
        await pollUntil('the end of the observation', async () => watch.ended(), Boolean)
        expect(watch.ended()).toEqual({ kind: 'ended', reason: 'denied' })
      })
    },
  )

  it(
    'may have changed when a call that worked there has settled, and what it wrote can be read by then',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const [root, other] = [shop(), shop()]
      const asked = { script: plannedModel, permission: 'bypass-permissions' }
      await onReleaseTree(asked, async tree => {
        const { client, tenant } = person(tree)
        const at = await registered(tree, root, tenant)
        const elsewhere = await registered(tree, other, tenant)
        const watch = watchedFiles(client, at)
        const aside = watchedFiles(client, elsewhere)
        await aside.after(0, 'the opening')
        const opened = await watch.after(0, 'the opening')
        expect(watch.frames).toEqual([{ kind: 'changed' }])
        const text = 'export const coupon = 5\n'
        const seen: string[] = []
        const reading = (async () => {
          await watch.after(opened, 'the write')
          const read = await client['read-file']({ ...at, path: 'src/coupon.ts' })
          seen.push(read.outcome === 'succeeded' ? read.body.version : read.outcome)
        })()
        await worked(
          tree,
          at,
          plan([files('write', { path: 'src/coupon.ts', text, mode: 'create' })]),
        )
        await reading
        expect(seen).toEqual([sha(text)])
        const written = await watch.quiet()
        const script = 'echo changed > src/cart.ts'
        await worked(tree, at, plan([command('Shell', 'execute', { script }, 'test call')]))
        await watch.after(written, 'the command')
        // What a file tool did is told by name; what a command did, only that something may have changed.
        const byName = {
          files: ['src/coupon.ts'],
          moved: [],
          by: { kind: 'named', name: 'agent', who: 'agent' },
        }
        const told = watch.frames.filter(
          frame => (frame as { change?: object }).change !== undefined,
        )
        expect(told).toEqual([{ kind: 'changed', change: byName }])
        expect(watch.frames.at(-1)).toEqual({ kind: 'changed' })
        expect(await aside.quiet()).toBe(1)
        // Opened again, it says so at once: what happened in between is read, not told.
        const again = watchedFiles(client, at)
        await again.after(0, 'the opening again')
        expect(again.frames[0]).toEqual({ kind: 'changed' })
      })
    },
  )
})

/** One turn of a new session in the instance, to its end. */
async function worked(tree: ReleaseTree, at: Attached, text: string): Promise<void> {
  const where = ['--workspace', at.workspace, '--instance', at.instance]
  const created = await ok(tree, ['create-session', '--definition', 'coding', ...where])
  const session = String(created.body['session'])
  await ok(tree, ['send-input', '--session', session, '--text', text])
  await pollUntil(
    'the run of the session to end',
    () => historyOf(tree, session),
    seen => seen.some(entry => entry.kind === 'run.terminal'),
  )
}
