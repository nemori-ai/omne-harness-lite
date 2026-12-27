import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { access, workspaceCodec } from '@omne-harness/legal-identity'
import type { ToolCallDirectory, ToolCallRoot } from '@omne-harness/tool-contract'
import {
  conventionName,
  relativePath,
  type ConventionHere,
  type DeclareAnswer,
  type DeclareAsked,
  type DirectorySaid,
} from '@omne-harness/workspace-contract'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  boundConventions,
  conventionPlaceOf,
  describedConventions,
  type ConventionBindingPorts,
} from '../../../src/rows/tool-bindings/workspace.ts'
import { agentAuthor } from '../../../src/rows/workspace/tool-changes.ts'
import { fixtureTenant } from '../../entry/support.ts'

const parsed = workspaceCodec.parse('wsp_00000000000000000000000000')
if (!parsed.ok) throw new Error('fixture workspace')
const id = parsed.value
const SHOP = 'wsi_00000000000000000000000001'
const INNER = 'wsi_00000000000000000000000002'

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'convention-place-')))
  for (const each of ['shop/docs', 'shop/inner', 'elsewhere'])
    mkdirSync(join(base, each), { recursive: true })
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const root = (path: string, instance: string): ToolCallRoot => ({
  path: join(base, path),
  workspace: { id, instance, root: join(base, path) },
})
const roots = () => [root('shop', SHOP), root('shop/inner', INNER)]
const pinned = (more: Partial<ToolCallDirectory> = {}): ToolCallDirectory => ({
  path: join(base, 'shop'),
  roots: roots(),
  files: {},
  ...(more as object),
})

it.each([
  ['a relative path', 'docs', SHOP, 'docs'],
  ['the root itself', '.', SHOP, '.'],
  ['a name that only begins with dots', '..notes', SHOP, '..notes'],
  ['the deepest of two workspaces that hold it', 'inner/docs', INNER, 'docs'],
])('finds %s in its workspace', (_name, written, instance, path) => {
  expect(conventionPlaceOf({ directory: pinned() }, written)).toMatchObject({
    kind: 'at',
    at: { instance, path },
  })
})

it('finds an absolute path without a working directory, and not a relative one', () => {
  const directory = { path: null, why: 'gone', roots: roots(), files: {} } as const
  const written = join(base, 'shop', 'docs')
  expect(conventionPlaceOf({ directory }, written)).toMatchObject({ at: { path: 'docs' } })
  expect(conventionPlaceOf({ directory }, 'docs').kind).toBe('outside')
})

it.each(['..', '../elsewhere', '../shop-two'])('%s is in none of them', written => {
  expect(conventionPlaceOf({ directory: pinned() }, written)).toEqual({
    kind: 'outside',
    roots: [join(base, 'shop'), join(base, 'shop/inner')],
  })
})

it('has nowhere to say it for a call that is pinned to nothing', () => {
  expect(conventionPlaceOf({}, '/docs')).toEqual({ kind: 'outside', roots: [] })
})

it('lets the file be written only where the call may write it', async () => {
  const mayWrite = (files: ToolCallDirectory['files']) => {
    const place = conventionPlaceOf({ directory: pinned({ files: files ?? {} }) }, 'docs')
    if (place.kind !== 'at') throw new Error(place.kind)
    return place.mayWrite('shared')
  }
  expect(await mayWrite({ write: [join(base, 'shop')] })).toBe(true)
  expect(await mayWrite({ write: [] })).toBe(false)
  expect(await mayWrite({ write: [join(base, 'shop/docs')] })).toBe(false)
  symlinkSync(join(base, 'elsewhere'), join(base, 'shop', '.omne'))
  expect(await mayWrite({ write: [join(base, 'shop')] })).toBe(false)
})

const VAULT = conventionName('obsidian-vault')!
const inEffect: ConventionHere = {
  path: relativePath('docs')!,
  isThere: true,
  writtenIn: 'shared',
  stocked: null,
  standing: {
    kind: 'in-effect',
    convention: VAULT,
    isThere: true,
    interpretation: { title: 'Obsidian', says: 'Notes.', skill: 'obsidian-vault' },
  },
}
const DECLARED: DeclareAnswer = { kind: 'declared', changed: true, aside: [] }
const not = (why: Extract<DeclareAnswer, { kind: 'not-declared' }>['why']): DeclareAnswer => ({
  kind: 'not-declared',
  why,
  isInstalled: false,
  aside: [],
})
const AGENT = agentAuthor('session:one')

type Files = Partial<Pick<DirectorySaid, 'shared' | 'local' | 'here'>>

