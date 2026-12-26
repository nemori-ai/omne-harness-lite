import { chmod, stat, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CopyFinished, InstanceAt, InstanceId } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, CART, filesOf, git, put, TERMS, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
let fee: Readonly<{ copy: InstanceId; directory: string }>
beforeEach(async () => {
  here = await world()
  lines = linesOf(here)
  ;({ root, at } = await here.shop())
  fee = await here.copyOf('fee', at)
})
afterEach(() => here.clear())

const landed = (answer: CopyFinished) =>
  answer.kind === 'ended' && answer.end.kind === 'landed' ? answer.end.landing : answer
const reworkOf = (answer: CopyFinished) =>
  answer.kind === 'ended' && answer.end.kind === 'sent-back' ? answer.end.rework : answer
const stopOf = (answer: CopyFinished) =>
  answer.kind === 'ended' && answer.end.kind === 'stopped' ? answer.end.stop : answer
const landings = async () => {
  const read = await here.store.landings(at.instance, null, 50)
  if (read.kind !== 'read') throw new Error(read.kind)
  return read.value
}
const linesWith = (...changed: readonly (readonly [number, string])[]) =>
  CART.split('\n')
    .map((text, index) => changed.find(([number]) => number === index + 1)?.[1] ?? text)
    .join('\n')

describe('a landing', () => {
  it('brings whatever the line did to the source as it is in the copy, and is on record', async () => {
    await put(fee.directory, {
      'src/cart.ts': linesWith([2, 'fee']),
      'src/fee/index.ts': 'export {}\n',
      'notes.md': null,
      'src/crlf.txt': 'one\r\ntwo\n',
    })
    await chmod(join(fee.directory, 'src/price.ts'), 0o755)
    await chmod(join(fee.directory, 'run.sh'), 0o644)
    const git_ = async () => [
      await git(root, 'for-each-ref'),
      await git(root, 'ls-files', '-s', '--debug'),
      await git(root, 'config', '--local', '--list'),
      Object.keys(await filesOf(join(root, '.git/objects'))),
    ]
    const before = await git_()
    const landing = landed(await lines.land('fee', at))
    const source = await filesOf(root)
    expect(source).toMatchObject({
      'src/cart.ts': linesWith([2, 'fee']),
      'src/fee/index.ts': 'export {}\n',
      'src/crlf.txt': 'one\r\ntwo\n',
      '.env': 'KEY=1\n',
    })
    expect(source['notes.md']).toBeUndefined()
    const isProgram = async (path: string) => ((await stat(join(root, path))).mode & 0o100) !== 0
    expect([await isProgram('src/price.ts'), await isProgram('run.sh')]).toEqual([true, false])
    expect(await git_()).toEqual(before)

    const [record] = await landings()
    expect(record).toMatchObject({
      landing,
      name: 'fee',
      about: 'what fee did',
      isPartly: false,
      checked: { kind: 'no-check' },
      files: { count: 6 },
    })
    expect(record?.rounds).toHaveLength(1)
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
    expect(await lines.land('fee', at)).toEqual({ kind: 'nothing-to-land' })
  })

  it('is heard of by whoever works in the source, line by line and by its name', async () => {
    const before = await here.changes.since(ALICE, at, null)
    await put(fee.directory, { 'src/cart.ts': linesWith([2, 'fee']) })
    await lines.land('fee', at)
    const since = await here.changes.since(ALICE, at, 'position' in before ? before.position : 0)
    if (since.kind !== 'read') throw new Error(since.kind)
    expect(since.changes).toHaveLength(1)
    expect(since.changes[0]).toMatchObject({
      by: { kind: 'named', reference: 'fee', name: 'fee' },
      files: [
        { kind: 'written', path: 'src/cart.ts', lines: { places: [{ text: { added: ['fee'] } }] } },
      ],
    })
  })

  it('has the agent see what came with the source once, and writes the second time', async () => {
    await put(fee.directory, { 'src/cart.ts': linesWith([2, 'fee']) })
    await put(root, { 'src/cart.ts': linesWith([8, 'coupon']), 'src/coupon.ts': 'coupon\n' })
    const before = await filesOf(root)
    expect(reworkOf(await lines.land('fee', at))).toEqual({
      kind: 'brought-in',
      files: { count: 2, first: ['src/cart.ts', 'src/coupon.ts'] },
    })
    expect(await filesOf(root)).toEqual(before)
    expect(await filesOf(fee.directory)).toMatchObject({
      'src/cart.ts': linesWith([2, 'fee'], [8, 'coupon']),
      'src/coupon.ts': 'coupon\n',
    })
    expect(landed(await lines.land('fee', at))).toMatch(/^landing-/u)
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': linesWith([2, 'fee'], [8, 'coupon']),
      'src/coupon.ts': 'coupon\n',
    })
  })

  it('takes a link of the source into the copy, and one that is gone out of it', async () => {
    await symlink('src', join(root, 'way'))
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    expect(reworkOf(await lines.land('fee', at))).toMatchObject({ files: { first: ['way'] } })
    expect((await filesOf(fee.directory))['way']).toBe('-> src')
    landed(await lines.land('fee', at))
    await put(root, { way: null })
    await put(fee.directory, { 'src/fee.ts': 'more\n' })
    await lines.land('fee', at)
    landed(await lines.land('fee', at))
    expect(await filesOf(fee.directory)).not.toHaveProperty('way')
    expect((await filesOf(root))['src/fee.ts']).toBe('more\n')
  })

  it('goes up level by level from a copy of a copy', async () => {
    const inner = await here.copyOf('inner', { ...at, instance: fee.copy })
    await put(inner.directory, { 'src/inner.ts': 'inner\n' })
    landed(await lines.land('inner', { ...at, instance: fee.copy }))
    expect(await filesOf(fee.directory)).toHaveProperty(['src/inner.ts'])
    expect(await filesOf(root)).not.toHaveProperty(['src/inner.ts'])
    landed(await lines.land('fee', at))
    expect(await filesOf(root)).toHaveProperty(['src/inner.ts'], 'inner\n')
  })
})

