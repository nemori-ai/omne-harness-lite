import { createHash } from 'node:crypto'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import { lineChanges, linesOf } from '@omne-harness/line-changes'
import { createFileChanges } from '@omne-harness/workspace'
import { createMemoryStore, fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import {
  PERSON,
  type ChangeAuthor,
  type ContentVersion,
  type InstanceId,
  type RelativePath,
  type TouchedHere,
  type Unheard,
  type UnheardAsked,
  type Verification,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { array, assert as property, asyncProperty, constantFrom, integer, record } from 'fast-check'
import { describe, expect, it } from 'vitest'

const [ALICE, BOB] = [fakeAccess(1), fakeAccess(2)]
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const AT = { workspace: fakeWorkspaceId(1), instance: INSTANCE }
const OWN = 'session:own'
const text = (parsed: { ok: true; value: string } | { ok: false }) => {
  if (!parsed.ok) throw new Error('fixture')
  return parsed.value
}
const sha = (content: string): ContentVersion =>
  `sha256:${createHash('sha256').update(content).digest('hex')}`
const at = (path: string) => path as RelativePath
const agent = (reference: string): ChangeAuthor => ({ reference, name: 'agent' })

/** One instance on a disk of its own: what is written is on it at once, and on record when it is recorded. */
async function world() {
  const store = createMemoryStore()
  await store.register({
    tenant: text(tenantCodec.encode(ALICE.tenant)),
    operation: 'r',
    digest: 'd',
    workspace: text(workspaceCodec.encode(AT.workspace)),
    instance: INSTANCE,
    type: 'plain' as never,
    node: 'n',
    occupancy: '/a',
    address: '/a',
    material: {},
  })
  const clock = { now: 10_000 }
  const disk = new Map<string, { content: string; modifiedMs: number }>()
  const cost = { looks: 0, reads: 0, pages: 0 }
  /** What a look at a file comes to instead, by its path. */
  const troubles = new Map<string, () => Promise<{ kind: 'unavailable'; diagnostic: string }>>()
  let verification: Verification = {
    kind: 'attachable',
    directory: '/a',
    rootIdentity: '1:1',
  } as Verification
  const contents: Pick<WorkspaceContents, 'stat' | 'read'> = {
    async stat({ path }) {
      cost.looks += 1
      const trouble = troubles.get(path)
      if (trouble !== undefined) return trouble()
      const file = disk.get(path)
      if (file === undefined) return { kind: 'absent' }
      const { content, modifiedMs } = file
      return { kind: 'read', value: { kind: 'file', bytes: content.length, modifiedMs } }
    },
    async read({ path }) {
      cost.reads += 1
      const file = disk.get(path)
      if (file === undefined) return { kind: 'absent' }
      const { content } = file
      const part = new Uint8Array()
      return {
        kind: 'read',
        value: { version: sha(content), bytes: content.length, from: 0, part },
      }
    },
  }
  const whileWaiting: (() => Promise<unknown> | void)[] = []
  const changes = createFileChanges<string>({
    store: {
      ...store,
      changes: query => ((cost.pages += 1), store.changes(query)),
    },
    instances: { verify: async () => verification },
    contents,
    news: { recorded: () => undefined },
    now: () => clock.now,
    keepMs: async () => 1_000_000,
    after(ms, run) {
      let isLeft = false
      queueMicrotask(async () => {
        clock.now += ms
        await whileWaiting.shift()?.()
        if (!isLeft) run()
      })
      return () => void (isLeft = true)
    },
    diagnose: () => undefined,
  })
  let made = 0
  const put = (path: string, content: string) =>
    void disk.set(path, { content, modifiedMs: clock.now })
  const write = async (by: ChangeAuthor, path: string, content: string, tenant = ALICE.tenant) => {
    clock.now += 10
    const before = disk.get(path)?.content
    put(path, content)
    const id = `change-${(made += 1)}`
    const change = {
      id,
      atMs: clock.now,
      by,
      files: [
        {
          kind: 'written',
          path: at(path),
          before: before === undefined ? 'absent' : sha(before),
          after: sha(content),
          lines: lineChanges(before ?? '', content),
        },
      ],
    } as const
    await changes.record(tenant, AT, change)
    return id
  }
  const move = async (by: ChangeAuthor, from: string, to: string) => {
    clock.now += 10
    for (const [path, file] of Array.from(disk))
      if (path === from || path.startsWith(`${from}/`)) {
        disk.delete(path)
        disk.set(`${to}${path.slice(from.length)}`, file)
      }
    const files = [{ kind: 'moved', from: at(from), path: at(to) } as const]
    const id = `change-${(made += 1)}`
    await changes.record(ALICE.tenant, AT, { id, atMs: clock.now, by, files })
    return id
  }
  /** What a session that saw the file as it is now knows of it. */
  const seen = (path: string, over: Partial<TouchedHere> = {}): TouchedHere => {
    const file = disk.get(path)
    if (file === undefined) throw new Error(path)
    const { content, modifiedMs } = file
    return {
      path: at(path),
      sinceMs: clock.now,
      knownMs: clock.now,
      version: sha(content),
      stamp: { sizeBytes: content.length, modifiedMs },
      isGone: false,
      isTold: false,
      isCompared: false,
      ...over,
    }
  }
  /** What it knows after it was told: each file as it was found then. */
  const knownAfter = (
    files: readonly TouchedHere[],
    { found }: Extract<Unheard, { kind: 'read' }>,
  ): readonly TouchedHere[] => {
    const marked = new Map(files.map(file => [file.path, file]))
    for (const { path, from, ...state } of found) {
      const known = marked.get(from ?? path) ?? marked.get(path)
      if (known === undefined) throw new Error(path)
      marked.set(path, { ...known, path, ...state, isTold: true, knownMs: clock.now })
    }
    return [...marked.values()]
  }
  const ask = async (files: readonly TouchedHere[], over: Partial<UnheardAsked> = {}) => {
    const answer = await changes.unheard(ALICE, AT, {
      reader: OWN,
      after: null,
      files,
      mayRead: async () => true,
      signal: new AbortController().signal,
      ...over,
    })
    if (answer.kind !== 'read') throw new Error(JSON.stringify(answer))
    return answer
  }
  return {
    ask,
    changes,
    clock,
    cost,
    disk,
    knownAfter,
    move,
    put,
    seen,
    troubles,
    whileWaiting,
    write,
    verifies: (next: Verification) => void (verification = next),
  }
}

const CART = 'a\nb\nc\nd\ne\n'
const linesOfAll = ({ changes }: Extract<Unheard, { kind: 'read' }>) =>
  changes.map(({ files }) =>
    files.map(({ path, lines }) => [path, lines?.map(({ after }) => [after.start, after.count])]),
  )

describe('what others changed in files a session touched', () => {
  it('names who, which lines and to what; of its own changes and of files it never touched it tells nothing', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    w.put('other.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(agent(OWN), 'cart.ts', 'A\nb\nc\nd\ne\n')
    const mine = [{ ...w.seen('cart.ts'), sinceMs: files[0]!.sinceMs }]
    await w.write(PERSON, 'other.ts', 'x\n')
    const id = await w.write(PERSON, 'cart.ts', 'A\nb\nc\nD\ne\n')
    const answer = await w.ask(mine)
    expect(answer.changes).toEqual([
      {
        id,
        by: { kind: 'named', ...PERSON },
        besides: { count: 0, first: [] },
        files: [
          {
            path: 'cart.ts',
            how: 'changed',
            from: null,
            version: sha('A\nb\nc\nD\ne\n'),
            lines: [
              {
                before: { start: 3, count: 1 },
                after: { start: 3, count: 1 },
                text: { removed: ['d'], added: ['D'] },
              },
            ],
          },
        ],
      },
    ])
    expect(answer.found).toMatchObject([
      { path: 'cart.ts', version: sha('A\nb\nc\nD\ne\n'), isCompared: false },
    ])
  })

  it('tells of each once: from the position it answered nothing is new, and what it found is what is known', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(PERSON, 'cart.ts', 'A\nb\nc\nd\ne\n')
    await w.write(PERSON, 'cart.ts', 'A\nB\nc\nd\ne\n')
    const first = await w.ask(files)
    expect(first.changes).toHaveLength(2)
    const again = await w.ask([w.seen('cart.ts', { sinceMs: files[0]!.sinceMs })], {
      after: first.position,
    })
    expect(again).toMatchObject({ position: first.position, changes: [], found: [] })
  })

  it('tells nothing of a change made before the session touched the file', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    await w.write(PERSON, 'cart.ts', 'A\n')
    w.clock.now += 10
    expect((await w.ask([w.seen('cart.ts')])).changes).toEqual([])
    w.put('first.ts', CART)
    const first = w.seen('first.ts')
    await w.write(PERSON, 'cart.ts', 'B\n')
    w.clock.now += 10
    expect((await w.ask([first, w.seen('cart.ts')])).changes).toEqual([])
  })

  it('counts the lines as the file is now, whoever changed it since', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(PERSON, 'cart.ts', 'a\nb\nc\nD\ne\n')
    await w.write(agent('session:other'), 'cart.ts', '1\n2\na\nb\nc\nD\ne\n')
    await w.write(agent(OWN), 'cart.ts', '1\n2\nb\nc\nD\ne\n')
    expect(linesOfAll(await w.ask(files))).toEqual([
      [['cart.ts', [[4, 1]]]],
      [['cart.ts', [[0, 2]]]],
    ])
  })

  it('says which lines where the session wrote after it over what it had not seen whole', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const { sinceMs } = w.seen('cart.ts')
    await w.write(PERSON, 'cart.ts', 'a\nB\nc\nd\ne\n')
    await w.write(agent(OWN), 'cart.ts', 'a\nB\nc\nd\ne\nf\n')
    const answer = await w.ask([w.seen('cart.ts', { sinceMs, version: null })])
    expect(linesOfAll(answer)).toEqual([[['cart.ts', [[1, 1]]]]])
    expect(answer.found).toMatchObject([{ path: 'cart.ts', version: null }])
  })

  it('says only that it changed where another program changed it after', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(PERSON, 'cart.ts', 'a\nb\nc\nD\ne\n')
    w.clock.now += 5_000
    w.put('cart.ts', '0\na\nb\nc\nD\ne\n')
    w.clock.now += 5_000
    const answer = await w.ask(files)
    expect(answer.changes).toMatchObject([
      { by: { kind: 'named' }, files: [{ path: 'cart.ts', lines: null }] },
      { by: { kind: 'unknown' }, files: [{ path: 'cart.ts', how: 'changed', lines: null }] },
    ])
    expect(answer.found).toMatchObject([{ path: 'cart.ts', isCompared: true }])
  })

  it('finds by comparing what no record tells of: changed and removed, but not one only written again alike', async () => {
    const w = await world()
    for (const path of ['changed.ts', 'gone.ts', 'alike.ts']) w.put(path, CART)
    const files = ['changed.ts', 'gone.ts', 'alike.ts'].map(path => w.seen(path))
    w.clock.now += 5_000
    w.put('changed.ts', 'x\n')
    w.put('alike.ts', CART)
    w.disk.delete('gone.ts')
    w.clock.now += 5_000
    const answer = await w.ask(files)
    expect(answer.changes).toMatchObject([
      { by: { kind: 'unknown' }, files: [{ path: 'changed.ts', how: 'changed' }] },
      { by: { kind: 'unknown' }, files: [{ path: 'gone.ts', how: 'removed' }] },
    ])
    expect(answer.found.map(({ path, version }) => [path, version])).toEqual([
      ['changed.ts', sha('x\n')],
      ['gone.ts', null],
    ])
  })

  it('waits for the record of a change just written, and tells of it once, by who made it', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    w.clock.now += 5_000
    w.put('cart.ts', 'late\n')
    const { stamp, version } = w.seen('cart.ts')
    w.whileWaiting.push(
      () => undefined,
      async () => {
        await w.changes.record(ALICE.tenant, AT, {
          id: 'late',
          atMs: stamp!.modifiedMs,
          by: PERSON,
          files: [
            {
              kind: 'written',
              path: at('cart.ts'),
              before: sha(CART),
              after: version,
              lines: null,
            },
          ],
        })
      },
    )
    expect((await w.ask(files)).changes).toMatchObject([{ id: 'late', by: { kind: 'named' } }])
  })

  it('does not tell again by name what it told of before any record said who', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const [before] = [w.seen('cart.ts')]
    w.clock.now += 5_000
    w.put('cart.ts', 'late\n')
    const changedMs = w.clock.now
    w.clock.now += 5_000
    const first = await w.ask([before])
    expect(first.changes).toMatchObject([{ by: { kind: 'unknown' } }])
    await w.changes.record(ALICE.tenant, AT, {
      id: 'late',
      atMs: changedMs,
      by: PERSON,
      files: [
        {
          kind: 'written',
          path: at('cart.ts'),
          before: sha(CART),
          after: sha('late\n'),
          lines: null,
        },
      ],
    })
    const known = w.seen('cart.ts', { sinceMs: before.sinceMs, isCompared: true })
    expect((await w.ask([known], { after: first.position })).changes).toEqual([])
  })

  it('takes what the session wrote itself for its own though its record was read before', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(agent(OWN), 'cart.ts', 'mine\n')
    const { position } = await w.ask([])
    const answer = await w.ask(files, { after: Math.max(1, position) })
    expect(answer.changes).toEqual([])
  })

  it('names neither the file nor what changed where it may not be read, and leaves the rest', async () => {
    const w = await world()
    for (const path of ['open.ts', 'secret.ts', 'secret-too.ts']) w.put(path, CART)
    const files = ['open.ts', 'secret.ts', 'secret-too.ts'].map(path => w.seen(path))
    await w.write(PERSON, 'secret.ts', 'hidden\n')
    await w.write(PERSON, 'open.ts', 'shown\n')
    w.clock.now += 5_000
    w.put('secret-too.ts', 'hidden\n')
    w.clock.now += 5_000
    const answer = await w.ask(files, { mayRead: async path => !path.startsWith('secret') })
    expect(answer.changes).toMatchObject([{ files: [{ path: 'open.ts' }] }])
    expect(JSON.stringify(answer)).not.toMatch(/secret|hidden/u)
  })

  it('tells nothing to a tenant that has no relation any more, nor while that cannot be told', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(PERSON, 'cart.ts', 'x\n')
    const asked = {
      reader: OWN,
      after: null,
      files,
      mayRead: async () => true,
      signal: new AbortController().signal,
    }
    for (const verification of [
      { kind: 'not-permitted' },
      { kind: 'unavailable', diagnostic: 'authority' },
    ] as Verification[]) {
      w.verifies(verification)
      expect(await w.changes.unheard(ALICE, AT, asked)).toEqual(verification)
    }
  })

  it('names another tenant only as another participant', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(agent(OWN), 'cart.ts', 'theirs\n', BOB.tenant)
    expect((await w.ask(files)).changes).toMatchObject([{ by: { kind: 'another-participant' } }])
  })

  it('follows a file that was moved away, and says of a removed directory only what it was', async () => {
    const w = await world()
    for (const path of ['cart.ts', 'old/a.ts', 'old/b.ts']) w.put(path, CART)
    const files = ['cart.ts', 'old/a.ts'].map(path => w.seen(path))
    const move = async (id: string, change: object) => {
      w.clock.now += 10
      await w.changes.record(ALICE.tenant, AT, {
        id,
        atMs: w.clock.now,
        by: PERSON,
        files: [change as never],
      })
    }
    w.disk.set('shop/cart.ts', w.disk.get('cart.ts')!)
    w.disk.delete('cart.ts')
    await move('moved', { kind: 'moved', from: 'cart.ts', path: 'shop/cart.ts' })
    await w.write(PERSON, 'shop/cart.ts', 'a\nb\nc\nd\nE\n')
    w.disk.delete('old/a.ts')
    await move('removed', { kind: 'removed', path: 'old', before: null })
    const answer = await w.ask(files)
    expect(answer.changes).toMatchObject([
      { files: [{ path: 'shop/cart.ts', how: 'moved', from: 'cart.ts' }] },
      { files: [{ path: 'shop/cart.ts', how: 'changed', lines: [{ after: { start: 4 } }] }] },
      { files: [{ path: 'old', how: 'removed' }] },
    ])
    const gone = { from: null, version: null, stamp: null, isGone: true, isCompared: false }
    expect(answer.found).toEqual([
      { path: 'cart.ts', ...gone },
      { path: 'old/a.ts', ...gone },
      {
        path: 'shop/cart.ts',
        from: 'cart.ts',
        version: sha('a\nb\nc\nd\nE\n'),
        stamp: expect.anything(),
        isGone: false,
        isCompared: false,
      },
    ])
  })

  it('counts the files of the same change it never touched, and names a few', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    const removed = (path: string) => ({ kind: 'removed', path: at(path), before: null }) as const
    await w.changes.record(ALICE.tenant, AT, {
      id: 'many',
      atMs: (w.clock.now += 1),
      by: PERSON,
      files: ['cart.ts', 'b', 'secret', 'c', 'd', 'e'].map(removed),
    })
    w.disk.delete('cart.ts')
    const [change] = (await w.ask(files, { mayRead: async path => path !== 'secret' })).changes
    expect(change).toMatchObject({
      files: [{ path: 'cart.ts' }],
      besides: { first: ['b', 'c', 'd'] },
    })
  })

  it('never says of a file it touched that it did not, though it tells of that one later', async () => {
    const w = await world()
    for (const path of ['a', 'b']) w.put(path, CART)
    const files = ['a', 'b'].map(path => w.seen(path))
    w.clock.now += 10
    for (const path of ['a', 'b']) w.put(path, 'x\n')
    const [before, after] = [sha(CART), sha('x\n')]
    await w.changes.record(ALICE.tenant, AT, {
      id: 'both',
      atMs: w.clock.now,
      by: PERSON,
      files: ['a', 'b'].map(
        path => ({ kind: 'written', path: at(path), before, after, lines: null }) as const,
      ),
    })
    w.troubles.set('b', async () => ({ kind: 'unavailable', diagnostic: 'changing' }))
    const besides = { count: 0, first: [] }
    const first = await w.ask(files)
    expect(first.changes).toMatchObject([{ id: 'both', files: [{ path: 'a' }], besides }])
    w.troubles.clear()
    const second = await w.ask(w.knownAfter(files, first), { after: first.position })
    expect(second.changes).toMatchObject([{ id: 'both', files: [{ path: 'b' }], besides }])
  })

  it('tells of what it might not read then, once it may: who, and which lines', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    w.put('mine.ts', CART)
    const seen = [w.seen('cart.ts'), w.seen('mine.ts')]
    await w.write(PERSON, 'cart.ts', 'A\nb\nc\nd\ne\n')
    const first = await w.ask(seen)
    const files = [{ ...seen[0]!, ...first.found[0]!, knownMs: w.clock.now }, seen[1]!]
    await w.write(PERSON, 'cart.ts', 'A\nB\nc\nd\ne\n')
    await w.write(agent(OWN), 'mine.ts', 'x\n')
    const denied = await w.ask(files, { mayRead: async () => false, after: first.position })
    expect(denied).toMatchObject({ changes: [], found: [] })
    await w.write(PERSON, 'other.ts', 'x\n')
    const allowed = await w.ask(files, { after: denied.position })
    expect(allowed.changes).toMatchObject([
      { by: PERSON, files: [{ path: 'cart.ts', lines: [{ after: { start: 1, count: 1 } }] }] },
    ])
    const after = [{ ...files[0]!, ...allowed.found[0]!, knownMs: w.clock.now }, files[1]!]
    expect((await w.ask(after, { after: allowed.position })).changes).toEqual([])
  })

  it('takes a time between two milliseconds for the one it is in', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    w.clock.now += 0.6
    const files = [w.seen('cart.ts')]
    w.clock.now -= 9.9
    await w.write(PERSON, 'cart.ts', 'a\nB\nc\nd\ne\n')
    expect((await w.changes.since(ALICE, AT, 0)).kind).toBe('read')
    const [told] = (await w.ask(files)).changes
    expect(told).toMatchObject({ by: PERSON, files: [{ path: 'cart.ts' }] })
  })

  it('costs a look at each file it touched and one page of the record, however many others were changed', async () => {
    const w = await world()
    const paths = Array.from({ length: 5 }, (_, n) => `f${n}.ts`)
    for (const path of paths) w.put(path, CART)
    for (let n = 0; n < 100; n += 1) await w.write(PERSON, `other-${n}.ts`, 'x\n')
    w.clock.now += 10
    const files = paths.map(path => w.seen(path))
    const { position } = await w.ask(files)
    Object.assign(w.cost, { looks: 0, reads: 0, pages: 0 })
    await w.ask(files, { after: position })
    expect(w.cost).toEqual({ looks: 5, reads: 0, pages: 1 })
  })
})

