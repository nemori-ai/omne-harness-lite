// @module-tag slow
// Starts the release tree and looks for things to point at: what is found is what the file tools of the session read, and nothing else.
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { userMessageId } from '@omne-harness/session-protocol'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, command, files, plannedModel, planner } from '../../support/planned-model.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { treeOf } from '../media-intake/support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'

type Asked = Parameters<ReleaseTree['clients']['session']['search-mentions']>[0]
type Answer = Awaited<ReturnType<ReleaseTree['clients']['session']['search-mentions']>>
type Source = Extract<Answer, { outcome: 'succeeded' }>['body']['sources'][number]
type Found = Extract<Source['answer'], { kind: 'found' }>
type Thing = Found['things'][number]

const put = (directory: string, path: string, text = 'x\n') => {
  mkdirSync(join(directory, path, '..'), { recursive: true })
  writeFileSync(join(directory, path), text)
}

function finder(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  let openings = 0
  const ask = async (session: string, more: Partial<Asked>): Promise<Answer> =>
    tree.clients.session['search-mentions']({
      tenant,
      session: sessionRef(session),
      opening: `o-${String(openings)}`,
      words: '',
      recent: [],
      used: [],
      ...more,
    })
  /** One slower than the others is asked again alone, as the interface does. */
  const from = async (
    session: string,
    more: Partial<Asked>,
    source = 'workspace',
  ): Promise<Found> => {
    const answer = await ask(session, more)
    if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
    const found = answer.body.sources.find(each => each.source === source)?.answer
    const isLate = found?.kind === 'unavailable' && found.why === 'late'
    if (isLate && more.from === undefined)
      return from(session, { ...more, from: [{ source, after: null }] }, source)
    if (found?.kind !== 'found') throw new Error(JSON.stringify(found))
    return found
  }
  /** Every page, from a new opening of the list. */
  const all = async (session: string, words: string): Promise<readonly Thing[]> => {
    openings++
    const things = new Map<string, Thing>()
    let after: string | null = null
    for (let page = 0; page < 50; page++) {
      const found: Found = await from(session, { words, from: [{ source: 'workspace', after }] })
      for (const thing of found.things) things.set(thing.identity, thing)
      if (found.end.kind === 'all') return [...things.values()]
      after = found.end.after
    }
    throw new Error('it never came to an end')
  }
  const locate = async (
    session: string,
    at: Parameters<ReleaseTree['clients']['session']['locate-mention']>[0]['at'],
  ) => tree.clients.session['locate-mention']({ tenant, session: sessionRef(session), at })
  return { ask, from, all, locate }
}

const identityOf = ({ workspace, instance }: RegisteredWorkspace, path?: string) =>
  JSON.stringify(['workspace', workspace, instance, ...(path === undefined ? [] : [path])])

