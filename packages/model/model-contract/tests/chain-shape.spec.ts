import { describe, expect, it } from 'vitest'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { must, request } from './scripted-support.ts'

const DIGEST = 'a'.repeat(64)
const CALL = 'mcall_0123456789abcdef0123456789abcdef01234567_1'
const SUPPLIER = { owner: 'owner', name: 'supplier', revision: '1', digest: DIGEST }
const MARK = { at: 3, digest: DIGEST, lifetime: '3600' }
const PREFIX = {
  blocks: 7,
  whole: DIGEST,
  tools: { blocks: 2, digest: DIGEST },
  system: { blocks: 1, digest: DIGEST },
  marks: [MARK, { at: 7, digest: DIGEST, lifetime: null }],
  bytes: '4096',
}
const CONTINUED = {
  call: CALL,
  cached: '1000',
  total: '1200',
  bytes: '4096',
  lifetime: '3600',
  at: '2026-12-08T00:00:00.000Z',
}
const KNOWN = { kind: 'known', supplier: SUPPLIER, prefix: PREFIX, continued: CONTINUED }
const CHAIN = { followUp: 'expected', change: 'none', continues: CALL, basis: KNOWN }

const judged = (chain: unknown) => judgeFixedModelRequest({ ...request, chain })
const chainOf = (chain: unknown) => {
  const fixed = must(judged(chain))
  if (fixed.kind !== 'llm') throw new Error('fixture request')
  return fixed.chain
}

describe('what a fixed request says of the call it continues', () => {
  it('is kept as written: the call, the supplier, the prefix with its marks and what the call left', () => {
    expect(chainOf(CHAIN)).toEqual(CHAIN)
  })

  it('is absent from a request that says nothing of a chain', () => {
    expect(must(judgeFixedModelRequest(request))).not.toHaveProperty('chain')
  })

  it('may be the first of a chain: a follow-up and a change, no call and no basis', () => {
    const first = { followUp: 'none', change: 'compaction' }
    expect(chainOf(first)).toEqual(first)
    const opening = { followUp: 'opening', change: 'none' }
    expect(chainOf(opening)).toEqual(opening)
  })

  it('may continue a call nobody could read: the basis says unreadable and nothing more', () => {
    const blind = { ...CHAIN, basis: { kind: 'unreadable' } }
    expect(chainOf(blind)).toEqual(blind)
  })

  it('keeps what the continued call did not report as null', () => {
    const silent = { ...CONTINUED, cached: null, total: null, lifetime: null, at: null }
    const chain = { ...CHAIN, basis: { ...KNOWN, continued: silent } }
    expect(chainOf(chain)).toEqual(chain)
  })

  it.each([
    ['a follow-up off the vocabulary', { ...CHAIN, followUp: 'maybe' }, 'chain/followUp'],
    ['a change off the vocabulary', { ...CHAIN, change: 'weather' }, 'chain/change'],
    ['a member nobody declared', { ...CHAIN, extra: 1 }, 'chain'],
    [
      'a call with no basis',
      { followUp: 'expected', change: 'none', continues: CALL },
      'chain/basis',
    ],
    ['a basis with no call', { followUp: 'expected', change: 'none', basis: KNOWN }, 'chain/basis'],
    ['a call that is no call id', { ...CHAIN, continues: 'call-1' }, 'chain/continues'],
    ['a basis of an unknown kind', { ...CHAIN, basis: { kind: 'guessed' } }, 'chain/basis/kind'],
    [
      'an unreadable basis that carries a prefix',
      { ...CHAIN, basis: { kind: 'unreadable', prefix: PREFIX } },
      'chain/basis',
    ],
    [
      'a supplier whose digest is no digest',
      { ...CHAIN, basis: { ...KNOWN, supplier: { ...SUPPLIER, digest: 'short' } } },
      'chain/basis/supplier/digest',
    ],
    [
      'a prefix with a negative block count',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, blocks: -1 } } },
      'chain/basis/prefix',
    ],
    [
      'a prefix whose whole digest is no digest',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, whole: 'short' } } },
      'chain/basis/prefix',
    ],
    [
      'a prefix whose bytes are a number',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, bytes: 4096 } } },
      'chain/basis/prefix',
    ],
    [
      'a tools layer with a fractional block count',
      {
        ...CHAIN,
        basis: { ...KNOWN, prefix: { ...PREFIX, tools: { blocks: 1.5, digest: DIGEST } } },
      },
      'chain/basis/prefix/tools',
    ],
    [
      'a system layer whose digest is no digest',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, system: { blocks: 1, digest: 'x' } } } },
      'chain/basis/prefix/system',
    ],
    [
      'marks that are no list',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, marks: {} } } },
      'chain/basis/prefix/marks',
    ],
    [
      'more marks than a record may carry',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, marks: Array(17).fill(MARK) } } },
      'chain/basis/prefix/marks',
    ],
    [
      'a mark whose lifetime is a number',
      {
        ...CHAIN,
        basis: { ...KNOWN, prefix: { ...PREFIX, marks: [MARK, { ...MARK, lifetime: 300 }] } },
      },
      'chain/basis/prefix/marks/1',
    ],
    [
      'a mark with a member nobody declared',
      { ...CHAIN, basis: { ...KNOWN, prefix: { ...PREFIX, marks: [{ ...MARK, kind: 'tail' }] } } },
      'chain/basis/prefix/marks/0',
    ],
    [
      'a continued call that is no call id',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, call: 'call-1' } } },
      'chain/basis/continued',
    ],
    [
      'a continued call whose cached amount is a number',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, cached: 1000 } } },
      'chain/basis/continued',
    ],
    [
      'a continued call with no bytes',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, bytes: null } } },
      'chain/basis/continued',
    ],
    [
      'a continued call whose instant is empty',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, at: '' } } },
      'chain/basis/continued',
    ],
    [
      'a continued call that tells a change of its own nobody declared',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, own: ['rewritten'] } } },
      'chain/basis/continued/own',
    ],
    [
      'a continued call whose changes of its own are no list',
      { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, own: 'replay-dropped' } } },
      'chain/basis/continued/own',
    ],
  ])('refuses %s', (_case, chain, field) => {
    expect(judged(chain)).toMatchObject({ failure: { field: `/${field}` } })
  })

  it.each([
    ['one letter', 'r'],
    ['more changes than there are', ['replay-dropped', 'replay-dropped', 'media-omitted']],
    ['a known change beside one nobody declared', ['replay-dropped', 'rewritten']],
  ])('refuses the value of changes of its own told as %s', (_case, own) => {
    const chain = { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, own } } }
    expect(judged(chain)).toMatchObject({
      failure: { field: '/chain/basis/continued/own', reason: 'value' },
    })
  })

  it('refuses the value of a continued call with no bytes', () => {
    const chain = { ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, bytes: null } } }
    expect(judged(chain)).toMatchObject({
      failure: { field: '/chain/basis/continued', reason: 'value' },
    })
  })

  it('carries what the continued call changed of its own history', () => {
    const dropped = {
      ...CHAIN,
      basis: { ...KNOWN, continued: { ...CONTINUED, own: ['media-omitted', 'replay-dropped'] } },
    }
    expect(chainOf(dropped)).toEqual(dropped)
  })

  it('carries the effort of the continued call, none included, and refuses one that is no word', () => {
    const told = (effort: unknown) => ({
      ...CHAIN,
      basis: { ...KNOWN, continued: { ...CONTINUED, effort } },
    })
    for (const effort of ['low', null]) expect(chainOf(told(effort))).toEqual(told(effort))
    for (const effort of ['', 3])
      expect(judged(told(effort))).toMatchObject({
        failure: { field: '/chain/basis/continued', reason: 'value' },
      })
  })

  it('carries sixteen marks, the most a record may', () => {
    const full = {
      ...CHAIN,
      basis: { ...KNOWN, prefix: { ...PREFIX, marks: Array(16).fill(MARK) } },
    }
    expect(chainOf(full)).toEqual(full)
  })
})
const A = 'msg_aaaaaaaaaaaaaaaaaaaaaa'
const B = 'msg_bbbbbbbbbbbbbbbbbbbbbb'