const other = agent('session:other')

describe('a file others moved', () => {
  it('goes on counting as touched where it is now, one below a moved directory too', async () => {
    const w = await world()
    for (const path of ['cart.ts', 'old/a.ts', 'old/b.ts']) w.put(path, CART)
    const files = ['cart.ts', 'old/a.ts'].map(path => w.seen(path))
    await w.move(PERSON, 'cart.ts', 'shop.ts')
    await w.move(PERSON, 'old', 'new')
    const first = await w.ask(files)
    expect(first.changes.map(({ files: [file] }) => [file?.from, file?.path])).toEqual([
      ['cart.ts', 'shop.ts'],
      ['old', 'new'],
    ])
    const known = w.knownAfter(files, first)
    expect(known.map(({ path }) => path).sort()).toEqual([
      'cart.ts',
      'new/a.ts',
      'old/a.ts',
      'shop.ts',
    ])
    expect((await w.ask(known, { after: first.position })).changes).toEqual([])
    await w.write(PERSON, 'shop.ts', 'A\nb\nc\nd\ne\n')
    await w.write(other, 'new/a.ts', 'a\nb\nc\nd\nE\n')
    const second = await w.ask(known, { after: first.position })
    expect(linesOfAll(second)).toEqual([[['shop.ts', [[0, 1]]]], [['new/a.ts', [[4, 1]]]]])
  })

  it('is told of at both its names: changed by a program after the move, and the old name taken again', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.move(PERSON, 'cart.ts', 'shop.ts')
    await w.write(other, 'cart.ts', 'new here\n')
    w.clock.now += 5_000
    w.put('shop.ts', 'x\n')
    w.clock.now += 5_000
    const first = await w.ask(files)
    expect(first.changes).toMatchObject([
      { files: [{ path: 'shop.ts', how: 'moved' }] },
      { by: other, files: [{ path: 'cart.ts', how: 'returned', version: sha('new here\n') }] },
      { by: { kind: 'unknown' }, files: [{ path: 'shop.ts', how: 'changed' }] },
    ])
    const known = w.knownAfter(files, first)
    expect((await w.ask(known, { after: first.position })).changes).toEqual([])
  })

  it('is followed through several moves, and back to where it was', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.move(PERSON, 'cart.ts', 'b.ts')
    await w.move(PERSON, 'b.ts', 'c.ts')
    const away = await w.ask(files)
    expect(w.knownAfter(files, away).map(({ path }) => path)).toEqual(['cart.ts', 'c.ts'])
    await w.move(PERSON, 'c.ts', 'cart.ts')
    const back = await w.ask(files)
    const known = w.knownAfter(files, back)
    expect(known).toMatchObject([{ path: 'cart.ts', isGone: false, version: sha(CART) }])
  })
})

