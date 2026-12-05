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

  it('lists under a prefix read whole what closes under it afterwards, also what was open when it was read', () => {
    const keep = new ClosedKeep()
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    const first = '["c","v1"]'
    // The book went cold with v1 open: the publication of v1 found no prefix, the read found none closed.
    keep.published(A, 'result', first, { open: true })
    keep.keepUnder(under, new Map())
    keep.keep(A, item(first, { family: 'result', body: { closed: first } }), new Map())
    const got = into()
    expect(keep.lendUnder(under, got)).toBe(true)
    expect(got.fetched.get(underText(under))).toEqual([first])
    expect(got.fetched.get(itemText({ ...under, item: first }))).toEqual({ closed: first })
    // One it cannot hold (its body names a block it was not given) ends what the prefix can answer.
    const unheld = { block: { digest: DIGEST, size: 1 } }
    keep.keep(A, item('["c","v2"]', { family: 'result', body: unheld }), new Map())
    expect(keep.lendUnder(under, into())).toBe(false)
  })

  it('does not lend a prefix one of whose results it let go for its bound: the blocks of that body are gone', () => {
    const row = (name: string) => blobRowDigest(name.repeat(64))
    const body = (name: string) => ({ block: { digest: name.repeat(64), size: 1 } })
    const result = (name: string) => `["c","${name}"]`
    const sized = JSON.stringify(body('a')).length + row('a').length + 'x'.repeat(100).length
    const keep = new ClosedKeep(sized + 10)
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    keep.keepUnder(under, new Map())
    const kept = (name: string) =>
      keep.keep(
        A,
        item(result(name), { family: 'result', body: body(name) }),
        new Map([[row(name), 'x'.repeat(100)]]),
      )
    kept('a')
    const whole = into()
    expect(keep.lendUnder(under, whole)).toBe(true)
    expect([...whole.lentBlocks.keys()]).toEqual([row('a')])
    kept('b')
    const after = into()
    expect(keep.lendUnder(under, after)).toBe(false)
    expect(after.fetched.size).toBe(0)
    // Read whole again, it answers again.
    keep.keepUnder(under, new Map())
    expect(keep.lendUnder(under, into())).toBe(true)
  })

  it('does not start the prefix again by a publication once it let one of its results go', () => {
    const row = (name: string) => blobRowDigest(name.repeat(64))
    const body = (name: string) => ({ block: { digest: name.repeat(64), size: 1 } })
    const result = (name: string) => `["c","${name}"]`
    const sized = JSON.stringify(body('a')).length + row('a').length + 'x'.repeat(100).length
    const keep = new ClosedKeep(sized + 10)
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    keep.began(A)
    for (const name of ['a', 'b']) {
      keep.published(A, 'result', result(name), { open: true })
      keep.keep(
        A,
        item(result(name), { family: 'result', body: body(name) }),
        new Map([[row(name), 'x'.repeat(100)]]),
      )
    }
    expect(keep.lendUnder(under, into())).toBe(false)
    // What it saw open no longer tells what closed under the prefix: only a whole read does.
    keep.published(A, 'result', result('c'), { open: true })
    expect(keep.lendUnder(under, into())).toBe(false)
  })

  it('does not take a read for whole when something was published or closed while it was read', () => {
    const keep = new ClosedKeep()
    const under = { execution: A, family: 'result', item: '["c",', under: true as const }
    const into = () => ({
      fetched: new Map<string, unknown>(),
      lentBlocks: new Map<string, string>(),
    })
    const began = keep.mark()
    keep.published(A, 'result', '["c","v1"]', { open: true })
    keep.keepUnder(under, new Map(), began)
    expect(keep.lendUnder(under, into())).toBe(false)
    const again = keep.mark()
    keep.keep(A, item('["c","v1"]', { family: 'result' }), new Map())
    keep.keepUnder(under, new Map(), again)
    expect(keep.lendUnder(under, into())).toBe(false)
    keep.keepUnder(under, new Map([['["c","v1"]', { text: 'v1' }]]), keep.mark())
    expect(keep.lendUnder(under, into())).toBe(true)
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