it(
  'finds what the file tools of the session read in its workspaces, the two changing together; and tells where a path is, or alike that it is nowhere',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'mentions-find-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    await onReleaseTree({ script: plannedModel, permission: 'bypass-permissions' }, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const docs = await registeredProject(tree, root, 'docs')
      const inner = await registeredProject(tree, shop.directory, 'inner')
      const blog = await registeredProject(tree, root, 'blog')
      put(shop.directory, '.gitignore', 'dist/\n')
      put(shop.directory, 'src/cart.ts')
      put(shop.directory, 'dist/cart.js')
      put(inner.directory, 'cart-inner.ts')
      put(docs.directory, 'cart.ts')
      put(blog.directory, 'coupon.md')
      put(blog.directory, 'cart-blog.ts')
      put(root, 'cart-outside.ts')
      put(root, 'cart-twice.ts')
      linkSync(join(root, 'cart-twice.ts'), join(shop.directory, 'cart-twice.ts'))
      symlinkSync(join(root, 'cart-outside.ts'), join(shop.directory, 'cart-link.ts'))

      const { ask, from, all, locate } = finder(tree)
      const created = await cliOk(tree, ['create-session', '--definition', 'coding'])
      const session = String(created.body['session'])
      const select = async (...of: readonly RegisteredWorkspace[]) =>
        cliOk(tree, [
          'select-resource',
          '--session',
          session,
          '--drb',
          await drbOfWorkspaces(tree, of),
        ])
      const step = planner(tree)
      const readable = async (paths: readonly string[]) => {
        const answers = await step(session, ...paths.map(path => [files('read', { path })]))
        return answers
      }

      expect(await all(session, 'cart')).toEqual([])

      await select(shop, inner)
      const both = await all(session, 'cart')
      expect(both.map(({ identity, shown, link }) => [identity, shown, link])).toEqual([
        [identityOf(shop, 'src/cart.ts'), '@cart.ts', false],
        [identityOf(shop, 'cart-link.ts'), '@cart-link.ts', true],
        [identityOf(inner, 'cart-inner.ts'), '@cart-inner.ts', false],
      ])

      await select(shop, inner, docs)
      const three = await all(session, 'cart')
      expect(three.map(({ shown }) => shown).toSorted()).toEqual([
        '@cart-inner.ts',
        '@cart-link.ts',
        '@docs/cart.ts',
        '@shop/cart.ts',
      ])
      const inReach = [join(docs.directory, 'cart.ts'), join(shop.directory, 'src/cart.ts')]
      const barred = [
        join(blog.directory, 'cart-blog.ts'),
        join(root, 'cart-outside.ts'),
        join(shop.directory, 'cart-twice.ts'),
      ]
      const read = await readable(inReach)
      for (const path of barred)
        expect(await readable([path]), path).toMatch(
          /not.*authori|outside|not allowed|other name|hard link|cannot/iu,
        )
      expect(read).not.toMatch(/outside|not allowed/iu)

      put(docs.directory, 'fresh/cart-new.ts')
      expect((await all(session, 'cart-new')).map(({ shown }) => shown)).toEqual(['@cart-new.ts'])
      await step(session, [
        files('write', { path: join(docs.directory, 'cart-made.ts'), text: 'x\n', mode: 'create' }),
      ])
      await pollUntil(
        'the file the agent made to be found in the opening there is',
        async () => (await from(session, { words: 'cart-made' })).things.length,
        count => count === 1,
      )

      const whole = await from(session, { words: 'dist/cart.js' })
      expect(whole.things).toMatchObject([
        { identity: identityOf(shop, 'dist/cart.js'), ignored: true },
      ])
      const shelf = await from(session, {
        recent: [{ source: 'workspace', identity: identityOf(docs, 'cart.ts'), why: 'changed' }],
      })
      expect(shelf.things.map(({ name, why }) => [name, why])).toEqual([
        ['cart.ts', 'changed'],
        ['shop', null],
        ['src', null],
        ['inner', null],
        ['docs', null],
        ['fresh', null],
      ])
      const inside = await from(session, {
        within: { source: 'workspace', identity: identityOf(shop, 'src') },
      })
      expect(inside.things.map(({ name }) => name)).toEqual(['cart.ts'])

      const used = [{ workspace: blog.workspace, instance: blog.instance }]
      const others = await from(session, { words: 'coupon', used })
      expect(others.things).toEqual([])
      expect(others.unattached).toMatchObject([
        { thing: { name: 'blog' }, attach: used[0], holds: 'coupon.md' },
      ])

      const at = await locate(session, { path: join(docs.directory, 'cart.ts') })
      expect(at).toMatchObject({
        outcome: 'succeeded',
        body: { thing: { identity: identityOf(docs, 'cart.ts'), shown: '@docs/cart.ts' } },
      })
      const version =
        at.outcome === 'succeeded' && at.body.thing !== null ? at.body.thing.version : null
      expect(version).toMatch(/^sha256:/u)
      const nowhere = await locate(session, { path: join(root, 'never.ts') })
      expect(nowhere).toEqual({ outcome: 'succeeded', body: { thing: null } })
      for (const path of [...barred, join(blog.directory, 'none.ts')])
        expect(await locate(session, { path }), path).toEqual(nowhere)
      expect(
        await locate(session, { source: 'workspace', identity: identityOf(blog, 'coupon.md') }),
      ).toEqual(nowhere)

      const pointing = (...refs: readonly string[]) =>
        tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          'REF-WORDS',
          ...refs.flatMap(ref => ['--ref', ref]),
        ])
      const sent = await pointing(`${join(docs.directory, 'cart.ts')}:1`, shop.directory)
      expect(sent.status, sent.stderr).toBe(0)
      const kept = (await historyOf(tree, session)).findLast(({ kind }) => kind === 'message.user')
      const told = JSON.stringify(kept?.payload)
      expect(told).toContain(join(docs.directory, 'cart.ts'))
      expect(told).toContain('第 1 到 1 行')
      expect(told).toContain('主工作区')
      const refused = await pointing(join(blog.directory, 'cart-blog.ts'))
      expect([refused.status, refused.stderr]).toEqual([
        3,
        expect.stringContaining('cart-blog.ts') as string,
      ])

      await select(docs)
      const left = (await all(session, 'cart')).map(({ identity }) => identity)
      expect(left.toSorted()).toEqual(
        ['cart-made.ts', 'cart.ts', 'fresh/cart-new.ts'].map(path => identityOf(docs, path)),
      )
      expect(await locate(session, { path: join(shop.directory, 'src/cart.ts') })).toEqual(nowhere)
      expect(await readable([join(shop.directory, 'src/cart.ts')])).not.toContain('x\n1')

      const strange = await ask('0'.repeat(64), { words: 'cart' })
      expect(strange.outcome).not.toBe('succeeded')
    })
  },
)