describe('a file no record tells of', () => {
  it('is told each time it changes, though it comes back to what it was before', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    let known: readonly TouchedHere[] = [w.seen('cart.ts')]
    const ids = new Set<string>()
    for (const content of ['b\n', CART, 'b\n', CART]) {
      w.clock.now += 5_000
      w.put('cart.ts', content)
      w.clock.now += 5_000
      const answer = await w.ask(known)
      expect((await w.ask(known)).changes).toEqual(answer.changes)
      expect(answer.changes).toMatchObject([{ files: [{ version: sha(content) }] }])
      ids.add(answer.changes[0]!.id)
      known = w.knownAfter(known, answer)
    }
    expect(ids.size).toBe(4)
  })

  it('is told of when it is there again after it was told gone, whoever put it back; one the session removed itself is not', async () => {
    const w = await world()
    for (const path of ['cart.ts', 'mine.ts', 'theirs.ts']) w.put(path, CART)
    const [cart, mine, theirs] = ['cart.ts', 'mine.ts', 'theirs.ts'].map(path => w.seen(path))
    for (const path of ['cart.ts', 'mine.ts', 'theirs.ts']) w.disk.delete(path)
    w.clock.now += 5_000
    const gone = await w.ask([cart!, theirs!])
    const known = w.knownAfter([cart!, theirs!], gone)
    expect((await w.ask(known, { after: gone.position })).changes).toEqual([])
    for (const path of ['cart.ts', 'mine.ts']) w.put(path, CART)
    await w.write(other, 'theirs.ts', CART)
    w.clock.now += 5_000
    const own = { ...mine!, version: null, stamp: null, isGone: true }
    const answer = await w.ask([...known, own], { after: gone.position })
    expect(answer.changes).toMatchObject([
      { by: other, files: [{ path: 'theirs.ts', how: 'returned' }] },
      { by: { kind: 'unknown' }, files: [{ path: 'cart.ts', how: 'returned' }] },
    ])
    expect(answer.changes).toHaveLength(2)
    const after = w.knownAfter(known, answer)
    expect((await w.ask(after, { after: answer.position })).changes).toEqual([])
  })

  it('is not waited for again where it was changing when it was last told of and still is', async () => {
    const w = await world()
    w.put('dev.log', '')
    const files = [w.seen('dev.log')]
    const waited: number[] = []
    let known: readonly TouchedHere[] = files
    const writes = () => {
      w.put('dev.log', `${w.clock.now}\n`)
      w.whileWaiting.push(...Array.from({ length: 12 }, () => writes1))
    }
    const writes1 = () => w.put('dev.log', `${w.clock.now}\n`)
    for (let step = 0; step < 3; step += 1) {
      writes()
      const from = w.clock.now
      const answer = await w.ask(known)
      expect(answer.changes).toHaveLength(1)
      waited.push(w.clock.now - from)
      known = w.knownAfter(known, answer)
      w.whileWaiting.length = 0
      w.clock.now += 200
    }
    expect(waited).toEqual([1_000, 0, 0])
    w.clock.now += 60_000
    w.put('dev.log', 'rested\n')
    w.clock.now += 5_000
    known = w.knownAfter(known, await w.ask(known))
    w.clock.now += 5_000
    w.put('dev.log', 'one more\n')
    const from = w.clock.now
    await w.ask(known)
    expect(w.clock.now - from).toBe(1_000)
  })

  it('is left for later where only what is on record is asked for, and none of it is lost', async () => {
    const w = await world()
    for (const path of ['log.txt', 'both.txt']) w.put(path, CART)
    const files = ['log.txt', 'both.txt'].map(path => w.seen(path, { onlyRecorded: true }))
    await w.write(PERSON, 'both.txt', 'A\nb\nc\nd\ne\n')
    w.clock.now += 10
    for (const path of ['log.txt', 'both.txt']) w.put(path, 'x\n')
    const from = w.clock.now
    const now = await w.ask(files)
    expect(w.clock.now).toBe(from)
    expect(now.changes).toMatchObject([{ by: PERSON, files: [{ path: 'both.txt' }] }])
    expect(now.changes).toHaveLength(1)
    w.clock.now += 5_000
    const later = await w.ask(
      w.knownAfter(files, now).map(file => ({ ...file, onlyRecorded: false })),
      { after: now.position },
    )
    expect(later.changes.map(({ by, files: [file] }) => [by.kind, file?.path])).toEqual([
      ['unknown', 'log.txt'],
      ['unknown', 'both.txt'],
    ])
  })
})

