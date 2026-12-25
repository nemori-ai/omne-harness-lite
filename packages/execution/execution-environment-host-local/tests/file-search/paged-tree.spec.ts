import { beforeEach, describe, expect, it } from 'vitest'
import type { NativeTree } from '../../src/file-search/paged-tree.ts'
import { directory, done, pagedTree, put, request, searched, standIn } from './trees.ts'

beforeEach(context => context.skip(process.platform !== 'linux'))

const entry = { token: '1:1', version: '', size: 0, modified: 0, type: 'file' } as const
const numbered = (count: number) =>
  Array.from({ length: count }, (_, at) => String(at).padStart(5, '0'))

/** A helper over names in memory, which `before` may change ahead of a call. */
function helper(
  names: readonly string[],
  before: (call: number, names: string[]) => void = () => undefined,
) {
  const held = [...names]
  const calls: number[] = []
  const native: NativeTree = {
    ...standIn(false),
    async page(_, { offset, limit }) {
      before(calls.length, held)
      calls.push(offset)
      const entries = held.slice(offset, offset + limit).map(name => ({ ...entry, name }))
      const info = { ...entry, type: 'directory', name: '' } as const
      return { kind: 'page', info, entries, more: offset + limit < held.length, visits: {} }
    },
  }
  return { native, calls }
}

describe('a directory paged by name over a helper that pages by offset', () => {
  it('reads a directory that fits in one page once, wherever the page starts', async () => {
    const { native, calls } = helper(numbered(150))
    const asked = { ...(await request(await directory())), after: '00140', limit: 5 }
    const page = done(await pagedTree({ native }).list(asked))
    expect(page.entries.map(each => each.name)).toEqual(numbered(150).slice(141, 146))
    expect(page.next).toBe('00145')
    expect(calls).toEqual([0])
  })

  it('finds the place of a name in a large directory by halving, not by reading up to it', async () => {
    const at = await request(await directory())
    for (const after of ['00000', '43210', '99998']) {
      const { native, calls } = helper(numbered(100_000))
      const page = done(await pagedTree({ native }).list({ ...at, after, limit: 1 }))
      expect(page.entries.map(each => each.name)).toEqual([
        String(Number(after) + 1).padStart(5, '0'),
      ])
      expect(calls.length).toBeLessThanOrEqual(20)
    }
  })

  it('goes on where a removed name was, and says the end when nothing is after it', async () => {
    const at = await request(await directory())
    const { native } = helper(numbered(1000).filter(name => name !== '00500'))
    const tree = pagedTree({ native })
    expect(done(await tree.list({ ...at, after: '00500', limit: 1 }))).toMatchObject({
      entries: [{ name: '00501' }],
    })
    const end = done(await tree.list({ ...at, after: 'zzz' }))
    expect(end.entries).toEqual([])
    expect(end.next).toBeUndefined()
  })

  it('misses nothing that stayed and gives nothing twice when entries come and go between its calls', async () => {
    const names = numbered(6000)
    const { native } = helper(names, (call, held) => {
      if (call % 2 === 1) held.splice(0, 7)
      else if (call > 0) held.unshift(`0000${call}-new`)
    })
    const limits = { listPageLimit: 10_000 }
    const pattern = { by: 'name', glob: '*' } as const
    const root = await directory()
    const { hits } = await searched(pagedTree({ native, limits }), root, { pattern })
    const paths = hits.map(hit => hit.path.slice(root.length + 1))
    expect(new Set(paths).size).toBe(paths.length)
    const found = new Set(paths)
    expect(names.slice(100).filter(name => !found.has(name))).toEqual([])
  })

  it('asks again when an entry goes away under the helper, and gives up when it never holds still', async () => {
    const root = await directory()
    await put(root, { a: '', b: '', c: '' })
    const failing = (times: number): NativeTree => {
      const native = standIn(false)
      let left = times
      const page: NativeTree['page'] = async (at, window) =>
        left-- > 0 ? { kind: 'unknown', requestId: at.requestId } : native.page(at, window)
      return { ...native, page }
    }
    const at = await request(root)
    expect(done(await pagedTree({ native: failing(2) }).list(at)).entries).toHaveLength(3)
    expect(await pagedTree({ native: failing(3) }).list(at)).toMatchObject({ kind: 'unknown' })
  })

  it('answers conflict when every place it looks at moved', async () => {
    const { native } = helper([])
    const shifting: NativeTree = {
      ...native,
      async page(at, window) {
        const side = window.offset === 0 ? 'a' : 'z'
        const entries = numbered(window.limit).map(name => ({ ...entry, name: side + name }))
        const page = await native.page(at, window)
        return page.kind === 'page' ? { ...page, entries, more: true } : page
      },
    }
    const page = await pagedTree({ native: shifting }).list({
      ...(await request(await directory())),
      after: 'm',
    })
    expect(page).toMatchObject({ kind: 'rejected', reason: 'conflict' })
  })
})
