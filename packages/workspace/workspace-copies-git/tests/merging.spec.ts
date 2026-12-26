import { join } from 'node:path'
import { mkdir, symlink } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CheckpointId } from '@omne-harness/workspace-contract'
import { done, world, type World } from './repositories.ts'
import { span } from './scratch.ts'

let here: World
let nothing: CheckpointId
let links: CheckpointId
beforeAll(async () => {
  here = await world()
  nothing = (await here.record()).checkpoint
  if (process.platform === 'win32') return
  const at = join(here.base, 'links')
  await mkdir(at)
  await symlink('one', join(at, 'f'))
  links = (await here.record(at, 'links')).checkpoint
})
afterAll(() => here.clear())

type Files = Readonly<Record<string, string | Uint8Array | readonly ['program', string]>>
const point = async (files: Files) =>
  done(
    await here.checkpoints.compose({
      into: nothing,
      line: 'points',
      files: Object.entries(files).map(([path, content]) => {
        const [isExecutable, text] = Array.isArray(content)
          ? [true, content[1] as string]
          : [false, content as string | Uint8Array]
        const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text
        return { kind: 'content', path: path as never, bytes, isExecutable }
      }),
    }),
  ).checkpoint
const show = async (checkpoint: CheckpointId) => {
  const { changes } = done(await here.checkpoints.compare(nothing, checkpoint))
  const all = changes.map(async change => {
    const read = done(await here.checkpoints.read(checkpoint, change.path, 1_000_000))
    if (read.kind !== 'file') return [change.path, read] as const
    const text = new TextDecoder().decode(read.bytes).replaceAll('\n', '|')
    return [change.path, read.isExecutable ? `program ${text}` : text] as const
  })
  return Object.fromEntries(await Promise.all(all))
}
const mergeIds = async (base: CheckpointId, left: CheckpointId, right: CheckpointId) =>
  done(await here.checkpoints.merge({ base, left, right, line: 'merges' }))
const merge = async (base: Files, left: Files, right: Files) =>
  mergeIds(
    ...((await Promise.all([base, left, right].map(point))) as [
      CheckpointId,
      CheckpointId,
      CheckpointId,
    ]),
  )
const merged = async (merge: Awaited<ReturnType<typeof mergeIds>>) =>
  merge.kind === 'merged' ? show(merge.checkpoint) : merge

const five = (first: string, last: string) => `${first}\nb\nc\nd\n${last}\n`

describe('merging whole directories', () => {
  it('takes the changes of both sides: in lines, whole files, removals and programs', async () => {
    const base = { f: five('a', 'e'), g: 'g\n', x: 'run\n', same: 's\n' }
    const left = { f: five('a', 'M'), g: 'g\n', x: 'run\n', same: 's\n', mine: 'm\n' }
    const right = { f: five('A', 'e'), x: ['program', 'run\n'], same: 's\n' } as const
    expect(await merged(await merge(base, left, right))).toEqual({
      f: 'A|b|c|d|M|',
      mine: 'm|',
      same: 's|',
      x: 'program run|',
    })
  })

  it('keeps bytes: line ends of both kinds, and none at the end', async () => {
    const base = 'a\r\nb\nc\nd\ne'
    expect(
      await merged(await merge({ f: base }, { f: base.replace('a', 'A') }, { f: `${base}!` })),
    ).toEqual({ f: 'A\r|b|c|d|e!' })
  })

  it('names what clashes by kind and lines, and gives what merged besides with and without marks', async () => {
    const base = { f: five('a', 'e'), gone: 'g\n', bin: new Uint8Array([0, 1]), ok: 'o\n' }
    const left = { f: five('L', 'e'), bin: new Uint8Array([0, 2]), ok: 'o\n', left: 'l\n' }
    const right = {
      f: five('R', 'E'),
      gone: 'changed\n',
      bin: new Uint8Array([0, 3]),
      ok: 'better\n',
    }
    const answer = await merge(base, left, right)
    expect(answer).toMatchObject({
      kind: 'clashing',
      clashes: [
        { path: 'bin', kind: 'whole-file', lines: null },
        {
          path: 'f',
          kind: 'same-lines',
          lines: [{ base: span(0, 1), left: span(0, 1), right: span(0, 1) }],
        },
        { path: 'gone', kind: 'gone-and-changed', lines: null },
      ],
    })
    if (answer.kind !== 'clashing') return
    expect(await show(answer.clean)).toEqual({
      bin: '\u0000\u0002',
      f: 'L|b|c|d|e|',
      left: 'l|',
      ok: 'better|',
    })
    const marked = await show(answer.marked)
    expect(marked['f']).toMatch(/^<<<<<<< \w+\|L\|=+\|R\|>>>>>>> \w+\|b\|c\|d\|E\|$/u)
    expect(marked).toMatchObject({ bin: '\u0000\u0002', ok: 'better|' })
    expect(marked).not.toHaveProperty('gone')
  })

  it('does not guess at renames: a file moved on one side and changed on the other clashes', async () => {
    const answer = await merge(
      { old: five('a', 'e') },
      { new: five('a', 'e') },
      { old: five('a', 'E') },
    )
    expect(answer).toMatchObject({ clashes: [{ path: 'old', kind: 'gone-and-changed' }] })
  })

  it('takes what was moved for a file that is gone and one that came, whatever is in its directory now', async () => {
    const base = { 'src/old': five('a', 'e'), 'src/other': 'o\n' }
    const left = { 'lib/old': five('a', 'e'), 'lib/other': 'o\n' }
    const right = { ...base, 'src/new': 'n\n' }
    expect(await merged(await merge(base, left, right))).toEqual({
      'lib/old': 'a|b|c|d|e|',
      'lib/other': 'o|',
      'src/new': 'n|',
    })
    const changed = { ...right, 'src/old': five('a', 'E') }
    for (const sides of [
      [left, changed],
      [changed, left],
    ] as const) {
      const answer = await merge(base, ...sides)
      expect(answer).toMatchObject({
        clashes: [{ path: 'src/old', kind: 'gone-and-changed', lines: null }],
      })
      if (answer.kind !== 'clashing') continue
      const kept = sides[0] === changed ? { 'src/old': 'a|b|c|d|E|' } : {}
      const all = { 'lib/old': 'a|b|c|d|e|', 'lib/other': 'o|', 'src/new': 'n|', ...kept }
      expect(await show(answer.clean)).toEqual(all)
      expect(await show(answer.marked)).toEqual(all)
    }
  })

  it('takes a file both added with the same content, and shows both when it differs', async () => {
    expect(await merged(await merge({}, { f: 'x\n' }, { f: 'x\n' }))).toEqual({ f: 'x|' })
    const answer = await merge({}, { f: 'x\n' }, { f: 'y\n' })
    expect(answer).toMatchObject({ clashes: [{ path: 'f', kind: 'same-lines' }] })
  })

  it.skipIf(process.platform === 'win32')(
    'gives no file a name of its own where a file meets a directory or a link',
    async () => {
      const directory = await merge({}, { f: 'file\n' }, { 'f/inside': 'x\n' })
      if (directory.kind !== 'clashing') throw new Error(directory.kind)
      expect(directory.clashes.map(({ kind }) => kind)).toEqual(
        directory.clashes.map(() => 'whole-file'),
      )
      expect(directory.clashes.map(({ path }) => path)).toContain('f')
      expect(await show(directory.clean)).toEqual({ f: 'file|' })

      const link = await mergeIds(nothing, await point({ f: 'file\n', g: 'g\n' }), links)
      if (link.kind !== 'clashing') throw new Error(link.kind)
      expect(link.clashes).toEqual([{ path: 'f', kind: 'whole-file', lines: null }])
      expect(await show(link.clean)).toEqual({ f: 'file|', g: 'g|' })
      expect(await show(link.marked)).toEqual({ f: 'file|', g: 'g|' })
    },
  )

  it('undoes what one landing brought and nothing else', async () => {
    const source = { f: five('a', 'M1'), g: 'g\n' }
    const landed = { f: five('A1', 'M1') }
    const now = { f: five('A1', 'M2'), n: 'n\n' }
    expect(await merged(await merge(landed, now, source))).toEqual({
      f: 'a|b|c|d|M2|',
      g: 'g|',
      n: 'n|',
    })
  })
})

