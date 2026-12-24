// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  judgeView,
  memoryStorage,
  shownPageReady,
  viewLooks,
  type ViewFacts,
} from '../src/page/shell/view.ts'
import type { ViewAsked } from '../src/shared/view.ts'

const BUILT_IN: ViewAsked = {
  tenant:
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
  page: 'notes',
  theme: 'dark',
  size: 'medium',
  look: { kind: 'built-in' },
  width: 400,
  height: 300,
}
const PAPER: ViewAsked = { ...BUILT_IN, look: { kind: 'skin', name: 'paper' } }

const facts = (given: Partial<ViewFacts> = {}): ViewFacts => ({
  signedIn: true,
  pages: [
    { id: 'sessions', title: '会话' },
    { id: 'notes', title: '记事' },
  ],
  drawn: true,
  settled: false,
  worn: undefined,
  fellBack: false,
  ...given,
})

describe('what the drawing page says', () => {
  it('is ready once everything settled and the page asked for is at rest in the look asked for', () => {
    expect(judgeView(BUILT_IN, facts({ settled: true }))).toBe('ready')
    expect(judgeView(PAPER, facts({ worn: 'paper', settled: true }))).toBe('ready')
  })

  it('says nothing before everything settled, though the page is there and at rest', () => {
    for (const given of [
      {},
      { pages: [{ id: 'sessions', title: '会话' }] },
      { worn: 'paper' },
    ] satisfies Partial<ViewFacts>[])
      expect(judgeView(BUILT_IN, facts(given)), JSON.stringify(given)).toBeUndefined()
  })

  it('waits while the page is not at rest or the login not there', () => {
    for (const given of [{ drawn: false }, { signedIn: false }] satisfies Partial<ViewFacts>[])
      expect(
        judgeView(BUILT_IN, facts({ settled: true, ...given })),
        JSON.stringify(given),
      ).toBeUndefined()
  })

  it('says no-page once settled without the page, and no-skin once settled without the look', () => {
    expect(
      judgeView(BUILT_IN, facts({ settled: true, pages: [{ id: 'sessions', title: '会话' }] })),
    ).toBe('no-page')
    expect(judgeView(PAPER, facts({ settled: true, worn: undefined }))).toBe('no-skin')
    expect(judgeView(BUILT_IN, facts({ settled: true, worn: 'paper' }))).toBe('no-skin')
  })

  it('says no-skin at once when the look could not be chosen as asked', () => {
    expect(judgeView(PAPER, facts({ fellBack: true }))).toBe('no-skin')
  })
})

describe('what the drawing page keeps', () => {
  it('reads the look asked for for any tenant, and hears a different choice written back as a fall back', () => {
    let fell = 0
    const looks = viewLooks({ kind: 'skin', name: 'paper' }, () => (fell += 1))
    expect(looks.read('a')).toBe('{"kind":"named","name":"paper"}')
    looks.write('a', '{"kind":"named","name":"paper"}')
    expect(fell).toBe(0)
    looks.write('a', '{"kind":"none"}')
    expect(fell).toBe(1)
    expect(viewLooks({ kind: 'built-in' }, () => undefined).read('b')).toBe('{"kind":"builtin"}')
  })

  it('keeps what is written in memory only', () => {
    const store = memoryStorage()
    store.setItem('omne.visual', 'x')
    expect([store.getItem('omne.visual'), store.length, store.key(0)]).toEqual([
      'x',
      1,
      'omne.visual',
    ])
    store.removeItem('omne.visual')
    expect(store.getItem('omne.visual')).toBeNull()
  })

  it('checks the visible workspace section rather than the preceding sidebar link with the same data-page', () => {
    document.body.innerHTML = `<nav><a class="shell-nav-link" data-page="notes"><span>便签</span></a></nav>`
    expect(shownPageReady(document, 'notes')).toBe(false)

    document.body.innerHTML = `
      <nav><a class="shell-nav-link" data-page="notes"><span>便签</span></a></nav>
      <section class="shell-page" data-page="notes" hidden><div>内容</div></section>
    `
    expect(shownPageReady(document, 'notes')).toBe(false)

    document.body.innerHTML = `
      <nav><a class="shell-nav-link" data-page="notes"><span>便签</span></a></nav>
      <section class="shell-page" data-page="notes"><span class="omne-loading-state">读取中</span></section>
    `
    expect(shownPageReady(document, 'notes')).toBe(false)

    document.body.innerHTML = `
      <nav><a class="shell-nav-link" data-page="notes"><span>便签</span></a></nav>
      <section class="shell-page" data-page="notes"><div aria-busy="true">保存中</div></section>
    `
    expect(shownPageReady(document, 'notes')).toBe(false)

    document.body.innerHTML = `
      <nav><a class="shell-nav-link" data-page="notes"><span>便签</span></a></nav>
      <section class="shell-page" data-page="notes"><div>已就绪</div></section>
    `
    expect(shownPageReady(document, 'notes')).toBe(true)
  })
})
