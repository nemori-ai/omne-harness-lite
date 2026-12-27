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

function portOn(root: string, files: FilesScope = { read: [root] }, asked?: PortCaller['asked']) {
  const { dev, ino } = lstatSync(root, { bigint: true })
  const port = workspaceFilesPort({
    catalog: () => undefined,
    instances: () => ({
      verify: async () =>
        ({ kind: 'attachable', directory: root, rootIdentity: `${dev}:${ino}` }) as never,
    }),
    contents: createHostContents({ now: () => 0 }),
    mayRead: (scope, real) => allowed(scope, 'read', real, 'itself'),
    pinned: () => ({ instances: [PINNED], files }),
    interpreterOf: (_, convention) => (convention === 'vault' ? 'notes' : null),
    operationsOf: () => [operation],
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
    const wide = portOn(root, { read: [root], except } as unknown as FilesScope)
    expect(await wide.read('docs/open/a.md', 'docs/kept/s.md')).toEqual(['mine word', 'refused'])
    expect(await wide.found('docs', 'word')).toEqual(['docs/open/a.md'])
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
  expect(answer).toMatchObject({ value: { skipped: [{ why: 'shared', count: 4 }] } })
  expect(JSON.stringify(answer)).not.toContain('salary')
  expect(JSON.stringify(answer)).toContain('docs/b.md')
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
    ['it does not say in which instance', madeFor({ vault: 'docs/rules' })],
    ['it does not say which directory', madeFor({ instance: PINNED.instance })],
    ['what it says is no path', lookingIn('../docs')],
  ])('or all that is declared when %s', async (_, asked) => {
    const { read } = portOn(madeOf(files, declared), undefined, asked)
    expect(await read(...paths)).toEqual(['home', 'a rule', 'an old rule', 'refused'])
  })
})