describe('two lines with the same source', () => {
  let coupon: typeof fee
  beforeEach(async () => {
    coupon = await here.copyOf('coupon', at)
  })

  it('land one after the other, in the order they said they were done', async () => {
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
    await lines.finish('coupon', 'c1')
    const waiting = await lines.finish('fee', 'f1')
    expect(waiting.copies[0]?.finished).toMatchObject({ kind: 'waiting', ahead: 1 })
    await lines.work(at)
    expect((await lines.finish('coupon', 'c1')).copies[0]?.finished).toMatchObject({
      end: { kind: 'landed' },
    })
    expect((await landings()).map(({ name }) => name)).toEqual(['coupon'])
    expect((await lines.finish('fee', 'f1')).copies[0]?.finished).toMatchObject({
      end: { kind: 'sent-back', rework: { kind: 'brought-in' }, timesSentBack: 1 },
    })
    landed(await lines.land('fee', at))
    expect(await filesOf(root)).toMatchObject({
      'src/fee.ts': 'fee\n',
      'src/coupon.ts': 'coupon\n',
    })
  })

  it('clash in the copy alone, told by the lines, by who landed it, and by marks with names', async () => {
    await put(coupon.directory, { 'src/cart.ts': linesWith([5, 'coupon']), 'src/price.ts': null })
    const by = landed(await lines.land('coupon', at))
    await put(fee.directory, { 'src/cart.ts': linesWith([5, 'fee']), 'src/price.ts': 'mine\n' })
    const before = await filesOf(root)
    const rework = reworkOf(await lines.land('fee', at))
    const line = { start: 4, count: 1 }
    expect(rework).toMatchObject({
      kind: 'clashing',
      count: 2,
      clashes: [
        {
          path: 'src/cart.ts',
          kind: 'same-lines',
          lines: [{ base: line, left: line, right: line }],
          with: [{ landing: by, name: 'coupon' }],
        },
        { path: 'src/price.ts', kind: 'gone-and-changed', with: [{ name: 'coupon' }] },
      ],
    })
    expect(await filesOf(root)).toEqual(before)
    const marked = (await filesOf(fee.directory))['src/cart.ts']
    expect(marked).toContain(
      '<<<<<<< in this copy (fee)\nfee\n=======\ncoupon\n>>>>>>> in the source',
    )
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'rework', isPartly: false })

    const { copies } = await lines.finish('fee', 'too-early')
    expect(copies[0]?.finished).toEqual({
      kind: 'refused',
      reason: 'markers-left',
      files: ['src/cart.ts'],
    })
    await put(fee.directory, { 'src/cart.ts': linesWith([5, 'fee\n=======\ncoupon']) })
    expect((await lines.finish('fee', 'half')).copies[0]?.finished).toMatchObject({
      reason: 'markers-left',
      files: ['src/cart.ts'],
    })
    await put(fee.directory, { 'src/cart.ts': linesWith([5, 'fee and coupon']) })
    landed(await lines.land('fee', at))
    expect(await filesOf(root)).toMatchObject({
      'src/cart.ts': linesWith([5, 'fee and coupon']),
      'src/price.ts': 'mine\n',
    })
  })

  it('say nobody landed it when a person wrote over what was landed', async () => {
    await put(coupon.directory, { 'src/cart.ts': linesWith([5, 'coupon']) })
    landed(await lines.land('coupon', at))
    await put(root, { 'src/cart.ts': linesWith([5, 'a person']) })
    await put(fee.directory, { 'src/cart.ts': linesWith([5, 'fee']) })
    expect(reworkOf(await lines.land('fee', at))).toMatchObject({ clashes: [{ with: [] }] })
  })

  it('go on although the agent of one has the place and is gone', async () => {
    here.terms.set('all', { ...TERMS, holdAfter: 1 })
    await put(root, { 'src/new.ts': 'by a person\n' })
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    await put(coupon.directory, { 'src/coupon.ts': 'coupon\n' })
    expect(await lines.land('fee', at)).toMatchObject({ end: { isInPlace: true } })
    await lines.finish('coupon', 'c1')
    expect(await lines.work(at)).toEqual([{ kind: 'idle' }])
    const engine = here.landings()
    expect(await engine.due(5)).toEqual({ sources: [], nextMs: here.clock.now + TERMS.holdMs })
    here.clock.now += TERMS.holdMs
    expect(await engine.due(5)).toEqual({ sources: [at.instance], nextMs: null })
    await lines.work(at)
    expect((await lines.finish('coupon', 'c1')).copies[0]?.finished.kind).toBe('ended')
  })
})

