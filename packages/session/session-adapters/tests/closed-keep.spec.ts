import { describe, expect, it } from 'vitest'
import type { ExecutionItem } from '@omne-harness/session-storage-sql/participants'
import { ClosedKeep, KEPT_CLOSED_BYTES } from '../src/cordis/closed-keep.ts'
import { blobRowDigest } from '../src/cordis/journal-batch.ts'
import { forget } from '../src/cordis/settled-executions.ts'
import { itemText, underText } from '../src/testing/closed-items.ts'

const A = 'exe_a' as never
const B = 'exe_b' as never
const DIGEST = 'a'.repeat(64)

const item = (name: string, change: Partial<ExecutionItem> = {}): ExecutionItem => ({
  family: 'entry',
  item: name,
  open: false,
  pub: '1',
  body: { text: name },
  ...change,
})

const ASKED = [A, B].flatMap(execution =>
  ['entry', 'material'].flatMap(family =>
    ['1', '2', '3', '4', '5', 'open', 'content', 'material', 'blockless'].map(name =>
      itemText({ execution, family, item: name }),
    ),
  ),
)

// What a round that asked for every item these cases name gets lent.
function lent(keep: ClosedKeep) {
  const into = { fetched: new Map<string, unknown>(), lentBlocks: new Map<string, string>() }
  for (const text of ASKED) keep.lend(text, into)
  return into
}

describe('what a provider keeps of the closed items it read', () => {
  it('lends a closed body without content, with the blocks it names', () => {
    const keep = new ClosedKeep()
    const row = blobRowDigest(DIGEST)
    keep.keep(A, item('1', { body: { block: { digest: DIGEST, size: 1 } } }), new Map([[row, 'x']]))
    const { fetched, lentBlocks } = lent(keep)
    expect(fetched.get(itemText({ execution: A, family: 'entry', item: '1' }))).toEqual({
      block: { digest: DIGEST, size: 1 },
    })
    expect([...lentBlocks]).toEqual([[row, 'x']])
  })

  it('keeps neither an open item, nor content that can be dropped, nor a material, nor a body whose blocks it lacks', () => {
    const keep = new ClosedKeep()
    keep.keep(A, item('open', { open: true }), new Map())
    keep.keep(A, item('content', { content: 'payload' }), new Map())
    keep.keep(A, item('material', { family: 'material' }), new Map())
    keep.keep(A, item('blockless', { body: { block: { digest: DIGEST, size: 1 } } }), new Map())
    expect(lent(keep).fetched.size).toBe(0)
  })

  it('lets every item of a settled execution go, and only those', () => {
    const keep = new ClosedKeep()
    keep.keep(A, item('1'), new Map())
    keep.keep(B, item('1'), new Map())
    forget(
      {
        view: { head: 0, executions: new Map() } as never,
        full: new Map(),
        loaded: new Set(),
        settled: new Set(),
        origins: new Map(),
        refs: { settled: () => undefined },
        kept: keep,
      },
      A,
    )
    expect([...lent(keep).fetched.keys()]).toEqual([
      itemText({ execution: B, family: 'entry', item: '1' }),
    ])
  })

  it('stays under its bound by letting the oldest items go', () => {
    const keep = new ClosedKeep()
    const big = 'x'.repeat(KEPT_CLOSED_BYTES / 4)
    for (const name of ['1', '2', '3', '4', '5']) keep.keep(A, item(name, { body: big }), new Map())
    const names = [...lent(keep).fetched.keys()].map(text => (JSON.parse(text) as string[])[2])
    expect(names).toEqual(['2', '3', '4', '5'].slice(-names.length))
    expect(names.length).toBeLessThan(5)
  })

  it('counts each body and the blocks it names against its bound, an item kept again once', () => {
    const row = blobRowDigest(DIGEST)
    const named = item('1', { body: { block: { digest: DIGEST, size: 1 } } })
    const plain = item('2', { body: 'y' })
    const sizes =
      JSON.stringify(named.body).length +
      row.length +
      'xx'.length +
      JSON.stringify(plain.body).length
    const keepBoth = (bound: number) => {
      const keep = new ClosedKeep(bound)
      keep.keep(A, named, new Map([[row, 'xx']]))
      keep.keep(A, named, new Map([[row, 'xx']]))
      keep.keep(A, plain, new Map())
      return [...lent(keep).fetched.keys()].map(text => (JSON.parse(text) as string[])[2])
    }
    expect(keepBoth(sizes)).toEqual(['1', '2'])
    expect(keepBoth(sizes - 1)).toEqual(['2'])
  })

  it('hands out a body no reader can change', () => {
    const keep = new ClosedKeep()
    keep.keep(A, item('1', { body: { deep: [1] } }), new Map())
    const body = [...lent(keep).fetched.values()][0] as { deep: number[] }
    expect(() => body.deep.push(2)).toThrow(TypeError)
  })

  it('lends a read under a prefix from what it read and what it published under it since', () => {
    const keep = new ClosedKeep()
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    const version = (name: string) => `["c","${name}"]`
    // Published under an execution the keep did not see open: what came before is not known.
    keep.published(A, 'result', version('v0'), { open: true })
    expect(keep.lendUnder(under, into())).toBe(false)
    keep.keepUnder(under, new Map())
    keep.published(A, 'result', version('v1'), { open: true })
    expect(keep.lendUnder(under, into())).toBe(true)
    keep.keep(A, item(version('v1'), { family: 'result' }), new Map())
    keep.published(A, 'result', version('v2'), { open: false })
    keep.published(A, 'result', '["d","v1"]', { open: true })
    keep.published(B, 'result', version('v3'), { open: true })
    const lentUnder = into()
    expect(keep.lendUnder(under, lentUnder)).toBe(true)
    expect(lentUnder.fetched.get(underText(under))).toEqual([version('v1'), version('v2')])
    expect(lentUnder.fetched.get(itemText({ ...under, item: version('v1') }))).toEqual({
      text: version('v1'),
    })
    expect(lentUnder.fetched.get(itemText({ ...under, item: version('v2') }))).toEqual({
      open: false,
    })
    keep.settled(A)
    expect(keep.lendUnder(under, into())).toBe(false)
  })

  it('starts a prefix by a publication only under an execution it saw open, and not after it was cleared', () => {
    const keep = new ClosedKeep()
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    keep.began(A)
    keep.published(A, 'result', '["c","placeholder"]', { open: true })
    const born = into()
    expect(keep.lendUnder(under, born)).toBe(true)
    expect(born.fetched.get(underText(under))).toEqual(['["c","placeholder"]'])
    // The book went cold: the late result alone is not all that was published under the prefix.
    keep.clear()
    keep.published(A, 'result', '["c","late"]', { open: true })
    expect(keep.lendUnder(under, into())).toBe(false)
    keep.began(A)
    keep.settled(A)
    keep.published(A, 'result', '["c","later"]', { open: true })
    expect(keep.lendUnder(under, into())).toBe(false)
  })
})
