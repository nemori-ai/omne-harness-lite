import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import { bindPorts, type PortAnswer, type PortData } from '@omne-harness/plugin-protocol'
import { instanceId, type ConventionOperation } from '@omne-harness/workspace-contract'
import { afterEach, describe, expect, it } from 'vitest'
import { allowed } from '../../../src/rows/tool-bindings/workspace-directory.ts'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'
import { workspaceFilesPort } from '../../../src/rows/workspace/files-port.ts'

const TENANT =
  '{"organization":"org_0123456789abcdefghjkmnpqrs","account":"acc_0123456789abcdefghjkmnpqrs"}'
const parsed = workspaceCodec.parse('wsp_0000000000000000000000000a')
if (!parsed.ok) throw new Error('no workspace')
const PINNED = { id: parsed.value, instance: instanceId(`wsi_${'a'.repeat(26)}`)! }

const made: string[] = []
afterEach(() => {
  for (const each of made.splice(0)) rmSync(each, { recursive: true, force: true })
})

function madeOf(
  files: Readonly<Record<string, string>>,
  conventions: Readonly<Record<string, string | null>>,
  local?: Readonly<Record<string, string | null>>,
): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'port-on-disk-')))
  made.push(root)
  const said = (each: object) => JSON.stringify({ conventions: each })
  const all = {
    ...files,
    '.omne/workspace.json': said(conventions),
    ...(local && { '.omne.local/workspace.json': said(local) }),
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const operation: ConventionOperation = {
  name: 'backlinks',
  says: 's',
  tool: 'vault__backlinks',
  command: 'run',
  effect: 'internal',
  requires: [],
  paths: [],
  fills: { instance: 'instance', directory: 'vault' },
}
const madeFor = (args: object, tool = operation.tool) => ({
  tool,
  command: 'run',
  arguments: args,
})
const lookingIn = (vault: string) => madeFor({ instance: PINNED.instance, vault })

function portOn(
  root: string,
  files: FilesScope = { read: [root] },
  asked?: PortCaller['asked'],
  operations: readonly ConventionOperation[] = [operation],
) {
  const { dev, ino } = lstatSync(root, { bigint: true })
  const port = workspaceFilesPort({
    catalog: () => undefined,
    instances: () => ({
      verify: async () =>
        ({ kind: 'attachable', directory: root, rootIdentity: `${dev}:${ino}` }) as never,
    }),
    reading: (_, ask) => ask(createHostContents({ now: () => 0 })),
    mayRead: (scope, real) => allowed(scope, 'read', real, 'itself'),
    pinned: () => ({ instances: [PINNED], files }),
    interpreterOf: (_, convention) => (convention === 'vault' ? 'notes' : null),
    operationsOf: () => operations,
  })
  const caller = {
    principal: 'alice',
    tenant: TENANT,
    plugin: 'notes',
    call: 'call-1',
    ...(asked && { asked }),
  }
  const { ports } = bindPorts({ files: () => port }, caller)
  const ask = (method: string, input: PortData): Promise<PortAnswer> =>
    ports['files']![method]!(input)
  const read = async (...paths: string[]) => {
    const answer = await ask('read', { paths })
    if (answer.outcome !== 'done') return answer
    const { files: all } = answer.value as { files: { kind: string; text?: string }[] }
    return all.map(({ kind, text }) => text ?? kind)
  }
  const found = async (path: string, text: string) => {
    const answer = await ask('find', { path, text })
    if (answer.outcome !== 'done') return answer.outcome
    return (answer.value as { hits: { path: string }[] }).hits.map(hit => hit.path)
  }
  return { ask, read, found }
}

/** Whether the volume of these cases takes two spellings for one name. */
const folds = (one: string, other: string): boolean => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'port-folds-')))
  try {
    writeFileSync(join(root, one), '')
    return existsSync(join(root, other))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const NFC = 'caf\u00e9'
const NFD = 'cafe\u0301'

describe('whose a path is goes by the directory on the disk', () => {
  it.runIf(folds('a', 'A'))(
    'however the case of it is written, here or in what is declared',
    async () => {
      const root = madeOf(
        { 'docs/a.md': 'mine', 'docs/Private/s.md': 'SECRET' },
        { docs: 'vault', 'docs/private': 'code' },
      )
      const { ask, read, found } = portOn(root)
      expect(await read('docs/private/s.md', 'docs/Private/s.md', 'docs/PRIVATE/s.md')).toEqual([
        'refused',
        'refused',
        'refused',
      ])
      expect(await read('DOCS/A.md')).toEqual(['mine'])
      expect(await found('docs', 'SECRET')).toEqual([])
      expect(await found('docs/PRIVATE', 'SECRET')).toBe('refused')
      expect((await ask('list', { path: 'docs/pRivate' })).outcome).toBe('refused')
    },
  )

  it.runIf(folds(NFC, NFD))('however an accent of it is written', async () => {
    const root = madeOf(
      { 'docs/a.md': 'mine', [`docs/${NFC}/k.md`]: 'SECRET' },
      { docs: 'vault', [`docs/${NFD}`]: 'code' },
    )
    const { read, found } = portOn(root)
    expect(await read(`docs/${NFC}/k.md`, `docs/${NFD}/k.md`)).toEqual(['refused', 'refused'])
    expect(await found('docs', 'SECRET')).toEqual([])
  })

  it.runIf(folds('a', 'A'))(
    'so what this machine says of it goes before what is shared',
    async () => {
      const root = madeOf({ 'docs/a.md': 'mine' }, { docs: 'vault' }, { DOCS: null })
      expect(await portOn(root).read('docs/a.md')).toEqual(['refused'])
    },
  )
})

it('no link leads out of what is declared', async () => {
  const root = madeOf({ 'docs/a.md': 'mine', 'other/o.md': 'SECRET' }, { docs: 'vault' })
  linkSync(join(root, 'other/o.md'), join(root, 'docs/hard.md'))
  symlinkSync(join(root, 'other'), join(root, 'docs/link'))
  symlinkSync(join(root, 'other/o.md'), join(root, 'docs/link.md'))
  const { read, found } = portOn(root)
  expect(
    await read('docs/hard.md', 'docs/link.md', 'docs/link/o.md', 'docs/../other/o.md'),
  ).toEqual(Array(4).fill('refused'))
  expect(await found('docs', 'SECRET')).toEqual([])
})

it('nothing of git is given, wherever it is declared, however it is written', async () => {
  const files = { '.git/config': 'TOKEN', 'sub/.git': 'gitdir: x', 'a.md': 'mine' }
  const root = madeOf(files, { '.': 'vault', '.git': 'vault' })
  const { ask, read } = portOn(root)
  expect(await read('.git/config', '.GIT/config', 'sub/.git', 'a.md')).toEqual([
    'refused',
    'refused',
    'refused',
    'mine',
  ])
  expect(await ask('find', { path: '.', text: 'TOKEN', everything: true })).toMatchObject({
    value: { hits: [] },
  })
  expect(await ask('list', {})).toMatchObject({ value: { entries: [{ name: '.' }] } })
})

describe('of what the call it is made in may read', () => {
  it('and no more, though it is declared', async () => {
    const files = { 'docs/open/a.md': 'mine word', 'docs/kept/s.md': 'SECRET word' }
    const root = madeOf(files, { docs: 'vault' })
    const narrow = portOn(root, { read: [join(root, 'docs/open')] })
    expect(await narrow.read('docs/open/a.md', 'docs/kept/s.md')).toEqual(['mine word', 'refused'])
    expect(await narrow.found('docs', 'word')).toBe('refused')
    const except = { read: [{ root: join(root, 'docs/kept'), why: 'kept', instead: null }] }
    for (const scope of [{ read: [root], except }, { except }]) {
      const wide = portOn(root, scope as unknown as FilesScope)
      expect(await wide.read('docs/open/a.md', 'docs/kept/s.md')).toEqual(['mine word', 'refused'])
      expect(await wide.found('docs', 'word')).toEqual(['docs/open/a.md'])
    }
  })
})

it('what was left out is named only where it may be', async () => {
  const root = madeOf(
    { 'docs/a.md': 'mine', 'docs/private/x': 'SECRET' },
    { docs: 'vault', 'docs/private': 'code' },
  )
  linkSync(join(root, 'docs/private/x'), join(root, 'docs/private/salary-of-bob.md'))
  linkSync(join(root, 'docs/a.md'), join(root, 'docs/b.md'))
  const answer = await portOn(root).ask('find', { path: 'docs', text: 'none' })
  expect(answer).toMatchObject({
    value: {
      skipped: [
        { why: 'shared', count: 2 },
        { why: 'outsideScope', count: 1, first: [] },
      ],
    },
  })
  expect(JSON.stringify(answer)).not.toContain('salary')
  expect(JSON.stringify(answer)).toContain('docs/b.md')
})

describe('a search tells nothing of what it may not read', () => {
  type Page = { value: { hits: { path: string }[]; next: string | null } }
  const all = async (port: ReturnType<typeof portOn>, asked: Record<string, PortData>) => {
    const pages: Page['value'][] = []
    do {
      const after = pages.at(-1)?.next
      const page = await port.ask('find', { ...asked, ...(after ? { after } : {}) })
      pages.push((page as unknown as Page).value)
    } while (pages.at(-1)!.next !== null)
    return pages
  }
  const many = (prefix: string, text: string) =>
    Object.fromEntries(Array.from({ length: 250 }, (_, n) => [`${prefix}${String(n + 100)}`, text]))

  it('neither by where it ends nor by going on: words that are only there and words that are nowhere come to the same', async () => {
    const files = {
      'docs/a.md': 'mine',
      ...many('docs/private/salary-', 'needle'),
      'docs/z.md': 'mine',
    }
    const port = portOn(madeOf(files, { docs: 'vault', 'docs/private': 'code' }))
    for (const everything of [true, false]) {
      const [there, nowhere] = await Promise.all(
        ['needle', 'noodle'].map(text => port.ask('find', { path: 'docs', text, everything })),
      )
      expect(there).toEqual(nowhere)
      expect(there).toMatchObject({ outcome: 'done', value: { hits: [], next: null } })
    }
  })

  it('nor of what is kept of git, asked for everything or not', async () => {
    const files = { 'a.md': 'x', ...many('.git/o', 'token'), ...many('sub/.git/o', 'token') }
    const port = portOn(madeOf(files, { '.': 'vault' }))
    const there = await port.ask('find', { path: '.', text: 'token', everything: true })
    expect(there).toEqual(await port.ask('find', { path: '.', text: 'other', everything: true }))
    expect(there).toMatchObject({ value: { hits: [], next: null } })
  })

  it('and where a page has to end at a name of theirs, that name is not in it', async () => {
    const files = { ...many('docs/a-', 'word'), 'docs/b-secret/x.md': 'word', 'docs/c.md': 'word' }
    const port = portOn(madeOf(files, { docs: 'vault', 'docs/b-secret': 'code' }))
    const pages = await all(port, { path: 'docs', text: 'word' })
    expect(pages.flatMap(({ hits }) => hits)).toHaveLength(251)
    for (const { next } of pages)
      expect(Buffer.from(next ?? '', 'base64url').toString('latin1')).not.toContain('secret')
  })

  it('comes to what is its own behind what is not, each file once', async () => {
    const files = {
      'docs/a.md': 'word',
      'docs/code/x.ts': 'word',
      'docs/code/notes/n.md': 'word',
      'docs/code/notes/deep/d.md': 'word',
      'docs/code/notes/deep/own/o.md': 'word',
      'docs/z.md': 'word',
    }
    const conventions = {
      docs: 'vault',
      'docs/code': 'code',
      'docs/code/notes': 'vault',
      'docs/code/notes/deep': 'code',
      'docs/code/notes/deep/own': 'vault',
    }
    const pages = await all(portOn(madeOf(files, conventions)), { path: 'docs', text: 'word' })
    expect(pages.flatMap(({ hits }) => hits.map(({ path }) => path))).toEqual([
      'docs/a.md',
      'docs/z.md',
      'docs/code/notes/n.md',
      'docs/code/notes/deep/own/o.md',
    ])
  })
})

describe('of a directory of which the call may read a part', () => {
  const files = {
    'docs/home.md': 'home',
    'docs/api/x.md': 'x',
    'docs/api/v1/y.md': 'y',
    'docs/ops/o.md': 'o',
    'src/c.md': 'c',
  }
  const partsOf = async (parts: readonly string[], conventions: Record<string, string>) => {
    const root = madeOf(files, conventions)
    const port = portOn(root, { read: parts.map(part => join(root, part)) })
    return { port, listed: await port.ask('list', {}) }
  }

  it('it is told those parts, and of what each is one', async () => {
    const { port, listed } = await partsOf(['docs/api', 'docs/api/v1', 'docs/ops', 'src'], {
      docs: 'vault',
    })
    expect(listed).toMatchObject({
      value: {
        entries: [
          { name: 'docs/api', kind: 'directory', partOf: 'docs' },
          { name: 'docs/ops', kind: 'directory', partOf: 'docs' },
        ],
      },
    })
    expect(await port.read('docs/api/v1/y.md', 'docs/home.md')).toEqual(['y', 'refused'])
    expect(JSON.stringify(await port.ask('list', { path: 'docs' }))).toContain(
      'may read docs/api, docs/ops',
    )
  })

  it('and not a part that is of another convention, nor that it is one when it may read all', async () => {
    const said = { '.': 'vault', 'docs/api': 'code' }
    expect((await partsOf(['docs/api', 'docs/ops'], said)).listed).toMatchObject({
      value: { entries: [{ name: 'docs/ops', partOf: '.' }] },
    })
    const { listed } = await partsOf(['docs'], { docs: 'vault' })
    expect(listed).toEqual({
      outcome: 'done',
      value: { entries: [{ name: 'docs', kind: 'directory' }], skipped: [], next: null },
    })
  })
})

it('more directories declared than are read are not looked for at all', async () => {
  const conventions = Object.fromEntries(
    Array.from({ length: 1_001 }, (_, n) => [`gone/${String(n)}`, 'code']),
  )
  const { ask } = portOn(madeOf({ 'docs/a.md': 'x' }, { ...conventions, docs: 'vault' }))
  expect(await ask('list', {})).toEqual({
    outcome: 'unavailable',
    reason: expect.stringContaining('more than 1000 directories are declared'),
  })
})

describe('of the directory the call it is made in was made for', () => {
  const files = {
    'docs/home.md': 'home',
    'docs/rules/a.md': 'a rule',
    'docs/rules/code/x.ts': 'code',
    'docs/rules-old/b.md': 'an old rule',
    'src/c.md': 'src',
  }
  const declared = { docs: 'vault', 'docs/rules/code': 'code' }
  const paths = ['docs/home.md', 'docs/rules/a.md', 'docs/rules-old/b.md', 'docs/rules/code/x.ts']

  it('and of no other: what is outside is named so, in the order it was asked for', async () => {
    const { ask, read, found } = portOn(madeOf(files, declared), undefined, lookingIn('docs/rules'))
    expect(await read(...paths)).toEqual(['refused', 'a rule', 'refused', 'refused'])
    expect(await found('docs/rules', 'rule')).toEqual(['docs/rules/a.md'])
    for (const path of ['docs', '.', 'docs/rules-old', 'src'])
      for (const method of ['list', 'find'])
        expect(await ask(method, { path, text: 'rule' })).toEqual({
          outcome: 'refused',
          reason: `outside: ${path} is not in docs/rules, which this call was made for`,
        })
  })

  it.runIf(folds('a', 'A') && folds(NFC, NFD))(
    'told by the disk, however the call or the code spells it',
    async () => {
      const root = madeOf({ ...files, [`docs/${NFC}/k.md`]: 'accent' }, declared)
      const upper = portOn(root, undefined, lookingIn('DOCS/Rules'))
      expect(await upper.read('docs/RULES/a.md', 'DOCS/home.md')).toEqual(['a rule', 'refused'])
      const accent = portOn(root, undefined, lookingIn(`docs/${NFD}`))
      expect(await accent.read(`docs/${NFC}/k.md`, 'docs/home.md')).toEqual(['accent', 'refused'])
    },
  )

  it.each<[string, string, Readonly<Record<string, string>>, readonly string[] | null]>([
    ['the one declared over it', 'docs/rules', declared, ['docs']],
    ['the one it is', 'docs', declared, ['docs']],
    ['the nearest', 'docs/rules', { '.': 'vault', 'docs/rules': 'vault' }, ['docs/rules']],
    ['the one declared, though the session may not read all of it', 'docs/rules', declared, null],
    ['any that is declared when none is over it', 'src', declared, ['docs']],
  ])('and tells the tool which directory is declared: %s', async (_, asked, said, wanted) => {
    const root = madeOf(files, said)
    const scope = { read: [wanted === null ? join(root, 'docs/rules') : root] }
    const answer = await portOn(root, scope, lookingIn(asked)).ask('list', {})
    const names = (answer as unknown as { value: { entries: { name: string }[] } }).value.entries
    expect(names.map(({ name }) => name)).toEqual(wanted ?? ['docs'])
  })

  it('and says which are declared when that one is not', async () => {
    const { ask } = portOn(madeOf(files, declared), undefined, lookingIn('src'))
    expect(await ask('list', { path: 'src' })).toEqual({
      outcome: 'refused',
      reason: 'outside: src is not in what this plugin interprets; this plugin may read docs',
    })
  })

  it('and is in no other instance than the one it was made for', async () => {
    const { ask } = portOn(madeOf(files, declared), undefined, lookingIn('docs/rules'))
    expect(await ask('list', { path: 'docs/rules', instance: 'wsi_other' })).toEqual({
      outcome: 'refused',
      reason: `outside: this call was made for the instance ${PINNED.instance}`,
    })
  })

  it('and never past a link', async () => {
    const root = madeOf(files, declared)
    symlinkSync(join(root, 'src'), join(root, 'docs/away'))
    const { read, ask } = portOn(root, undefined, lookingIn('docs/away'))
    expect(await read('docs/away/c.md', 'src/c.md')).toEqual(['refused', 'refused'])
    expect((await ask('list', { path: 'src' })).outcome).toBe('refused')
  })

  it.each([
    ['its tool is no operation of a convention', madeFor({}, 'vault__other')],
    ['it does not say which directory', madeFor({ instance: PINNED.instance })],
  ])('or all that is declared when %s', async (_, asked) => {
    const { read } = portOn(madeOf(files, declared), undefined, asked)
    expect(await read(...paths)).toEqual(['home', 'a rule', 'an old rule', 'refused'])
  })

  it('whichever instance it is in, when it only says which directory', async () => {
    const { read } = portOn(madeOf(files, declared), undefined, madeFor({ vault: 'docs/rules/' }))
    expect(await read(...paths)).toEqual(['refused', 'a rule', 'refused', 'refused'])
  })

  const twin = { ...operation, name: 'other', fills: { instance: 'inst', directory: 'dir' } }
  const inst = PINNED.instance
  it.each<[string, readonly ConventionOperation[]]>([
    ['the second', [operation, twin]],
    ['the first', [twin, operation]],
  ])('though it is made as %s of two operations of one tool', async (_, operations) => {
    const asked = madeFor({ inst, dir: 'docs/rules' })
    const { read } = portOn(madeOf(files, declared), undefined, asked, operations)
    expect(await read(...paths)).toEqual(['refused', 'a rule', 'refused', 'refused'])
  })

  it.each([
    ['is no path', { instance: inst, vault: '../docs' }],
    ['is no text', { instance: inst, vault: ['docs'] }],
    ['is in an instance that is no text', { instance: 1, vault: 'docs' }],
    ['is said twice, and not the same', { instance: inst, vault: 'docs', inst, dir: 'docs/rules' }],
  ])('and nothing at all when what it says %s', async (_, args) => {
    const { ask } = portOn(madeOf(files, declared), undefined, madeFor(args), [operation, twin])
    for (const [method, input] of [
      ['list', {}],
      ['read', { paths: [...paths] }],
      ['find', { path: 'docs', text: 'rule' }],
    ] as const)
      expect(await ask(method, input)).toEqual({
        outcome: 'refused',
        reason: 'outside: which directory this call was made for cannot be told by its arguments',
      })
  })
})
