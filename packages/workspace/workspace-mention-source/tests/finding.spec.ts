import type { MentionFinding, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceMentionSource } from '@omne-harness/workspace-mention-source'
import { describe, expect, it } from 'vitest'
import { files, given, identity, root, world, wsp, type Instance } from './fixtures.ts'

const SHOP = root(1, 'shop')
const DOCS = root(2, 'docs')
const asking = (over: Partial<MentionFinding> = {}): MentionFinding => ({
  opening: 'o',
  words: '',
  within: null,
  after: null,
  recent: [],
  used: [],
  ...over,
})

function setup(
  instances: Record<string, Instance>,
  attachable?: Parameters<typeof world>[1],
  as: MentionGiven = given([SHOP, DOCS]),
) {
  const ports = world(instances, attachable)
  const source = workspaceMentionSource(ports)
  const find = (over: Partial<MentionFinding> = {}, who = as) => source.find!(who, asking(over))
  const names = async (over: Partial<MentionFinding> = {}, who = as) =>
    (await find(over, who)).things.map(({ shown }) => shown)
  return { ports, find, names }
}

describe('with nothing typed', () => {
  const instances = () => ({
    'i-shop': {
      files: {
        ...files('src/cart.ts', 'README.md', 'lib/a.ts'),
        dist: { kind: 'directory' as const, isIgnored: true },
      },
    },
    'i-docs': { files: files('guide/one.md') },
  })

  it('gives what is at hand and still there, then the workspaces with the directories at their top', async () => {
    const { find } = setup(instances())
    const { things, end } = await find({
      recent: [
        { identity: identity(1, 'shop', 'src/cart.ts'), why: 'open' },
        { identity: identity(1, 'shop', 'gone.ts'), why: 'changed' },
        { identity: identity(3, 'other', 'x.ts'), why: 'pointed' },
        { identity: 'nothing', why: 'pointed' },
        { identity: identity(1, 'shop', 'src'), why: 'pointed' },
      ],
    })
    expect(things.map(({ name, why, kind, opens }) => [name, why, kind, opens])).toEqual([
      ['cart.ts', 'open', '文件', false],
      ['src', 'pointed', '目录', true],
      ['shop', null, '工作区', true],
      ['lib', null, '目录', true],
      ['docs', null, '工作区', true],
      ['guide', null, '目录', true],
    ])
    expect(things[0]).toMatchObject({
      identity: identity(1, 'shop', 'src/cart.ts'),
      directory: 'src',
      workspace: 'shop',
      version: null,
    })
    expect(end).toEqual({ kind: 'all' })
  })

  it('leaves out what no file tool would read, at hand, in a directory and by the words typed', async () => {
    const shop = files('src/cart.ts', 'src/cart-twice.ts')
    shop['src/cart-twice.ts'] = { kind: 'file', isBarred: true }
    const { names } = setup({ 'i-shop': { files: shop } }, [], given([SHOP]))
    const recent = [
      { identity: identity(1, 'shop', 'src/cart-twice.ts'), why: 'changed' as const },
      { identity: identity(1, 'shop', '.git/config'), why: 'pointed' as const },
    ]
    expect(await names({ recent })).toEqual(['@shop', '@src'])
    expect(await names({ within: identity(1, 'shop', 'src') })).toEqual(['@cart.ts'])
    expect(await names({ words: 'cart' })).toEqual(['@cart.ts'])
    expect(await names({ words: 'src/cart-twice.ts' })).toEqual([])
  })

  it('does not go into what is of git', async () => {
    const { find } = setup({ 'i-shop': { files: files('.git/config') } }, [], given([SHOP]))
    for (const path of ['.git', '.GIT'])
      expect(await find({ within: identity(1, 'shop', path) })).toEqual({ things: [] })
  })

  it('goes on from where a page of many directories ended, each told once', async () => {
    const many = files(
      ...Array.from({ length: 120 }, (_, at) => `d${String(at).padStart(3, '0')}/x`),
    )
    const { find } = setup({ 'i-shop': { files: many }, 'i-docs': { files: files('guide/x') } })
    const seen: string[] = []
    let after: string | null = null
    for (let page = 0; page < 10; page++) {
      const { things, end } = await find({ after })
      expect(things.length).toBeLessThanOrEqual(50)
      seen.push(...things.map(({ name }) => name))
      if (end?.kind !== 'more') break
      expect(end.stopped).toBe('page')
      after = end.after
    }
    expect(seen).toEqual([
      'shop',
      ...Object.keys(many).filter(key => !key.includes('/')),
      'docs',
      'guide',
    ])
  })

  it('within a directory gives the next level of it, and nothing of one the session does not reach', async () => {
    const { find, names } = setup(instances())
    expect(await names({ within: identity(1, 'shop') })).toEqual(['@README.md', '@lib', '@src'])
    expect(await names({ within: identity(1, 'shop', 'src') })).toEqual(['@cart.ts'])
    const other = await find({ within: identity(3, 'other') })
    expect(other).toEqual({ things: [] })
    expect(await find({ within: identity(1, 'shop'), words: 'x' }, given([DOCS]))).toEqual(other)
  })
})

