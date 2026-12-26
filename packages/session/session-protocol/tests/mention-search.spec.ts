import { expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample, session, tenant } from './fixtures/samples.ts'

const { 'search-mentions': search, 'locate-mention': locate } = sessionProtocol.operations
const cart = { source: 'things', identity: 'src/cart.ts' }
const asked = { tenant, session, opening: 'o-1', words: '', recent: [], used: [] }
const thing = {
  ...cart,
  version: null,
  shown: '@cart.ts',
  name: 'cart.ts',
  kind: '文件',
  icon: 'file',
  directory: '',
  workspace: null,
  match: null,
  why: 'open',
  opens: false,
  ignored: false,
  link: false,
}
const shop = { workspace: 'wsp_1', instance: 'wsi_1' }

it.each([
  ['with nothing typed', asked],
  ['within a thing', { ...asked, words: 'cart', within: cart }],
  ['on from where one source stopped', { ...asked, from: [{ source: 'things', after: 'p-2' }] }],
  ['with what is at hand', { ...asked, recent: [{ ...cart, why: 'pointed' }], used: [shop] }],
])('reads a search %s', (_what, body) => {
  expectRoundTrip(search.body, body)
})

it.each([
  ['with more than five workspaces used of late', { ...asked, used: Array(6).fill(shop) }],
  ['with no opening', { ...asked, opening: '' }],
  ['with a reason nobody knows', { ...asked, recent: [{ ...cart, why: 'liked' }] }],
])('does not read a search %s', (_what, body) => {
  expect(readSample(search.body, body).ok).toBe(false)
})

it('answers by source what was found, where could not be looked and whether that is all', () => {
  const source = { source: 'things', title: 'Things', icon: 'folder' }
  const found = {
    kind: 'found',
    things: [thing, { ...thing, atMs: 5, match: 'path', why: null }],
    unattached: [{ thing, attach: shop, holds: 'cart.md' }],
    missing: [{ name: 'docs', reason: 'moved' }],
  }
  expectRoundTrip(search.outcomes.succeeded, {
    sources: [
      { ...source, answer: { ...found, end: { kind: 'all' } } },
      { ...source, answer: { ...found, end: { kind: 'more', after: 'p', stopped: 'time' } } },
      { ...source, answer: { kind: 'unavailable', why: 'late' } },
    ],
  })
})

it('reads a path or a name to locate, never both', () => {
  expectRoundTrip(locate.body, { tenant, session, at: { path: '/srv/a' } })
  expectRoundTrip(locate.body, { tenant, session, at: cart })
  const both = { tenant, session, at: { path: '/srv/a', ...cart } }
  expect(readSample(locate.body, both).ok).toBe(false)
  expectRoundTrip(locate.outcomes.succeeded, { thing })
  expectRoundTrip(locate.outcomes.succeeded, { thing: null })
})