it('one line with two sources lands in each, always in the same order, and waits only for one', async () => {
  const other = await here.plain()
  const roots = [here.rootOf(other.at), here.rootOf(at)]
  const built = await here.build('both', roots)
  if (built.kind !== 'built') throw new Error(JSON.stringify(built))
  const [notes, shop] = built.roots.map(({ directory }) => directory)
  await put(notes!, { 'a.md': 'by both\n' })
  await put(shop!, { 'src/both.ts': 'by both\n' })
  const [first, second] = [at, other.at].toSorted((one, two) =>
    one.instance < two.instance ? -1 : 1,
  )
  const asked = await lines.finish('both', 'b1')
  expect(asked).toMatchObject({ isOver: false, copies: [{ source: first!.instance }] })
  await lines.work(second!)
  expect((await lines.finish('both', 'b1')).copies).toHaveLength(1)
  await lines.work(first!)
  expect((await lines.finish('both', 'b1')).copies.map(({ finished }) => finished.kind)).toEqual([
    'ended',
    'waiting',
  ])
  await lines.work(second!)
  expect(await lines.finish('both', 'b1')).toMatchObject({
    isOver: true,
    copies: [{ source: first!.instance }, { source: second!.instance }],
  })
  expect((await filesOf(other.root))['a.md']).toBe('by both\n')
  expect((await filesOf(root))['src/both.ts']).toBe('by both\n')
})

describe('nothing of the source changes when it can be told before', () => {
  beforeEach(async () => {
    await put(fee.directory, { 'src/cart.ts': linesWith([2, 'fee']), 'src/a.ts': 'a\n' })
  })
  const untouched = async () => {
    const before = await filesOf(root)
    const stop = stopOf(await lines.land('fee', at))
    expect(await filesOf(root)).toEqual(before)
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
    expect((await here.recordOf(fee.copy)).why).toEqual(stop)
    expect(await landings()).toEqual([])
    return stop
  }
  const cannot = (path: string, why: string) => ({
    kind: 'cannot-write',
    files: [{ path, why }],
    count: 1,
  })

  it('that the source is on another branch, until it is back', async () => {
    await git(root, 'checkout', '--quiet', '-b', 'other')
    expect(await untouched()).toEqual({ kind: 'other-branch', now: 'other', was: 'main' })
    await git(root, 'checkout', '--quiet', 'main')
    landed(await lines.land('fee', at))
    expect((await filesOf(root))['src/a.ts']).toBe('a\n')
  })

  it('that a merge is under way', async () => {
    await put(root, { '.git/MERGE_HEAD': `${'0'.repeat(40)}\n` })
    expect(await untouched()).toEqual({ kind: 'under-way', what: 'merge' })
  })

  it('that a file is only to be read', async () => {
    await chmod(join(root, 'src/cart.ts'), 0o444)
    expect(await untouched()).toEqual(cannot('src/cart.ts', 'read-only'))
  })

  it('that a directory takes no new file', async () => {
    here.disk.hooks.look = path =>
      path === 'src' ? { saving: { kind: 'absent', why: 'no-access' } } : undefined
    expect(await untouched()).toEqual(cannot('src/a.ts', 'read-only'))
  })

  it('that something nobody was told of is where a new file is to be', async () => {
    await put(fee.directory, { '.gitignore': 'node_modules\n.omne.local\n', '.env': 'KEY=2\n' })
    expect(await untouched()).toEqual(cannot('.env', 'in-the-way'))
  })

  it('that a link would have to be written', async () => {
    await put(fee.directory, { 'src/a.ts': null })
    await symlink('cart.ts', join(fee.directory, 'src/a.ts'))
    expect(await untouched()).toEqual(cannot('src/a.ts', 'link'))
  })

  it('that a file is larger than any that is written', async () => {
    const landings = here.landings({
      copies: {
        ...here.copies,
        checkpointsOf: workspace => ({
          ...here.copies.checkpointsOf(workspace),
          sizes: async states => ({
            kind: 'sized',
            sizes: states.map((_, index) => (index === 0 ? 1e12 : 1)),
          }),
        }),
      },
    })
    const before = await filesOf(root)
    expect(stopOf(await lines.land('fee', at, landings))).toMatchObject({
      kind: 'cannot-write',
      files: [{ why: 'too-large' }],
      count: 1,
    })
    expect(await filesOf(root)).toEqual(before)
  })

  it('that the line may not write it, or that there is no room', async () => {
    const may = (kind: 'denied' | 'allowed') =>
      here.landings({
        permits: {
          mayWrite: async ({ paths, line: of, source }) => {
            expect([of, source.instance]).toEqual(['fee', at.instance])
            return kind === 'denied'
              ? { kind, paths: paths.filter(path => path.endsWith('a.ts')) }
              : { kind }
          },
        },
        directories: {
          ...here.deps.directories,
          freeBytes: async () => (kind === 'denied' ? 1e12 : 5),
        },
      })
    const before = await filesOf(root)
    expect(stopOf(await lines.land('fee', at, may('denied')))).toEqual(
      cannot('src/a.ts', 'not-allowed'),
    )
    expect(stopOf(await lines.land('fee', at, may('allowed')))).toMatchObject({ kind: 'no-room' })
    expect(await filesOf(root)).toEqual(before)
  })
})