describe('by the words typed', () => {
  it('orders by how the name matches, then by what is at hand, then by the shortest', async () => {
    const { names } = setup({
      'i-shop': { files: files('a/my-cart.ts', 'a/cart-list.ts', 'a/cart.ts', 'cart/z.ts') },
      'i-docs': { files: files('cart-old.md') },
    })
    expect(await names({ words: 'cart' })).toEqual([
      '@cart',
      '@cart.ts',
      '@cart-old.md',
      '@cart-list.ts',
      '@my-cart.ts',
      '@z.ts',
    ])
    const recent = [{ identity: identity(1, 'shop', 'a/cart-list.ts'), why: 'pointed' as const }]
    expect((await names({ words: 'cart', recent }))[0]).toBe('@cart-list.ts')
  })

  it('writes the name of the workspace where another has a file of that name, or may have', async () => {
    const shop = { files: files('src/cart.ts', 'src/only.ts') }
    const { names } = setup({ 'i-shop': shop, 'i-docs': { files: files('cart.ts') } })
    expect((await names({ words: 'cart' })).toSorted()).toEqual(['@docs/cart.ts', '@shop/cart.ts'])
    expect(await names({ words: 'only' })).toEqual(['@only.ts'])
    expect(await names({ words: 'cart' }, given([SHOP]))).toEqual(['@cart.ts'])
    const unsure = setup({ 'i-shop': shop, 'i-docs': { files: {}, isPartial: true } })
    expect(await unsure.names({ words: 'only' })).toEqual(['@shop/only.ts'])
  })

  it('finds a workspace by its name', async () => {
    const { find } = setup({ 'i-shop': { files: {} }, 'i-docs': { files: {} } })
    expect((await find({ words: 'shop' })).things).toMatchObject([
      {
        identity: identity(1, 'shop'),
        kind: '工作区',
        match: 'name-start',
        directory: '/home/shop',
      },
    ])
  })

  it('finds what is ignored only by its whole path, and what is of git never', async () => {
    const { find } = setup({
      'i-shop': {
        files: {
          ...files('src/a.ts'),
          'dist/a.js': { kind: 'file', isIgnored: true },
          '.git/config': { kind: 'file', isIgnored: true },
        },
      },
      'i-docs': { files: {} },
    })
    expect((await find({ words: 'a.js' })).things).toEqual([])
    expect((await find({ words: 'dist/a.js' })).things).toMatchObject([
      { identity: identity(1, 'shop', 'dist/a.js'), isIgnored: true },
    ])
    expect((await find({ words: '.git/config' })).things).toEqual([])
    expect(
      (await find({ words: 'a.js', within: identity(1, 'shop', 'dist') })).things,
    ).toHaveLength(1)
  })

  it('tells links, and that they are not gone into', async () => {
    const { find } = setup({
      'i-shop': { files: { current: { kind: 'link' } } },
      'i-docs': { files: {} },
    })
    expect((await find({ words: 'curr' })).things).toMatchObject([
      { isLink: true, opens: false, kind: '链接' },
    ])
  })
})