it(
  'one thing pointed at stays the one it was though the workspaces change places while the words wait; it is told by where it is, and the words and what the session reaches stay as they were',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'mentions-waiting-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    await onReleaseTree({ script: plannedModel, permission: 'bypass-permissions' }, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const docs = await registeredProject(tree, root, 'docs')
      put(shop.directory, 'cart.ts', 'of the shop\n')
      put(docs.directory, 'cart.ts', `of the docs\n${'x'.repeat(3 * 1024 * 1024)}`)
      const created = await cliOk(tree, ['create-session', '--definition', 'coding'])
      const session = String(created.body['session'])
      const select = async (...of: readonly RegisteredWorkspace[]) =>
        cliOk(tree, [
          'select-resource',
          '--session',
          session,
          '--drb',
          await drbOfWorkspaces(tree, of),
        ])
      await select(shop, docs)
      const reach = async () => {
        const { body } = await cliOk(tree, ['read-resource-selection', '--session', session])
        return body['roots']
      }
      const waiting = `touch started; while [ ! -f go ]; do sleep 0.1; done`
      const working = planner(tree)(session, [
        command('Shell', 'execute', { script: waiting }, 'test call'),
      ])
      await pollUntil(
        'the command to start',
        async () => existsSync(join(shop.directory, 'started')),
        started => started,
      )
      const before = await reach()
      const words = '看 /tmp/x 与 me@example.com 旁边的 @cart.ts'
      const pointed = await cliOk(tree, [
        'send-input',
        '--session',
        session,
        '--text',
        words,
        '--ref',
        join(docs.directory, 'cart.ts'),
      ])
      expect(pointed.outcome).toBe('succeeded')
      expect(await reach()).toEqual(before)
      await select(docs, shop)
      writeFileSync(join(shop.directory, 'go'), '')
      await working

      const kept = (await historyOf(tree, session)).findLast(({ kind }) => kind === 'message.user')
      const text = JSON.stringify(kept?.payload)
      expect(text).toContain(JSON.stringify(words).slice(1, -1))
      expect(text).toContain(join(docs.directory, 'cart.ts'))
      expect(text).toContain(docs.instance)
      expect(text).not.toContain(shop.instance)
      expect(text).not.toContain('of the docs')
      expect(text.length).toBeLessThan(6_000)

      if (kept === undefined) throw new Error('the words are not in the log')
      const { message } = kept.payload as { message: { id: string; blocks: { id: string }[] } }
      const said = JSON.stringify([message.id, message.blocks[0]!.id])
      const send = async (input: string, identity: string) =>
        tree.clients.session['send-input']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: sessionRef(session),
          acceptId: `accept-${input}`,
          inputId: input,
          message: treeOf({
            id: await userMessageId(input),
            role: 'user',
            blocks: [
              {
                kind: 'text',
                id: 'b1',
                visibility: { toHuman: true, toModel: true },
                text: `PASSAGE-${input}`,
              },
            ],
          }),
          mentions: [
            {
              source: 'session.passages',
              identity,
              version: null,
              shown: '@passage',
              by: 'person',
              at: null,
              drafted: false,
              lines: { from: 1, to: 1 },
            },
          ],
        } as unknown as Parameters<(typeof tree.clients.session)['send-input']>[0])
      expect(await send('passage', said)).toMatchObject({ outcome: 'succeeded' })
      const last = (await historyOf(tree, session)).findLast(({ kind }) => kind === 'message.user')
      expect(JSON.stringify(last?.payload)).toContain('这次对话里人说过的一段')
      expect(await send('no-passage', '["never","b1"]')).toMatchObject({
        outcome: 'invalid',
        body: { refused: { why: 'gone' } },
      })
    })
  },
)
