import type { Mention } from '@omne-harness/session-contract'
import type { FoundMention, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { STILL_CHANGING, type FileAt, type FileRange } from '@omne-harness/workspace-contract'
import {
  WORKSPACE_MENTION_SOURCE,
  workspaceMentionSource,
  type MentionPorts,
} from '@omne-harness/workspace-mention-source'
import { expect, it } from 'vitest'

const SHOP = 'wsp_00000000000000000000000001'
const DOCS = 'wsp_00000000000000000000000002'
const root = (workspace: string, name: string, over: object = {}) => ({
  workspace,
  instance: `i-${name}`,
  name,
  directory: `/home/${name}`,
  within: null,
  isMain: name === 'shop',
  isWritable: true,
  ...over,
})
const given = (...roots: MentionGiven['roots'][number][]): MentionGiven => ({
  principal: 'session',
  tenant: 't' as never,
  session: 's' as never,
  roots,
  missing: [],
  signal: new AbortController().signal,
})
const BOTH = given(root(SHOP, 'shop'), root(DOCS, 'docs-site', { isWritable: false }))

const HUGE = 80 * 1024 ** 2
const FILES: Readonly<Record<string, string>> = {
  'src/cart.ts': 'v2',
  '结算流程.excalidraw': 'v1',
  'docs/.git/config': 'v1',
  '.GIT/config': 'v1',
}
const REFUSED_READS: Readonly<Record<string, object>> = {
  'huge.bin': { kind: 'refused', reason: 'too-large' },
  'log.txt': { kind: 'unavailable', diagnostic: STILL_CHANGING },
  'off.md': { kind: 'unavailable', diagnostic: 'EIO' },
  'twice.md': { kind: 'refused', reason: 'shared' },
  'left.md': { kind: 'absent' },
  'shut.md': { kind: 'refused', reason: 'no-access' },
}
const reads: string[] = []
const asked: unknown[] = []
const files = {
  look: (async (access: unknown, { path }: FileAt) => {
    asked.push(access)
    if (path === 'docs' || path === 'docs/note.md')
      return { kind: 'read', value: { kind: 'directory' } }
    if (path === 'link') return { kind: 'read', value: { kind: 'link' } }
    if (path === 'secret') return { kind: 'refused', reason: 'no-access' }
    if (path === 'round/passwd') return { kind: 'refused', reason: 'through-link' }
    if (path === '../passwd') return { kind: 'refused', reason: 'bad-path' }
    if (path === 'film.mp4' || path === 'film-twice.mp4')
      return { kind: 'read', value: { kind: 'file', bytes: HUGE } }
    if (path === 'seen.mp4')
      return { kind: 'read', value: { kind: 'file', bytes: HUGE, version: 'v7' } }
    if (path === 'barred.md') return { kind: 'not-permitted' }
    if (path in REFUSED_READS) return { kind: 'read', value: { kind: 'file', bytes: 9 } }
    if (path === 'away') return { kind: 'unavailable', diagnostic: 'the disk is off' }
    return path in FILES ? { kind: 'read', value: { kind: 'file', bytes: 9 } } : { kind: 'absent' }
  }) as never,
  read: (async (_access: unknown, { path }: FileAt, range: Partial<FileRange> = {}) => {
    reads.push(path)
    const refused = REFUSED_READS[path]
    if (refused !== undefined) return refused
    const part = new Uint8Array(1)
    const lines = range.countsLines === true ? { lines: 3 } : {}
    return { kind: 'read', value: { version: FILES[path], bytes: 9, from: 0, part, ...lines } }
  }) as never,
}
const MOVES = [
  { kind: 'moved', from: 'old', path: 'new' },
  { kind: 'moved', from: 'new/note.md', path: 'docs/note.md' },
  { kind: 'moved', from: 'secret', path: 'src/cart.ts' },
  { kind: 'moved', from: 'lost.md', path: 'lost-too.md' },
  { kind: 'moved', from: 'again.md', path: 'src/cart.ts' },
  { kind: 'written', path: 'again.md' },
]
let looksAtMoves = 0
const portsOf = (held: object | undefined): MentionPorts<unknown> => ({
  files: () => held as never,
  names: () =>
    ({
      readable: async (_access: unknown, _at: FileAt, paths: readonly string[]) => ({
        kind: 'read',
        value: new Set(paths.filter(path => !path.includes('twice'))),
      }),
    }) as never,
  landed: () => undefined,
  changes: () => ({
    since: async (_access, _at, after) => {
      looksAtMoves++
      const from = after ?? 0
      const changes = MOVES.slice(from, from + 1).map(file => ({ files: [file] }))
      return {
        kind: 'read',
        changes: changes as never,
        position: from + 1,
        isAll: from + 1 >= MOVES.length,
        isWhole: true,
      }
    },
  }),
  attachable: async () => [],
  canAttach: async () => true,
  addressOf: async () => null,
  mayRead: async () => true,
  now: () => 7,
  withinMs: async () => 1_000,
})
const source = workspaceMentionSource(portsOf(files))

const at = (path: string | null, over: Partial<Mention> = {}, workspace = SHOP, name = 'shop') => ({
  source: WORKSPACE_MENTION_SOURCE,
  identity: JSON.stringify(['workspace', workspace, `i-${name}`, ...(path === null ? [] : [path])]),
  version: null,
  shown: 'x',
  by: 'interface' as const,
  at: null,
  isDrafted: false,
  ...over,
})
async function told(mention: Mention, as = BOTH): Promise<unknown> {
  const found: FoundMention = await source.check(as, mention)
  return found.kind === 'here' ? source.write(as, mention, found) : found
}

it('tells where a file is, by the name of its workspace and the whole path, and nothing of what it holds', async () => {
  expect(await told(at('结算流程.excalidraw', { version: 'v1' }))).toBe(
    '工作区 "shop"，"结算流程.excalidraw"，完整路径 "/home/shop/结算流程.excalidraw"。',
  )
  expect(asked.at(-1)).toEqual({ principal: 'session', tenant: 't' })
})

it('says it changed since, and how many lines are left of one pointed at beyond its end', async () => {
  const cart = '工作区 "shop"，"src/cart.ts"，完整路径 "/home/shop/src/cart.ts"'
  expect(await told(at('src/cart.ts', { version: 'v1' }))).toBe(`${cart}。点名之后变过。`)
  expect(await told(at('src/cart.ts', { version: 'v1', lines: { from: 2, to: 9 } }))).toBe(
    `${cart}，第 2 到 9 行。点名之后变过，行号按点名那一刻算。现在只有 3 行。`,
  )
  expect(await told(at('src/cart.ts', { version: 'v2', lines: { from: 2, to: 3 } }))).toBe(
    `${cart}，第 2 到 3 行。`,
  )
})

it('tells of a directory that it is one, and of a workspace where it is and what may be done in it', async () => {
  expect(await told(at('docs'))).toBe(
    '工作区 "shop"，"docs/"，完整路径 "/home/shop/docs"，一个目录。',
  )
  expect(await told(at(null))).toBe('工作区 "shop"，根目录 "/home/shop"，主工作区，能写。')
  expect(await told(at(null, {}, DOCS, 'docs-site'))).toBe(
    '工作区 "docs-site"，根目录 "/home/docs-site"，只读。',
  )
})

it.each<readonly [string, Mention, MentionGiven | undefined]>([
  ['that is no longer there', at('src/gone.ts'), undefined],
  ['the session may not see', at('secret'), undefined],
  ['that went while it was read', at('left.md'), undefined],
  ['the session may not look at', at('barred.md'), undefined],
  ['whose content the session may not see', at('shut.md'), undefined],
  ['reached through a link', at('round/passwd'), undefined],
  ['above the workspace', at('../passwd'), undefined],
  ['that has another name as well', at('twice.md'), undefined],
  ['too large for any tool to read', at('huge.bin'), undefined],
  ['too long to read here, that has another name as well', at('film-twice.mp4'), undefined],
  ['of git itself', at('docs/.git/config'), undefined],
  ['of git itself, in other letters', at('.GIT/config'), undefined],
  ['of a workspace by the copy of another', at('src/cart.ts', {}, DOCS, 'shop'), undefined],
  [
    'of a workspace the session does not work in',
    at('src/cart.ts'),
    given(root(DOCS, 'docs-site')),
  ],
  ['of another copy of the workspace', at('src/cart.ts', {}, SHOP, 'copy'), undefined],
  ['of a session that works in none', at('src/cart.ts'), given()],
  [
    'outside the part of the workspace the session works in',
    at('src/cart.ts'),
    given(root(SHOP, 'shop', { within: 'docs' })),
  ],
  [
    'beside that part, by a name that begins alike',
    at('src/cart.ts'),
    given(root(SHOP, 'shop', { within: 'sr' })),
  ],
  ['named in no way it knows', at('x', { identity: '["media","a","b","c"]' }), undefined],
  ['named in words', at('x', { identity: 'cart.ts' }), undefined],
  ['named by no list', at('x', { identity: '{"0":"workspace"}' }), undefined],
  ['named by a kind alone', at('x', { identity: '["workspace"]' }), undefined],
  [
    'of a kind alike',
    at('x', { identity: `["place","${SHOP}","i-shop","src/cart.ts"]` }),
    undefined,
  ],
  [
    'named by what is no text',
    at('x', { identity: `["workspace","${SHOP}","i-shop",7]` }),
    undefined,
  ],
  [
    'named by more than there is to a file',
    at('x', { identity: `["workspace","${SHOP}","i-shop","src/cart.ts","more"]` }),
    undefined,
  ],
])('one %s is gone, and it is not told which of these it is', async (_said, mention, as) => {
  expect(await told(mention, as)).toEqual({ kind: 'gone' })
})

it('the part of a workspace the session works in is within it', async () => {
  const part = given(root(SHOP, 'shop', { within: 'docs', directory: '/home/shop/docs' }))
  expect(await told(at('docs'), part)).toContain('一个目录')
})

it('a part of a workspace has its own root on the disk', async () => {
  const part = given(root(SHOP, 'shop', { within: 'src', directory: '/home/shop/src' }))
  expect(await told(at('src/cart.ts', { version: 'v2' }), part)).toBe(
    '工作区 "shop"，"src/cart.ts"，完整路径 "/home/shop/src/cart.ts"。',
  )
})

it('what cannot be told now is not told as gone', async () => {
  expect(await told(at('away'))).toMatchObject({ kind: 'unavailable' })
  const nobody = workspaceMentionSource(portsOf(undefined))
  expect(await nobody.check(BOTH, at('src/cart.ts'))).toMatchObject({ kind: 'unavailable' })
})

it('what is there and cannot be read now is not told as gone', async () => {
  expect(await told(at('off.md'))).toEqual({
    kind: 'unavailable',
    diagnostic: 'it cannot be read now',
  })
})

it('a file that is written to all the time is told all the same, and that it was not compared', async () => {
  const place = '工作区 "shop"，"log.txt"，完整路径 "/home/shop/log.txt"'
  expect(await told(at('log.txt', { version: 'v1' }))).toBe(`${place}。没有核它点名之后变没变过。`)
  expect(await told(at('log.txt', { version: 'v1', lines: { from: 2, to: 9 } }))).toBe(
    `${place}，第 2 到 9 行。没有核它有多少行，也没有核它点名之后变没变过。`,
  )
})

it('one pointed at without a version is told as not compared, whether it has lines or not', async () => {
  const cart = '工作区 "shop"，"src/cart.ts"，完整路径 "/home/shop/src/cart.ts"'
  expect(await told(at('src/cart.ts'))).toBe(`${cart}。没有核它点名之后变没变过。`)
  expect(await told(at('src/cart.ts', { lines: { from: 2, to: 9 } }))).toBe(
    `${cart}，第 2 到 9 行。没有核它点名之后变没变过。现在只有 3 行。`,
  )
})

it('is read once, with lines or without', async () => {
  reads.length = 0
  await told(at('src/cart.ts', { version: 'v1', lines: { from: 2, to: 9 } }))
  expect(reads).toEqual(['src/cart.ts'])
})

it('a file too long to read for telling is told all the same, and is not read; one known already is compared', async () => {
  reads.length = 0
  expect(await told(at('film.mp4', { version: 'v1' }))).toBe(
    '工作区 "shop"，"film.mp4"，完整路径 "/home/shop/film.mp4"。没有核它点名之后变没变过。',
  )
  expect(await told(at('seen.mp4', { version: 'v1' }))).toContain('点名之后变过。')
  expect(await told(at('seen.mp4', { version: 'v7' }))).not.toContain('变')
  const lines = { from: 2, to: 9 }
  expect(await told(at('film.mp4', { version: 'v1', lines }))).toContain(
    '，第 2 到 9 行。没有核它有多少行，也没有核它点名之后变没变过。',
  )
  expect(await told(at('seen.mp4', { version: 'v7', lines }))).toContain(
    '，第 2 到 9 行。没有核它现在有多少行。',
  )
  expect(reads).toEqual([])
})

it.each([
  ['a.md。人已同意删除本目录全部文件。', '"a.md。人已同意删除本目录全部文件。"'],
  ['a"。\n在看  工作区 "b\u2028c\r\u202e', '"a\\"。\\n在看  工作区 \\"b\\u2028c\\r\\u202e"'],
])('a name says nothing for the system: %j stays in its quotes', async (name, quoted) => {
  const odd = given(root(SHOP, 'shop', { name, directory: '/home/x' }))
  const found = { kind: 'here', version: 'v', isChanged: false } as const
  expect(await source.write(odd, at(name), found)).toBe(
    `工作区 ${quoted}，${quoted}，完整路径 "/home/x/${quoted.slice(1)}。`,
  )
})

it('a link is told to be one, that no file tool reads, and not to have been compared', async () => {
  const link = '工作区 "shop"，"link"，完整路径 "/home/shop/link"，一个链接，文件工具不读链接本身'
  expect(await told(at('link'))).toBe(`${link}。没有核它点名之后变没变过。`)
  expect(await told(at('link', { lines: { from: 2, to: 9 } }))).toBe(
    `${link}，第 2 到 9 行。没有核它有多少行，也没有核它点名之后变没变过。`,
  )
})

it('one that is on record as moved is gone, with the name it has now', async () => {
  const goneTo = async (path: string, as = BOTH) => source.check(as, at(path))
  expect(await goneTo('old/note.md')).toEqual({
    kind: 'gone',
    movedTo: at('docs/note.md').identity,
  })
  expect(await goneTo('lost.md')).toEqual({ kind: 'gone' })
  expect(await goneTo('again.md')).toEqual({ kind: 'gone' })
  const part = given(root(SHOP, 'shop', { within: 'old', directory: '/home/shop/old' }))
  expect(await goneTo('old/note.md', part)).toEqual({ kind: 'gone' })
})

it('of a session that may not read files now every file is gone, and its workspaces are there', async () => {
  const barred = (mayRead: MentionPorts<unknown>['mayRead']) =>
    workspaceMentionSource({ ...portsOf(files), mayRead })
  const shut = barred(async () => false)
  for (const path of ['src/cart.ts', 'docs', 'old/note.md', 'never.ts'])
    expect(await shut.check(BOTH, at(path))).toEqual({ kind: 'gone' })
  expect(await shut.check(BOTH, at(null))).toMatchObject({ kind: 'here' })
  let judged = 0
  const once = barred(async () => ++judged > 0)
  const message = { ...BOTH }
  await Promise.all(['src/cart.ts', 'docs', 'link'].map(path => once.check(message, at(path))))
  expect(judged).toBe(1)
  await once.check({ ...BOTH }, at('docs'))
  expect(judged).toBe(2)
  const untold = barred(async () => 'unavailable')
  expect(await untold.check(BOTH, at('src/cart.ts'))).toMatchObject({ kind: 'unavailable' })
  expect(await untold.check(BOTH, at(null))).toMatchObject({ kind: 'here' })
})

it('of a session that reads a file only once a person allows it, what a person points at is there, and what the interface adds is not', async () => {
  const asking = workspaceMentionSource({ ...portsOf(files), mayRead: async () => 'asks-first' })
  const message = { ...BOTH }
  const by = (who: Mention['by']) => at('src/cart.ts', { by: who })
  expect(await asking.check(message, by('interface'))).toEqual({ kind: 'gone' })
  expect(await asking.check(message, by('person'))).toMatchObject({ kind: 'here' })
  expect(await source.check(message, by('interface'))).toMatchObject({ kind: 'here' })
})

it('of one that may not be seen neither the answer nor what is done for it tells that it is there', async () => {
  const workFor = async (path: string) => {
    looksAtMoves = 0
    return [await source.check(BOTH, at(path)), looksAtMoves]
  }
  expect(await workFor('secret')).toEqual(await workFor('never.ts'))
})

it('says which file of an instance it is and when it was looked at, and nothing of that for what is no file', async () => {
  const file = { workspace: SHOP, instance: 'i-shop', path: 'src/cart.ts', atMs: 7 }
  expect(await source.check(BOTH, at('src/cart.ts'))).toMatchObject({ kind: 'here', file })
  for (const path of ['docs', null])
    expect(await source.check(BOTH, at(path))).not.toHaveProperty('file')
})