describe('comparing', () => {
  it('tells added, changed, removed and renamed files apart, and a program from a file', async () => {
    const from = await point({ a: '1\n', b: '2\n', c: '3\n', old: five('x', 'y') })
    const to = await point({ a: ['program', '1\n'], b: '2b\n', d: '4\n', new: five('x', 'y') })
    const { changes } = done(await here.checkpoints.compare(from, to))
    expect(changes).toMatchObject([
      {
        kind: 'changed',
        path: 'a',
        before: { isExecutable: false },
        after: { isExecutable: true },
      },
      { kind: 'changed', path: 'b' },
      { kind: 'removed', path: 'c' },
      { kind: 'added', path: 'd' },
      { kind: 'renamed', from: 'old', path: 'new' },
    ])
    expect(done(await here.checkpoints.compare(to, to)).changes).toEqual([])
  })
})

describe('putting files into a checkpoint', () => {
  it('takes them from another one, as they are there, or not at all', async () => {
    const into = await point({ a: '1\n', b: '2\n', 'd/x': 'x\n' })
    const from = await point({ a: ['program', 'A\n'], d: 'a file now\n' })
    const files = ['a', 'b', 'd', 'd/x', 'none'].map(path => ({
      kind: 'as-in' as const,
      path: path as never,
      checkpoint: from,
    }))
    const { checkpoint } = done(await here.checkpoints.compose({ into, files, line: 'points' }))
    expect(await show(checkpoint)).toEqual({ a: 'program A|', d: 'a file now|' })
  })

  it.each(['../out', 'a/../../out', '.git/config', 'a/.GIT/x'])('takes no %s', async path => {
    const files = [
      { kind: 'content', path: path as never, bytes: new Uint8Array(), isExecutable: false },
    ] as const
    expect(await here.checkpoints.compose({ into: nothing, files, line: 'points' })).toMatchObject({
      kind: 'unsupported',
    })
  })
})

describe('reading', () => {
  it('answers what is there, that nothing is, or that it is too large', async () => {
    const checkpoint = await point({ 'a/b': '12345' })
    const read = (path: string, most = 5) => here.checkpoints.read(checkpoint, path as never, most)
    expect(await read('a/b')).toMatchObject({ kind: 'file', isExecutable: false })
    expect(await read('a/b', 4)).toEqual({ kind: 'too-large', bytes: 5 })
    for (const path of ['a', 'b', '../a/b', '*'])
      expect((await read(path)).kind).toMatch(/^(?:absent|unavailable)$/u)
  })
})