describe('the messages a continued call names as not accepted', () => {
  it('are kept as written, in order', () => {
    const chain = { ...CHAIN, basis: { ...KNOWN, unaccepted: [B, A] } }
    expect(chainOf(chain)).toEqual(chain)
  })

  it.each([
    ['no list', A],
    ['an empty list', []],
    ['an item that is no string', [A, 1]],
    ['an item that is no message id', [A, 'call-1']],
    ['a message named twice', [A, B, A]],
  ])('are refused when they are %s', (_case, unaccepted) => {
    expect(judged({ ...CHAIN, basis: { ...KNOWN, unaccepted } })).toMatchObject({
      failure: { field: '/chain/basis/unaccepted', reason: 'value' },
    })
  })

  it('are kept, as written, for what the continued call itself left out', () => {
    const continued = { ...CONTINUED, unaccepted: [A] }
    const chain = { ...CHAIN, basis: { ...KNOWN, continued, unaccepted: [A, B] } }
    expect(chainOf(chain)).toEqual(chain)
    expect(
      judged({ ...CHAIN, basis: { ...KNOWN, continued: { ...CONTINUED, unaccepted: [] } } }),
    ).toMatchObject({
      failure: { field: '/chain/basis/continued/unaccepted', reason: 'value' },
    })
  })

  it('are refused beside an unreadable basis', () => {
    expect(judged({ ...CHAIN, basis: { kind: 'unreadable', unaccepted: [A] } })).toMatchObject({
      failure: { field: '/chain/basis' },
    })
  })
})