describe('a file that cannot be read now', () => {
  it('is passed over alone, and told of once it can be, by who changed it', async () => {
    for (const trouble of [
      async () => ({ kind: 'unavailable' as const, diagnostic: 'changing' }),
      () => Promise.reject(new Error('broken')),
    ]) {
      const w = await world()
      for (const path of ['busy.ts', 'cart.ts', 'moved.ts']) w.put(path, CART)
      const files = ['busy.ts', 'cart.ts', 'moved.ts'].map(path => w.seen(path))
      await w.write(PERSON, 'busy.ts', 'A\nb\nc\nd\ne\n')
      await w.write(PERSON, 'cart.ts', 'A\nb\nc\nd\ne\n')
      await w.move(PERSON, 'moved.ts', 'away.ts')
      for (const path of ['busy.ts', 'away.ts']) w.troubles.set(path, trouble)
      const first = await w.ask(files)
      expect(first.changes).toMatchObject([{ files: [{ path: 'cart.ts' }] }])
      expect(first.found.map(({ path }) => path)).toEqual(['cart.ts'])
      const known = w.knownAfter(files, first)
      w.troubles.clear()
      const second = await w.ask(known, { after: first.position })
      expect(second.changes).toMatchObject([
        { by: PERSON, files: [{ path: 'busy.ts', lines: [{ after: { start: 0, count: 1 } }] }] },
        { by: PERSON, files: [{ path: 'away.ts', from: 'moved.ts' }] },
      ])
      const after = w.knownAfter(known, second)
      expect((await w.ask(after, { after: second.position })).changes).toEqual([])
    }
  })
})

