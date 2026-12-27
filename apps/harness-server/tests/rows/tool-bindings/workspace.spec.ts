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
} from '@omne-harness/workspace-contract'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { boundConventions, conventionPlaceOf } from '../../../src/rows/tool-bindings/workspace.ts'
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
const SAME: DeclareAnswer = { kind: 'declared', changed: false, aside: [] }
const not = (why: Extract<DeclareAnswer, { kind: 'not-declared' }>['why']): DeclareAnswer => ({
  kind: 'not-declared',
  why,
  isInstalled: false,
  aside: [],
})

function declaring(
  here: ConventionHere | null,
  answers: readonly DeclareAnswer[] = [DECLARED],
  files: ToolCallDirectory['files'] = {},
) {
  const left = [...answers]
  const asked: DeclareAsked[] = []
  const bound = boundConventions(
    { directory: pinned({ files }) },
    {
      access: access<unknown>('someone', fixtureTenant('a')),
      name: () => ({ id: 'one', atMs: 1 }),
      conventions: () => ({
        read: async () => ({
          kind: 'read',
          proposed: [],
          declared: { kind: 'read', directories: here === null ? [] : [here], total: 1 },
        }),
        declare: async (_access, _at, _name, each) => {
          asked.push(each)
          return left.shift() ?? SAME
        },
      }),
    },
  )
  return { bound, asked }
}
const docs = { directory: 'docs', convention: 'obsidian-vault' }

it('declares in the shared file when nothing is said, installs nothing, and tells what stands', async () => {
  const { bound, asked } = declaring(inEffect)
  expect(await bound.set(docs)).toEqual({
    kind: 'declared',
    path: 'docs',
    file: '.omne/workspace.json',
    changed: true,
    stands: { kind: 'in-effect', says: 'Notes.', skill: 'obsidian-vault' },
  })
  expect(asked).toEqual([{ act: 'follow', convention: VAULT, into: 'shared', install: null }])
})

it('asks for nothing where the call may not write, or of what is no name', async () => {
  const { bound, asked } = declaring(inEffect, [], { write: [] })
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
  expect(await declaring(null, [answer]).bound.set(docs)).toMatchObject(expected)
})

it.each<readonly [string, 'local' | undefined, ConventionHere, object, string]>([
  ['the file it is in', undefined, inEffect, { act: 'withdraw', into: 'shared' }, 'cleared'],
  [
    'the local file it is in',
    undefined,
    { ...inEffect, writtenIn: 'local' },
    { act: 'withdraw', into: 'local' },
    'cleared',
  ],
  ['this machine alone', 'local', inEffect, { act: 'not-here', into: 'local' }, 'not-here'],
])('takes it back in %s', async (_name, into, here, expected, kind) => {
  const { bound, asked } = declaring(here)
  const answer = await bound.clear({ directory: 'docs', into })
  expect(answer).toMatchObject({ kind, convention: VAULT })
  expect(asked).toMatchObject([expected])
})

it('takes back that a directory is code from whichever file says it, or says that none does', async () => {
  const found = declaring(null, [SAME, DECLARED])
  expect(await found.bound.clear({ directory: 'docs' })).toMatchObject({
    kind: 'cleared',
    convention: 'code',
    file: '.omne.local/workspace.json',
  })
  expect(found.asked.map(({ into }) => into)).toEqual(['shared', 'local'])
  expect(await declaring(null, []).bound.clear({ directory: 'docs' })).toMatchObject({
    kind: 'nothing',
    path: 'docs',
  })
})