describe('roots that lie in each other', () => {
  const inner = root(2, 'app', { directory: '/home/shop/packages/app' })
  const nested = {
    'i-shop': { files: files('packages/app/src/cart.ts', 'packages/lib/cart.ts') },
    'i-app': { files: files('src/cart.ts') },
  }

  it('give each file once, by the deepest, and before the page is cut', async () => {
    const { find } = setup(nested, [], given([SHOP, inner]))
    expect((await find({ words: 'cart.ts' })).things.map(each => each.identity)).toEqual([
      identity(2, 'app', 'src/cart.ts'),
      identity(1, 'shop', 'packages/lib/cart.ts'),
    ])
    const alone = setup({ ...nested, 'i-shop': { files: files('packages/app/src/cart.ts') } })
    expect(await alone.names({ words: 'cart.ts' }, given([SHOP, inner]))).toEqual(['@cart.ts'])
    const many = Array.from({ length: 60 }, (_, at) => `f${String(at + 10)}.ts`)
    const full = setup(
      {
        'i-shop': { files: files(...many.map(name => `packages/app/${name}`), 'late-f.ts') },
        'i-app': { files: files(...many) },
      },
      [],
      given([SHOP, inner]),
    )
    const first = await full.find({ words: 'f' })
    expect(new Set(first.things.map(each => each.identity)).size).toBe(50)
    const end = first.end
    if (end?.kind !== 'more') throw new Error('there is more')
    const rest = await full.find({ words: 'f', after: end.after })
    expect([...first.things, ...rest.things]).toHaveLength(61)
    expect(rest.end).toEqual({ kind: 'all' })
  })

  it('give a path typed whole to the deepest root it is in, ignored or not', async () => {
    const hidden = { 'packages/app/out/x.js': { kind: 'file' as const, isIgnored: true } }
    const own = { 'out/x.js': { kind: 'file' as const, isIgnored: true } }
    const { find } = setup(
      { 'i-shop': { files: hidden }, 'i-app': { files: own } },
      [],
      given([SHOP, inner]),
    )
    for (const words of ['packages/app/out/x.js', 'out/x.js'])
      expect((await find({ words })).things.map(each => each.identity)).toEqual([
        identity(2, 'app', 'out/x.js'),
      ])
    const within = identity(1, 'shop', 'packages')
    expect((await find({ words: 'app/out/x.js', within })).things).toMatchObject([
      { identity: identity(2, 'app', 'out/x.js') },
    ])
  })

  it('give the inner root for the directory it is, and look in it from a directory above it', async () => {
    const { find } = setup(nested, [], given([SHOP, inner]))
    const packages = identity(1, 'shop', 'packages')
    const seen = async (over: Partial<MentionFinding>) =>
      (await find(over)).things.map(each => each.identity)
    expect(await seen({ within: packages })).toEqual([
      identity(2, 'app'),
      identity(1, 'shop', 'packages/lib'),
    ])
    expect((await seen({ within: packages, words: 'cart' })).toSorted()).toEqual([
      identity(1, 'shop', 'packages/lib/cart.ts'),
      identity(2, 'app', 'src/cart.ts'),
    ])
    expect(await seen({ within: packages, words: 'app' })).toEqual([identity(2, 'app')])
    for (const within of [identity(1, 'shop', 'packages/app'), identity(2, 'app')]) {
      expect(await seen({ within })).toEqual([identity(2, 'app', 'src')])
      expect(await seen({ within, words: 'cart' })).toEqual([identity(2, 'app', 'src/cart.ts')])
    }
  })

  it('take what is at hand for the same one, by whichever root it was named', async () => {
    const { find } = setup(nested, [], given([SHOP, inner]))
    const recent = [
      { identity: identity(1, 'shop', 'packages/app/src/cart.ts'), why: 'open' as const },
    ]
    const { things } = await find({ recent })
    expect(things[0]).toMatchObject({ identity: identity(2, 'app', 'src/cart.ts'), why: 'open' })
    expect((await find({ recent, words: 'cart' })).things[0]).toMatchObject({
      identity: identity(2, 'app', 'src/cart.ts'),
    })
  })

  it('leave to the outer what the inner cannot be read for', async () => {
    const { find } = setup(
      { ...nested, 'i-app': { files: {}, refused: { kind: 'unavailable', diagnostic: 'x' } } },
      [],
      given([SHOP, inner]),
    )
    const { things, missing } = await find({ words: 'cart.ts' })
    expect(things).toHaveLength(2)
    expect(missing).toEqual([{ name: 'app', reason: 'unavailable' }])
  })

  it('give every file once and none twice, however they lie in each other', async () => {
    const places = ['a', 'b', 'c']
    const all = places.flatMap(one => [
      `${one}/f1.ts`,
      ...places.flatMap(two => [`${one}/${two}/f2.ts`, `${one}/${two}/deep/f3.ts`]),
    ])
    for (let picked = 1; picked < 1 << 6; picked++) {
      const inner = ['a', 'b', 'a/a', 'a/b', 'b/c', 'a/a/deep'].filter(
        (_, at) => picked & (1 << at),
      )
      const instances: Record<string, Instance> = { 'i-shop': { files: files(...all) } }
      const roots = [SHOP]
      for (const [at, directory] of inner.entries()) {
        const name = `r${String(at)}`
        const under = all.filter(path => path.startsWith(`${directory}/`))
        const own = under.map(path => path.slice(directory.length + 1))
        instances[`i-${name}`] = { files: files(...own) }
        roots.push(root(at + 2, name, { directory: `/home/shop/${directory}` }))
      }
      const { find } = setup(instances, [], given(roots.toReversed()))
      const found = (await find({ words: 'f .ts' })).things.map(({ identity: of }) => {
        const [, , instance, path] = JSON.parse(of) as [string, string, string, string]
        const { directory } = roots.find(each => each.instance === instance)!
        return `${directory}/${path}`.slice('/home/shop/'.length)
      })
      expect(found.toSorted(), inner.join(' ')).toEqual(all.toSorted())
    }
  })

  it('show a file of one directory attached twice once', async () => {
    const twice = root(1, 'shop', { workspace: wsp(3), instance: 'i-same' })
    const { find } = setup(
      { 'i-shop': { files: files('cart.ts') }, 'i-same': { files: files('cart.ts') } },
      [],
      given([SHOP, twice]),
    )
    expect((await find({ words: 'cart' })).things).toHaveLength(1)
  })
})

