import type {
  DeclareAnswer,
  DeclareAsked,
  Installed,
  WorkspaceFileWrites,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import {
  ALICE,
  HERE,
  LOCAL,
  SHARED,
  STRANGER,
  VAULT,
  world as worldOf,
} from './conventions-world.ts'

const NOTES = { 'docs/.obsidian/app.json': '{}', 'src/cart.ts': 'x' }
const world = (files: Readonly<Record<string, string>> = {}) => worldOf({ ...NOTES, ...files })
type World = ReturnType<typeof world>
const docs = { ...HERE, path: 'docs' }
const plugin = { plugin: 'obsidian-vault', version: 'sha256:1' }
type Follow = Extract<DeclareAsked, { act: 'follow' }>
const asked = (over: Partial<Follow> = {}): DeclareAsked => ({
  act: 'follow',
  convention: VAULT,
  into: 'shared',
  install: null,
  ...over,
})
let names = 0
const name = () => ({ id: `op-${++names}`, atMs: 2_000 })
const declare = (
  { conventions }: World,
  over: Partial<Follow> = {},
  named = name(),
  path = 'docs',
) => conventions.declare(ALICE, { ...HERE, path }, named, asked(over))
const DONE: DeclareAnswer = { kind: 'declared', changed: true, aside: [] }
const FRESH = '{\n  "conventions": {\n    "docs": "obsidian-vault"\n  }\n}\n'

describe('declaring a directory', () => {
  it('makes the file when there is none, and else changes the one entry in it', async () => {
    const shop = world()
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(FRESH)
    expect(shop.made).toEqual(['.omne', SHARED])
    const other = world({ [SHARED]: '{ "copies": { "check": "x" } } // mine\n' })
    expect(await declare(other)).toEqual(DONE)
    expect(other.text(SHARED)).toBe(
      '{ "copies": { "check": "x" }, "conventions": { "docs": "obsidian-vault" } } // mine\n',
    )
    expect(other.made).toEqual([SHARED])
  })

  it('is recorded as made by whoever makes it, a person when nobody is named', async () => {
    const shop = world({ [SHARED]: '{}' })
    await declare(shop)
    const agent = { reference: 'session:one', name: 'agent' }
    const away = { act: 'withdraw', convention: VAULT, into: 'shared', install: null } as const
    await shop.conventions.declare(ALICE, docs, name(), away, agent)
    expect(shop.authors).toEqual(['person', 'session:one'])
  })

  it('knows the directory again however it is spelled, and keeps the spelling that is there', async () => {
    const shop = world()
    expect(await declare(shop, {}, name(), 'DOCS')).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(FRESH)
    const mine = world({ [SHARED]: '{"conventions":{"Docs":"code","DOCS":"file-drive"}}' })
    expect(await declare(mine)).toEqual(DONE)
    expect(mine.text(SHARED)).toBe('{"conventions":{"Docs":"code","DOCS":"obsidian-vault"}}')
    const away = { act: 'withdraw', convention: VAULT, into: 'shared', install: null } as const
    await mine.conventions.declare(ALICE, docs, name(), away)
    expect(mine.text(SHARED)).toBe('{"conventions":{}}')
  })

  it('tells what each file says of exactly one directory, and what stands for it', async () => {
    const shop = world({
      [SHARED]: '{"conventions":{"Docs":"obsidian-vault","src":"code"}}',
      [LOCAL]: '{"conventions":{"src":null}}',
    })
    const of = (path: string) => shop.conventions.of(ALICE, { ...HERE, path: path as never })
    expect(await of('docs')).toMatchObject({
      kind: 'read',
      path: 'docs',
      shared: VAULT,
      local: undefined,
      here: { path: 'docs', isThere: true, standing: { kind: 'not-installed' } },
    })
    expect(await of('src')).toMatchObject({ shared: 'code', local: null, here: null })
    expect(await of('docs/.obsidian')).toMatchObject({ shared: undefined, here: null })
  })

  it('writes the local file when that is asked for, and the shared one stays', async () => {
    const shop = world({ [SHARED]: '{}' })
    expect(await declare(shop, { into: 'local' })).toEqual(DONE)
    expect(shop.text(LOCAL)).toBe(FRESH)
    expect(shop.text(SHARED)).toBe('{}')
  })

  it('writes nothing when it is said already, in whichever file', async () => {
    const mine = world({ [LOCAL]: FRESH })
    expect(await declare(mine)).toEqual({ kind: 'declared', changed: false, aside: [] })
    expect(mine.made).toEqual([])
    const shop = world({ [SHARED]: FRESH })
    expect(await declare(shop)).toEqual({ kind: 'declared', changed: false, aside: [] })
    expect(shop.made).toEqual([])
  })

  it.each([
    ['no JSON', '{ "conventions": '],
    ['conventions that cannot be read', '{"conventions":{"a":"code","b":3}}'],
  ])('writes nothing over %s, and says which file and why', async (_name, bad) => {
    const shop = world({ [SHARED]: bad })
    expect(await declare(shop)).toEqual({
      kind: 'not-declared',
      why: { kind: 'unreadable', file: SHARED, reason: expect.any(String) },
      isInstalled: false,
      aside: [],
    })
    expect(shop.text(SHARED)).toBe(bad)
  })

  it.each([
    ['nowhere', 'absent'],
    ['src/cart.ts', 'not-a-directory'],
    ['linked', 'is-link'],
    ['../docs', 'bad-path'],
  ])('declares nothing of %s', async (path, reason) => {
    const shop = world()
    shop.put('linked', { refused: 'is-link' })
    expect(await declare(shop, { install: plugin }, name(), path)).toEqual({
      kind: 'not-declared',
      why: { kind: 'refused', reason },
      isInstalled: false,
      aside: [],
    })
    expect(shop.made).toEqual([])
    expect(shop.installs).toEqual([])
  })

  it('says so when this machine says something else of the directory, which would go first', async () => {
    const mine = '{"conventions":{"docs":null}}'
    const shop = world({ [LOCAL]: mine })
    expect(await declare(shop)).toMatchObject({ why: { kind: 'overridden' } })
    expect(shop.made).toEqual([])
    expect(await declare(shop, { into: 'local' })).toEqual(DONE)
  })

  it('is not for one who may not be here', async () => {
    const shop = world()
    const { conventions } = shop
    expect(await conventions.declare(STRANGER, docs, name(), asked())).toEqual({
      kind: 'not-permitted',
    })
    expect(await conventions.fate(STRANGER, docs, name(), asked())).toEqual({
      kind: 'not-permitted',
    })
  })
})

describe('when somebody else writes the file at the same time', () => {
  const theirs = (count: number) => `{"conventions":{"notes":"code"},"n":${String(count)}}`

  it('reads it again and writes once more, and what they wrote stays', async () => {
    const shop = world({ [SHARED]: '{}' })
    let count = 0
    shop.beforeWrite(() => {
      if (++count === 1) shop.put(SHARED, theirs(1))
    })
    expect(await declare(shop)).toEqual(DONE)
    expect(JSON.parse(shop.text(SHARED)!)).toEqual({
      conventions: { notes: 'code', docs: VAULT },
      n: 1,
    })
  })

  it('leaves it at that when they write a second time, and asked again by the same name it says the same', async () => {
    const shop = world({ [SHARED]: '{}' })
    let count = 0
    shop.beforeWrite(() => void shop.put(SHARED, theirs(++count)))
    const named = name()
    const conflict = {
      kind: 'not-declared',
      why: { kind: 'conflict' },
      isInstalled: false,
      aside: [],
    }
    expect(await declare(shop, {}, named)).toEqual(conflict)
    shop.beforeWrite(() => undefined)
    expect(await declare(shop, {}, named)).toEqual(conflict)
    expect(shop.text(SHARED)).toBe(theirs(2))
    expect(await declare(shop)).toEqual(DONE)
  })

  it('takes theirs when they declared the same', async () => {
    const shop = world({ [SHARED]: '{}' })
    shop.beforeWrite(() => void shop.put(SHARED, FRESH))
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(FRESH)
  })
})

describe('what another wrote at the same moment and was put away', () => {
  it('is named by the answer, and by what became of it once it is asked for', async () => {
    const shop = world({ [SHARED]: '{}' })
    shop.answering(end =>
      end.kind === 'written' ? { ...end, overwritten: 'theirs', leftover: 'older' } : end,
    )
    const named = name()
    const put = [
      { what: 'overwritten', id: 'theirs' },
      { what: 'leftover', id: 'older' },
    ]
    expect(await declare(shop, {}, named)).toEqual({ ...DONE, aside: put })
    expect(await shop.conventions.fate(ALICE, docs, named, asked())).toEqual({
      kind: 'declared',
      aside: put,
    })
  })

  /** Every write is taken back out again, for what came into it meanwhile. */
  const takenBack = (shop: World, times: number) => {
    let tries = 0
    shop.answering(end => {
      if (++tries > times || end.kind !== 'written') return end
      shop.put(SHARED, `{"n":${String(tries)}}`)
      return {
        kind: 'conflict',
        path: SHARED as never,
        present: null,
        overwritten: `kept-${String(tries)}`,
      }
    })
  }
  const kept = (...ids: number[]) =>
    ids.map(id => ({ what: 'overwritten', id: `kept-${String(id)}` }))

  it('is named of a try that was taken back too, whether another was made or none', async () => {
    const once = world({ [SHARED]: '{}' })
    takenBack(once, 1)
    expect(await declare(once)).toEqual({ ...DONE, aside: kept(1) })
    const twice = world({ [SHARED]: '{}' })
    takenBack(twice, 2)
    const named = name()
    expect(await declare(twice, {}, named)).toMatchObject({
      why: { kind: 'conflict' },
      aside: kept(1, 2),
    })
    expect(await twice.conventions.fate(ALICE, docs, named, asked())).toMatchObject({
      kind: 'not-declared',
      aside: kept(1, 2),
    })
  })
})

describe('taking a declaration back', () => {
  const act = (
    { conventions }: World,
    how: Pick<DeclareAsked, 'act' | 'into'>,
    named = name(),
    path = 'docs',
  ) =>
    conventions.declare(ALICE, { ...HERE, path }, named, {
      ...how,
      convention: VAULT,
      install: null,
    } as DeclareAsked)
  const BOTH = '{\n  "conventions": {\n    "docs": "obsidian-vault",\n    "src": "code"\n  }\n}\n'

  it('takes out the one entry of the file it is in, and says when there was none', async () => {
    const shop = world({ [SHARED]: BOTH })
    const withdraw = { act: 'withdraw', into: 'shared' } as const
    expect(await act(shop, withdraw)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe('{\n  "conventions": {\n    "src": "code"\n  }\n}\n')
    expect(await act(shop, withdraw)).toEqual({ ...DONE, changed: false })
    expect(shop.made).toEqual([SHARED])
    expect(shop.installs).toEqual([])
  })

  it('on this machine only it leaves the shared file, and the same press undone is one entry again', async () => {
    const shop = world({ [SHARED]: BOTH })
    expect(await act(shop, { act: 'not-here', into: 'local' })).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(BOTH)
    expect(JSON.parse(shop.text(LOCAL)!)).toEqual({ conventions: { docs: null } })
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(BOTH)
    expect(JSON.parse(shop.text(LOCAL)!)).toEqual({ conventions: {} })
  })

  it('takes back what is said of a directory that is not there any more', async () => {
    const shop = world({ [SHARED]: '{"conventions":{"gone":"obsidian-vault"}}' })
    expect(await act(shop, { act: 'withdraw', into: 'shared' }, name(), 'gone')).toEqual(DONE)
    expect(shop.text(SHARED)).toBe('{"conventions":{}}')
  })

  it('is asked for by its name, and leaves what was declared since', async () => {
    const shop = world({ [SHARED]: BOTH })
    const named = name()
    const how = { act: 'withdraw', into: 'shared' } as const
    expect(await act(shop, how, named)).toEqual(DONE)
    expect(await declare(shop)).toEqual(DONE)
    const said = shop.text(SHARED)
    expect(await act(shop, how, named)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(said)
    expect(
      await shop.conventions.fate(ALICE, docs, named, {
        ...how,
        convention: VAULT,
        install: null,
      }),
    ).toEqual({ kind: 'declared', aside: [] })
  })
})

it.each(['is-link', 'shared', 'no-access', 'too-large'] as const)(
  'a file that is refused for %s is told apart from one that cannot be understood',
  async refused => {
    const shop = world()
    shop.put(SHARED, { refused })
    expect(await declare(shop)).toMatchObject({
      why: { kind: 'file-refused', file: SHARED, refused },
    })
  },
)

it('is not written into a file that would read it as something else', async () => {
  const text = '{ "conventions": { ".": "code" // all of it\r} }'
  const shop = world({ [SHARED]: text })
  expect(await declare(shop)).toMatchObject({ why: { kind: 'not-editable', file: SHARED } })
  expect(shop.text(SHARED)).toBe(text)
})

describe('when no answer comes back', () => {
  /** What goes to the process that writes does or does not get there; its answer never comes back. */
  const losing =
    (arrives: boolean, times = 1) =>
    (writes: WorkspaceFileWrites<string>): WorkspaceFileWrites<string> => ({
      ...writes,
      async write(...given) {
        if (given[3].kind === 'make-directory' || times-- <= 0) return writes.write(...given)
        if (arrives) await writes.write(...given)
        return { kind: 'unknown', overwritten: null, leftover: null }
      },
    })

  it('asks for the write, which was made', async () => {
    const shop = world()
    const { writes } = shop
    const across = losing(true)(writes)
    shop.between(() => across)
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.made.filter(path => path === SHARED)).toHaveLength(1)
  })

  it('writes once more when the write never got there', async () => {
    const shop = world()
    const across = losing(false)(shop.writes)
    shop.between(() => across)
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe(FRESH)
  })

  it('reads the file when nobody can tell of the write, and says what it does not know', async () => {
    const shop = world({ [SHARED]: '{}' })
    shop.answering(() => ({ kind: 'unknown', overwritten: null, leftover: null }))
    expect(await declare(shop)).toEqual(DONE)
    const other = world({ [SHARED]: '{}' })
    other.answering(() => {
      other.put(SHARED, '{}')
      return { kind: 'unknown', overwritten: null, leftover: null }
    })
    const named = name()
    expect(await declare(other, {}, named)).toEqual({ kind: 'unknown', step: 'declare' })
    expect(await other.conventions.fate(ALICE, docs, named, asked())).toEqual({ kind: 'unknown' })
  })

  it('answers the same when it is sent again, and does not undo what came since', async () => {
    const shop = world()
    const named = name()
    expect(await declare(shop, {}, named)).toEqual(DONE)
    shop.put(SHARED, '{"conventions":{"docs":"code"}}')
    expect(await declare(shop, {}, named)).toEqual(DONE)
    expect(shop.text(SHARED)).toBe('{"conventions":{"docs":"code"}}')
    expect(await shop.conventions.fate(ALICE, docs, named, asked())).toEqual({
      kind: 'declared',
      aside: [],
    })
  })

  it('once asked for in vain, it is not made later either', async () => {
    const shop = world()
    const named = name()
    const { conventions } = shop
    expect(await conventions.fate(ALICE, docs, named, asked({ install: plugin }))).toEqual({
      kind: 'not-declared',
      isInstalled: false,
      aside: [],
    })
    expect(await declare(shop, {}, named)).toMatchObject({
      kind: 'not-declared',
      why: { kind: 'refused', reason: 'asked-before' },
    })
    expect(shop.text(SHARED)).toBeNull()
  })

  it('passes on that the clock of the one who asks is ahead', async () => {
    const shop = world({ [SHARED]: '{}' })
    expect(await declare(shop, {}, { id: 'late', atMs: 10_000 })).toEqual({
      kind: 'ahead',
      nowMs: 9_000,
    })
  })
})

describe('when a plugin has to be installed first', () => {
  it('installs it and then declares, once however often it is sent', async () => {
    const shop = world()
    const named = name()
    expect(await declare(shop, { install: plugin }, named)).toEqual(DONE)
    expect(shop.installs).toEqual([`${named.id} obsidian-vault`])
    expect(shop.text(SHARED)).toBe(FRESH)
  })

  it.each<readonly [Installed, object]>([
    [
      { kind: 'not-installed', reason: 'disabled', detail: null },
      { kind: 'not-installed', reason: 'disabled', detail: null },
    ],
    [
      { kind: 'not-installed', reason: 'held-other', detail: null },
      { kind: 'not-installed', reason: 'held-other', detail: null },
    ],
    [{ kind: 'unknown' }, { kind: 'unknown', step: 'install' }],
  ])('declares nothing when the install ends as %j', async (end, answer) => {
    const shop = world()
    shop.installing(() => end)
    expect(await declare(shop, { install: plugin })).toEqual(answer)
    expect(shop.made).toEqual([])
  })

  it('keeps the plugin when the declaration is not written, and the next press only declares', async () => {
    const shop = world({ [SHARED]: '{' })
    const named = name()
    expect(await declare(shop, { install: plugin }, named)).toMatchObject({
      kind: 'not-declared',
      why: { kind: 'unreadable' },
      isInstalled: true,
      aside: [],
    })
    expect(shop.installs).toHaveLength(1)
    expect(await shop.conventions.fate(ALICE, docs, named, asked({ install: plugin }))).toEqual({
      kind: 'not-declared',
      isInstalled: true,
      aside: [],
    })
    shop.put(SHARED, '{}')
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.installs).toHaveLength(1)
  })
})

describe('when it cannot be done', () => {
  const failing = (): never => {
    throw new Error('down')
  }
  const whyOf = async (shop: World, over: Partial<Follow> = {}) => {
    const answer = await declare(shop, over)
    if (answer.kind !== 'not-declared') throw new Error(JSON.stringify(answer))
    return answer
  }
  const UNAVAILABLE = { kind: 'unavailable', diagnostic: 'contents' } as const

  it.each<readonly [string, Parameters<World['answering']>[0], object]>([
    [
      'another volume',
      () => ({ kind: 'refused', reason: 'other-volume' }),
      { kind: 'refused', reason: 'other-volume' },
    ],
    [
      'no room',
      () => ({ kind: 'full', room: { what: 'disk' } }),
      { kind: 'full', room: { what: 'disk' } },
    ],
    [
      'a directory that went meanwhile',
      () => ({ kind: 'absent' }),
      { kind: 'refused', reason: 'absent' },
    ],
  ])('says so: %s', async (_name, answer, why) => {
    const shop = world({ [SHARED]: '{}' })
    shop.answering(answer)
    expect((await whyOf(shop)).why).toEqual(why)
  })

  it('writes no file where its directory cannot be made', async () => {
    const shop = world()
    const wanted: string[] = []
    shop.beforeWrite(path => void wanted.push(path))
    shop.answering(() => ({ kind: 'refused', reason: 'no-access' }))
    expect((await whyOf(shop)).why).toEqual({ kind: 'refused', reason: 'no-access' })
    expect(wanted).toEqual(['.omne'])
  })

  it('goes on where the directory is there without the file, or nothing came back of making it', async () => {
    const there = world({ '.omne/other.json': '{}' })
    expect(await declare(there)).toEqual(DONE)
    const lost = world()
    const { writes } = lost
    lost.between(() => ({
      ...writes,
      async write(...given) {
        const end = await writes.write(...given)
        return given[3].kind === 'make-directory'
          ? { kind: 'unknown', overwritten: null, leftover: null }
          : end
      },
    }))
    expect(await declare(lost)).toEqual(DONE)
  })

  it('tells a file that is no text from one that is refused, and keeps the mark a file begins with', async () => {
    const odd = world()
    odd.put(SHARED, new Uint8Array([0x7b, 0xff, 0x7d]))
    expect((await whyOf(odd)).why).toEqual({
      kind: 'unreadable',
      file: SHARED,
      reason: 'it is not UTF-8',
    })
    const long = world()
    long.put(SHARED, new Uint8Array(4 * 1024 * 1024 + 1).fill(0x20))
    expect((await whyOf(long)).why).toEqual({
      kind: 'file-refused',
      file: SHARED,
      refused: 'too-large',
    })
    const marked = world({ [SHARED]: '\uFEFF{"conventions":{"src":"code"}}' })
    expect(await declare(marked)).toEqual(DONE)
    expect(marked.text(SHARED)).toBe(
      '\uFEFF{"conventions":{"src":"code","docs": "obsidian-vault"}}',
    )
  })

  it.each([
    ['cannot be reached', () => UNAVAILABLE, UNAVAILABLE],
    ['fails', failing, UNAVAILABLE],
    [
      'is another directory now',
      () => ({ kind: 'replaced' }) as const,
      { kind: 'instance-unavailable', reason: 'replaced' },
    ],
  ])(
    'of a workspace that %s, whichever of the two files it is read for',
    async (_name, read, answer) => {
      for (const file of [SHARED, LOCAL]) {
        const shop = world({ [SHARED]: '{}' })
        shop.reading(path => (path === file ? read() : undefined))
        expect(await declare(shop)).toEqual(answer)
        expect(await shop.conventions.read(ALICE, HERE, ['docs'])).toEqual(answer)
        expect(shop.made).toEqual([])
      }
    },
  )

  it('says that the plugin was installed, also when the workspace cannot be reached after it', async () => {
    const shop = world()
    shop.reading(() => UNAVAILABLE)
    expect(await declare(shop, { install: plugin })).toEqual({
      kind: 'not-declared',
      why: { kind: 'unavailable' },
      isInstalled: true,
      aside: [],
    })
  })

  it('goes by the directory as it is now: refused, or not to be told', async () => {
    const shop = world()
    shop.looking(() => ({ kind: 'refused', reason: 'through-link' }))
    expect(await whyOf(shop)).toMatchObject({ why: { kind: 'refused', reason: 'through-link' } })
    shop.looking(() => UNAVAILABLE)
    expect(await whyOf(shop, { install: plugin })).toEqual({
      kind: 'not-declared',
      why: { kind: 'unavailable' },
      isInstalled: false,
      aside: [],
    })
    expect(shop.installs).toEqual([])
  })

  it('does not know of an install that failed without an answer', async () => {
    const shop = world()
    shop.installing(failing)
    expect(await declare(shop, { install: plugin })).toEqual({ kind: 'unknown', step: 'install' })
    shop.tellingInstalls(failing)
    expect(await shop.conventions.fate(ALICE, docs, name(), asked({ install: plugin }))).toEqual({
      kind: 'not-declared',
      isInstalled: null,
      aside: [],
    })
  })
})

describe('what became of one', () => {
  const fateOf = ({ conventions }: World, path = 'docs') =>
    conventions.fate(ALICE, { ...HERE, path }, name(), asked())

  it('is that it is declared when the file says so, whoever wrote it', async () => {
    expect(await fateOf(world({ [SHARED]: FRESH }))).toEqual({ kind: 'declared', aside: [] })
    expect(await fateOf(world())).toEqual({ kind: 'not-declared', isInstalled: null, aside: [] })
    expect(await fateOf(world(), '../docs')).toEqual({
      kind: 'not-declared',
      isInstalled: null,
      aside: [],
    })
  })

  it.each<readonly [string, WorkspaceFileWrites<string>['fate']]>([
    ['nobody answers', () => Promise.reject(new Error('down'))],
    ['it was so long ago that it is forgotten', async () => ({ kind: 'forgotten', afterMs: 7 })],
  ])(
    'is not known when %s, and a write that met another is still made again',
    async (_name, fate) => {
      const shop = world({ [SHARED]: '{}' })
      const { writes } = shop
      shop.between(() => ({ ...writes, fate }))
      expect(await fateOf(shop)).toEqual({ kind: 'unknown' })
      let count = 0
      shop.beforeWrite(() => {
        if (++count === 1) shop.put(SHARED, '{"n":1}')
      })
      expect(await declare(shop)).toEqual(DONE)
    },
  )
})