it('waits with a file that was moved to where it cannot be read now, though another took its old name', async () => {
  const w = await world()
  for (const path of ['cart.ts', 'other.ts']) w.put(path, CART)
  const files = ['cart.ts', 'other.ts'].map(path => w.seen(path))
  await w.move(PERSON, 'cart.ts', 'shop.ts')
  w.clock.now += 5_000
  for (const path of ['cart.ts', 'other.ts']) w.put(path, 'x\n')
  w.clock.now += 5_000
  w.troubles.set('shop.ts', async () => ({ kind: 'unavailable', diagnostic: 'changing' }))
  const first = await w.ask(files)
  expect(first.changes).toMatchObject([{ files: [{ path: 'other.ts' }] }])
  w.troubles.clear()
  const second = await w.ask(w.knownAfter(files, first), { after: first.position })
  expect(second.changes).toMatchObject([
    { files: [{ path: 'shop.ts', how: 'moved' }] },
    { files: [{ path: 'cart.ts', how: 'returned' }] },
  ])
})

describe('a file that may not be read now', () => {
  it('is told of once it may be: every change since it last knew it, those before its place too', async () => {
    const w = await world()
    w.put('cart.ts', CART)
    const files = [w.seen('cart.ts')]
    await w.write(PERSON, 'cart.ts', 'A\nb\nc\nd\ne\n')
    w.clock.now += 60_000
    await w.write(other, 'cart.ts', 'A\nB\nc\nd\ne\n')
    const denied = await w.ask(files, { mayRead: async () => false })
    expect(denied.changes).toEqual([])
    const last = await w.ask(files, { after: denied.position })
    expect(last.changes.map(({ by }) => by)).toMatchObject([PERSON, other])
    w.clock.now += 60_000
    await w.write(PERSON, 'cart.ts', 'A\nB\nC\nd\ne\n')
    const all = await w.ask(files, { after: denied.position })
    expect(linesOfAll(all)).toEqual([
      [['cart.ts', [[0, 1]]]],
      [['cart.ts', [[1, 1]]]],
      [['cart.ts', [[2, 1]]]],
    ])
  })

  it('is not waited for, though it is gone or just changed', async () => {
    const w = await world()
    for (const path of ['gone.ts', 'young.ts']) w.put(path, CART)
    const files = ['gone.ts', 'young.ts'].map(path => w.seen(path))
    w.clock.now += 5_000
    w.disk.delete('gone.ts')
    w.put('young.ts', 'x\n')
    const from = w.clock.now
    const denied = await w.ask(files, { mayRead: async () => false })
    expect(denied.changes).toEqual([])
    expect(w.clock.now).toBe(from)
  })
})