describe('what is not all', () => {
  it('says so while names are still being read, and starts again', async () => {
    const shop: Instance = { files: files('cart.ts'), isPartial: true }
    const { find } = setup({ 'i-shop': shop }, [], given([SHOP]))
    const first = await find({ words: 'c' })
    if (first.end?.kind !== 'more') throw new Error('there is more')
    expect(first.end.stopped).toBe('time')
    shop.isPartial = false
    const { things, end } = await find({ words: 'c', after: first.end.after })
    expect([things.length, end]).toEqual([1, { kind: 'all' }])
  })

  it('names what cannot be looked in, with why, and gives the rest', async () => {
    const { find } = setup(
      {
        'i-shop': { files: files('cart.ts') },
        'i-docs': { files: {}, refused: { kind: 'instance-unavailable', reason: 'moved' } },
      },
      [],
      given([SHOP, DOCS], [{ name: 'notes', reason: 'no-answer' }]),
    )
    const { things, missing } = await find({ words: 'cart' })
    expect(things).toHaveLength(1)
    expect(missing).toEqual([
      { name: 'notes', reason: 'no-answer' },
      { name: 'docs', reason: 'moved' },
    ])
    expect((await find()).missing).toEqual(missing)
  })

  it('finds every file of roots whose names are not held, each once, after those that are', async () => {
    const many = (count: number, start: string) =>
      files(...Array.from({ length: count }, (_, at) => `${start}${String(at + 100)}.ts`))
    const notes = root(3, 'notes')
    const { find } = setup(
      {
        'i-shop': { files: many(70, 'a'), isWalked: true },
        'i-docs': { files: many(60, 'b') },
        'i-notes': { files: many(20, 'c'), isWalked: true },
      },
      [],
      given([SHOP, DOCS, notes]),
    )
    const seen: string[] = []
    let after: string | null = null
    for (let page = 0; page < 20; page++) {
      const { things, end } = await find({ words: 'ts', after })
      seen.push(...things.map(({ name }) => name))
      if (end?.kind !== 'more') break
      after = end.after
    }
    expect(seen).toHaveLength(150)
    expect(new Set(seen).size).toBe(150)
    expect(seen.slice(0, 60).every(name => name.startsWith('b'))).toBe(true)
  })

  it('is not held up by a root that never answers, which is named', async () => {
    const ports = world({ 'i-shop': { files: files('cart.ts', 'src/a.ts') } })
    const never = () => new Promise<never>(() => {})
    const [names, held] = [ports.names()!, ports.files()!]
    const source = workspaceMentionSource({
      ...ports,
      withinMs: async () => 10,
      attachable: never,
      names: () => ({
        ...names,
        find: (access, at, ...rest) =>
          at.instance === 'i-docs' ? never() : names.find(access, at, ...rest),
      }),
      files: () => ({
        ...held,
        look: (access, at) => (at.instance === 'i-docs' ? never() : held.look(access, at)),
        list: (access, at, ...rest) =>
          at.instance === 'i-docs' ? never() : held.list(access, at, ...rest),
      }),
    })
    const both = given([SHOP, DOCS])
    const typed = await source.find!(both, asking({ words: 'cart' }))
    expect(typed.things.map(({ name }) => name)).toEqual(['cart.ts'])
    expect(typed.missing).toEqual([
      { name: 'docs', reason: 'unavailable' },
      { name: '没挂上的工作区', reason: 'unavailable' },
    ])
    const shown = await source.find!(both, asking())
    expect(shown.things.map(({ name }) => name)).toEqual(['shop', 'src', 'docs'])
    expect(shown.missing).toEqual([{ name: 'docs', reason: 'unavailable' }])
  })

  it('gives what was read when its time was over', async () => {
    const ports = world({ 'i-shop': { files: files('cart.ts'), isPartial: true } })
    const names = ports.names()!
    const source = workspaceMentionSource({
      ...ports,
      withinMs: async () => 10,
      names: () => ({
        ...names,
        find: async (access, at, finding, signal) => {
          await new Promise<void>(resolve => {
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          return names.find(access, at, finding, signal)
        },
      }),
    })
    const { things, end, missing } = await source.find!(given([SHOP]), asking({ words: 'c' }))
    expect([things.length, end?.kind, missing]).toEqual([1, 'more', []])
  })

  it('gives what was read when it is told to stop', async () => {
    const ports = world({ 'i-shop': { files: files('cart.ts'), isPartial: true } })
    const names = ports.names()!
    const source = workspaceMentionSource({
      ...ports,
      names: () => ({
        ...names,
        find: async (access, at, finding, signal) => {
          await new Promise<void>(resolve => {
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          return names.find(access, at, finding, signal)
        },
      }),
    })
    const stop = new AbortController()
    const looking = source.find!({ ...given([SHOP]), signal: stop.signal }, asking({ words: 'c' }))
    setTimeout(() => stop.abort(), 5)
    const { things, missing } = await looking
    expect([things.length, missing]).toEqual([1, []])
  })

  it('takes a place it cannot read for the start', async () => {
    const { names } = setup({ 'i-shop': { files: files('cart.ts') } }, [], given([SHOP]))
    for (const after of ['', '{', '{"best":7}'])
      expect(await names({ words: 'c', after })).toHaveLength(1)
  })
})

describe('a session that may not read files now', () => {
  const instances = {
    'i-shop': { files: files('src/cart.ts') },
    'i-docs': { files: {} },
    'i-blog': { files: files('cart.md') },
  }
  const blog = { workspace: wsp(4), instance: 'i-blog', name: 'blog', directory: '/home/blog' }
  const looking = (mayRead: boolean | 'asks-first' | 'unavailable') => {
    const ports = { ...world(instances, [blog]), mayRead: async () => mayRead }
    const source = workspaceMentionSource(ports)
    return (over: Partial<MentionFinding>) => source.find!(given([SHOP, DOCS]), asking(over))
  }
  const used = [{ workspace: blog.workspace, instance: blog.instance }]
  const recent = [{ identity: identity(1, 'shop', 'src/cart.ts'), why: 'open' as const }]

  it('finds no file or directory, as if there were none, and still its workspaces', async () => {
    const find = looking(false)
    for (const words of ['cart', 'src/cart.ts', 'no-such'])
      expect(await find({ words, used, recent })).toEqual({
        things: [],
        unattached: [],
        missing: [],
        end: { kind: 'all' },
      })
    const names = async (over: Partial<MentionFinding>) =>
      (await find(over)).things.map(({ name }) => name)
    expect(await names({ recent })).toEqual(['shop', 'docs'])
    expect(await names({ words: 'shop' })).toEqual(['shop'])
    expect(await names({ within: identity(1, 'shop') })).toEqual([])
    expect((await find({ words: 'blog' })).unattached).toMatchObject([{ holds: null }])
  })

  it('finds them where reading one is only asked about first', async () => {
    const { things } = await looking('asks-first')({ words: 'cart' })
    expect(things.map(({ name }) => name)).toEqual(['cart.ts'])
  })

  it('that cannot be told fails, and does not say that there is nothing', async () => {
    await expect(looking('unavailable')({ words: 'cart' })).rejects.toThrow()
  })
})

describe('workspaces that are not attached', () => {
  const blog = { workspace: wsp(4), instance: 'i-blog', name: 'blog', directory: '/home/blog' }
  const wiki = { workspace: wsp(5), instance: 'i-wiki', name: 'wiki', directory: '/home/wiki' }
  const instances = {
    'i-shop': { files: files('blog.ts') },
    'i-docs': { files: {} },
    'i-blog': { files: files('src/coupon.md', 'old/my-coupon.md') },
    'i-wiki': { files: files('coupon/list.md') },
  }
  const used = [blog, wiki].map(({ workspace, instance }) => ({ workspace, instance }))

  it('are found by their names, apart from what is found, with what it takes to attach one', async () => {
    const { find, ports } = setup(instances, [blog, wiki, { ...blog, instance: 'i-shop' }])
    const { things, unattached } = await find({ words: 'blog' })
    expect(things.map(({ name }) => name)).toEqual(['blog.ts'])
    expect(unattached).toMatchObject([
      {
        thing: { identity: identity(4, 'blog'), name: 'blog', directory: '/home/blog' },
        attach: { workspace: wsp(4), instance: 'i-blog' },
        holds: null,
      },
    ])
    expect(JSON.stringify(ports.asked)).not.toContain('i-blog')
  })

  it('are listed once for an opening, and each is told of only while the session may attach it', async () => {
    const ports = world(instances, [blog, wiki])
    let lists = 0
    const mayNot = new Set<string>()
    const source = workspaceMentionSource({
      ...ports,
      attachable: async (...asked) => (lists++, ports.attachable(...asked)),
      canAttach: async (_access, { instance }) => !mayNot.has(instance),
    })
    const names = async (words: string, opening = 'o') =>
      (await source.find!(given([SHOP, DOCS]), asking({ words, opening }))).unattached?.map(
        ({ thing }) => thing.name,
      )
    expect(await names('w')).toEqual(['wiki'])
    expect(await names('wi')).toEqual(['wiki'])
    expect(lists).toBe(1)
    mayNot.add('i-wiki')
    expect(await names('wik')).toEqual([])
    expect(await names('blog', 'o-2')).toEqual(['blog'])
    expect(lists).toBe(2)
  })

  it('are looked in only when used of late, and give the name of one file', async () => {
    const { find } = setup(instances, [blog, wiki])
    expect((await find({ words: 'coupon' })).unattached).toEqual([])
    const { things, unattached } = await find({ words: 'coupon', used })
    expect(things).toEqual([])
    expect(unattached?.map(({ thing, holds }) => [thing.name, holds])).toEqual([
      ['blog', 'coupon.md'],
      ['wiki', 'list.md'],
    ])
  })

  it('are asked for again while they are being read, but not without end when they are too large to hold', async () => {
    const wikiFiles = files(...Array.from({ length: 80 }, (_, at) => `page-${String(at)}.md`))
    const end = async (over: Partial<Instance>) => {
      const held = { ...instances, 'i-wiki': { files: wikiFiles, ...over } }
      return (await setup(held, [wiki]).find({ words: 'page', used })).end
    }
    expect(await end({ isPartial: true })).toMatchObject({ kind: 'more', stopped: 'time' })
    expect(await end({ isWalked: true })).toEqual({ kind: 'all' })
  })

  it('that cannot be used now, or never were, are not told of', async () => {
    const { find } = setup(instances, [])
    expect((await find({ words: 'coupon', used })).unattached).toEqual([])
  })

  it('are not looked for within a directory, on a later page, or with nothing typed', async () => {
    const { find } = setup(instances, [blog])
    expect((await find({ words: 'blog', within: identity(1, 'shop') })).unattached).toEqual([])
    expect((await find()).unattached).toBeUndefined()
  })
})