function declaring(
  { shared, local, here = null }: Files,
  answer: DeclareAnswer = DECLARED,
  files: ToolCallDirectory['files'] = {},
) {
  const asked: DeclareAsked[] = []
  const by: unknown[] = []
  const request = { directory: pinned({ files }) }
  const ports: ConventionBindingPorts = {
    access: access<unknown>('someone', fixtureTenant('a')),
    by: AGENT,
    name: () => ({ id: 'one', atMs: 1 }),
    conventions: () => ({
      of: async () => ({ kind: 'read', path: relativePath('docs')!, shared, local, here }),
      declare: async (_access, _at, _name, each, author) => {
        asked.push(each)
        by.push(author)
        return answer
      },
    }),
  }
  return {
    bound: boundConventions(request, ports),
    described: describedConventions(request, ports),
    asked,
    by,
  }
}
const docs = { directory: 'docs', convention: 'obsidian-vault' }

it('declares in the shared file when nothing is said, as the agent, installs nothing, and tells what stands', async () => {
  const { bound, asked, by } = declaring({ here: inEffect })
  expect(await bound.set(docs)).toEqual({
    kind: 'declared',
    path: 'docs',
    file: '.omne/workspace.json',
    changed: true,
    stands: { kind: 'in-effect', says: 'Notes.', skill: 'obsidian-vault' },
  })
  expect(asked).toEqual([{ act: 'follow', convention: VAULT, into: 'shared', install: null }])
  expect(by).toEqual([AGENT])
})

it('asks for nothing where the call may not write, or of what is no name', async () => {
  const { bound, asked } = declaring({ shared: VAULT }, DECLARED, { write: [] })
  expect(await bound.set(docs)).toMatchObject({ kind: 'closed', besides: false })
  expect(await bound.clear({ directory: 'docs' })).toMatchObject({ kind: 'closed' })
  expect(await bound.set({ ...docs, convention: 'Not One' })).toEqual({ kind: 'not-a-name' })
  expect(asked).toEqual([])
})

it.each<readonly [string, DeclareAnswer, object]>([
  ['another wrote it', not({ kind: 'conflict' }), { kind: 'busy' }],
  ['this machine says otherwise', not({ kind: 'overridden' }), { kind: 'closed', besides: true }],
  ['it is not there', not({ kind: 'refused', reason: 'absent' }), { kind: 'not-a-directory' }],
  ['it is refused', not({ kind: 'refused', reason: 'no-access' }), { kind: 'closed' }],
  ['nobody knows', { kind: 'unknown', step: 'declare' }, { kind: 'unknown' }],
  ['it may not work there', { kind: 'not-permitted' }, { kind: 'closed', besides: false }],
  ['it is away', { kind: 'unavailable', diagnostic: 'x' }, { kind: 'unavailable' }],
])('stops as what it is when %s', async (_name, answer, expected) => {
  expect(await declaring({}, answer).bound.set(docs)).toMatchObject(expected)
})

const DRIVE = conventionName('file-drive')!
const SHARED_FILE = '.omne/workspace.json'
const LOCAL_FILE = '.omne.local/workspace.json'
it.each<readonly [string, 'local' | 'shared' | undefined, Files, object | null, object]>([
  [
    'the file it is in',
    undefined,
    { shared: VAULT },
    { act: 'withdraw', into: 'shared', convention: VAULT },
    { kind: 'cleared', file: SHARED_FILE, still: null },
  ],
  [
    'the local file, and tells what the shared one says then',
    undefined,
    { shared: DRIVE, local: VAULT },
    { act: 'withdraw', into: 'local', convention: VAULT },
    { kind: 'cleared', file: LOCAL_FILE, still: { convention: DRIVE, file: SHARED_FILE } },
  ],
  [
    'this machine alone',
    'local',
    { shared: VAULT },
    { act: 'not-here', into: 'local', convention: VAULT },
    { kind: 'not-here', file: SHARED_FILE },
  ],
  [
    'whichever file says that it is code',
    undefined,
    { local: conventionName('code')! },
    { act: 'withdraw', into: 'local', convention: 'code' },
    { kind: 'cleared' },
  ],
  ['no file that does not say it', 'shared', { local: VAULT }, null, { kind: 'nothing' }],
  [
    'no file twice for this machine',
    'local',
    { shared: VAULT, local: null },
    null,
    { kind: 'nothing' },
  ],
])('takes it back in %s', async (_name, into, files, expected, answer) => {
  const { bound, described, asked } = declaring(files)
  const target = await described.target({ directory: 'docs', into }, 'clear')
  expect(target).toMatchObject({
    workspace: join(base, 'shop'),
    path: 'docs',
    file:
      expected === null
        ? null
        : (expected as { into: string }).into === 'shared'
          ? SHARED_FILE
          : LOCAL_FILE,
  })
  expect(await bound.clear({ directory: 'docs', into })).toMatchObject(answer)
  expect(asked).toMatchObject(expected === null ? [] : [expected])
})

it('tells the person where a declaring lands, and nothing of a directory in no workspace', async () => {
  const { described } = declaring({})
  expect(await described.target({ directory: 'docs' }, 'set')).toMatchObject({ into: 'shared' })
  expect(await described.target({ directory: 'docs', into: 'local' }, 'set')).toMatchObject({
    file: LOCAL_FILE,
  })
  expect(await described.target({ directory: '../elsewhere' }, 'set')).toBeNull()
})