it('leaves no listener on the signal of the ask once it was waited for', async () => {
  const w = await world()
  w.put('cart.ts', CART)
  const files = [w.seen('cart.ts')]
  w.clock.now += 5_000
  w.put('cart.ts', 'x\n')
  const { signal } = new AbortController()
  const on = new Set<unknown>()
  const [add, remove] = [signal.addEventListener, signal.removeEventListener]
  let added = 0
  Object.assign(signal, {
    addEventListener: (...args: Parameters<typeof add>) => {
      added += 1
      on.add(args[1])
      add.apply(signal, args)
    },
    removeEventListener: (...args: Parameters<typeof remove>) => {
      on.delete(args[1])
      remove.apply(signal, args)
    },
  })
  await w.ask(files, { signal })
  expect(added).toBeGreaterThan(1)
  expect(on.size).toBe(0)
})

it('tells of every change of others once, and each line it shows is there now, in whatever order they come', async () => {
  const actor = constantFrom('person', 'other', 'own', 'program', 'move', 'ask', 'denied', 'busy')
  const edit = record({
    actor,
    line: integer({ min: 0, max: 8 }),
    size: integer({ min: 0, max: 3 }),
  })
  await property(
    asyncProperty(array(edit, { maxLength: 14 }), async steps => {
      const w = await world()
      let path = 'cart.ts'
      w.put(path, CART)
      let known: readonly TouchedHere[] = [w.seen(path)]
      const { sinceMs } = known[0]!
      let after: number | null = null
      const made: string[] = []
      const told: string[] = []
      const ask = async (as: 'ask' | 'denied' | 'busy' = 'ask') => {
        w.clock.now += 5_000
        if (as === 'busy')
          w.troubles.set(path, async () => ({ kind: 'unavailable', diagnostic: 'changing' }))
        const answer = await w.ask(known, { after, mayRead: async () => as !== 'denied' })
        w.troubles.clear()
        const now = linesOf(w.disk.get(path)!.content)
        for (const { by, id, files } of answer.changes) {
          if (by.kind !== 'unknown') told.push(id)
          for (const { lines } of files)
            for (const place of lines ?? [])
              if (place.text !== null) {
                const { start, count } = place.after
                const there = now.slice(start, start + count).map(line => line.trimEnd())
                expect(there).toEqual(place.text.added)
              }
        }
        after = answer.position
        known = w.knownAfter(known, answer)
      }
      for (const [n, { actor: who, line, size }] of steps.entries()) {
        if (who === 'ask' || who === 'denied' || who === 'busy') {
          await ask(who)
          continue
        }
        w.clock.now += 5_000
        if (who === 'move') {
          const to = ['cart.ts', 'b.ts', 'c.ts'][size % 3]!
          if (to !== path) made.push(await w.move(PERSON, path, to))
          path = to
          continue
        }
        const lines = linesOf(w.disk.get(path)!.content)
        lines.splice(line, size, ...Array.from({ length: 3 - size }, (_, k) => `${n}.${k}\n`))
        const next = lines.join('')
        if (who === 'program') w.put(path, next)
        else {
          const by = who === 'person' ? PERSON : agent(who === 'own' ? OWN : 'session:other')
          const id = await w.write(by, path, next)
          if (who === 'own') {
            const others = known.filter(file => file.path !== path)
            known = [...others, w.seen(path, { sinceMs })]
          } else made.push(id)
        }
      }
      await ask()
      const before = told.length
      await ask()
      expect(told).toHaveLength(before)
      expect(new Set(told).size).toBe(told.length)
      expect(made.filter(id => told.includes(id))).toEqual(told)
      // What could not be read then and is as it was known again is not worth a word, nor is what it wrote over.
      const passes: readonly string[] = ['own', 'denied', 'busy']
      if (!steps.some(({ actor: who }) => passes.includes(who))) expect(told).toEqual(made)
      expect(known.find(file => file.path === path)).toMatchObject({
        isGone: false,
        version: sha(w.disk.get(path)!.content),
      })
    }),
    { numRuns: 2000 },
  )
})
