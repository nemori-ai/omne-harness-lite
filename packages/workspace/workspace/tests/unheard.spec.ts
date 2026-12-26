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
  let verification: Verification = {
    kind: 'attachable',
    directory: '/a',
    rootIdentity: '1:1',
  } as Verification
  const contents: Pick<WorkspaceContents, 'stat' | 'read'> = {
    async stat({ path }) {
      cost.looks += 1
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
      isCompared: false,
      ...over,
    }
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
    put,
    seen,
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
    expect(answer.found).toEqual([
      { path: 'cart.ts', version: null, stamp: null, isCompared: false },
      { path: 'old/a.ts', version: null, stamp: null, isCompared: false },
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

it('tells of every change of others once, and each line it shows is there now, in whatever order they come', async () => {
  const actor = constantFrom('person', 'other', 'own', 'program', 'ask')
  const edit = record({
    actor,
    line: integer({ min: 0, max: 8 }),
    size: integer({ min: 0, max: 3 }),
  })
  await property(
    asyncProperty(array(edit, { maxLength: 14 }), async steps => {
      const w = await world()
      w.put('cart.ts', CART)
      let known = w.seen('cart.ts')
      const { sinceMs } = known
      let after: number | null = null
      const made: string[] = []
      const told: string[] = []
      const ask = async () => {
        w.clock.now += 5_000
        const answer = await w.ask([known], { after })
        const now = linesOf(w.disk.get('cart.ts')!.content)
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
        const [found] = answer.found
        if (found !== undefined)
          known = { ...known, ...found, knownMs: w.clock.now, isGone: false } as TouchedHere
      }
      for (const [n, { actor: who, line, size }] of steps.entries()) {
        if (who === 'ask') {
          await ask()
          continue
        }
        w.clock.now += 5_000
        const lines = linesOf(w.disk.get('cart.ts')!.content)
        lines.splice(line, size, ...Array.from({ length: 3 - size }, (_, k) => `${n}.${k}\n`))
        const next = lines.join('')
        if (who === 'program') w.put('cart.ts', next)
        else {
          const by = who === 'person' ? PERSON : agent(who === 'own' ? OWN : 'session:other')
          const id = await w.write(by, 'cart.ts', next)
          if (who === 'own') known = w.seen('cart.ts', { sinceMs })
          else made.push(id)
        }
      }
      await ask()
      expect(told).toEqual(made)
      const before = told.length
      await ask()
      expect(told).toHaveLength(before)
    }),
    { numRuns: 300 },
  )
})
