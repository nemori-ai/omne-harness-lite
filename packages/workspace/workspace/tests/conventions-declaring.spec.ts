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
const asked = (over: Partial<DeclareAsked> = {}): DeclareAsked => ({
  convention: VAULT,
  into: 'shared',
  install: null,
  ...over,
})
let names = 0
const name = () => ({ id: `op-${++names}`, atMs: 2_000 })
const declare = (
  { conventions }: World,
  over: Partial<DeclareAsked> = {},
  named = name(),
  path = 'docs',
) => conventions.declare(ALICE, { ...HERE, path }, named, asked(over))
const DONE: DeclareAnswer = { kind: 'declared', changed: true }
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

  it('writes the local file when that is asked for, and the shared one stays', async () => {
    const shop = world({ [SHARED]: '{}' })
    expect(await declare(shop, { into: 'local' })).toEqual(DONE)
    expect(shop.text(LOCAL)).toBe(FRESH)
    expect(shop.text(SHARED)).toBe('{}')
  })

  it('writes nothing when it is said already, in whichever file', async () => {
    const mine = world({ [LOCAL]: FRESH })
    expect(await declare(mine)).toEqual({ kind: 'declared', changed: false })
    expect(mine.made).toEqual([])
    const shop = world({ [SHARED]: FRESH })
    expect(await declare(shop)).toEqual({ kind: 'declared', changed: false })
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
    const conflict = { kind: 'not-declared', why: { kind: 'conflict' }, isInstalled: false }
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
    expect(await shop.conventions.fate(ALICE, docs, named, asked())).toEqual({ kind: 'declared' })
  })

  it('once asked for in vain, it is not made later either', async () => {
    const shop = world()
    const named = name()
    const { conventions } = shop
    expect(await conventions.fate(ALICE, docs, named, asked({ install: plugin }))).toEqual({
      kind: 'not-declared',
      isInstalled: false,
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
    })
    expect(shop.installs).toHaveLength(1)
    expect(await shop.conventions.fate(ALICE, docs, named, asked({ install: plugin }))).toEqual({
      kind: 'not-declared',
      isInstalled: true,
    })
    shop.put(SHARED, '{}')
    expect(await declare(shop)).toEqual(DONE)
    expect(shop.installs).toHaveLength(1)
  })
})