it('keeps whatever a copy or a record still needs, however often the rest is collected', async () => {
  const both = { 'src/cart.ts': linesWith([2, 'fee'], [8, 'theirs']) }
  await put(fee.directory, { 'src/cart.ts': linesWith([2, 'fee']) })
  await here.collect()
  await put(root, { 'src/cart.ts': linesWith([8, 'theirs']) })
  expect(reworkOf(await lines.land('fee', at))).toMatchObject({ kind: 'brought-in' })
  await here.collect()
  const first = landed(await lines.land('fee', at))
  const checkpoints = here.copies.checkpointsOf((await here.recordOf(fee.copy)).workspace)
  await here.collect()
  await put(fee.directory, { 'src/late.ts': 'late\n' })
  landed(await lines.land('fee', at))
  expect(await filesOf(root)).toMatchObject({ ...both, 'src/late.ts': 'late\n' })
  await here.service.discard(ALICE, fee.copy)
  await here.collect()

  const { start, base } = (await here.recordOf(fee.copy)).origin
  const { last } = await here.recordOf(fee.copy)
  expect(await checkpoints.compare(start, base)).toMatchObject({ kind: 'compared' })
  expect(await checkpoints.compare(base, last!)).toEqual({ kind: 'compared', changes: [] })
  const record = (await landings()).find(({ landing }) => landing === first)
  for (const { before, after } of record!.rounds)
    expect(await checkpoints.compare(before, after)).toMatchObject({
      changes: [{ path: 'src/cart.ts' }],
    })
})

it('needs neither a record nor a landing that is over to land again', async () => {
  await put(fee.directory, { 'src/cart.ts': linesWith([2, 'fee']) })
  await put(root, { 'src/cart.ts': linesWith([8, 'theirs']) })
  await lines.land('fee', at)
  await git(root, 'checkout', '--quiet', '-b', 'other')
  expect(stopOf(await lines.land('fee', at))).toMatchObject({ kind: 'other-branch' })
  await here.collect()
  await git(root, 'checkout', '--quiet', 'main')
  const landing = landed(await lines.land('fee', at))
  await here.copies
    .checkpointsOf((await here.recordOf(fee.copy)).workspace)
    .release(`landed ${String(landing)}`)
  await here.collect()
  await put(fee.directory, { 'src/late.ts': 'late\n' })
  landed(await lines.land('fee', at))
  expect(await filesOf(root)).toMatchObject({
    'src/cart.ts': linesWith([2, 'fee'], [8, 'theirs']),
    'src/late.ts': 'late\n',
  })
})

it('takes a line of signs for what it is where it was there before, or nothing ever clashed', async () => {
  const titled = 'Title\n=======\n'
  await put(root, { 'notes.md': `${titled}theirs\n` })
  await put(fee.directory, { 'notes.md': `${titled}fee\n`, 'other.md': titled })
  expect(reworkOf(await lines.land('fee', at))).toMatchObject({ kind: 'clashing' })
  await put(fee.directory, { 'notes.md': `${titled}both\n` })
  landed(await lines.land('fee', at))
  expect((await filesOf(root))['notes.md']).toBe(`${titled}both\n`)
})
